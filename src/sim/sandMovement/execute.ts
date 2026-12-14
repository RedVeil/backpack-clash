import { cellKey, cellsEqual } from './cells'
import type {
  SandExecutionState,
  SandMovementIntention,
  SandResolvedMove,
  SandUnitId,
} from './types'

/** Apply accepted moves to execution state (budgets, anchors, footprints). */
export function executeSandMovements(
  state: SandExecutionState,
  accepted: readonly SandResolvedMove[],
): readonly SandResolvedMove[] {
  const byId = new Map(state.intentions.map((i) => [i.id, i]))
  const executed: SandResolvedMove[] = []
  const acceptedIds = new Set<SandUnitId>()

  for (const move of accepted) {
    if (acceptedIds.has(move.id)) continue
    acceptedIds.add(move.id)
    if (cellsEqual(move.fromCells, move.toCells)) continue

    const intention = byId.get(move.id)
    if (!intention) continue
    const currentCells = state.occupiedByUnit.get(move.id)
    if (currentCells && cellsEqual(currentCells, move.toCells)) continue
    const budget = state.budgets.get(move.id) ?? intention.movementBudget
    if (move.movementCost > budget) continue

    state.budgets.set(move.id, budget - move.movementCost)
    const anchor = move.toCells.reduce(
      (best, c) => (c.x < best.x || (c.x === best.x && c.y < best.y) ? c : best),
      move.toCells[0]!,
    )
    state.anchors.set(move.id, anchor)
    state.occupiedByUnit.set(move.id, [...move.toCells])
    executed.push(move)
  }
  return executed
}

/** Build execution state from intentions before resolution. */
export function createExecutionState(
  intentions: readonly SandMovementIntention[],
): SandExecutionState {
  const budgets = new Map<SandUnitId, number>()
  const anchors = new Map<SandUnitId, { x: number; y: number }>()
  const occupiedByUnit = new Map<SandUnitId, { x: number; y: number }[]>()
  for (const intention of intentions) {
    budgets.set(intention.id, intention.movementBudget)
    anchors.set(intention.id, { ...intention.anchor })
    occupiedByUnit.set(intention.id, [...intention.occupiedCells])
  }
  return { intentions, budgets, anchors, occupiedByUnit }
}

export function occupancyFromState(state: SandExecutionState): Map<string, SandUnitId> {
  const occ = new Map<string, SandUnitId>()
  for (const [id, cells] of state.occupiedByUnit) {
    for (const cell of cells) occ.set(cellKey(cell), id)
  }
  return occ
}