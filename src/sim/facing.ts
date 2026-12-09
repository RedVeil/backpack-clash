import { FACE_DELTA, type BuildingKind, type Facing } from '../balance'
import { isMilitaryKind } from './catalog'
import type { Cell, City, PlacedBuilding } from './types'
import { outputLandIssue } from './landCheck'
import { buildingAt, footprint, inBoundsCells } from './placement'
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
  const probe = outputCell({ cells: building.cells, facing })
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
