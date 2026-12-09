import { coordKey, ownedTiles } from '../geometry'
import type { Parcel, Rect, TerrainKind, Territory, TerritoryLimits } from '../types'
import { TERRAIN_KINDS } from '../types'
import { largestRectangle, rasterize } from './grid'

export type TerrainCounts = Record<TerrainKind, number>

export type TerritoryMetrics = {
  totalTiles: number
  buildableTiles: number
  /** buildableTiles / totalTiles */
  buildableFraction: number
  width: number
  height: number
  boundingArea: number
  /** totalTiles / boundingArea, in (0, 1]. 1 is a rectangle. */
  compactness: number
  /** Unit edges between an owned tile and an unowned one. */
  perimeter: number
  /** The largest rectangle of any owned tiles. */
  largestOwnedRect: Rect | null
  /** The largest rectangle made only of buildable tiles. This is the room for a headquarters and first buildings. */
  largestBuildableRect: Rect | null
  terrain: TerrainCounts
  expansion: {
    /** Unowned tiles that share an edge with owned land. */
    frontierTiles: number
    /** Owned tile sides facing unowned land, by direction. They sum to `perimeter`. */
    exposedEdges: { north: number; east: number; south: number; west: number }
    /** Room left inside the limits. */
    widthSlack: number
    heightSlack: number
  }
}

export function emptyTerrainCounts(): TerrainCounts {
  return Object.fromEntries(TERRAIN_KINDS.map((kind) => [kind, 0])) as TerrainCounts
}

/**
 * Measurable characteristics of a territory. Descriptive only: no number here
 * is a fairness threshold, which is an open design question.
 * `buildableTerrains` is the caller's list of kinds that accept construction.
 */
export function measureTerritory(
  territory: Territory,
  options: { limits: TerritoryLimits; buildableTerrains: readonly TerrainKind[] },
): TerritoryMetrics {
  const tiles = ownedTiles(territory)
  const terrain = emptyTerrainCounts()
  const owned = new Set<string>()
  let buildableTiles = 0
  for (const t of tiles) {
    terrain[t.terrain]++
    owned.add(coordKey(t.x, t.y))
    if (options.buildableTerrains.includes(t.terrain)) buildableTiles++
  }
  const exposed = { north: 0, east: 0, south: 0, west: 0 }
  const frontier = new Set<string>()
  const expose = (side: keyof typeof exposed, x: number, y: number) => {
    if (owned.has(coordKey(x, y))) return
    exposed[side]++
    frontier.add(coordKey(x, y))
  }
  for (const { x, y } of tiles) {
    expose('north', x, y - 1)
    expose('east', x + 1, y)
    expose('south', x, y + 1)
    expose('west', x - 1, y)
  }
  const all = rasterize(tiles)
  const good = rasterize(tiles, (t) => options.buildableTerrains.includes(t.terrain))
  const width = all?.w ?? 0
  const height = all?.h ?? 0
  const boundingArea = width * height
  return {
    totalTiles: tiles.length,
    buildableTiles,
    buildableFraction: tiles.length === 0 ? 0 : buildableTiles / tiles.length,
    width,
    height,
    boundingArea,
    compactness: boundingArea === 0 ? 0 : tiles.length / boundingArea,
    perimeter: exposed.north + exposed.east + exposed.south + exposed.west,
    largestOwnedRect: all ? largestRectangle(all) : null,
    largestBuildableRect: good ? largestRectangle(good) : null,
    terrain,
    expansion: {
      frontierTiles: frontier.size,
      exposedEdges: exposed,
      widthSlack: options.limits.maxWidth - width,
      heightSlack: options.limits.maxHeight - height,
    },
  }
}

export type ParcelMetrics = {
  tiles: number
  width: number
  height: number
  compactness: number
  terrain: TerrainCounts
}

export function measureParcel(parcel: Parcel): ParcelMetrics {
  const terrain = emptyTerrainCounts()
  const grid = rasterize(parcel.tiles)
  for (const t of parcel.tiles) terrain[t.terrain]++
  const width = grid?.w ?? 0
  const height = grid?.h ?? 0
  return {
    tiles: parcel.tiles.length,
    width,
    height,
    compactness: width * height === 0 ? 0 : parcel.tiles.length / (width * height),
    terrain,
  }
}
