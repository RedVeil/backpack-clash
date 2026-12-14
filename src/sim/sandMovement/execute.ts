import { cellKey, cellsEqual } from './cells'
import type {
  SandCell,
  SandExecutionState,
  SandMovementIntention,
  SandResolvedMove,
  SandUnitId,
} from './types'

/**
 * Apply a resolved batch.
 * The batch is one transaction: every move is checked against the current footprints and budgets,
 * and against the occupancy that remains after every accepted departure, before any state changes.
 * A stale or inconsistent batch leaves the state untouched.
 */
export function executeSandMovements(
  state: SandExecutionState,
  accepted: readonly SandResolvedMove[],
): readonly SandResolvedMove[] {
  const moving: SandResolvedMove[] = []
  const seen = new Set<SandUnitId>()
  for (const move of accepted) {
    if (seen.has(move.id)) return []
    seen.add(move.id)
    if (cellsEqual(move.fromCells, move.toCells)) continue
    moving.push(move)
  }
  if (moving.length === 0) return []

  const byId = new Map(state.intentions.map((intention) => [intention.id, intention]))
  for (const move of moving) {
    if (!byId.has(move.id)) return []
    const current = state.occupiedByUnit.get(move.id)
    if (!current || !cellsEqual(current, move.fromCells)) return []
    const budget = state.budgets.get(move.id)
    if (budget === undefined || move.movementCost > budget) return []
  }

  const occ = new Map<string, SandUnitId>()
  for (const [id, cells] of state.occupiedByUnit) {
    for (const cell of cells) {
      const key = cellKey(cell)
      const prev = occ.get(key)
      if (prev !== undefined && prev !== id) return []
      occ.set(key, id)
    }
  }

  for (const move of moving) {
    const keep = new Set(move.toCells.map(cellKey))
    for (const cell of move.fromCells) {
      const key = cellKey(cell)
      if (keep.has(key)) continue
      if (occ.get(key) !== move.id) return []
      occ.delete(key)
    }
  }
  for (const move of moving) {
    const keep = new Set(move.fromCells.map(cellKey))
    for (const cell of move.toCells) {
      const key = cellKey(cell)
      if (keep.has(key)) continue
      if (occ.has(key)) return []
      occ.set(key, move.id)
    }
  }

  for (const move of moving) {
    const budget = state.budgets.get(move.id)!
    state.budgets.set(move.id, budget - move.movementCost)
    state.anchors.set(move.id, footprintAnchor(move.toCells))
    state.occupiedByUnit.set(move.id, move.toCells.map((cell) => ({ x: cell.x, y: cell.y })))
  }
  return moving
}

function footprintAnchor(cells: readonly SandCell[]): SandCell {
  let best = cells[0]!
  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i]!
    if (cell.x < best.x || (cell.x === best.x && cell.y < best.y)) best = cell
  }
  return { x: best.x, y: best.y }
}

/** Build execution state from intentions before resolution. */
export function createExecutionState(
  intentions: readonly SandMovementIntention[],
): SandExecutionState {
  const budgets = new Map<SandUnitId, number>()
  const anchors = new Map<SandUnitId, SandCell>()
  const occupiedByUnit = new Map<SandUnitId, SandCell[]>()
  for (const intention of intentions) {
    budgets.set(intention.id, intention.movementBudget)
    anchors.set(intention.id, { x: intention.anchor.x, y: intention.anchor.y })
    occupiedByUnit.set(intention.id, intention.occupiedCells.map((cell) => ({ x: cell.x, y: cell.y })))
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
