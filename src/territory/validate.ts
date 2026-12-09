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
  ROTATIONS,
  rotateShape,
  tileCount,
} from './geometry'
import type { OccupancyIndex } from './geometry'
import type {
  Coord,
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
import { MAX_COORDINATE, MAX_TERRITORY_DIMENSION, TERRAIN_KINDS } from './types'

function reject(code: TerritoryRejectionCode, message: string, at?: { x: number; y: number }): TerritoryRejection {
  return at ? { ok: false, code, message, at } : { ok: false, code, message }
}

export function validateLimits(limits: TerritoryLimits): TerritoryCheck {
  const good = (n: unknown) =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= MAX_TERRITORY_DIMENSION
  if (!limits || !good(limits.maxWidth) || !good(limits.maxHeight)) {
    return reject(
      'invalid-limits',
      `maxWidth and maxHeight must be integers from 1 to ${MAX_TERRITORY_DIMENSION}.`,
    )
  }
  return { ok: true }
}

/**
 * Checks one parcel on its own, before any derived geometry is built: types,
 * terrain, duplicates, orthogonal connectivity of its own tiles and, when
 * `limits` is given, that its turned size fits the limits. The tile count is
 * capped first so a hostile list cannot force a large allocation.
 */
export function validateParcel(parcel: Parcel, limits?: TerritoryLimits): TerritoryCheck {
  if (!parcel || typeof parcel.id !== 'string' || parcel.id === '') {
    return reject('invalid-parcel', 'A parcel needs a non-empty string id.')
  }
  if (parcel.status !== 'new' && parcel.status !== 'committed') {
    return reject('invalid-parcel', `Parcel ${parcel.id}: status must be "new" or "committed".`)
  }
  if (!isCoordinate(parcel.x) || !isCoordinate(parcel.y)) {
    return reject('invalid-coordinate', `Parcel ${parcel.id}: position must be integers within ±${MAX_COORDINATE}.`)
  }
  if (!ROTATIONS.includes(parcel.rot)) {
    return reject('invalid-rotation', `Parcel ${parcel.id}: rot must be 0, 1, 2 or 3.`)
  }
  if (!Array.isArray(parcel.tiles) || parcel.tiles.length === 0) {
    return reject('empty-parcel', `Parcel ${parcel.id}: a parcel needs at least one tile.`)
  }
  const maxTiles = MAX_TERRITORY_DIMENSION ** 2
  if (parcel.tiles.length > maxTiles) {
    return reject('tile-limit', `Parcel ${parcel.id}: ${parcel.tiles.length} tiles exceed the limit of ${maxTiles}.`)
  }
  const seen = new Set<string>()
  for (const t of parcel.tiles) {
    if (!t || !isCoordinate(t.x) || !isCoordinate(t.y)) {
      return reject('invalid-coordinate', `Parcel ${parcel.id}: tile coordinates must be integers within ±${MAX_COORDINATE}.`)
    }
    if (!TERRAIN_KINDS.includes(t.terrain)) {
      return reject('invalid-terrain', `Parcel ${parcel.id}: unknown terrain "${String(t.terrain)}".`, { x: t.x, y: t.y })
    }
    const key = coordKey(t.x, t.y)
    if (seen.has(key)) return reject('duplicate-tile', `Parcel ${parcel.id}: tile ${key} appears twice.`, { x: t.x, y: t.y })
    seen.add(key)
  }
  const rect = boundingRect(parcel.tiles) as { w: number; h: number }
  const turned = parcel.rot % 2 === 1
  const w = turned ? rect.h : rect.w
  const h = turned ? rect.w : rect.h
  const limitCode = sizeIssue(w, h, limits, `Parcel ${parcel.id}`)
  if (limitCode) return limitCode
  if (!isOrthogonallyConnected(parcel.tiles)) {
    return reject('parcel-disconnected', `Parcel ${parcel.id}: its own tiles are not orthogonally connected.`)
  }
  return { ok: true }
}

function sizeIssue(w: number, h: number, limits: TerritoryLimits | undefined, what: string): TerritoryRejection | null {
  if (!limits) return null
  if (w > limits.maxWidth) return reject('max-width', `${what} is ${w} wide; the limit is ${limits.maxWidth}.`)
  if (h > limits.maxHeight) return reject('max-height', `${what} is ${h} tall; the limit is ${limits.maxHeight}.`)
  return null
}

/** The parcel with its shape normalized and ordered. Validate it first. */
export function normalizeParcel(parcel: Parcel): Parcel {
  return { ...parcel, tiles: normalizeShape(parcel.tiles) }
}

/**
 * Validates the whole territory, not one parcel. Order, first failure wins:
 * limits, each parcel (including its own connectivity and size), duplicate
 * ids and tile total, starting size, derived coordinates, overlap, territory
 * width and height, connectivity, enclosed holes, then row and column gaps.
 * Every size check precedes the flood fill.
 */
export function validateTerritory(territory: Territory, limits: TerritoryLimits): TerritoryCheck {
  const limitIssue = validateLimits(limits)
  if (!limitIssue.ok) return limitIssue
  if (!territory || !Array.isArray(territory.parcels)) {
    return reject('invalid-parcel', 'A territory needs a parcels array.')
  }
  const ids = new Set<string>()
  const cap = MAX_TERRITORY_DIMENSION ** 2
  let total = 0
  for (const parcel of territory.parcels) {
    const issue = validateParcel(parcel, limits)
    if (!issue.ok) return issue
    if (ids.has(parcel.id)) return reject('duplicate-parcel-id', `Parcel id ${parcel.id} is used twice.`)
    ids.add(parcel.id)
    total += parcel.tiles.length
    if (total > cap) return reject('tile-limit', `Territory has more than ${cap} tiles.`)
  }
  if (
    !isCoordinate(territory.startingTileCount) ||
    territory.startingTileCount < 0 ||
    territory.startingTileCount > tileCount(territory)
  ) {
    return reject('invalid-starting-size', 'startingTileCount must be an integer from 0 to the current tile count.')
  }

  const tiles = ownedTiles(territory)
  for (const t of tiles) {
    if (!isCoordinate(t.x) || !isCoordinate(t.y)) {
      return reject('invalid-coordinate', `Parcel ${t.parcelId}: a tile lands outside ±${MAX_COORDINATE} after rotation and translation.`)
    }
  }
  for (let i = 1; i < tiles.length; i++) {
    if (tiles[i].x === tiles[i - 1].x && tiles[i].y === tiles[i - 1].y) {
      return reject('overlap', `Parcels ${tiles[i - 1].parcelId} and ${tiles[i].parcelId} share a tile.`, {
        x: tiles[i].x,
        y: tiles[i].y,
      })
    }
  }
  const rect = boundingRect(tiles)
  if (rect) {
    const over = sizeIssue(rect.w, rect.h, limits, 'Territory')
    if (over) return over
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
  return { ok: true }
}

/**
 * Adds a parcel as `new` and validates the resulting territory. A rejection
 * leaves the input untouched; a success returns a new territory.
 */
export function attachParcel(territory: Territory, candidate: Parcel, limits: TerritoryLimits): TerritoryResult {
  const own = validateParcel(candidate, limits)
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
  const own = validateParcel(moved, limits)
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
  if (!validateLimits(limits).ok || !validateTerritory(territory, limits).ok) return []
  if (territory.parcels.some((p) => p.id === probe.id)) return []

  const index = buildOccupancyIndex(territory)
  const owned = ownedTiles(territory)
  const rect = boundingRect(owned)
  const results: Placement[] = []
  const seen = new Set<string>()
  const rows = runs(owned, 'y')
  const cols = runs(owned, 'x')

  for (const rot of ROTATIONS) {
    if (!validateParcel({ ...probe, rot }, limits).ok) continue
    const turned = rotateShape(shape, rot)
    const size = boundingRect(turned) as { w: number; h: number }
    // The combined rectangle must stay within the limits, which bounds both ranges.
    // Every derived tile must also stay within ±MAX_COORDINATE.
    const xs = rect
      ? range(
          Math.max(rect.x - size.w, rect.x + rect.w - limits.maxWidth, -MAX_COORDINATE),
          Math.min(rect.x + rect.w, rect.x + limits.maxWidth - size.w, MAX_COORDINATE - size.w + 1),
        )
      : [0]
    const ys = rect
      ? range(
          Math.max(rect.y - size.h, rect.y + rect.h - limits.maxHeight, -MAX_COORDINATE),
          Math.min(rect.y + rect.h, rect.y + limits.maxHeight - size.h, MAX_COORDINATE - size.h + 1),
        )
      : [0]
    for (const y of ys) {
      for (const x of xs) {
        const placed = { ...probe, x, y, rot }
        if (rect) {
          // The territory and the parcel are each valid and connected, so an edge
          // contact keeps the union connected. Only the lines the parcel touches
          // can lose convexity, and a convex union has no enclosed hole.
          if (!touches(index, turned, x, y)) continue
          if (!staysConvex(rows, cols, turned, x, y)) continue
        } else if (!attachParcel(territory, placed, limits).ok) continue
        const key = turned.map((t) => `${t.x + x},${t.y + y},${t.terrain}`).join(';')
        if (seen.has(key)) continue
        seen.add(key)
        results.push({ x, y, rot })
      }
    }
  }
  return results
}

type Run = { min: number; max: number; count: number }

/** Per row (axis `y`) or column (axis `x`): the extent and number of owned tiles. */
function runs(owned: readonly Coord[], axis: 'x' | 'y'): Map<number, Run> {
  const other = axis === 'y' ? 'x' : 'y'
  const out = new Map<number, Run>()
  for (const t of owned) {
    const r = out.get(t[axis])
    if (r) {
      r.min = Math.min(r.min, t[other])
      r.max = Math.max(r.max, t[other])
      r.count++
    } else out.set(t[axis], { min: t[other], max: t[other], count: 1 })
  }
  return out
}

/** True when every row and column the parcel touches is still one run after it is added. */
function staysConvex(
  rows: Map<number, Run>,
  cols: Map<number, Run>,
  turned: readonly ParcelTile[],
  x: number,
  y: number,
): boolean {
  const add = (lines: Map<number, Run>, axis: 'x' | 'y'): boolean => {
    const other = axis === 'y' ? 'x' : 'y'
    const mine = new Map<number, Run>()
    for (const t of turned) {
      const at = axis === 'y' ? t.y + y : t.x + x
      const v = other === 'x' ? t.x + x : t.y + y
      const r = mine.get(at)
      if (r) {
        r.min = Math.min(r.min, v)
        r.max = Math.max(r.max, v)
        r.count++
      } else mine.set(at, { min: v, max: v, count: 1 })
    }
    for (const [at, m] of mine) {
      const base = lines.get(at)
      const min = base ? Math.min(base.min, m.min) : m.min
      const max = base ? Math.max(base.max, m.max) : m.max
      if (max - min + 1 !== m.count + (base ? base.count : 0)) return false
    }
    return true
  }
  return add(rows, 'y') && add(cols, 'x')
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
