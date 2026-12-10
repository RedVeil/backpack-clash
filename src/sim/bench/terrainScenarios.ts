import type { BuildingKind } from '../../balance'
import { PROVISIONAL_PROCEDURAL_BATTLEFIELD, smallStartDevelopmentConfig } from '../../config'
import type { TerrainKind } from '../../territory'
import { prepareBattle, type PreparedBattle } from '../battlePreparation'
import { makeBuilding } from '../placement'
import { formatSeed } from '../rng'
import type { SimRules } from '../rules'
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

export function prepared(player: City, enemy: City, rules: SimRules, seed = formatSeed(815)): ProceduralBattle {
  const result = prepareBattle(player, enemy, rules, seed)
  if (!result.ok) throw new Error(`${seed} ${result.code}: ${result.message}`)
  if (result.context.mode !== 'procedural') throw new Error('Expected a prepared procedural battle')
  return result.context
}
