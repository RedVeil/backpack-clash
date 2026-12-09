import { isEcoKind, isHeadquartersKind, isTowerKind, isWallKind } from '../../sim/catalog'
import { raidLootFor } from '../../sim/economy'
import type { SimRules } from '../../sim/rules'
import type { City } from '../../sim/types'
import type { TerrainKind, Territory } from '../../territory'
import {
  assembleBattlefield, BATTLEFIELD_LIMITS, localToWorldCell,
  type Battlefield, type BattlefieldSide, type NeutralTerrainAssignment,
} from '..'
import type { MovementBuilding } from '.'

export function rectangle(width: number, height: number, terrain: TerrainKind = 'grass'): Territory {
  const tiles = Array.from({ length: width * height }, (_, i) => ({
    x: i % width, y: Math.floor(i / width), terrain,
  }))
  return {
    startingTileCount: tiles.length,
    parcels: [{ id: 'start', tiles, x: -9, y: -7, rot: 0, status: 'committed' }],
  }
}

export function assemble(player: Territory, enemy: Territory, neutralTiles: number, minHeight: number): Battlefield {
  const result = assembleBattlefield(player, enemy, { neutralTiles, minHeight, ...BATTLEFIELD_LIMITS })
  if (!result.ok) throw new Error(result.message)
  return result.battlefield
}

export function withTerrain(map: Battlefield, assignments: Iterable<NeutralTerrainAssignment>): Battlefield {
  const result = map.withNeutralTerrain(assignments)
  if (!result.ok) throw new Error(result.message)
  return result.battlefield
}

export function legacyBuildings(map: Battlefield, cities: readonly [City, City], rules: SimRules): MovementBuilding[] {
  return cities.flatMap((city, i) => {
    const side = i as BattlefieldSide
    return city.buildings.map(({ kind, cells }) => ({
      side, kind, alive: true,
      lootTarget: !isHeadquartersKind(kind) && !isTowerKind(rules, kind) && !isWallKind(kind) &&
        (isEcoKind(rules, kind) || raidLootFor(kind, rules) > 0),
      cells: cells.map((cell) => map.indexOf(localToWorldCell(map.cities[side], cell))!),
    }))
  })
}
