import { buildOccupancyIndex, isCoordinate, rotateShape, translateShape } from '../territory'
import type { Coord, OccupancyIndex, Parcel, Territory } from '../territory'
import type { TerrainTable } from './types'

export type ClearingRejectionCode = 'invalid-coordinate' | 'not-owned' | 'not-clearable' | 'invalid-table'

export type ClearingResult =
  | {
      ok: true
      /** New territory. Only the cleared parcel's tile list is new; everything else is shared. */
      territory: Territory
      /** Gold the caller must charge. */
      cost: number
      parcelId: string
      at: Coord
    }
  | { ok: false; code: ClearingRejectionCode; message: string; at?: Coord }

/** Index of the parcel's authoritative local tile that appears at city (x, y) after rotation and placement. */
function localTileIndex(parcel: Parcel, x: number, y: number): number {
  const tagged = parcel.tiles.map((t, i) => ({ x: t.x, y: t.y, i }))
  const placed = translateShape(rotateShape(tagged, parcel.rot), parcel.x, parcel.y)
  const hit = placed.find((t) => t.x === x && t.y === y)
  return hit ? hit.i : -1
}

/**
 * Clear one owned, clearable tile (forest by default) at city coordinates.
 * The terrain change is written into the parcel's own tile data, so parcel id,
 * position, rotation, status and every other tile are untouched. A rejection
 * carries no territory: the caller keeps the one it passed in, unmodified.
 * Charging gold and phase checks belong to the future command.
 */
export function clearTerrain(
  territory: Territory,
  x: number,
  y: number,
  table: TerrainTable,
  index: OccupancyIndex = buildOccupancyIndex(territory),
): ClearingResult {
  if (!isCoordinate(x) || !isCoordinate(y))
    return { ok: false, code: 'invalid-coordinate', message: 'coordinate must be an integer within range' }
  const at = { x, y }
  const tile = index.tileAt(x, y)
  if (!tile) return { ok: false, code: 'not-owned', message: `tile ${x},${y} is not owned`, at }
  const rule = table[tile.terrain].clearing
  if (!rule.clearable)
    return { ok: false, code: 'not-clearable', message: `tile ${x},${y} is ${tile.terrain}, which cannot be cleared`, at }
  if (!Number.isFinite(rule.cost) || rule.cost < 0)
    return { ok: false, code: 'invalid-table', message: `clearing cost for ${tile.terrain} is invalid`, at }

  const parcelIdx = territory.parcels.findIndex((p) => p.id === tile.parcelId)
  const parcel = territory.parcels[parcelIdx]
  const local = parcel ? localTileIndex(parcel, x, y) : -1
  if (local < 0) return { ok: false, code: 'not-owned', message: `tile ${x},${y} does not match its parcel`, at }

  const tiles = parcel.tiles.map((t, i) => (i === local ? { ...t, terrain: rule.becomes } : t))
  const parcels = territory.parcels.map((p, i) => (i === parcelIdx ? { ...p, tiles } : p))
  return { ok: true, territory: { ...territory, parcels }, cost: rule.cost, parcelId: parcel.id, at }
}
