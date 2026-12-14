import { buildCardinalCandidates, shiftFootprint } from './cells'
import type { SandBattlefield, SandCell, SandMovementCandidate, SandMovementIntention } from './types'

export function openField(width: number, height: number, tick = 0, blocked: readonly SandCell[] = []): SandBattlefield {
  const blockedSet = new Set(blocked.map((c) => `${c.x},${c.y}`))
  return {
    width,
    height,
    tick,
    isNavigable: (cell) => !blockedSet.has(`${cell.x},${cell.y}`),
  }
}

export function unitAt(
  id: string,
  x: number,
  y: number,
  side: 0 | 1,
  budget = 1,
  moveDirs: readonly SandCell[] = [{ x: 1, y: 0 }],
): SandMovementIntention {
  const occupied = [{ x, y }]
  const { moves, stay } = buildCardinalCandidates(occupied, 1, moveDirs)
  const candidates: SandMovementCandidate[] = [
    ...moves.map((m) => ({ destinationCells: m.destinationCells, movementCost: m.movementCost })),
    { destinationCells: stay, movementCost: 0 },
  ]
  return {
    id,
    side,
    anchor: { x, y },
    occupiedCells: occupied,
    movementBudget: budget,
    candidates,
  }
}

export function footprintUnit(
  id: string,
  cells: readonly SandCell[],
  side: 0 | 1,
  budget = 1,
  delta: SandCell = { x: 1, y: 0 },
): SandMovementIntention {
  const dest = shiftFootprint(cells, delta)
  return {
    id,
    side,
    anchor: cells[0]!,
    occupiedCells: cells,
    movementBudget: budget,
    candidates: [
      { destinationCells: dest, movementCost: 1 },
      { destinationCells: [...cells], movementCost: 0 },
    ],
  }
}

export function chainUnits(xs: number[], y: number): SandMovementIntention[] {
  return xs.map((x, i) =>
    unitAt(
      `u${i}`,
      x,
      y,
      i % 2 as 0 | 1,
      1,
      [{ x: 1, y: 0 }, { x: -1, y: 0 }],
    ),
  )
}