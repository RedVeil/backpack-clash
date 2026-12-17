import type { SandWorld } from './geometry'
import { sandObjectiveEligible } from './targets'
import type { LaneObjectiveIndex, SandCombatBuilding, SandCombatUnit } from './types'

/**
 * Half-width of the deployment lane around a unit's row for strategic objective scans.
 * Provisional.
 */
export const SAND_LANE_HALF_WIDTH = 2

export function laneRowBounds(unitRow: number): { readonly minRow: number; readonly maxRow: number } {
  return {
    minRow: unitRow - SAND_LANE_HALF_WIDTH,
    maxRow: unitRow + SAND_LANE_HALF_WIDTH,
  }
}

function cellInLane(y: number, minRow: number, maxRow: number): boolean {
  return y >= minRow && y <= maxRow
}

function cellAhead(side: 0 | 1, unitX: number, cellX: number): boolean {
  return side === 0 ? cellX > unitX : cellX < unitX
}

/** Pre-movement snapshot of enemy footprints for lane scans. Does not filter by role. */
export function buildLaneObjectiveIndex(world: SandWorld): LaneObjectiveIndex {
  const units: { unitId: number; x: number; y: number }[] = []
  for (const unit of world.units) {
    if (unit.hp <= 0) continue
    const cell = world.cells.get(unit.id) ?? unit.cell
    units.push({ unitId: unit.id, x: cell.x, y: cell.y })
  }
  const buildingCells: { buildingId: string; x: number; y: number }[] = []
  for (const building of world.buildings) {
    if (!building.alive) continue
    for (const cell of building.cells) {
      buildingCells.push({ buildingId: building.id, x: cell.x, y: cell.y })
    }
  }
  return { units, buildingCells }
}

function unitById(world: SandWorld, id: number): SandCombatUnit | undefined {
  return world.byId.get(id)
}

function buildingById(world: SandWorld, id: string): SandCombatBuilding | undefined {
  return world.buildings.find((building) => building.id === id)
}

/**
 * True when an eligible enemy objective occupies the lane ahead of the unit.
 * Strategic guidance only; does not assign aggro or extend acquisition range.
 */
export function laneObjectiveAhead(
  world: SandWorld,
  unit: SandCombatUnit,
  index: LaneObjectiveIndex,
): boolean {
  const from = world.cells.get(unit.id) ?? unit.cell
  const { minRow, maxRow } = laneRowBounds(from.y)
  const enemy = (1 - unit.side) as 0 | 1

  for (const row of index.units) {
    const other = unitById(world, row.unitId)
    if (!other || other.side !== enemy || other.hp <= 0) continue
    if (!cellInLane(row.y, minRow, maxRow) || !cellAhead(unit.side, from.x, row.x)) continue
    if (sandObjectiveEligible(world, unit, { kind: 'unit', unit: other })) return true
  }

  const seenBuildings = new Set<string>()
  for (const cell of index.buildingCells) {
    if (!cellInLane(cell.y, minRow, maxRow) || !cellAhead(unit.side, from.x, cell.x)) continue
    if (seenBuildings.has(cell.buildingId)) continue
    const building = buildingById(world, cell.buildingId)
    if (!building || !building.alive || building.side !== enemy) continue
    seenBuildings.add(cell.buildingId)
    if (sandObjectiveEligible(world, unit, { kind: 'building', building })) return true
  }
  return false
}