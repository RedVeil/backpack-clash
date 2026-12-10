import type { BuildingKind } from '../../../balance'
import { shapeCells } from '../../../sim/placement'
import type { SimRules } from '../../../sim/rules'

export type FootprintGlyph = {
  /** Normalized cells with minimum at (0,0). */
  cells: readonly { x: number; y: number }[]
  w: number
  h: number
}

export function footprintGlyph(rules: SimRules, kind: BuildingKind, rot: 0 | 1 | 2 | 3 = 0): FootprintGlyph {
  const raw = shapeCells(kind, rot, rules)
  if (raw.length === 0) return { cells: [], w: 0, h: 0 }
  let minX = raw[0]!.x
  let minY = raw[0]!.y
  for (const cell of raw) {
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
  }
  const cells = raw.map((cell) => ({ x: cell.x - minX, y: cell.y - minY }))
  let w = 0
  let h = 0
  for (const cell of cells) {
    w = Math.max(w, cell.x + 1)
    h = Math.max(h, cell.y + 1)
  }
  return { cells, w, h }
}

export function renderFootprintSvg(glyph: FootprintGlyph, cell = 5): string {
  if (glyph.w === 0 || glyph.h === 0) return ''
  const width = glyph.w * cell
  const height = glyph.h * cell
  const filled = new Set(glyph.cells.map((c) => `${c.x},${c.y}`))
  const rects: string[] = []
  for (let y = 0; y < glyph.h; y++) {
    for (let x = 0; x < glyph.w; x++) {
      if (!filled.has(`${x},${y}`)) continue
      rects.push(`<rect x="${x * cell + 0.5}" y="${y * cell + 0.5}" width="${cell - 1}" height="${cell - 1}" />`)
    }
  }
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">${rects.join('')}</svg>`
}