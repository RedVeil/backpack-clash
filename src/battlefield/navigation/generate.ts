import { blocksMovement, type TerrainTable } from '../../terrain'
import type { Battlefield } from '../assembly'
import type { BattlefieldSide } from '../geometry'
import {
  collectEdgeSeeds, createGridNeighborhood, floodOpen, type GridNeighborhood,
} from './grid'
import {
  NO_OPENING_DISTANCE, type NavigationBuilding, type NavigationDiagnostics,
  type NavigationMaskLayers, type SideNavigationLayer, type SideNavigationDiagnostics,
} from './types'

function buildPhysicalOpen(battlefield: Battlefield, table: TerrainTable, size: number): Uint8Array {
  const open = new Uint8Array(size)
  for (let index = 0; index < size; index++) {
    const terrain = battlefield.terrainAtIndex(index)
    if (terrain !== undefined && !blocksMovement(table, terrain)) open[index] = 1
  }
  return open
}

/** Forward+lateral reachability toward this side's forward edge; no backward steps. */
export function forwardAdvanceReachable(
  grid: GridNeighborhood,
  traversable: Uint8Array,
  side: BattlefieldSide,
): Uint8Array {
  const { width } = grid
  const reachable = new Uint8Array(grid.size)
  const queue = new Int32Array(grid.size)
  let length = 0
  const forwardEdge = side === 0 ? width - 1 : 0
  const forwardDelta = side === 0 ? 1 : -1
  for (let row = 0; row < grid.height; row++) {
    const index = row * width + forwardEdge
    if (traversable[index]) {
      reachable[index] = 1
      queue[length++] = index
    }
  }
  for (let head = 0; head < length; head++) {
    const index = queue[head]
    const col = index % width
    const row = Math.floor(index / width)
    const lateral = [row > 0 ? index - width : -1, row + 1 < grid.height ? index + width : -1]
    const backCol = col - forwardDelta
    const fromForward = backCol >= 0 && backCol < width ? index - forwardDelta : -1
    for (const neighbor of [...lateral, fromForward]) {
      if (neighbor < 0 || !traversable[neighbor] || reachable[neighbor]) continue
      reachable[neighbor] = 1
      queue[length++] = neighbor
    }
  }
  return reachable
}

function buildGeneralMask(
  grid: GridNeighborhood,
  physicalOpen: Uint8Array,
): { navigable: Uint8Array; strategicExclusion: Uint8Array; enclosed: Uint8Array; enclosedCount: number } {
  const enclosed = new Uint8Array(grid.size)
  const borderSeeds = [
    ...collectEdgeSeeds(grid, physicalOpen, 'west'),
    ...collectEdgeSeeds(grid, physicalOpen, 'east'),
    ...collectEdgeSeeds(grid, physicalOpen, 'north'),
    ...collectEdgeSeeds(grid, physicalOpen, 'south'),
  ]
  const exterior = new Uint8Array(grid.size)
  floodOpen(grid, physicalOpen, borderSeeds, exterior)
  let enclosedCount = 0
  const terrainExterior = new Uint8Array(grid.size)
  for (let index = 0; index < grid.size; index++) {
    if (physicalOpen[index] && !exterior[index]) {
      enclosed[index] = 1
      enclosedCount++
    } else if (physicalOpen[index]) {
      terrainExterior[index] = 1
    }
  }

  const playerAdvance = forwardAdvanceReachable(grid, terrainExterior, 0)
  const enemyAdvance = forwardAdvanceReachable(grid, terrainExterior, 1)

  const navigable = new Uint8Array(grid.size)
  const strategicExclusion = new Uint8Array(grid.size)
  for (let index = 0; index < grid.size; index++) {
    if (!physicalOpen[index]) continue
    if (enclosed[index]) {
      strategicExclusion[index] = 1
      continue
    }
    if (playerAdvance[index] || enemyAdvance[index]) navigable[index] = 1
    else strategicExclusion[index] = 1
  }

  return { navigable, strategicExclusion, enclosed, enclosedCount }
}

function paintFriendlyBuildings(
  friendlyBlock: Uint8Array,
  buildings: readonly NavigationBuilding[],
  side: BattlefieldSide,
  size: number,
): void {
  friendlyBlock.fill(0)
  for (const building of buildings) {
    if (building.alive === false || building.side !== side) continue
    for (const index of building.cells) {
      if (!Number.isInteger(index) || index < 0 || index >= size) {
        throw new RangeError(`Invalid building footprint index ${index}.`)
      }
      friendlyBlock[index] = 1
    }
  }
}

function computeOpeningDistances(
  grid: GridNeighborhood,
  sideNavigable: Uint8Array,
  advance: Uint8Array,
  side: BattlefieldSide,
): Pick<SideNavigationLayer, 'openingDistanceUp' | 'openingDistanceDown'> {
  const { width, height } = grid
  const up = new Int16Array(grid.size).fill(NO_OPENING_DISTANCE)
  const down = new Int16Array(grid.size).fill(NO_OPENING_DISTANCE)
  const forwardDelta = side === 0 ? 1 : -1
  const isOpening = (index: number): boolean => {
    if (!advance[index]) return false
    const col = index % width
    const forwardCol = col + forwardDelta
    if (forwardCol < 0 || forwardCol >= width) return true
    const forwardIndex = Math.floor(index / width) * width + forwardCol
    return Boolean(advance[forwardIndex])
  }

  for (let col = 0; col < width; col++) {
    for (let row = 0; row < height; row++) {
      const index = row * width + col
      if (!sideNavigable[index]) continue
      let seen = NO_OPENING_DISTANCE
      for (let probe = row - 1, distance = 1; probe >= 0; probe--, distance++) {
        const target = probe * width + col
        if (!sideNavigable[target]) break
        if (isOpening(target)) { seen = distance; break }
      }
      up[index] = seen
      seen = NO_OPENING_DISTANCE
      for (let probe = row + 1, distance = 1; probe < height; probe++, distance++) {
        const target = probe * width + col
        if (!sideNavigable[target]) break
        if (isOpening(target)) { seen = distance; break }
      }
      down[index] = seen
    }
  }
  return { openingDistanceUp: up, openingDistanceDown: down }
}

function buildSideLayer(
  grid: GridNeighborhood,
  generalNavigable: Uint8Array,
  friendlyBlock: Uint8Array,
  side: BattlefieldSide,
  spawnIndices: readonly number[],
): { layer: SideNavigationLayer; diagnostics: SideNavigationDiagnostics } {
  const { width, height } = grid
  const navigable = new Uint8Array(grid.size)
  const friendlyBuildingBlocked = new Uint8Array(grid.size)
  for (let index = 0; index < grid.size; index++) {
    if (generalNavigable[index] && friendlyBlock[index]) {
      friendlyBuildingBlocked[index] = 1
    } else if (generalNavigable[index]) {
      navigable[index] = 1
    }
  }
  const advancePermitted = forwardAdvanceReachable(grid, navigable, side)
  const directionalExclusion = new Uint8Array(grid.size)
  for (let index = 0; index < grid.size; index++) {
    directionalExclusion[index] = Number(navigable[index] && !advancePermitted[index])
  }
  const openings = computeOpeningDistances(grid, navigable, advancePermitted, side)

  const startEdge = side === 0 ? 0 : width - 1
  const forwardEdge = side === 0 ? width - 1 : 0
  let startEdgeNavigable = 0
  let forwardFrontierReachable = 0
  let directionalExclusionCount = 0
  let friendlyBuildingBlockedCount = 0
  let spawnExcludedCount = 0
  for (let row = 0; row < height; row++) {
    const start = row * width + startEdge
    const frontier = row * width + forwardEdge
    if (navigable[start]) startEdgeNavigable++
    if (navigable[frontier] && advancePermitted[frontier]) forwardFrontierReachable++
  }
  for (let index = 0; index < grid.size; index++) {
    if (directionalExclusion[index]) directionalExclusionCount++
    if (friendlyBuildingBlocked[index]) friendlyBuildingBlockedCount++
  }
  for (const index of spawnIndices) {
    if (!advancePermitted[index]) spawnExcludedCount++
  }

  let forwardRouteExists = false
  for (let row = 0; row < height; row++) {
    const start = row * width + startEdge
    if (navigable[start] && advancePermitted[start]) { forwardRouteExists = true; break }
  }

  return {
    layer: {
      navigable,
      friendlyBuildingBlocked,
      directionalExclusion,
      advancePermitted,
      openingDistanceUp: openings.openingDistanceUp,
      openingDistanceDown: openings.openingDistanceDown,
    },
    diagnostics: {
      forwardRouteExists,
      startEdgeNavigable,
      forwardFrontierReachable,
      directionalExclusionCount,
      friendlyBuildingBlockedCount,
      spawnExcludedCount,
    },
  }
}

export function generateNavigationMasks(
  battlefield: Battlefield,
  table: TerrainTable,
  buildings: readonly NavigationBuilding[],
  revision = 0,
  spawnIndices: readonly number[] = [],
): NavigationMaskLayers {
  const { width, height } = battlefield
  const grid = createGridNeighborhood(width, height)
  const size = grid.size
  const physicalOpen = buildPhysicalOpen(battlefield, table, size)
  const physicalBlocked = new Uint8Array(size)
  for (let index = 0; index < size; index++) physicalBlocked[index] = Number(!physicalOpen[index])

  const general = buildGeneralMask(grid, physicalOpen)
  const friendly: [Uint8Array, Uint8Array] = [new Uint8Array(size), new Uint8Array(size)]
  paintFriendlyBuildings(friendly[0], buildings, 0, size)
  paintFriendlyBuildings(friendly[1], buildings, 1, size)

  const sides = [0, 1].map((side) =>
    buildSideLayer(
      grid,
      general.navigable,
      friendly[side as BattlefieldSide],
      side as BattlefieldSide,
      spawnIndices,
    ),
  ) as [{ layer: SideNavigationLayer; diagnostics: SideNavigationDiagnostics }, {
    layer: SideNavigationLayer
    diagnostics: SideNavigationDiagnostics
  }]

  let generalStrategicExclusionCount = 0
  for (let index = 0; index < size; index++) {
    if (general.strategicExclusion[index]) generalStrategicExclusionCount++
  }

  const diagnostics: NavigationDiagnostics = {
    bySide: [sides[0].diagnostics, sides[1].diagnostics],
    generalStrategicExclusionCount,
    enclosedPocketCount: general.enclosedCount,
  }

  return {
    revision,
    width,
    height,
    physicalBlocked,
    enclosed: general.enclosed,
    generalStrategicExclusion: general.strategicExclusion,
    generalNavigable: general.navigable,
    sides: [sides[0].layer, sides[1].layer],
    diagnostics,
  }
}