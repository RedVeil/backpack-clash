import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createProceduralRival, type ProceduralRivalProfile } from '../content/proceduralRivals'
import { fullMapDevelopmentConfig, fullMapV2CombatDevelopmentConfig } from '../config'
import { FULL_MAP_COMBAT_RULES_V2, FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES } from '../config/battlefieldRules'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { prepareBattle, type ProceduralBattle } from './battlePreparation'
import { formatSeed } from './rng'
import { prepareRules } from './rules'
import type { SupportedCombatRules } from '../config/battlefieldRules'

const GAP = 12
const FIELD_H = 21
const BATTLE_SEED = formatSeed(815)

type Scenario = Readonly<{
  id: string
  profiles: readonly [ProceduralRivalProfile, ProceduralRivalProfile]
  forestNeutral?: boolean
}>

const SCENARIOS: Scenario[] = [
  { id: 'melee-heavy', profiles: ['military', 'military'] },
  { id: 'ranged-heavy', profiles: ['defensive', 'defensive'] },
  { id: 'mixed', profiles: ['mixed', 'military'] },
  { id: 'forest-heavy', profiles: ['mixed', 'mixed'], forestNeutral: true },
  { id: 'siege', profiles: ['military', 'economy'] },
  { id: 'congestion-heavy', profiles: ['military', 'mixed'] },
]

function benchConfig(combatRules: SupportedCombatRules, scenario: Scenario) {
  const base = combatRules === FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES
    ? fullMapDevelopmentConfig()
    : fullMapV2CombatDevelopmentConfig()
  const territory = base.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected procedural battle settings.')
  const source = territory.battlefield
  const absent = { weight: 0, minFraction: 0, maxFraction: 0 }
  const { terrain } = source.neutral
  const neutralTerrain = scenario.forestNeutral
    ? { ...terrain, forest: { weight: 80, minFraction: 0.35, maxFraction: 0.65 }, rock: absent, water: absent }
    : { ...terrain, forest: absent, rock: absent, water: absent }
  const battlefield = {
    ...source,
    combatRules,
    separation: { min: GAP, max: GAP },
    minHeight: FIELD_H,
    neutral: { ...source.neutral, terrain: neutralTerrain },
  }
  return {
    ...base,
    buildings: {
      ...base.buildings,
      archery: { ...base.buildings.archery!, interval: 0.5 },
      barracks: { ...base.buildings.barracks!, interval: 0.5 },
      catapultWorks: { ...base.buildings.catapultWorks!, interval: 0.8 },
    },
    territory: { ...territory, limits: { maxWidth: 64, maxHeight: 64 }, battlefield },
  }
}

function buildScenario(definition: Scenario, combatRules: SupportedCombatRules): ProceduralBattle {
  const rules = prepareRules(benchConfig(combatRules, definition))
  const [leftProfile, rightProfile] = definition.profiles
  for (let seed = 1; seed < 60; seed++) {
    const left = createProceduralRival(leftProfile, formatSeed(seed), rules)
    const right = createProceduralRival(rightProfile, formatSeed(seed + 500), rules)
    if (!left.ok || !right.ok) continue
    const prepared = prepareBattle(left.city, right.city, rules, BATTLE_SEED)
    if (prepared.ok && prepared.context.mode === 'procedural') return prepared.context
  }
  throw new Error(`No preparable ${definition.id} matchup for ${combatRules}`)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

function measure(field: ProceduralBattle, duration: number, warmup = 2, runs = 5) {
  const ticks = Math.round(duration / field.rules.tick)
  for (let i = 0; i < warmup; i++) resolvePreparedSiege(field)
  const headlessSamples: number[] = []
  const replaySamples: number[] = []
  let targetingMs = 0
  let targetingCalls = 0
  let losMs = 0
  let losCalls = 0
  let rangedShots = 0
  for (let i = 0; i < runs; i++) {
    const headlessStarted = performance.now()
    resolvePreparedSiege(field)
    headlessSamples.push(performance.now() - headlessStarted)
    const replayStarted = performance.now()
    resolvePreparedSiege(field, { replay: true })
    replaySamples.push(performance.now() - replayStarted)
    const { observation } = observePreparedSiege(field, { duration, audit: true })
    targetingMs += observation.meter.targetingMs
    targetingCalls += observation.meter.targetingCalls
    losMs += observation.meter.ranged?.losMs ?? 0
    losCalls += observation.meter.ranged?.losCalls ?? 0
    rangedShots += observation.meter.ranged?.shots ?? 0
  }
  return {
    ticks,
    headlessMs: median(headlessSamples),
    perTickMs: median(headlessSamples) / ticks,
    targetingMs: targetingMs / runs,
    targetingCalls: Math.round(targetingCalls / runs),
    losMs: losMs / runs,
    losCalls: Math.round(losCalls / runs),
    rangedShots: Math.round(rangedShots / runs),
    replayMs: median(replaySamples),
    measuredRuns: runs,
    warmupRuns: warmup,
  }
}

it.skipIf(import.meta.env.MODE !== 'bench')(
  'reports attack-range resolver timings against E02.9 v2 combat baseline',
  { timeout: 600_000 },
  () => {
    const rows: unknown[] = []
    for (const scenario of SCENARIOS) {
      const attackField = buildScenario(scenario, FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES)
      const baselineField = buildScenario(scenario, FULL_MAP_COMBAT_RULES_V2)
      const current = measure(attackField, 25)
      const baseline = measure(baselineField, 25)
      rows.push({
        scenario: scenario.id,
        battlefieldWidth: attackField.width,
        battlefieldHeight: attackField.height,
        ...current,
        baselineHeadlessMs: baseline.headlessMs,
        baselinePerTickMs: baseline.perTickMs,
        baselineTargetingMs: baseline.targetingMs,
        baselineTargetingCalls: baseline.targetingCalls,
        baselineLosMs: baseline.losMs,
        baselineLosCalls: baseline.losCalls,
        baselineRangedShots: baseline.rangedShots,
        baselineReplayMs: baseline.replayMs,
      })
    }
    const report = { bench: 'unit-attack-ranges', baseline: 'fullMapV2CombatDevelopmentConfig', rows }
    writeFileSync('/opt/cursor/artifacts/unit-attack-bench.json', `${JSON.stringify(report, null, 2)}\n`)
    console.log(JSON.stringify(report))
    expect(rows.length).toBe(SCENARIOS.length)
    expect((rows[0] as { battlefieldWidth: number }).battlefieldWidth).toBe(54)
  },
)