import type { SandCell } from './types'

export function cellKey(cell: SandCell): string {
  return `${cell.x},${cell.y}`
}

export function cellSet(cells: readonly SandCell[]): Set<string> {
  return new Set(cells.map(cellKey))
}

export function cellsEqual(a: readonly SandCell[], b: readonly SandCell[]): boolean {
  if (a.length !== b.length) return false
  const setB = cellSet(b)
  for (const cell of a) {
    if (!setB.has(cellKey(cell))) return false
  }
  return true
}

export function inBounds(field: { width: number; height: number }, cell: SandCell): boolean {
  return cell.x >= 0 && cell.y >= 0 && cell.x < field.width && cell.y < field.height
}

/** Deterministic evaluation anchor for multi-cell footprints. */
export function evaluationAnchor(
  occupied: readonly SandCell[],
  tick: number,
): SandCell {
  let maxX = -Infinity
  for (const cell of occupied) {
    if (cell.x > maxX) maxX = cell.x
  }
  const column = occupied.filter((cell) => cell.x === maxX)
  if (tick % 2 === 0) {
    let best = column[0]!
    for (const cell of column) {
      if (cell.y < best.y) best = cell
    }
    return best
  }
  let best = column[0]!
  for (const cell of column) {
    if (cell.y > best.y) best = cell
  }
  return best
}

export function compareEvaluationOrder(
  a: { occupiedCells: readonly SandCell[] },
  b: { occupiedCells: readonly SandCell[] },
  tick: number,
): number {
  const anchorA = evaluationAnchor(a.occupiedCells, tick)
  const anchorB = evaluationAnchor(b.occupiedCells, tick)
  if (anchorA.x !== anchorB.x) return anchorB.x - anchorA.x
  if (tick % 2 === 0) return anchorA.y - anchorB.y
  return anchorB.y - anchorA.y
}

export function shiftFootprint(
  occupied: readonly SandCell[],
  delta: SandCell,
): SandCell[] {
  return occupied.map((cell) => ({ x: cell.x + delta.x, y: cell.y + delta.y }))
}

export const CARDINAL_DELTAS: readonly SandCell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
]

export function buildCardinalCandidates(
  occupied: readonly SandCell[],
  cost: number,
  directions: readonly SandCell[] = CARDINAL_DELTAS,
): { readonly moves: { destinationCells: SandCell[]; movementCost: number }[]; readonly stay: SandCell[] } {
  const moves = directions.map((delta) => ({
    destinationCells: shiftFootprint(occupied, delta),
    movementCost: cost,
  }))
  return { moves, stay: [...occupied] }
}