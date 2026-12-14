import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import type { TerrainKind, Territory } from '../../territory'
import { assemble, rectangle, withTerrain } from '../movement/testFixtures'
import type { Battlefield, NeutralTerrainAssignment } from '../assembly'
import type { NavigationBuilding } from './types'
import { generateNavigationMasks } from './generate'

export const NAVIGATION_DEV_TERRAIN_TABLE = PROVISIONAL_TERRAIN_TABLE

function paintedRectangle(
  width: number,
  height: number,
  paint: (x: number, y: number) => TerrainKind,
): Territory {
  const tiles = Array.from({ length: width * height }, (_, index) => {
    const x = index % width
    const y = Math.floor(index / width)
    return { x, y, terrain: paint(x, y) }
  })
  return {
    startingTileCount: tiles.length,
    parcels: [{ id: 'start', tiles, x: -9, y: -7, rot: 0, status: 'committed' }],
  }
}

export function assemblePainted(
  playerWidth: number,
  height: number,
  enemyWidth: number,
  neutralTiles: number,
  paint: (worldX: number, y: number, width: number) => TerrainKind,
): Battlefield {
  const width = playerWidth + neutralTiles + enemyWidth
  const player = paintedRectangle(playerWidth, height, (x, y) => paint(x, y, width))
  const enemy = paintedRectangle(enemyWidth, height, (x, y) => paint(x + playerWidth + neutralTiles, y, width))
  const base = assemble(player, enemy, neutralTiles, height)
  const assignments: NeutralTerrainAssignment[] = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = base.cellAt({ x, y })
      if (!cell || (cell.region !== 'central-neutral' && cell.region !== 'extra-neutral')) continue
      const terrain = paint(x, y, width)
      if (terrain === 'rock' || terrain === 'water' || terrain === 'forest') {
        assignments.push({ index: base.indexOf({ x, y })!, terrain })
      }
    }
  }
  return assignments.length ? assignNeutral(base, assignments) : base
}

function assignNeutral(map: Battlefield, assignments: Iterable<NeutralTerrainAssignment>): Battlefield {
  return withTerrain(map, assignments)
}

export type NavigationFixtureId =
  | 'empty'
  | 'rock-bypass'
  | 'water-barrier'
  | 'enclosed-pocket'
  | 'main-with-spur'
  | 'wide-dead-end'
  | 'narrow-choke'
  | 'multi-spur'
  | 'backward-alcove'
  | 'asymmetric'
  | 'obstacle-heavy'
  | 'full-map'

export type NavigationFixture = Readonly<{
  battlefield: Battlefield
  buildings: NavigationBuilding[]
  label: string
  spawnIndices?: readonly number[]
}>

export function navigationFixture(id: NavigationFixtureId): NavigationFixture {
  switch (id) {
    case 'empty':
      return { battlefield: assemble(rectangle(12, 8), rectangle(10, 8), 4, 8), buildings: [], label: 'Empty grass battlefield' }
    case 'rock-bypass': {
      const battlefield = assemblePainted(14, 9, 12, 4, (x, y) => (x === 7 && y >= 2 && y <= 6 ? 'rock' : 'grass'))
      return { battlefield, buildings: [], label: 'Rock wall with lateral bypass' }
    }
    case 'water-barrier': {
      const battlefield = assemblePainted(14, 9, 12, 4, (x, y) => (x === 8 && y === 4 ? 'water' : 'grass'))
      return { battlefield, buildings: [], label: 'Water barrier' }
    }
    case 'enclosed-pocket': {
      const battlefield = assemblePainted(16, 10, 12, 4, (x, y) => {
        if (x >= 6 && x <= 9 && y >= 3 && y <= 6 && (x === 6 || x === 9 || y === 3 || y === 6)) return 'rock'
        return 'grass'
      })
      return { battlefield, buildings: [], label: 'Enclosed grass pocket' }
    }
    case 'main-with-spur': {
      const battlefield = assemblePainted(20, 9, 14, 4, (x, y) => {
        if (x === 9 && y >= 1 && y <= 3) return 'grass'
        if ((x === 8 || x === 10) && y >= 1 && y <= 4) return 'rock'
        return 'grass'
      })
      return { battlefield, buildings: [], label: 'North spur on an east–west highway' }
    }
    case 'wide-dead-end': {
      const battlefield = assemblePainted(18, 10, 12, 4, (x, y) => {
        if ((x === 8 || x === 9) && y >= 1 && y <= 6) return 'rock'
        return 'grass'
      })
      return { battlefield, buildings: [], label: 'Wide rock cul-de-sac off the highway' }
    }
    case 'narrow-choke': {
      const battlefield = assemblePainted(18, 7, 12, 4, (x, y) => {
        if (y === 3 && x !== 9) return 'rock'
        return 'grass'
      })
      return { battlefield, buildings: [], label: 'Single-row chokepoint corridor' }
    }
    case 'multi-spur': {
      const battlefield = assemblePainted(22, 11, 14, 4, (x, y) => {
        if ((x === 7 || x === 9) && y >= 1 && y <= 4) return 'rock'
        if ((x === 13 || x === 15) && y >= 6 && y <= 9) return 'rock'
        if (x === 8 && y <= 4) return 'grass'
        if (x === 14 && y >= 6) return 'grass'
        return 'grass'
      })
      return { battlefield, buildings: [], label: 'Multiple dead-end branches' }
    }
    case 'backward-alcove': {
      const battlefield = assemblePainted(16, 6, 12, 4, (x, y) => {
        if (y === 0 && x >= 10) return 'grass'
        if (y === 1 && x >= 10) return 'rock'
        return 'grass'
      })
      const alcove = battlefield.indexOf({ x: 12, y: 0 })!
      return {
        battlefield,
        buildings: [],
        label: 'Top alcove requiring backward steps to join the highway',
        spawnIndices: [alcove],
      }
    }
    case 'asymmetric': {
      const battlefield = assemblePainted(14, 11, 12, 4, (x, y) => {
        if (x === 6 && y <= 4) return 'rock'
        if (x === 8 && y >= 6) return 'water'
        return 'grass'
      })
      return { battlefield, buildings: [], label: 'Asymmetric north/south blockers' }
    }
    case 'obstacle-heavy': {
      const battlefield = assemblePainted(21, 21, 21, 12, (x, y) => {
        if ((x + y) % 5 === 0 && x % 7 !== 0) return 'rock'
        if (x % 11 === 0 && y % 6 === 0) return 'water'
        return 'grass'
      })
      return { battlefield, buildings: [], label: '54×21 obstacle stress pattern' }
    }
    case 'full-map':
      return {
        battlefield: assemble(rectangle(21, 21), rectangle(21, 21), 12, 21),
        buildings: [],
        label: '54×21 revised-grid envelope (grass)',
      }
  }
}

export function generatedNavigationFixture(id: NavigationFixtureId) {
  const fixture = navigationFixture(id)
  const masks = generateNavigationMasks(
    fixture.battlefield,
    NAVIGATION_DEV_TERRAIN_TABLE,
    fixture.buildings,
    1,
    fixture.spawnIndices ?? [],
  )
  return { ...fixture, masks }
}

export const NAVIGATION_FIXTURE_IDS: readonly NavigationFixtureId[] = [
  'empty',
  'rock-bypass',
  'water-barrier',
  'enclosed-pocket',
  'main-with-spur',
  'wide-dead-end',
  'narrow-choke',
  'multi-spur',
  'backward-alcove',
  'asymmetric',
  'obstacle-heavy',
  'full-map',
]

export function neutralWall(map: Battlefield, x: number, terrain: 'grass' | 'forest' | 'rock' | 'water'): Battlefield {
  const assignments: NeutralTerrainAssignment[] = []
  for (let y = 0; y < map.height; y++) {
    const index = map.indexOf({ x, y })
    if (index === undefined) continue
    const cell = map.cellAt({ x, y })!
    if (cell.region === 'central-neutral' || cell.region === 'extra-neutral') assignments.push({ index, terrain })
  }
  return assignNeutral(map, assignments)
}