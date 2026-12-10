import { mapTiles } from './fullMap'
import { MAX_COORDINATE } from './types'
import type { Coord, OwnedTile, Parcel, ParcelTile, Rect, Rotation, Territory } from './types'

export const ROTATIONS: readonly Rotation[] = [0, 1, 2, 3]

/** A safe integer no larger than `MAX_COORDINATE` in magnitude. */
export function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_COORDINATE
}

export function compareCoords(a: Coord, b: Coord): number {
  return a.y - b.y || a.x - b.x
}

export function coordKey(x: number, y: number): string {
  return `${x},${y}`
}

/** Bounding rectangle of the coordinates, or `null` when there are none. */
export function boundingRect(tiles: readonly Coord[]): Rect | null {
  if (tiles.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const t of tiles) {
    if (t.x < minX) minX = t.x
    if (t.y < minY) minY = t.y
    if (t.x > maxX) maxX = t.x
    if (t.y > maxY) maxY = t.y
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

/** Shift a shape so its bounding rectangle starts at (0, 0) and order it row-major. */
export function normalizeShape<T extends Coord>(tiles: readonly T[]): T[] {
  const rect = boundingRect(tiles)
  if (!rect) return []
  return tiles.map((t) => ({ ...t, x: t.x - rect.x, y: t.y - rect.y })).sort(compareCoords)
}

/** Turn a shape `quarterTurns` clockwise (any integer) and normalize it. */
export function rotateShape<T extends Coord>(tiles: readonly T[], quarterTurns: number): T[] {
  const turns = ((quarterTurns % 4) + 4) % 4
  let out: T[] = tiles.map((t) => ({ ...t }))
  for (let i = 0; i < turns; i++) out = out.map((t) => ({ ...t, x: -t.y, y: t.x }))
  return normalizeShape(out)
}

export function translateShape<T extends Coord>(tiles: readonly T[], dx: number, dy: number): T[] {
  return tiles.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy })).sort(compareCoords)
}

/** The tiles a parcel covers in city coordinates, row-major. */
export function parcelTiles(parcel: Pick<Parcel, 'tiles' | 'x' | 'y' | 'rot'>): ParcelTile[] {
  return translateShape(rotateShape(parcel.tiles, parcel.rot), parcel.x, parcel.y)
}

/** Every owned tile, row-major. Parcels that overlap would list a coordinate twice. */
export function ownedTiles(territory: Territory): OwnedTile[] {
  if (territory.map) return mapTiles(territory.map)
    .filter(tile => tile.state === 'owned')
    .map(({ x, y, terrain }) => ({ x, y, terrain, parcelId: '' }))
  const out: OwnedTile[] = []
  for (const parcel of territory.parcels) {
    for (const t of parcelTiles(parcel)) out.push({ x: t.x, y: t.y, terrain: t.terrain, parcelId: parcel.id })
  }
  return out.sort(compareCoords)
}

export function territoryBounds(territory: Territory): Rect | null {
  return boundingRect(ownedTiles(territory))
}

export function tileCount(territory: Territory): number {
  if (territory.map) return territory.startingTileCount + territory.map.acquired
  let n = 0
  for (const p of territory.parcels) n += p.tiles.length
  return n
}

/** Tiles owned beyond the starting territory. Input to future expansion pricing. */
export function additionalTileCount(territory: Territory): number {
  return Math.max(0, tileCount(territory) - territory.startingTileCount)
}

/**
 * Derived lookup over owned tiles. It is rebuilt from the parcels and never
 * stored with the territory, so it cannot disagree with them.
 */
export type OccupancyIndex = {
  tileAt(x: number, y: number): OwnedTile | undefined
  owns(x: number, y: number): boolean
  readonly size: number
}

export function buildOccupancyIndex(territory: Territory): OccupancyIndex {
  const map = new Map<string, OwnedTile>()
  for (const t of ownedTiles(territory)) map.set(coordKey(t.x, t.y), t)
  return {
    tileAt: (x, y) => map.get(coordKey(x, y)),
    owns: (x, y) => map.has(coordKey(x, y)),
    size: map.size,
  }
}

/** True when the two coordinate lists share a tile. */
export function shapesOverlap(a: readonly Coord[], b: readonly Coord[]): boolean {
  const seen = new Set(a.map((t) => coordKey(t.x, t.y)))
  return b.some((t) => seen.has(coordKey(t.x, t.y)))
}

const STEPS: readonly Coord[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
]

/** Four-neighbour connectivity. The empty set is connected. Diagonal contact does not count. */
export function isOrthogonallyConnected(tiles: readonly Coord[]): boolean {
  if (tiles.length <= 1) return true
  const left = new Set(tiles.map((t) => coordKey(t.x, t.y)))
  const first = tiles[0]
  const stack = [first]
  left.delete(coordKey(first.x, first.y))
  while (stack.length > 0) {
    const t = stack.pop() as Coord
    for (const s of STEPS) {
      const key = coordKey(t.x + s.x, t.y + s.y)
      if (left.delete(key)) stack.push({ x: t.x + s.x, y: t.y + s.y })
    }
  }
  return left.size === 0
}

/**
 * First row or column whose owned tiles are not one uninterrupted run.
 * Rows are checked first, in ascending order, then columns.
 */
export function firstLineGap(
  tiles: readonly Coord[],
): { axis: 'row' | 'column'; at: Coord } | null {
  const rows = new Map<number, number[]>()
  const cols = new Map<number, number[]>()
  for (const t of tiles) {
    ;(rows.get(t.y) ?? rows.set(t.y, []).get(t.y)!).push(t.x)
    ;(cols.get(t.x) ?? cols.set(t.x, []).get(t.x)!).push(t.y)
  }
  const gapIn = (values: number[]): number | null => {
    values.sort((a, b) => a - b)
    for (let i = 1; i < values.length; i++) if (values[i] !== values[i - 1] + 1) return values[i - 1] + 1
    return null
  }
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const x = gapIn(rows.get(y) as number[])
    if (x !== null) return { axis: 'row', at: { x, y } }
  }
  for (const x of [...cols.keys()].sort((a, b) => a - b)) {
    const y = gapIn(cols.get(x) as number[])
    if (y !== null) return { axis: 'column', at: { x, y } }
  }
  return null
}

/** Orthogonal convexity: every occupied row and column is one uninterrupted run. */
export function isOrthogonallyConvex(tiles: readonly Coord[]): boolean {
  return firstLineGap(tiles) === null
}

/**
 * First unowned tile inside the bounding rectangle that four-neighbour
 * movement cannot reach from outside it, or `null`. A tile that is only
 * reachable around the open end of an indentation is not enclosed.
 */
export function minAttachmentRequired(limits: { minAttachmentTiles?: number }): number {
  return limits.minAttachmentTiles ?? 3
}

/**
 * Parcel-local tiles (city coordinates) that orthogonally touch existing owned
 * land. Each parcel tile counts at most once; diagonal contact does not count.
 */
export function parcelAttachmentTiles(
  index: OccupancyIndex,
  turned: readonly ParcelTile[],
  x: number,
  y: number,
): Coord[] {
  const out: Coord[] = []
  const seen = new Set<string>()
  for (const t of turned) {
    const tx = t.x + x
    const ty = t.y + y
    const self = coordKey(tx, ty)
    if (seen.has(self)) continue
    let touchesOwned = false
    for (const s of STEPS) {
      if (index.owns(tx + s.x, ty + s.y)) {
        touchesOwned = true
        break
      }
    }
    if (touchesOwned) {
      seen.add(self)
      out.push({ x: tx, y: ty })
    }
  }
  return out
}

export function firstEnclosedHole(tiles: readonly Coord[]): Coord | null {
  const rect = boundingRect(tiles)
  if (!rect) return null
  const owned = new Set(tiles.map((t) => coordKey(t.x, t.y)))
  const outside = new Set<string>()
  const stack: Coord[] = []
  const x0 = rect.x - 1
  const y0 = rect.y - 1
  const x1 = rect.x + rect.w
  const y1 = rect.y + rect.h
  stack.push({ x: x0, y: y0 })
  outside.add(coordKey(x0, y0))
  while (stack.length > 0) {
    const t = stack.pop() as Coord
    for (const s of STEPS) {
      const nx = t.x + s.x
      const ny = t.y + s.y
      if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue
      const key = coordKey(nx, ny)
      if (owned.has(key) || outside.has(key)) continue
      outside.add(key)
      stack.push({ x: nx, y: ny })
    }
  }
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const key = coordKey(x, y)
      if (!owned.has(key) && !outside.has(key)) return { x, y }
    }
  }
  return null
}
