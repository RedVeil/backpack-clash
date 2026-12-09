import { TERRAIN_KINDS, isCoordinate } from '../territory'
import type { Coord, OccupancyIndex, TerrainKind } from '../territory'
import { footprintProfile, mineralEligibility, mineralRequirementProblem } from './footprint'
import type { MineralRequirement } from './footprint'
import { PROVISIONAL_TERRAIN_TABLE } from './table'
import type { TerrainTable } from './types'

/**
 * What one proposed building asks of the land. Eligibility is stated here as
 * data; terrain code never looks at building ids.
 */
export type ConstructionRequirements = {
  /**
   * Terrain the footprint may cover. Replaces the table's `allowed` set (it
   * can narrow it, or add `requires-clearing` terrain such as forest). Terrain
   * the table marks `blocked` stays blocked.
   */
  allowedTerrain?: readonly TerrainKind[]
  /** The footprint must contain this much mineral. Mineral tiles then count as supported. */
  minerals?: MineralRequirement
}

export type ConstructionIssueCode =
  | 'invalid-footprint'
  | 'invalid-requirements'
  | 'not-owned'
  | 'terrain-blocked'
  | 'insufficient-mineral'

/** `blocked`: never buildable. `requires-clearing`: clear it first. `not-allowed`: this building excludes it. */
export type TerrainBlockReason = 'blocked' | 'requires-clearing' | 'not-allowed'

export type ConstructionCheck =
  | { ok: true }
  | {
      ok: false
      code: ConstructionIssueCode
      message: string
      /** First offending cell in footprint order, when a single cell caused it. */
      at?: Coord
      terrain?: TerrainKind
      reason?: TerrainBlockReason
      mineral?: { tiles: number; proportion: number }
    }

function reject(
  code: ConstructionIssueCode,
  message: string,
  extra: Partial<Extract<ConstructionCheck, { ok: false }>> = {},
): ConstructionCheck {
  return { ok: false, code, message, ...extra }
}

function blockReason(
  table: TerrainTable,
  kind: TerrainKind,
  allowed: ReadonlySet<TerrainKind> | null,
  extraAllowed: TerrainKind | null,
): TerrainBlockReason | null {
  const rule = table[kind].construction
  if (rule === 'blocked') return 'blocked'
  if (kind === extraAllowed) return null
  if (allowed) return allowed.has(kind) ? null : 'not-allowed'
  return rule === 'allowed' ? null : 'requires-clearing'
}

/**
 * Whether every cell of `cells` (city coordinates) can take the construction.
 * Cells are checked in the given order and the first failure is reported with
 * its coordinate, so a row-major footprint reports its top-left offender.
 * Pure; uses only `index` lookups.
 */
export function checkConstruction(
  index: OccupancyIndex,
  cells: readonly Coord[],
  table: TerrainTable = PROVISIONAL_TERRAIN_TABLE,
  requirements: ConstructionRequirements = {},
): ConstructionCheck {
  if (cells.length === 0) return reject('invalid-footprint', 'footprint has no cells')

  let allowed: Set<TerrainKind> | null = null
  if (requirements.allowedTerrain !== undefined) {
    if (!Array.isArray(requirements.allowedTerrain) || requirements.allowedTerrain.some((k) => !TERRAIN_KINDS.includes(k)))
      return reject('invalid-requirements', 'allowedTerrain must list terrain kinds')
    allowed = new Set(requirements.allowedTerrain)
  }
  if (requirements.minerals !== undefined) {
    const problem = mineralRequirementProblem(requirements.minerals)
    if (problem) return reject('invalid-requirements', problem)
  }
  const extra: TerrainKind | null = requirements.minerals ? 'mineral' : null

  const seen = new Set<string>()
  for (const c of cells) {
    if (!isCoordinate(c?.x) || !isCoordinate(c?.y)) return reject('invalid-footprint', 'footprint cell is not a valid coordinate')
    const key = `${c.x},${c.y}`
    if (seen.has(key)) return reject('invalid-footprint', `footprint repeats cell ${key}`, { at: { x: c.x, y: c.y } })
    seen.add(key)
  }

  for (const c of cells) {
    const tile = index.tileAt(c.x, c.y)
    if (!tile) return reject('not-owned', `tile ${c.x},${c.y} is not owned`, { at: { x: c.x, y: c.y } })
    const reason = blockReason(table, tile.terrain, allowed, extra)
    if (reason) {
      return reject('terrain-blocked', `tile ${c.x},${c.y} is ${tile.terrain} (${reason})`, {
        at: { x: c.x, y: c.y },
        terrain: tile.terrain,
        reason,
      })
    }
  }

  if (requirements.minerals) {
    const result = mineralEligibility(footprintProfile(index, cells), requirements.minerals)
    if (!result.eligible)
      return reject('insufficient-mineral', 'footprint has too little mineral', {
        mineral: { tiles: result.tiles, proportion: result.proportion },
      })
  }
  return { ok: true }
}

/**
 * The basic interface in TERRITORY.md: the code of the first problem, or
 * `null` when the footprint can be built on.
 */
export function constructionIssue(
  index: OccupancyIndex,
  cells: readonly Coord[],
  table: TerrainTable = PROVISIONAL_TERRAIN_TABLE,
  requirements: ConstructionRequirements = {},
): ConstructionIssueCode | null {
  const check = checkConstruction(index, cells, table, requirements)
  return check.ok ? null : check.code
}
