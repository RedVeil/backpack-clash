import {
  boundingRect,
  buildOccupancyIndex,
  coordKey,
  firstEnclosedHole,
  firstLineGap,
  isCoordinate,
  isOrthogonallyConnected,
  normalizeShape,
  ownedTiles,
  parcelTiles,
  ROTATIONS,
  rotateShape,
  tileCount,
} from './geometry'
import type { OccupancyIndex } from './geometry'
import type {
  Parcel,
  ParcelTile,
  Placement,
  Territory,
  TerritoryCheck,
  TerritoryLimits,
  TerritoryRejection,
  TerritoryRejectionCode,
  TerritoryResult,
} from './types'
import { TERRAIN_KINDS } from './types'

function reject(code: TerritoryRejectionCode, message: string, at?: { x: number; y: number }): TerritoryRejection {
  return at ? { ok: false, code, message, at } : { ok: false, code, message }
}

export function validateLimits(limits: TerritoryLimits): TerritoryCheck {
  const good = (n: unknown) => isCoordinate(n) && (n as number) >= 1
  if (!limits || !good(limits.maxWidth) || !good(limits.maxHeight)) {
    return reject('invalid-limits', 'maxWidth and maxHeight must be positive integers.')
  }
  return { ok: true }
}

/** Checks the data of one parcel only: types, terrain, duplicates. Not its place in a territory. */
export function validateParcel(parcel: Parcel): TerritoryCheck {
  if (!parcel || typeof parcel.id !== 'string' || parcel.id === '') {
    return reject('invalid-parcel', 'A parcel needs a non-empty string id.')
  }
  if (parcel.status !== 'new' && parcel.status !== 'committed') {
    return reject('invalid-parcel', `Parcel ${parcel.id}: status must be "new" or "committed".`)
  }
  if (!isCoordinate(parcel.x) || !isCoordinate(parcel.y)) {
    return reject('invalid-coordinate', `Parcel ${parcel.id}: position must be integers.`)
  }
  if (!ROTATIONS.includes(parcel.rot)) {
    return reject('invalid-rotation', `Parcel ${parcel.id}: rot must be 0, 1, 2 or 3.`)
  }
  if (!Array.isArray(parcel.tiles) || parcel.tiles.length === 0) {
    return reject('empty-parcel', `Parcel ${parcel.id}: a parcel needs at least one tile.`)
  }
  const seen = new Set<string>()
  for (const t of parcel.tiles) {
    if (!t || !isCoordinate(t.x) || !isCoordinate(t.y)) {
      return reject('invalid-coordinate', `Parcel ${parcel.id}: tile coordinates must be integers.`)
    }
    if (!TERRAIN_KINDS.includes(t.terrain)) {
      return reject('invalid-terrain', `Parcel ${parcel.id}: unknown terrain "${String(t.terrain)}".`, { x: t.x, y: t.y })
    }
    const key = coordKey(t.x, t.y)
    if (seen.has(key)) return reject('duplicate-tile', `Parcel ${parcel.id}: tile ${key} appears twice.`, { x: t.x, y: t.y })
    seen.add(key)
  }
  return { ok: true }
}

/** The parcel with its shape normalized and ordered. Validate it first. */
export function normalizeParcel(parcel: Parcel): Parcel {
  return { ...parcel, tiles: normalizeShape(parcel.tiles) }
}

/**
 * Validates the whole territory, not one parcel. Order, first failure wins:
 * limits, starting size, each parcel, duplicate ids, overlap, connectivity,
 * enclosed holes, row and column gaps, then maximum width and height.
 */
export function validateTerritory(territory: Territory, limits: TerritoryLimits): TerritoryCheck {
  const limitIssue = validateLimits(limits)
  if (!limitIssue.ok) return limitIssue
  if (!territory || !Array.isArray(territory.parcels)) {
    return reject('invalid-parcel', 'A territory needs a parcels array.')
  }
  const ids = new Set<string>()
  for (const parcel of territory.parcels) {
    const issue = validateParcel(parcel)
    if (!issue.ok) return issue
    if (ids.has(parcel.id)) return reject('duplicate-parcel-id', `Parcel id ${parcel.id} is used twice.`)
    ids.add(parcel.id)
  }
  if (
    !isCoordinate(territory.startingTileCount) ||
    territory.startingTileCount < 0 ||
    territory.startingTileCount > tileCount(territory)
  ) {
    return reject('invalid-starting-size', 'startingTileCount must be an integer from 0 to the current tile count.')
  }

  const tiles = ownedTiles(territory)
  for (let i = 1; i < tiles.length; i++) {
    if (tiles[i].x === tiles[i - 1].x && tiles[i].y === tiles[i - 1].y) {
      return reject('overlap', `Parcels ${tiles[i - 1].parcelId} and ${tiles[i].parcelId} share a tile.`, {
        x: tiles[i].x,
        y: tiles[i].y,
      })
    }
  }
  if (!isOrthogonallyConnected(tiles)) {
    return reject('disconnected', 'Owned land must be one orthogonally connected region.')
  }
  const hole = firstEnclosedHole(tiles)
  if (hole) return reject('enclosed-hole', 'An unowned tile is enclosed by owned land.', hole)
  const gap = firstLineGap(tiles)
  if (gap) {
    return gap.axis === 'row'
      ? reject('row-gap', `Row ${gap.at.y} is not one uninterrupted run of owned tiles.`, gap.at)
      : reject('column-gap', `Column ${gap.at.x} is not one uninterrupted run of owned tiles.`, gap.at)
  }
  const rect = boundingRect(tiles)
  if (rect && rect.w > limits.maxWidth) return reject('max-width', `Territory is ${rect.w} wide; the limit is ${limits.maxWidth}.`)
  if (rect && rect.h > limits.maxHeight) return reject('max-height', `Territory is ${rect.h} tall; the limit is ${limits.maxHeight}.`)
  return { ok: true }
}

/**
 * Adds a parcel as `new` and validates the resulting territory. A rejection
 * leaves the input untouched; a success returns a new territory.
 */
export function attachParcel(territory: Territory, candidate: Parcel, limits: TerritoryLimits): TerritoryResult {
  const own = validateParcel(candidate)
  if (!own.ok) return own
  const next: Territory = {
    ...territory,
    parcels: [...territory.parcels, normalizeParcel({ ...candidate, status: 'new' })],
  }
  const issue = validateTerritory(next, limits)
  return issue.ok ? { ok: true, territory: next } : issue
}

/** Moves and turns a `new` parcel, then validates the whole territory. */
export function repositionParcel(
  territory: Territory,
  parcelId: string,
  placement: Placement,
  limits: TerritoryLimits,
): TerritoryResult {
  const parcel = territory.parcels.find((p) => p.id === parcelId)
  if (!parcel) return reject('unknown-parcel', `No parcel has id ${parcelId}.`)
  if (parcel.status === 'committed') {
    return reject('committed-parcel', `Parcel ${parcelId} is committed and cannot be repositioned.`)
  }
  const moved: Parcel = { ...parcel, x: placement.x, y: placement.y, rot: placement.rot }
  const own = validateParcel(moved)
  if (!own.ok) return own
  const next: Territory = {
    ...territory,
    parcels: territory.parcels.map((p) => (p.id === parcelId ? moved : p)),
  }
  const issue = validateTerritory(next, limits)
  return issue.ok ? { ok: true, territory: next } : issue
}

/** Marks every `new` parcel committed. Called when the city is committed. */
export function commitParcels(territory: Territory): Territory {
  return { ...territory, parcels: territory.parcels.map((p) => (p.status === 'new' ? { ...p, status: 'committed' } : p)) }
}

/**
 * Every placement that `attachParcel` would accept for this shape, ordered by
 * rotation, then y, then x. Rotations that produce the same tiles at the same
 * position are listed once, under the lowest rotation. An invalid shape or
 * limits give an empty list; call `attachParcel` for the reason.
 */
export function enumeratePlacements(
  territory: Territory,
  shape: readonly ParcelTile[],
  limits: TerritoryLimits,
): Placement[] {
  const probe: Parcel = { id: '\u0000candidate', tiles: shape, x: 0, y: 0, rot: 0, status: 'new' }
  if (!validateParcel(probe).ok || !validateLimits(limits).ok) return []
  if (territory.parcels.some((p) => p.id === probe.id)) return []

  const index = buildOccupancyIndex(territory)
  const owned = ownedTiles(territory)
  const rect = boundingRect(owned)
  const results: Placement[] = []
  const seen = new Set<string>()

  for (const rot of ROTATIONS) {
    const turned = rotateShape(shape, rot)
    const size = boundingRect(turned) as { w: number; h: number }
    const xs = rect ? range(rect.x - size.w, rect.x + rect.w) : [0]
    const ys = rect ? range(rect.y - size.h, rect.y + rect.h) : [0]
    for (const y of ys) {
      for (const x of xs) {
        if (rect && !touches(index, turned, x, y)) continue
        const placed = { ...probe, x, y, rot }
        const attached = attachParcel(territory, placed, limits)
        if (!attached.ok) continue
        const key = parcelTiles(placed)
          .map((t) => `${t.x},${t.y},${t.terrain}`)
          .join(';')
        if (seen.has(key)) continue
        seen.add(key)
        results.push({ x, y, rot })
      }
    }
  }
  return results
}

/** Cheap prefilter: the shape shares an edge with owned land and does not sit on it. */
function touches(index: OccupancyIndex, turned: readonly ParcelTile[], x: number, y: number): boolean {
  let edge = false
  for (const t of turned) {
    const tx = t.x + x
    const ty = t.y + y
    if (index.owns(tx, ty)) return false
    if (index.owns(tx + 1, ty) || index.owns(tx - 1, ty) || index.owns(tx, ty + 1) || index.owns(tx, ty - 1)) edge = true
  }
  return edge
}

function range(from: number, to: number): number[] {
  const out: number[] = []
  for (let n = from; n <= to; n++) out.push(n)
  return out
}
