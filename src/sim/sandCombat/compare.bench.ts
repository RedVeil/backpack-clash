import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createProceduralRival, type ProceduralRivalProfile } from '../../content/proceduralRivals'
import { fullMapDevelopmentConfig, sandMovementDevelopmentConfig } from '../../config'
import { observePreparedSiege, resolvePreparedSiege } from '../fight'
import { prepareBattle, type ProceduralBattle } from '../battlePreparation'
import { formatSeed } from '../rng'
import { prepareRules, type SimRules } from '../rules'
import type { GameConfig } from '../../config/types'

/**
 * Full-duration E06.1d comparison. Not a performance claim.
 * Each row uses the configured fight duration so a keep can fall.
 * Flow and sand fights use the same cities and seed, then diverge in trajectory,
 * so total time is not a speedup measurement. Balancing and optimization are E06.1e.
 *
 * Run: npx vitest run --mode sand-combat-bench src/sim/sandCombat/compare.bench.ts
 */
const BATTLE_SEED = formatSeed(815)

type Row = {
  id: string
  profiles: readonly [ProceduralRivalProfile, ProceduralRivalProfile]
  forest?: boolean
  fastMilitary?: boolean
}

const ROWS: readonly Row[] = [
  { id: 'early-economy', profiles: ['economy', 'economy'] },
  { id: 'mid-mixed', profiles: ['mixed', 'military'] },
  { id: 'late-military', profiles: ['military', 'military'] },
  { id: 'dense-melee', profiles: ['military', 'military'], fastMilitary: true },
  { id: 'ranged-heavy', profiles: ['ranged', 'ranged'] },
  { id: 'obstacle-forest', profiles: ['mixed', 'mixed'], forest: true },
  { id: 'walls', profiles: ['military', 'defensive'] },
  { id: 'congested-outputs', profiles: ['military', 'mixed'], fastMilitary: true },
]

function configFor(movement: 'flow' | 'sand', row: Row): GameConfig {
  const base = movement === 'sand' ? sandMovementDevelopmentConfig() : fullMapDevelopmentConfig()
  const territory = base.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected a procedural battlefield.')
  const absent = { weight: 0, minFraction: 0, maxFraction: 0 }
  const terrain = territory.battlefield.neutral.terrain
  const neutral = row.forest
    ? { ...terrain, forest: { weight: 80, minFraction: 0.35, maxFraction: 0.65 }, rock: absent, water: absent }
    : terrain
  return {
    ...base,
    buildings: row.fastMilitary
      ? {
        ...base.buildings,
        barracks: { ...base.buildings.barracks!, interval: 0.5 },
        workshop: { ...base.buildings.workshop!, interval: 0.8 },
      }
      : base.buildings,
    territory: {
      ...territory,
      battlefield: {
        ...territory.battlefield,
        neutral: { ...territory.battlefield.neutral, terrain: neutral },
      },
    },
  }
}

function matchup(rules: SimRules, row: Row): ProceduralBattle {
  for (let seed = 1; seed < 40; seed++) {
    const left = createProceduralRival(row.profiles[0], formatSeed(seed), rules)
    const right = createProceduralRival(row.profiles[1], formatSeed(seed + 500), rules)
    if (!left.ok || !right.ok) continue
    const prepared = prepareBattle(left.city, right.city, rules, BATTLE_SEED)
    if (prepared.ok && prepared.context.mode === 'procedural') return prepared.context
  }
  throw new Error(`No preparable ${row.id} matchup`)
}

function measure(field: ProceduralBattle) {
  const duration = field.rules.duration
  resolvePreparedSiege(field, { duration })
  const headlessStarted = performance.now()
  const headless = resolvePreparedSiege(field, { duration })
  const headlessMs = performance.now() - headlessStarted
  const headlessOutcome = headless.outcome
  const replayStarted = performance.now()
  resolvePreparedSiege(field, { duration, replay: true })
  const replayMs = performance.now() - replayStarted
  const { observation, result } = observePreparedSiege(field, { duration, audit: true })
  const sand = observation.sand
  return {
    outcome: result.outcome,
    headlessOutcome,
    endReason: result.endReason,
    ticks: result.duration / field.rules.tick,
    headlessMs: Math.round(headlessMs),
    replayMs: Math.round(replayMs),
    movementMs: Math.round(sand?.movementMs ?? observation.meter.movementMs),
    aggroMs: Math.round(sand?.aggroMs ?? observation.meter.targetingMs),
    maskMs: Math.round(sand?.maskMs ?? 0),
    acceptedSteps: sand?.successfulSteps ?? null,
    rejectedIntentions: sand?.rejectedIntentions ?? null,
    trappedExcluded: sand?.trappedExcluded ?? null,
    targetDeprioritizations: sand?.targetDeprioritizations ?? null,
    safeguardActivations: sand?.occupancySafeguardActivations ?? null,
    atomicExecutionFailures: sand?.atomicExecutionFailures ?? null,
    maskRegenerations: sand?.maskRegenerations ?? null,
    resolverPasses: sand?.resolverPasses ?? null,
  }
}

it.skipIf(import.meta.env.MODE !== 'sand-combat-bench')(
  'compares flow-field and sand movement on the same cities',
  { timeout: 600_000 },
  () => {
    const report: unknown[] = []
    for (const row of ROWS) {
      const flowRules = prepareRules(configFor('flow', row))
      const sandRules = prepareRules(configFor('sand', row))
      const flowField = matchup(flowRules, row)
      const sandField = matchup(sandRules, row)
      report.push({
        id: row.id,
        flow: measure(flowField),
        sand: measure(sandField),
      })
    }
    writeFileSync('/tmp/sand-combat-report.json', `${JSON.stringify(report, null, 2)}\n`)
    expect(report).toHaveLength(ROWS.length)
  },
)
