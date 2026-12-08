import { balance, GRID } from '../balance'
import type { LaneGeometry } from './rules'
import type { Cell } from './types'

/**
 * Shipped lane size, fixed from the table at import.
 * Simulation and the current run's UI take a `LaneGeometry` instead.
 * These constants stay so the shipped 68×30 lane still has a name.
 */
export const NEUTRAL = balance.fight.neutralTiles

/** player city | neutral | enemy city, for the shipped grid. */
export const LANE_W = GRID + NEUTRAL + GRID
export const LANE_H = GRID

export const ENEMY_CITY_ORIGIN = GRID + NEUTRAL

export function mirrorCityX(localX: number, geometry: LaneGeometry): number {
  return geometry.enemyCityOrigin + (geometry.grid - 1 - localX)
}

export function worldCells(side: 0 | 1, cells: readonly Cell[], geometry: LaneGeometry): Cell[] {
  if (side === 0) return cells.map((cell) => ({ ...cell }))
  return cells.map((cell) => ({ x: mirrorCityX(cell.x, geometry), y: cell.y }))
}

export function worldBuilding(
  side: 0 | 1,
  building: { x: number; y: number; w: number; h: number; cells: readonly Cell[] },
  geometry: LaneGeometry,
): {
  x: number
  y: number
  w: number
  h: number
  cells: Cell[]
} {
  const cells = worldCells(side, building.cells, geometry)
  if (side === 0) {
    return { x: building.x, y: building.y, w: building.w, h: building.h, cells }
  }
  let minX = Infinity
  let maxX = -Infinity
  for (const cell of cells) {
    minX = Math.min(minX, cell.x)
    maxX = Math.max(maxX, cell.x)
  }
  return { x: minX, y: building.y, w: maxX - minX + 1, h: building.h, cells }
}

/** Mirror facing across the vertical axis (east ↔ west). */
export function mirrorFacing(facing: 0 | 1 | 2 | 3): 0 | 1 | 2 | 3 {
  if (facing === 0) return 2
  if (facing === 2) return 0
  return facing
}
