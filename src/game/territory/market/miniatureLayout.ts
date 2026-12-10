import { boundingRect, type ParcelTile, type TerrainKind } from '../../../territory'

export type MiniatureCell = {
  x: number
  y: number
  terrain: TerrainKind | null
}

export function miniatureLayout(tiles: readonly ParcelTile[]): { w: number; h: number; cells: MiniatureCell[] } | null {
  const rect = boundingRect(tiles)
  if (!rect) return null
  const lookup = new Map(tiles.map((tile) => [`${tile.x},${tile.y}`, tile.terrain]))
  const cells: MiniatureCell[] = []
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) {
      cells.push({
        x,
        y,
        terrain: lookup.get(`${rect.x + x},${rect.y + y}`) ?? null,
      })
    }
  }
  return { w: rect.w, h: rect.h, cells }
}