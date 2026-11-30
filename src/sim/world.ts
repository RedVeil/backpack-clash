import { balance, GRID } from '../balance'
import type { Cell } from './types'

export const NEUTRAL = balance.fight.neutralTiles

/** player city | neutral | enemy city */
export const LANE_W = GRID + NEUTRAL + GRID
export const LANE_H = GRID

export const ENEMY_CITY_ORIGIN = GRID + NEUTRAL

export function mirrorCityX(localX: number): number {
  return ENEMY_CITY_ORIGIN + (GRID - 1 - localX)
}

export function worldCells(side: 0 | 1, cells: readonly Cell[]): Cell[] {
  if (side === 0) return cells.map((cell) => ({ ...cell }))
  return cells.map((cell) => ({ x: mirrorCityX(cell.x), y: cell.y }))
}

export function worldBuilding(
  side: 0 | 1,
  building: { x: number; y: number; w: number; h: number; cells: readonly Cell[] },
): {
  x: number
  y: number
  w: number
  h: number
  cells: Cell[]
} {
  const cells = worldCells(side, building.cells)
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

/** Max world x player towers may engage (own city + reach into neutral). */
export function playerTowerMaxX(): number {
  return GRID + balance.fight.towerNeutralReach
}

/** Min world x enemy towers may engage. */
export function enemyTowerMinX(): number {
  return ENEMY_CITY_ORIGIN - balance.fight.towerNeutralReach
}

/** Mirror facing across the vertical axis (east ↔ west). */
export function mirrorFacing(facing: 0 | 1 | 2 | 3): 0 | 1 | 2 | 3 {
  if (facing === 0) return 2
  if (facing === 2) return 0
  return facing
}
