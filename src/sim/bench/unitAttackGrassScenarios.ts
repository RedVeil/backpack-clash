import { applyCompactUnitAttackRanges, UNIT_ATTACK_RANGES_COMBAT_RULES } from '../../config'
import { fixtureCity, grassConfig, placeFixture, prepared } from './terrainScenarios'
import { prepareRules, type SimRules } from '../rules'
import type { TerrainKind } from '../../territory'
import type { ProceduralBattle } from '../battlePreparation'

export function versionedGrassConfig(gap: number, minHeight: number) {
  const base = grassConfig(gap, minHeight)
  const territory = base.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected procedural battle settings.')
  const withRanges = applyCompactUnitAttackRanges({
    ...base,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES },
    },
  })
  return {
    ...withRanges,
    units: { ...withRanges.units },
    buildings: { ...withRanges.buildings },
  }
}

export type GrassCombatScenario = Readonly<{
  id: string
  gap: number
  minHeight: number
  duration: number
  terrainAt?: (x: number, y: number) => TerrainKind
  setup: (rules: SimRules, left: ReturnType<typeof fixtureCity>, right: ReturnType<typeof fixtureCity>) => void
  minRangedShots?: number
  minLosCalls?: number
}>

export const GRASS_COMBAT_SCENARIOS: GrassCombatScenario[] = [
  {
    id: 'grass-ranged-heavy',
    gap: 4,
    minHeight: 16,
    duration: 30,
    minRangedShots: 1,
    minLosCalls: 1,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 6)
      placeFixture(right, _rules, 'keep', 0, 6)
      placeFixture(left, _rules, 'archery', 7, 6)
      placeFixture(right, _rules, 'archery', 7, 6)
    },
  },
  {
    id: 'grass-forest-heavy',
    gap: 3,
    minHeight: 16,
    duration: 35,
    minRangedShots: 1,
    minLosCalls: 10,
    terrainAt: (x, y) => (x >= 11 && y === 8 ? 'forest' : 'grass'),
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 6)
      placeFixture(right, _rules, 'keep', 0, 6)
      placeFixture(left, _rules, 'archery', 7, 6)
      placeFixture(right, _rules, 'archery', 7, 6)
    },
  },
  {
    id: 'grass-siege',
    gap: 4,
    minHeight: 14,
    duration: 40,
    minRangedShots: 1,
    setup(_rules, left, right) {
      placeFixture(left, _rules, 'keep', 0, 4)
      placeFixture(right, _rules, 'keep', 0, 4)
      placeFixture(right, _rules, 'farm', 9, 4)
      placeFixture(left, _rules, 'catapultWorks', 6, 4)
    },
  },
  {
    id: 'grass-congestion-heavy',
    gap: 2,
    minHeight: 14,
    duration: 40,
    minRangedShots: 1,
    minLosCalls: 50,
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

export function buildGrassCombatScenario(definition: GrassCombatScenario): ProceduralBattle {
  const config = versionedGrassConfig(definition.gap, definition.minHeight)
  config.buildings.archery = { ...config.buildings.archery!, interval: 0.5 }
  config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.5 }
  config.buildings.catapultWorks = { ...config.buildings.catapultWorks!, interval: 0.8 }
  const rules = prepareRules(config)
  const left = fixtureCity(12, definition.minHeight, definition.terrainAt)
  const right = fixtureCity(13, definition.minHeight, definition.terrainAt)
  definition.setup(rules, left, right)
  return prepared(left, right, rules)
}