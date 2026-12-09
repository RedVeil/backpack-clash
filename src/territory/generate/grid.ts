import type { Coord, Rect } from '../types'

/** A bounding-box raster of owned (1) and unowned (0) cells. */
export type Grid = { x: number; y: number; w: number; h: number; cells: Uint8Array }

/** Raster of the tiles for which `mark` is true, over the bounding box of all `coords`. `null` when empty. */
export function rasterize<T extends Coord>(coords: readonly T[], mark: (tile: T) => boolean = () => true): Grid | null {
  if (coords.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const t of coords) {
    if (t.x < minX) minX = t.x
    if (t.y < minY) minY = t.y
    if (t.x > maxX) maxX = t.x
    if (t.y > maxY) maxY = t.y
  }
  const w = maxX - minX + 1
  const h = maxY - minY + 1
  const cells = new Uint8Array(w * h)
  for (const t of coords) if (mark(t)) cells[(t.y - minY) * w + (t.x - minX)] = 1
  return { x: minX, y: minY, w, h, cells }
}

/** The largest all-set rectangle, in the grid's own coordinates. Ties keep the first found, scanning rows top to bottom. */
export function largestRectangle(grid: Grid): Rect | null {
  const heights = new Int32Array(grid.w)
  let best: Rect | null = null
  let bestArea = 0
  for (let row = 0; row < grid.h; row++) {
    for (let col = 0; col < grid.w; col++) {
      heights[col] = grid.cells[row * grid.w + col] ? heights[col] + 1 : 0
    }
    const stack: number[] = []
    for (let col = 0; col <= grid.w; col++) {
      const current = col === grid.w ? 0 : heights[col]
      while (stack.length > 0 && heights[stack[stack.length - 1]] >= current) {
        const height = heights[stack.pop() as number]
        const left = stack.length > 0 ? stack[stack.length - 1] + 1 : 0
        const width = col - left
        if (height * width > bestArea) {
          bestArea = height * width
          best = { x: grid.x + left, y: grid.y + row - height + 1, w: width, h: height }
        }
      }
      stack.push(col)
    }
  }
  return best
}

/** Top-left corners, row-major, where a `rw` x `rh` rectangle lies entirely on set cells. */
export function rectanglePositions(grid: Grid, rw: number, rh: number): Coord[] {
  const out: Coord[] = []
  if (rw > grid.w || rh > grid.h) return out
  const stride = grid.w + 1
  const sums = new Int32Array(stride * (grid.h + 1))
  for (let y = 0; y < grid.h; y++) {
    for (let x = 0; x < grid.w; x++) {
      sums[(y + 1) * stride + x + 1] =
        grid.cells[y * grid.w + x] + sums[y * stride + x + 1] + sums[(y + 1) * stride + x] - sums[y * stride + x]
    }
  }
  for (let y = 0; y + rh <= grid.h; y++) {
    for (let x = 0; x + rw <= grid.w; x++) {
      const total =
        sums[(y + rh) * stride + x + rw] - sums[y * stride + x + rw] - sums[(y + rh) * stride + x] + sums[y * stride + x]
      if (total === rw * rh) out.push({ x: grid.x + x, y: grid.y + y })
    }
  }
  return out
}
