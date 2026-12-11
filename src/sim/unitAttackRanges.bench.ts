import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { UNIT_ATTACK_RANGES_COMBAT_RULES, type SupportedCombatRules } from '../config'
import { fixtureCity, grassConfig, placeFixture, prepared } from './bench/terrainScenarios'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { prepareRules, type SimRules } from './rules'
import type { TerrainKind } from '../territory'
import type { ProceduralBattle } from './battlePreparation'

type Scenario = Readonly<{
  id: string
  combatRules: SupportedCombatRules
  minHeight: number
  gap: number
  terrainAt?: (x: number, y: number) => TerrainKind
  setup: (rules: SimRules, left: ReturnType<typeof fixtureCity>, right: ReturnType<typeof fixtureCity>) => void
}>

function withCombatRules(config: ReturnType<typeof grassConfig>, combatRules: SupportedCombatRules) {
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected procedural battle settings.')
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules },
    },
  }
}

function buildScenario(definition: Scenario): ProceduralBattle {
  const config = withCombatRules(grassConfig(definition.gap, definition.minHeight), definition.combatRules)
  config.buildings.archery = { ...config.buildings.archery!, interval: 0.5 }
  config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.5 }
  config.buildings.catapultWorks = { ...config.buildings.catapultWorks!, interval: 0.8 }
  const rules = prepareRules(config)
  const left = fixtureCity(12, definition.minHeight, definition.terrainAt)
  const right = fixtureCity(13, definition.minHeight, definition.terrainAt)
  definition.setup(rules, left, right)
  return prepared(left, right, rules)
}

const SCENARIOS: Scenario[] = [
  {
    id: 'melee-heavy',
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    gap: 2,
    minHeight: 16,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 6)
      placeFixture(right, _rules, 'keep', 0, 6)
      placeFixture(left, _rules, 'barracks', 7, 6)
      placeFixture(right, _rules, 'barracks', 7, 6)
    },
  },
  {
    id: 'ranged-heavy',
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    gap: 4,
    minHeight: 16,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 6)
      placeFixture(right, _rules, 'keep', 0, 6)
      placeFixture(left, _rules, 'archery', 7, 6)
      placeFixture(right, _rules, 'archery', 7, 6)
    },
  },
  {
    id: 'mixed',
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    gap: 4,
    minHeight: 18,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 6)
      placeFixture(right, _rules, 'keep', 0, 6)
      placeFixture(left, _rules, 'archery', 7, 6)
      placeFixture(left, _rules, 'catapultWorks', 7, 9)
      placeFixture(right, _rules, 'barracks', 7, 6)
      placeFixture(right, _rules, 'farm', 9, 6)
    },
  },
  {
    id: 'forest-heavy',
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    gap: 3,
    minHeight: 16,
    terrainAt: (x, y) => (x >= 11 && y === 8 ? 'forest' : 'grass'),
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 6)
      placeFixture(right, _rules, 'keep', 0, 6)
      placeFixture(left, _rules, 'archery', 7, 6)
      placeFixture(right, _rules, 'archery', 7, 6)
    },
  },
  {
    id: 'siege',
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    gap: 4,
    minHeight: 14,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 4)
      placeFixture(right, _rules, 'keep', 0, 4)
      placeFixture(right, _rules, 'farm', 9, 4)
      placeFixture(left, _rules, 'catapultWorks', 6, 4)
    },
  },
  {
    id: 'congestion-heavy',
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    gap: 2,
    minHeight: 14,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 4)
      placeFixture(right, _rules, 'keep', 0, 4)
      placeFixture(left, _rules, 'barracks', 5, 4)
      placeFixture(left, _rules, 'archery', 5, 7)
      placeFixture(right, _rules, 'barracks', 5, 4)
      placeFixture(right, _rules, 'archery', 5, 7)
    },
  },
]

function measure(field: ProceduralBattle, duration: number) {
  const ticks = Math.round(duration / field.rules.tick)
  const headlessStarted = performance.now()
  resolvePreparedSiege(field)
  const headlessMs = performance.now() - headlessStarted
  const replayStarted = performance.now()
  resolvePreparedSiege(field, { replay: true })
  const replayMs = performance.now() - replayStarted
  const { observation } = observePreparedSiege(field, { duration, audit: true })
  const attacks = observation.meter.ranged?.shots ?? 0
  return {
    ticks,
    headlessMs,
    perTickMs: headlessMs / ticks,
    targetingMs: observation.meter.targetingMs,
    targetingCalls: observation.meter.targetingCalls,
    losMs: observation.meter.ranged?.losMs ?? 0,
    losCalls: observation.meter.ranged?.losCalls ?? 0,
    rangedShots: attacks,
    replayMs,
  }
}

it.skipIf(import.meta.env.MODE !== 'bench')(
  'reports attack-range resolver timings across representative scenarios',
  { timeout: 300_000 },
  () => {
    const rows: unknown[] = []
    for (const scenario of SCENARIOS) {
      const field = buildScenario(scenario)
      const current = measure(field, 25)
      const baselineField = buildScenario({
        ...scenario,
        combatRules: 'procedural-combat:v1',
        id: `${scenario.id}-v1`,
      })
      const baseline = measure(baselineField, 25)
      rows.push({
        scenario: scenario.id,
        ...current,
        baselineHeadlessMs: baseline.headlessMs,
        baselinePerTickMs: baseline.perTickMs,
        baselineLosCalls: baseline.losCalls,
      })
    }
    const report = { bench: 'unit-attack-ranges', rows }
    writeFileSync('/opt/cursor/artifacts/unit-attack-bench.json', `${JSON.stringify(report, null, 2)}\n`)
    console.log(JSON.stringify(report))
    expect(rows.length).toBe(SCENARIOS.length)
  },
)