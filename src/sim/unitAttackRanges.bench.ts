import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { buildGrassCombatScenario, GRASS_COMBAT_SCENARIOS } from './bench/unitAttackGrassScenarios'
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
  for (let i = 0; i < warmup; i++) resolvePreparedSiege(field)
  const headlessSamples: number[] = []
  const replaySamples: number[] = []
  let targetingMs = 0
  let targetingCalls = 0
  let losMs = 0
  let losCalls = 0
  let rangedShots = 0
  let actualTicks = 0
  for (let i = 0; i < runs; i++) {
    const headlessStarted = performance.now()
    const headless = resolvePreparedSiege(field, { duration })
    headlessSamples.push(performance.now() - headlessStarted)
    actualTicks = headless.duration / field.rules.tick
    const replayStarted = performance.now()
    resolvePreparedSiege(field, { duration, replay: true })
    replaySamples.push(performance.now() - replayStarted)
    const { observation, result } = observePreparedSiege(field, { duration, audit: true })
    actualTicks = result.duration / field.rules.tick
    targetingMs += observation.meter.targetingMs
    targetingCalls += observation.meter.targetingCalls
    losMs += observation.meter.ranged?.losMs ?? 0
    losCalls += observation.meter.ranged?.losCalls ?? 0
    rangedShots += observation.meter.ranged?.shots ?? 0
  }
  const ticks = actualTicks
  return {
    requestedDuration: duration,
    actualTicks: ticks,
    headlessMs: median(headlessSamples),
    perTickMs: median(headlessSamples) / Math.max(ticks, 1),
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

it.skipIf(import.meta.env.MODE !== 'bench')(
  'reports grass combat fixtures with ranged LOS activity',
  { timeout: 600_000 },
  () => {
    const rows: unknown[] = []
    for (const scenario of GRASS_COMBAT_SCENARIOS) {
      const field = buildGrassCombatScenario(scenario)
      const { observation, result } = observePreparedSiege(field, {
        duration: scenario.duration,
        audit: true,
        replay: true,
      })
      const rangedFlashes = result.frames.flatMap((frame) => [
        ...(frame.player.attacks ?? []),
        ...(frame.enemy.attacks ?? []),
      ]).filter((attack) => attack.kind === 'ranged').length
      const losCalls = observation.meter.ranged?.losCalls ?? 0
      const meterShots = observation.meter.ranged?.shots ?? 0
      if (scenario.minRangedShots !== undefined) {
        expect(Math.max(rangedFlashes, meterShots)).toBeGreaterThanOrEqual(scenario.minRangedShots)
      }
      if (scenario.minLosCalls !== undefined) {
        expect(losCalls).toBeGreaterThanOrEqual(scenario.minLosCalls)
      }
      const stats = measure(field, scenario.duration)
      rows.push({
        scenario: scenario.id,
        battlefieldWidth: field.width,
        rangedFlashes,
        verifiedLosCalls: losCalls,
        verifiedMeterShots: meterShots,
        ...stats,
      })
    }
    const report = { bench: 'unit-attack-ranges-grass-combat', rows }
    writeFileSync('/opt/cursor/artifacts/unit-attack-grass-combat-bench.json', `${JSON.stringify(report, null, 2)}\n`)
    console.log(JSON.stringify(report))
    expect(rows.length).toBe(GRASS_COMBAT_SCENARIOS.length)
  },
)

/** Median headless ms on grass-congestion fixture; pre-optimization reference at commit c06463b was 931.9 ms. */
it.skipIf(import.meta.env.MODE !== 'bench')(
  'measures optimized grass congestion against c06463b reference',
  { timeout: 120_000 },
  () => {
    const scenario = GRASS_COMBAT_SCENARIOS.find((row) => row.id === 'grass-congestion-heavy')
    if (!scenario) throw new Error('Missing grass congestion scenario')
    const field = buildGrassCombatScenario(scenario)
    const stats = measure(field, scenario.duration, 2, 5)
    const report = {
      bench: 'unit-attack-ranges-grass-congestion',
      optimizedHeadlessMs: stats.headlessMs,
      preOptimizationReferenceMs: 931.9,
      referenceCommit: 'c06463b',
      ...stats,
    }
    writeFileSync('/opt/cursor/artifacts/unit-attack-grass-congestion-opt.json', `${JSON.stringify(report, null, 2)}\n`)
    console.log(JSON.stringify(report))
    expect(stats.headlessMs).toBeLessThan(931.9)
    expect(stats.rangedShots).toBeGreaterThan(0)
    expect(stats.losCalls).toBeGreaterThan(1000)
  },
)