import type { ParcelTile, TerrainKind } from '../types'
import { rasterize, rectanglePositions } from './grid'

export type ConstructionSpec = {
  terrains: readonly TerrainKind[]
  minTiles: number
  minFraction?: number
  rects: ReadonlyArray<{ width: number; height: number }>
}

/**
 * Re-checks buildable counts, fractions and contiguous rectangles directly from
 * the tiles. It shares no state with the composition solver, so a bookkeeping
 * error there (for example a repeated kind counted twice) cannot hide here.
 */
export function constructionProblems(tiles: readonly ParcelTile[], spec: ConstructionSpec): string[] {
  const kinds = new Set<TerrainKind>(spec.terrains)
  const out: string[] = []
  const buildable = tiles.filter((t) => kinds.has(t.terrain))
  if (buildable.length < spec.minTiles) out.push(`${buildable.length} buildable tiles, need ${spec.minTiles}`)
  if (spec.minFraction !== undefined && buildable.length < spec.minFraction * tiles.length - 1e-9) {
    out.push(`${buildable.length}/${tiles.length} buildable tiles is below fraction ${spec.minFraction}`)
  }
  const grid = rasterize(tiles, (t) => kinds.has(t.terrain))
  for (const { width, height } of spec.rects) {
    const found = grid && (rectanglePositions(grid, width, height).length > 0 || rectanglePositions(grid, height, width).length > 0)
    if (!found) out.push(`no contiguous ${width}x${height} buildable rectangle`)
  }
  return out
}
