import { FACE_DELTA, type BuildingKind, type Facing } from '../balance'
import { footprintBounds, placedOutput, quadrant } from '../geometry/footprint'
import { isMilitaryKind } from './catalog'
import type { Cell, City, PlacedBuilding } from './types'
import { outputLandIssue } from './landCheck'
import { buildingAt, footprint, footprintFor, inBoundsCells } from './placement'
import type { SimRules } from './rules'

/** Pick the outward cell in `facing` from the building's front-most edge. */
export function outputCell(building: { cells: readonly Cell[]; facing: Facing }): Cell | null {
  const { dx, dy } = FACE_DELTA[building.facing]
  const candidates: Cell[] = []
  const owned = new Set(building.cells.map((cell) => `${cell.x},${cell.y}`))
  for (const cell of building.cells) {
    const nx = cell.x + dx
    const ny = cell.y + dy
    if (owned.has(`${nx},${ny}`)) continue
    candidates.push({ x: nx, y: ny })
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.y - b.y || a.x - b.x)
  return candidates[Math.floor(candidates.length / 2)]!
}

/**
 * The authored output of a building: the tile units appear on and the direction they leave in,
 * from the kind's footprint turned to the building's rotation. Null for a kind that authors
 * none, which keeps the calculated `outputCell` rule, and when no rules are given.
 */
export function authoredOutput(
  building: { kind: string; rot: 0 | 1 | 2 | 3; cells: readonly Cell[] },
  rules?: SimRules,
): { cell: Cell; facing: Facing } | null {
  if (!rules || !rules.config.buildings[building.kind]) return null
  const footprintOfKind = footprintFor(building.kind, rules)
  if (!footprintOfKind.output) return null
  const origin = footprintBounds(building.cells)
  const placed = placedOutput(footprintOfKind, building.rot, origin.x, origin.y)
  return placed ? { cell: placed.cell, facing: quadrant(placed.facing) as Facing } : null
}

/** True when this kind authors its output, so its facing follows its rotation and cannot be set. */
export function hasAuthoredOutput(kind: string, rules: SimRules): boolean {
  return rules.config.buildings[kind] !== undefined && footprintFor(kind, rules).output !== null
}

/**
 * The tile a military building spawns units on. An authored output wins. Otherwise it is
 * the calculated midpoint in front of the building's `facing`.
 */
export function buildingOutput(
  building: { kind: string; rot: 0 | 1 | 2 | 3; cells: readonly Cell[]; facing: Facing },
  rules?: SimRules,
): Cell | null {
  return resolvedOutput(building, rules)?.cell ?? null
}

/** Resolve both pose components in the city's coordinate system. */
export function resolvedOutput(
  building: { kind: string; rot: 0 | 1 | 2 | 3; cells: readonly Cell[]; facing: Facing },
  rules?: SimRules,
): { cell: Cell; facing: Facing } | null {
  const authored = authoredOutput(building, rules)
  if (authored) return authored
  const cell = outputCell(building)
  return cell ? { cell, facing: building.facing } : null
}

/**
 * Top-left origin for a filled rectangle whose `outputCell` is `spawn`.
 * Inverse of the midpoint rule in `outputCell`, so a footprint swap can
 * keep the same spawn tile.
 */
export function originKeepingSpawn(
  kind: BuildingKind,
  rot: 0 | 1 | 2 | 3,
  facing: Facing,
  spawn: Cell,
  rules?: SimRules,
): Cell {
  const { w, h } = footprint(kind, rot % 2 === 1, rules)
  const { dx, dy } = FACE_DELTA[facing]
  if (dx === 1) return { x: spawn.x - w, y: spawn.y - Math.floor(h / 2) }
  if (dx === -1) return { x: spawn.x + 1, y: spawn.y - Math.floor(h / 2) }
  if (dy === 1) return { x: spawn.x - Math.floor(w / 2), y: spawn.y - h }
  return { x: spawn.x - Math.floor(w / 2), y: spawn.y + 1 }
}

/** `unowned` and `impassable` occur only in procedural territory mode. */
export type FacingIssue = 'bounds' | 'occupied' | 'unowned' | 'impassable'

/**
 * Validate output tile for build UX. Legacy rules ask that it lies in the grid.
 * Procedural rules ask that it is owned and walkable (provisional). Both ask that
 * no building stands on it.
 */
export function facingIssue(
  city: City,
  building: PlacedBuilding,
  facing: Facing,
  rules?: SimRules,
): FacingIssue | null {
  const authored = authoredOutput(building, rules)
  const probe = authored ? authored.cell : outputCell({ cells: building.cells, facing })
  if (!probe) return 'bounds'
  if (rules?.territory.mode === 'procedural') {
    const land = outputLandIssue(city.territory, probe, rules)
    if (land) return land
  } else if (!inBoundsCells([probe], rules)) return 'bounds'
  if (buildingAt(city.buildings, probe.x, probe.y)) return 'occupied'
  return null
}

export type OutputIssue = {
  buildingId: string
  kind: BuildingKind
  issue: FacingIssue
}

/** First military building whose output tile is blocked or out of bounds. */
export function firstOutputIssue(city: City, rules: SimRules): OutputIssue | null {
  for (const building of city.buildings) {
    if (!isMilitaryKind(rules, building.kind)) continue
    const issue = facingIssue(city, building, building.facing, rules)
    if (issue) return { buildingId: building.id, kind: building.kind, issue }
  }
  return null
}

export function nextFacing(facing: Facing): Facing {
  return ((facing + 1) % 4) as Facing
}

export function facingLabel(facing: Facing): string {
  if (facing === 0) return 'east'
  if (facing === 1) return 'south'
  if (facing === 2) return 'west'
  return 'north'
}
