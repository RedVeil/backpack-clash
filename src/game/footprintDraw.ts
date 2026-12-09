import { exposedEdges } from '../geometry/footprint'
import type { Cell } from '../geometry/footprint'

/**
 * Drawing geometry for a building that may not be a rectangle. Pure, so it runs
 * without Phaser: the scenes only turn these numbers into strokes and fills.
 */

export type Segment = { x1: number; y1: number; x2: number; y2: number }

const key = (x: number, y: number) => `${x},${y}`

/**
 * One line segment per exposed edge of the occupied cells, drawn `inset` pixels inside the
 * tile so the outline of two neighbouring buildings never share a pixel. Segment ends are
 * trimmed at convex corners and extended at concave ones, so the outline of a single
 * rectangle is exactly the rectangle `strokeRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset)`
 * and an L, T or cross shape is traced around its real cells. Unoccupied cells of the
 * bounding rectangle are never inside the outline.
 */
export function outlineSegments(cells: readonly Cell[], tile: number, inset: number): Segment[] {
  const occupied = new Set(cells.map((cell) => key(cell.x, cell.y)))
  const has = (x: number, y: number) => occupied.has(key(x, y))
  const segments: Segment[] = []
  for (const edge of exposedEdges(cells)) {
    const { x, y, facing } = edge
    const horizontal = facing === 1 || facing === 3
    const outward = facing === 1 || facing === 0 ? 1 : -1
    // Offsets for the two ends along the edge, from the neighbour beside this cell and the tile diagonally outside it.
    const ends = [-1, 1].map((step) => {
      const beside = horizontal ? has(x + step, y) : has(x, y + step)
      if (!beside) return -step * inset
      const around = horizontal ? has(x + step, y + outward) : has(x + outward, y + step)
      return around ? step * inset : 0
    })
    if (horizontal) {
      const py = facing === 1 ? (y + 1) * tile - inset : y * tile + inset
      segments.push({ x1: x * tile + ends[0]!, y1: py, x2: (x + 1) * tile + ends[1]!, y2: py })
    } else {
      const px = facing === 0 ? (x + 1) * tile - inset : x * tile + inset
      segments.push({ x1: px, y1: y * tile + ends[0]!, x2: px, y2: (y + 1) * tile + ends[1]! })
    }
  }
  return segments
}

/** The first contiguous run of occupied cells in the topmost row, from its leftmost cell. */
export function topRun(cells: readonly Cell[]): { x: number; y: number; length: number } {
  const y = Math.min(...cells.map((cell) => cell.y))
  return runIn(cells, y)
}

/** The first contiguous run of occupied cells in the bottommost row, from its leftmost cell. */
export function bottomRun(cells: readonly Cell[]): { x: number; y: number; length: number } {
  const y = Math.max(...cells.map((cell) => cell.y))
  return runIn(cells, y)
}

function runIn(cells: readonly Cell[], y: number): { x: number; y: number; length: number } {
  const row = new Set(cells.filter((cell) => cell.y === y).map((cell) => cell.x))
  const x = Math.min(...row)
  let length = 0
  while (row.has(x + length)) length++
  return { x, y, length }
}

/**
 * Where a label goes, in tile units. A full rectangle keeps the centre of its bounding box.
 * Any other shape gets the centre of the occupied cell nearest that centre, so the text never
 * floats over empty land. Ties go to the first cell in row-major order.
 */
export function labelAnchor(cells: readonly Cell[]): { x: number; y: number } {
  const minX = Math.min(...cells.map((cell) => cell.x))
  const maxX = Math.max(...cells.map((cell) => cell.x))
  const minY = Math.min(...cells.map((cell) => cell.y))
  const maxY = Math.max(...cells.map((cell) => cell.y))
  const centre = { x: (minX + maxX + 1) / 2, y: (minY + maxY + 1) / 2 }
  if (cells.length === (maxX - minX + 1) * (maxY - minY + 1)) return centre
  let best = cells[0]!
  let bestDistance = Infinity
  for (const cell of cells) {
    const d = (cell.x + 0.5 - centre.x) ** 2 + (cell.y + 0.5 - centre.y) ** 2
    if (d < bestDistance) {
      best = cell
      bestDistance = d
    }
  }
  return { x: best.x + 0.5, y: best.y + 0.5 }
}
