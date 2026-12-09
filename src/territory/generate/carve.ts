import type { Rng } from '../../sim/rng'
import type { Coord } from '../types'
import { randomInt } from './random'

/**
 * Removes exactly `remove` tiles from a full `width` x `height` box, one convex
 * corner at a time, and returns what is left row-major, or `null` when no legal
 * corner remains before the count is reached.
 *
 * A tile is removable only when all of these hold, so the result is always
 * orthogonally connected, orthogonally convex and without enclosed gaps, with
 * no further checking:
 * - it ends both its row run and its column run (removing it keeps every line one run);
 * - its row and its column keep at least `minThickness` tiles (no narrow extension);
 * - when it has two owned neighbours, the diagonal tile between them is owned (stays connected).
 *
 * Runs only shrink, so a tile that is illegal now is illegal forever and is
 * dropped from the candidate list at once. Cost is O(width * height + remove).
 */
export function carveBox(rng: Rng, width: number, height: number, remove: number, minThickness: number): Coord[] | null {
  const owned = new Uint8Array(width * height).fill(1)
  const rowLen = new Int32Array(height).fill(width)
  const colLen = new Int32Array(width).fill(height)
  const listed = new Uint8Array(width * height)
  const candidates: number[] = []

  const has = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && owned[y * width + x] === 1
  const isCorner = (x: number, y: number) => (!has(x - 1, y) || !has(x + 1, y)) && (!has(x, y - 1) || !has(x, y + 1))
  const list = (x: number, y: number) => {
    const at = y * width + x
    if (has(x, y) && !listed[at] && isCorner(x, y)) {
      listed[at] = 1
      candidates.push(at)
    }
  }

  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) list(x, y)

  let left = remove
  while (left > 0) {
    if (candidates.length === 0) return null
    const pick = randomInt(rng, candidates.length)
    const at = candidates[pick]
    candidates[pick] = candidates[candidates.length - 1]
    candidates.pop()
    const x = at % width
    const y = (at - x) / width
    if (rowLen[y] - 1 < minThickness || colLen[x] - 1 < minThickness) continue
    const dx = has(x - 1, y) ? -1 : has(x + 1, y) ? 1 : 0
    const dy = has(x, y - 1) ? -1 : has(x, y + 1) ? 1 : 0
    if (dx !== 0 && dy !== 0 && !has(x + dx, y + dy)) continue
    owned[at] = 0
    rowLen[y]--
    colLen[x]--
    left--
    list(x - 1, y)
    list(x + 1, y)
    list(x, y - 1)
    list(x, y + 1)
  }

  const out: Coord[] = []
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (owned[y * width + x]) out.push({ x, y })
  return out
}
