import { mapIndex, mapTileAt, replaceMapCode } from '../territory/fullMap'
import { TERRAIN_KINDS, isCoordinate, rotateShape, translateShape } from '../territory'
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
 * Find the parcel and local tile at city (x, y) from the parcels themselves.
 * `hint` (a parcel id from a possibly stale index) is only tried first; a hint
 * that does not cover the coordinate is ignored, never trusted.
 */
function locate(territory: Territory, x: number, y: number, hint: string | undefined): { parcelIdx: number; local: number } | null {
  const order = territory.parcels.map((_, i) => i)
  const hinted = hint === undefined ? -1 : territory.parcels.findIndex((p) => p.id === hint)
  if (hinted > 0) order.unshift(...order.splice(hinted, 1))
  for (const parcelIdx of order) {
    const local = localTileIndex(territory.parcels[parcelIdx], x, y)
    if (local >= 0) return { parcelIdx, local }
  }
  return null
}

/**
 * Clear one owned, clearable tile (forest by default) at city coordinates.
 * Eligibility, replacement terrain and cost come from the tile stored in the
 * territory's parcel, never from `index`, which may only speed up lookup and
 * may be stale. The terrain change is written into the parcel's own tile
 * data, so parcel id, position, rotation, status and every other tile are
 * untouched. A rejection carries no territory: the caller keeps the one it
 * passed in, unmodified. Charging gold and phase checks belong to the future
 * command.
 */
export function clearTerrain(
  territory: Territory,
  x: number,
  y: number,
  table: TerrainTable,
  index?: OccupancyIndex,
): ClearingResult {
  if (!isCoordinate(x) || !isCoordinate(y))
    return { ok: false, code: 'invalid-coordinate', message: 'coordinate must be an integer within range' }
  const at = { x, y }
  const map = territory.map
  const mapTile = map && mapTileAt(map, at)
  const found = map ? null : locate(territory, x, y, index?.tileAt(x, y)?.parcelId)
  if (!found && mapTile?.state !== 'owned') return { ok: false, code: 'not-owned', message: `tile ${x},${y} is not owned`, at }

  const parcel = found && territory.parcels[found.parcelIdx]
  const terrain = parcel && found ? parcel.tiles[found.local].terrain : mapTile!.terrain
  const rule = table[terrain].clearing
  if (!rule.clearable)
    return { ok: false, code: 'not-clearable', message: `tile ${x},${y} is ${terrain}, which cannot be cleared`, at }
  if (!Number.isFinite(rule.cost) || rule.cost < 0)
    return { ok: false, code: 'invalid-table', message: `clearing cost for ${terrain} is invalid`, at }

  if (map) {
    const i = mapIndex(map.width + map.neutralWidth, map.height, at)!
    const next = Object.freeze({ ...map, terrain: replaceMapCode(map.terrain, i, String(TERRAIN_KINDS.indexOf(rule.becomes))) })
    return { ok: true, territory: { ...territory, map: next }, cost: rule.cost, parcelId: '', at }
  }
  if (!parcel || !found) throw new Error('Owned terrain has no parcel.')
  const tiles = parcel.tiles.map((t, i) => (i === found.local ? { ...t, terrain: rule.becomes } : t))
  const parcels = territory.parcels.map((p, i) => (i === found.parcelIdx ? { ...p, tiles } : p))
  return { ok: true, territory: { ...territory, parcels }, cost: rule.cost, parcelId: parcel.id, at }
}
