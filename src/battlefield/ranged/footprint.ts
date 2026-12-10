import type { Coord } from '../../territory'
import type { BattlefieldSide } from '../geometry'
import { rangedCellCenter } from './traversal'

/** Order spatial ties by row and then by increasing city-local column. */
export function compareRangedPosition(side: BattlefieldSide, a: Readonly<Coord>, b: Readonly<Coord>): number {
  return a.y - b.y || (side === 0 ? a.x - b.x : b.x - a.x)
}

/**
 * Exact sums of doubled cell centres. Comparing offsets in this scale avoids
 * different rounding of a fractional centroid in reflected world positions.
 */
export function rangedCentroid(cells: readonly Readonly<Coord>[]) {
  let x = 0, y = 0
  for (const cell of cells) {
    x += 2 * cell.x + 1
    y += 2 * cell.y + 1
  }
  return { x, y, scale: 2 * cells.length }
}

export function rangedCentroidDistanceSquared(centroid: ReturnType<typeof rangedCentroid>, point: Readonly<Coord>): number {
  const dx = point.x * centroid.scale - centroid.x
  const dy = point.y * centroid.scale - centroid.y
  return dx * dx + dy * dy
}

/** Occupied candidates for a projected footprint, nearest its centroid first. */
export function rangedFootprintEndpoints(cells: readonly Readonly<Coord>[], side: BattlefieldSide) {
  const centroid = rangedCentroid(cells)
  const candidates = cells.map(cell => ({ ...rangedCellCenter(cell), cell }))
  return candidates.sort((a, b) =>
    rangedCentroidDistanceSquared(centroid, a) - rangedCentroidDistanceSquared(centroid, b) ||
    compareRangedPosition(side, a, b))
}
