import type { BuildingKind } from '../../balance'
import { PROVISIONAL_PROCEDURAL_BATTLEFIELD, smallStartDevelopmentConfig } from '../../config'
import type { TerrainKind } from '../../territory'
import { prepareBattle, type BattleCity, type PreparedBattle } from '../battlePreparation'
import { makeBuilding } from '../placement'
import { createRng, formatSeed } from '../rng'
import { prepareRules, type SimRules } from '../rules'
import type { City, PlacedBuilding } from '../types'

export type ProceduralBattle = Extract<PreparedBattle, { mode: 'procedural' }>

export function terrainConfig() {
  const config = smallStartDevelopmentConfig()
  if (config.territory?.mode !== 'procedural') throw new Error('Expected procedural rules')
  return {
    ...config,
    units: { ...config.units },
    buildings: { ...config.buildings },
    territory: {
      ...config.territory,
      limits: { maxWidth: 64, maxHeight: 64 },
      battlefield: { ...structuredClone(PROVISIONAL_PROCEDURAL_BATTLEFIELD) },
    },
  }
}

export function grassConfig(separation: number, minHeight: number) {
  const config = terrainConfig()
  const battlefield = config.territory.battlefield
  battlefield.separation = { min: separation, max: separation }
  battlefield.minHeight = minHeight
  const { terrain } = battlefield.neutral
  const absent = { weight: 0, minFraction: 0, maxFraction: 0 }
  battlefield.neutral = { ...battlefield.neutral, terrain: { ...terrain, forest: absent, rock: absent, water: absent } }
  return config
}

export function fixtureCity(
  width: number, height: number,
  terrainAt: (x: number, y: number) => TerrainKind = () => 'grass',
  origin = { x: 0, y: 0 },
): City {
  const tiles = Array.from({ length: width * height }, (_, i) => ({
    x: i % width, y: Math.floor(i / width), terrain: terrainAt(i % width, Math.floor(i / width)),
  }))
  return {
    gold: 200, buildings: [], nextId: 1,
    territory: {
      startingTileCount: tiles.length,
      parcels: [{ id: 'start', ...origin, rot: 0, status: 'committed', tiles }],
    },
  }
}

export function placeFixture(
  city: City, rules: SimRules, kind: BuildingKind, x: number, y: number,
  flags: Partial<Pick<PlacedBuilding, 'facing' | 'scarred'>> = {},
  rot: PlacedBuilding['rot'] = 0,
) {
  const id = `${kind}-${city.nextId++}`
  city.buildings.push(makeBuilding(kind, id, x, y, rot, flags, rules))
  return id
}

export function prepared(player: BattleCity, enemy: BattleCity, rules: SimRules, seed = formatSeed(815)): ProceduralBattle {
  const result = prepareBattle(player, enemy, rules, seed)
  if (!result.ok) throw new Error(`${seed} ${result.code}: ${result.message}`)
  if (result.context.mode !== 'procedural') throw new Error('Expected a prepared procedural battle')
  return result.context
}

/** Ranged-role production and tower fire on a short, terrain-heavy prepared field. */
export function rangedStressBattle(seed: string, cover: 'forest' | 'rock'): ProceduralBattle {
  const rng = createRng(seed)
  const config = grassConfig(4 + Math.floor(rng.nextFloat() * 4), 18)
  const { neutral } = config.territory.battlefield
  config.territory.battlefield.neutral = {
    ...neutral,
    terrain: {
      ...neutral.terrain,
      [cover]: { weight: cover === 'forest' ? 75 : 55, minFraction: cover === 'forest' ? 0.35 : 0.2, maxFraction: 0.6 },
    },
  }
  config.fight = { ...config.fight, towerNeutralReach: 9 }
  config.buildings.archery = { ...config.buildings.archery, interval: 1, spawnCount: 2 }
  config.buildings.crossbowmen = { ...config.buildings.crossbowmen, interval: 1, spawnCount: 2 }
  config.buildings.longbowmen = { ...config.buildings.longbowmen, interval: 1, spawnCount: 2 }
  config.buildings.academy = {
    ...config.buildings.academy, shape: 'cells', hp: 12,
    cells: Array.from({ length: 7 }, (_, y) => y === 6
      ? Array.from({ length: 9 }, (_, x) => ({ x, y }))
      : [{ x: 0, y }, { x: 8, y }]).flat(),
  }
  config.buildings.wall = { ...config.buildings.wall, hp: 10 }
  const rules = prepareRules(config)
  const city = (width: number, stream: ReturnType<typeof createRng>, shift: number, gold: number) => {
    const result = fixtureCity(width, 18, (x, y) =>
      x === width - 2 && y % 5 !== 1 && (y + shift) % 5 !== 3 && stream.nextFloat() < 0.75 ? cover : 'grass')
    result.gold = gold
    placeFixture(result, rules, 'keep', 1, 7)
    placeFixture(result, rules, 'academy', 8, 6)
    for (const [index, kind] of (['archery', 'crossbowmen', 'longbowmen'] as const).entries()) {
      placeFixture(result, rules, kind, width - 5, 2 + 5 * index)
    }
    for (const y of [0, 5, 10, 15]) {
      placeFixture(result, rules, 'tower', width - 4, y)
      placeFixture(result, rules, 'wall', width - 1, y + 1)
    }
    return result
  }
  return prepared(city(24, rng.derive('left'), 0, 160), city(22, rng.derive('right'), 2, 55), rules, seed)
}
