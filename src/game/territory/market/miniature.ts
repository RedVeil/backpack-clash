import type { ParcelTile } from '../../../territory'
import { miniatureLayout } from './miniatureLayout'
import { TERRAIN_CSS } from './terrainColors'

export type MiniatureOptions = {
  tiles: readonly ParcelTile[]
  cellPx?: number
  className?: string
  title?: string
}

/** Irregular parcel preview: one cell per tile, not a filled bounding rectangle. */
export function createTerrainMiniature(options: MiniatureOptions): HTMLElement {
  const { tiles, cellPx = 7, className = 'market-miniature', title } = options
  const root = document.createElement('div')
  root.className = className
  root.setAttribute('role', 'img')
  if (title) root.setAttribute('aria-label', title)
  const layout = miniatureLayout(tiles)
  if (!layout) return root
  root.style.setProperty('--mini-cell', `${cellPx}px`)
  root.style.setProperty('--mini-w', String(layout.w))
  root.style.setProperty('--mini-h', String(layout.h))
  for (const cell of layout.cells) {
    const node = document.createElement('span')
    node.className = 'market-miniature-cell'
    node.style.gridColumn = String(cell.x + 1)
    node.style.gridRow = String(cell.y + 1)
    if (cell.terrain) {
      node.classList.add('market-miniature-tile')
      node.style.backgroundColor = TERRAIN_CSS[cell.terrain]
    }
    root.append(node)
  }
  return root
}