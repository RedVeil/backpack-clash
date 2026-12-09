import { boundingRect, compareCoords, coordKey } from '../territory/geometry'

/**
 * Building footprint geometry. Pure data and functions: no Phaser, DOM, clock,
 * randomness or catalogue lookups.
 *
 * Conventions match the territory model. x grows right, y grows down. A
 * quarter turn is clockwise: (x, y) becomes (-y, x), and the result is shifted
 * so its bounding rectangle starts at (0, 0). Every list of cells is row-major
 * (y, then x). Facings are 0 east, 1 south, 2 west, 3 north, so turning a
 * building by `rot` turns its output facing to `(facing + rot) % 4`.
 *
 * A footprint is a set of local tiles. A rectangle is only a shorthand for the
 * full set of its tiles. Nothing here knows an L, T, S or cross shape.
 */

export type Cell = { x: number; y: number }
export type Quadrant = 0 | 1 | 2 | 3

/** A tile just outside the building where units appear, and the direction they leave in. */
export type OutputAnchor = { x: number; y: number; facing: Quadrant }

/** What a catalogue entry states about its footprint. `output` is optional for both shapes. */
export type FootprintSource =
  | { readonly shape: 'rect'; readonly w: number; readonly h: number; readonly output?: OutputAnchor }
  | { readonly shape: 'cells'; readonly cells: readonly Cell[]; readonly output?: OutputAnchor }

/**
 * The one runtime representation. `cells` are normalized (minimum x and y are
 * 0) and row-major. `w` and `h` are derived from `cells` and never stated
 * separately. `output` is relative to the same origin as `cells`.
 */
export type Footprint = {
  readonly cells: readonly Cell[]
  readonly w: number
  readonly h: number
  readonly output: OutputAnchor | null
}

/** Reasonable technical limits for an explicit footprint. A rectangle keeps its own, older limit. */
export const FOOTPRINT_LIMITS = { maxDimension: 16, maxTiles: 128 } as const

/**
 * Largest radius `influenceArea` will write out. 32 is wider than the shipped
 * city, and the square around one cell is 65 by 65. A membership test that
 * does not need the tile list uses `influences`, which compares distances and
 * does not allocate the neighbourhood.
 */
export const INFLUENCE_RADIUS_LIMIT = 32

/** Largest distance an authored output tile may lie from the origin of its footprint. */
export const OUTPUT_ANCHOR_LIMIT = FOOTPRINT_LIMITS.maxDimension

const DELTAS: readonly { readonly dx: number; readonly dy: number }[] = [
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: -1 },
]

export function facingDelta(facing: Quadrant): { dx: number; dy: number } {
  return DELTAS[facing]!
}

export function quadrant(value: number): Quadrant {
  return (((value % 4) + 4) % 4) as Quadrant
}

function freezeFootprint(cells: Cell[], output: OutputAnchor | null): Footprint {
  const rect = boundingRect(cells)
  if (!rect) throw new Error('A footprint needs at least one cell.')
  return Object.freeze({
    cells: Object.freeze(cells.map((cell) => Object.freeze({ x: cell.x, y: cell.y }))),
    w: rect.w,
    h: rect.h,
    output: output ? Object.freeze({ x: output.x, y: output.y, facing: output.facing }) : null,
  })
}

/** Every tile of a `w` by `h` rectangle, row-major. */
export function rectFootprint(w: number, h: number, output: OutputAnchor | null = null): Footprint {
  const cells: Cell[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells.push({ x, y })
  return freezeFootprint(cells, output)
}

/**
 * Normalize explicit local cells: shift to the origin and order row-major.
 * Does not validate; `footprintIssues` does. The input order does not matter.
 */
export function cellsFootprint(cells: readonly Cell[], output: OutputAnchor | null = null): Footprint {
  const rect = boundingRect(cells)
  if (!rect) throw new Error('A footprint needs at least one cell.')
  const moved = cells.map((cell) => ({ x: cell.x - rect.x, y: cell.y - rect.y })).sort(compareCoords)
  return freezeFootprint(moved, output ? { x: output.x - rect.x, y: output.y - rect.y, facing: output.facing } : null)
}

const resolved = new WeakMap<object, Footprint>()

/** The footprint a catalogue entry describes. Cached per entry object, so repeated lookups cost one map read. */
export function resolveFootprint(source: FootprintSource): Footprint {
  const known = resolved.get(source)
  if (known) return known
  const output = source.output ?? null
  const footprint = source.shape === 'rect' ? rectFootprint(source.w, source.h, output) : cellsFootprint(source.cells, output)
  resolved.set(source, footprint)
  return footprint
}

const turned = new WeakMap<Footprint, Footprint[]>()

/** The footprint turned `rot` quarter turns clockwise, normalized again, with its output turned the same way. */
export function rotateFootprint(footprint: Footprint, rot: number): Footprint {
  const turns = quadrant(rot)
  if (turns === 0) return footprint
  let cache = turned.get(footprint)
  if (!cache) {
    cache = []
    turned.set(footprint, cache)
  }
  const known = cache[turns]
  if (known) return known
  let cells: Cell[] = footprint.cells.map((cell) => ({ x: cell.x, y: cell.y }))
  let output: OutputAnchor | null = footprint.output ? { ...footprint.output } : null
  for (let i = 0; i < turns; i++) {
    cells = cells.map((cell) => ({ x: -cell.y, y: cell.x }))
    if (output) output = { x: -output.y, y: output.x, facing: quadrant(output.facing + 1) }
  }
  const rect = boundingRect(cells)!
  const rotated = freezeFootprint(
    cells.map((cell) => ({ x: cell.x - rect.x, y: cell.y - rect.y })).sort(compareCoords),
    output ? { x: output.x - rect.x, y: output.y - rect.y, facing: output.facing } : null,
  )
  cache[turns] = rotated
  return rotated
}

/** Bounding rectangle of any cells. Width and height are derived, never configured. */
export function footprintBounds(cells: readonly Cell[]): { x: number; y: number; w: number; h: number } {
  const rect = boundingRect(cells)
  if (!rect) throw new Error('A footprint needs at least one cell.')
  return rect
}

/** Local cells moved to city coordinates. Order is preserved. */
export function placeCells(cells: readonly Cell[], originX: number, originY: number): Cell[] {
  return cells.map((cell) => ({ x: originX + cell.x, y: originY + cell.y }))
}

/** Occupied tiles of a footprint turned `rot` quarter turns with its top-left corner at the origin. */
export function occupiedCells(footprint: Footprint, rot: number, originX: number, originY: number): Cell[] {
  return placeCells(rotateFootprint(footprint, rot).cells, originX, originY)
}

/** The authored output tile and facing in city coordinates, or null when the footprint authors none. */
export function placedOutput(footprint: Footprint, rot: number, originX: number, originY: number): { cell: Cell; facing: Quadrant } | null {
  const output = rotateFootprint(footprint, rot).output
  if (!output) return null
  return { cell: { x: originX + output.x, y: originY + output.y }, facing: output.facing }
}

export type ExposedEdge = { x: number; y: number; facing: Quadrant }

/**
 * Sides of occupied cells that face an unoccupied tile, in cell order and then
 * facing order. `facing` is the direction the side looks in, so the tile
 * outside the edge is `(x, y) + facingDelta(facing)`.
 */
export function exposedEdges(cells: readonly Cell[]): ExposedEdge[] {
  const occupied = new Set(cells.map((cell) => coordKey(cell.x, cell.y)))
  const edges: ExposedEdge[] = []
  for (const cell of cells) {
    for (let facing = 0 as Quadrant; facing < 4; facing++) {
      const { dx, dy } = DELTAS[facing]!
      if (!occupied.has(coordKey(cell.x + dx, cell.y + dy))) edges.push({ x: cell.x, y: cell.y, facing })
    }
  }
  return edges
}

/** True when the cell sets share a tile. */
export function cellsIntersect(a: readonly Cell[], b: readonly Cell[]): boolean {
  const small = a.length <= b.length ? a : b
  const large = small === a ? b : a
  const set = new Set(small.map((cell) => coordKey(cell.x, cell.y)))
  for (const cell of large) if (set.has(coordKey(cell.x, cell.y))) return true
  return false
}

export type DistanceMetric = 'chebyshev' | 'manhattan'

/**
 * Smallest distance between an occupied cell of `a` and one of `b`.
 * 0 means the footprints overlap. Chebyshev counts a diagonal step as one,
 * the metric influence uses. Infinity when either footprint is empty.
 */
export function footprintDistance(a: readonly Cell[], b: readonly Cell[], metric: DistanceMetric = 'chebyshev'): number {
  let best = Infinity
  for (const p of a) {
    for (const q of b) {
      const dx = Math.abs(p.x - q.x)
      const dy = Math.abs(p.y - q.y)
      const d = metric === 'chebyshev' ? Math.max(dx, dy) : dx + dy
      if (d < best) {
        best = d
        if (best === 0) return 0
      }
    }
  }
  return best
}

/** True when the footprints do not overlap and some pair of their cells shares an edge. */
export function footprintsAdjacent(a: readonly Cell[], b: readonly Cell[]): boolean {
  if (cellsIntersect(a, b)) return false
  return footprintDistance(a, b, 'manhattan') === 1
}

/**
 * The tiles within square radius `radius` (Chebyshev distance, diagonals
 * included) of any occupied cell, row-major, without duplicates. The occupied
 * cells themselves are part of the area. It is the union of one square
 * neighbourhood per occupied cell, not the bounding rectangle grown by the
 * radius: an empty corner of the bounding rectangle is in the area only when
 * some occupied cell is within the radius of it. `radius` stops at
 * `INFLUENCE_RADIUS_LIMIT`. A larger query uses `influences` instead of
 * materializing the tiles.
 */
export function influenceArea(cells: readonly Cell[], radius: number): Cell[] {
  if (!Number.isSafeInteger(radius) || radius < 0 || radius > INFLUENCE_RADIUS_LIMIT) {
    throw new Error(`Influence radius must be an integer from 0 to ${INFLUENCE_RADIUS_LIMIT}.`)
  }
  const seen = new Map<string, Cell>()
  for (const cell of cells) {
    for (let y = cell.y - radius; y <= cell.y + radius; y++) {
      for (let x = cell.x - radius; x <= cell.x + radius; x++) {
        const key = coordKey(x, y)
        if (!seen.has(key)) seen.set(key, { x, y })
      }
    }
  }
  return [...seen.values()].sort(compareCoords)
}

/**
 * True when any cell of `target` lies within Chebyshev `radius` of `source`.
 * One overlapping tile qualifies. This does not build the neighbourhood, so a
 * large radius stays a distance comparison.
 */
export function influences(source: readonly Cell[], radius: number, target: readonly Cell[]): boolean {
  if (!Number.isSafeInteger(radius) || radius < 0) throw new Error('Influence radius must be a non-negative integer.')
  return footprintDistance(source, target, 'chebyshev') <= radius
}

/** Every tile of the bounding box is occupied. Rectangular shorthand always qualifies. */
export function isSolidRectangle(footprint: Footprint): boolean {
  return footprint.cells.length === footprint.w * footprint.h
}

export function sameFootprint(a: Footprint, b: Footprint): boolean {
  if (a.cells.length !== b.cells.length) return false
  for (let i = 0; i < a.cells.length; i++) {
    if (a.cells[i]!.x !== b.cells[i]!.x || a.cells[i]!.y !== b.cells[i]!.y) return false
  }
  const ao = a.output
  const bo = b.output
  if (ao === null || bo === null) return ao === bo
  return ao.x === bo.x && ao.y === bo.y && ao.facing === bo.facing
}

/**
 * Orientations that differ, in rotation order. A square gives [0], a
 * non-square rectangle [0, 1], and a shape with no symmetry [0, 1, 2, 3].
 * This reproduces the legacy rule that only a non-square rectangle has a
 * second orientation.
 */
export function distinctRotations(footprint: Footprint): Quadrant[] {
  const rotations: Quadrant[] = []
  const found: Footprint[] = []
  for (let rot = 0 as Quadrant; rot < 4; rot++) {
    const candidate = rotateFootprint(footprint, rot)
    if (found.some((entry) => sameFootprint(entry, candidate))) continue
    found.push(candidate)
    rotations.push(rot)
  }
  return rotations
}

/**
 * The rotation a rotate command moves to. A footprint equal to itself after a
 * quarter turn stays put, one equal after a half turn toggles 0 and 1 (the
 * legacy rectangle rule), anything else steps through all four.
 */
export function nextRotation(footprint: Footprint, rot: Quadrant): Quadrant {
  const count = distinctRotations(footprint).length
  if (count === 1) return rot
  if (count === 2) return rot % 2 === 0 ? 1 : 0
  return quadrant(rot + 1)
}

export type FootprintIssueCode = 'empty' | 'coordinate' | 'duplicate' | 'origin' | 'disconnected' | 'hole' | 'limit' | 'output'
export type FootprintIssue = { code: FootprintIssueCode; message: string }

/**
 * Whether a list of explicit local cells is a legal footprint: not empty,
 * integer coordinates, no duplicates, minimum x and y of 0, orthogonally
 * connected, no enclosed hole, and within the technical limits. Concave
 * shapes are legal. Returns the first problem only, because the later checks
 * assume the earlier ones.
 */
export function footprintIssues(cells: readonly unknown[]): FootprintIssue[] {
  if (cells.length === 0) return [{ code: 'empty', message: 'A footprint needs at least one cell.' }]
  const typed: Cell[] = []
  for (const [index, entry] of cells.entries()) {
    const cell = entry as { x?: unknown; y?: unknown } | null
    if (!cell || !Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.y)) {
      return [{ code: 'coordinate', message: `Cell ${index} must have integer x and y.` }]
    }
    typed.push({ x: cell.x as number, y: cell.y as number })
  }
  if (typed.length > FOOTPRINT_LIMITS.maxTiles) {
    return [{ code: 'limit', message: `A footprint has at most ${FOOTPRINT_LIMITS.maxTiles} cells; this one has ${typed.length}.` }]
  }
  const seen = new Set<string>()
  for (const cell of typed) {
    const key = coordKey(cell.x, cell.y)
    if (seen.has(key)) return [{ code: 'duplicate', message: `Cell ${key} is listed twice.` }]
    seen.add(key)
  }
  const rect = boundingRect(typed)!
  if (rect.x !== 0 || rect.y !== 0) {
    return [{ code: 'origin', message: `Cells must start at 0,0; the smallest x is ${rect.x} and the smallest y is ${rect.y}.` }]
  }
  if (rect.w > FOOTPRINT_LIMITS.maxDimension || rect.h > FOOTPRINT_LIMITS.maxDimension) {
    return [{ code: 'limit', message: `A footprint spans at most ${FOOTPRINT_LIMITS.maxDimension} tiles on each axis; this one spans ${rect.w}x${rect.h}.` }]
  }
  const reached = reachable(typed[0]!, (key) => seen.has(key), 0, 0, rect.w, rect.h)
  if (reached !== typed.length) {
    return [{ code: 'disconnected', message: 'Cells must be orthogonally connected; diagonal contact does not connect them.' }]
  }
  // Empty tiles are searched in the bounding box plus a one tile border. The border is
  // always empty and connected, so a tile it cannot reach is enclosed.
  const isEmpty = (key: string) => !seen.has(key)
  let emptyCount = 0
  for (let y = -1; y <= rect.h; y++) for (let x = -1; x <= rect.w; x++) if (isEmpty(coordKey(x, y))) emptyCount++
  if (reachable({ x: -1, y: -1 }, isEmpty, -1, -1, rect.w + 2, rect.h + 2) !== emptyCount) {
    return [{ code: 'hole', message: 'A footprint may not enclose an empty tile; every empty tile inside it must reach the outside orthogonally.' }]
  }
  return []
}

/** Number of tiles reachable from `start` by orthogonal steps through members inside the box. */
function reachable(start: Cell, isMember: (key: string) => boolean, minX: number, minY: number, w: number, h: number): number {
  const visited = new Set<string>([coordKey(start.x, start.y)])
  const stack: Cell[] = [start]
  while (stack.length > 0) {
    const cell = stack.pop()!
    for (const { dx, dy } of DELTAS) {
      const x = cell.x + dx
      const y = cell.y + dy
      if (x < minX || y < minY || x >= minX + w || y >= minY + h) continue
      const key = coordKey(x, y)
      if (visited.has(key) || !isMember(key)) continue
      visited.add(key)
      stack.push({ x, y })
    }
  }
  return visited.size
}

/**
 * Whether an authored output is legal for these local cells: an integer tile
 * within range, outside every occupied cell, and exactly one step from an
 * occupied cell in its own facing direction. That makes it orthogonally
 * adjacent to an exposed edge and consistent with its direction.
 */
export function outputIssue(cells: readonly Cell[], output: unknown): FootprintIssue | null {
  const anchor = output as { x?: unknown; y?: unknown; facing?: unknown } | null
  if (!anchor || typeof anchor !== 'object') return { code: 'output', message: 'An output needs x, y and facing.' }
  if (!Number.isSafeInteger(anchor.x) || !Number.isSafeInteger(anchor.y)) {
    return { code: 'output', message: 'An output needs integer x and y.' }
  }
  if (anchor.facing !== 0 && anchor.facing !== 1 && anchor.facing !== 2 && anchor.facing !== 3) {
    return { code: 'output', message: 'An output facing must be 0 (east), 1 (south), 2 (west) or 3 (north).' }
  }
  const x = anchor.x as number
  const y = anchor.y as number
  if (Math.abs(x) > OUTPUT_ANCHOR_LIMIT || Math.abs(y) > OUTPUT_ANCHOR_LIMIT) {
    return { code: 'output', message: `An output lies within ${OUTPUT_ANCHOR_LIMIT} tiles of the footprint origin.` }
  }
  const occupied = new Set(cells.map((cell) => coordKey(cell.x, cell.y)))
  if (occupied.has(coordKey(x, y))) return { code: 'output', message: 'The output tile must lie outside the occupied cells.' }
  const { dx, dy } = DELTAS[anchor.facing]!
  if (!occupied.has(coordKey(x - dx, y - dy))) {
    return {
      code: 'output',
      message: 'The output tile must be adjacent to an exposed edge: the tile behind it, opposite its facing, must be an occupied cell.',
    }
  }
  return null
}
