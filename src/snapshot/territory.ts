import { MAX_TERRITORY_DIMENSION } from '../territory/types'
import type { Parcel, Territory, TerritoryCheck } from '../territory/types'
import { legacySquareTerritory } from '../territory/legacy'
import { validateTerritory } from '../territory/validate'
import type { CitySnapshotContent, TerritorySnapshot } from './types'
import { decodeRuns } from './runs'

/**
 * Where a territory came from.
 * `stored`: the schema 2 record carries it.
 * `legacy-config`: a schema 1 record whose stored balance document names a grid
 * that holds every building. Every schema 1 city stood on that square, so this is exact.
 * `legacy-estimate`: a schema 1 record without a usable grid. The rectangle that
 * covers the buildings stands in for the land.
 */
export type TerritorySource = 'stored' | 'legacy-config' | 'legacy-estimate'

export type ReadTerritory = {
  territory: Territory
  source: TerritorySource
  /** True when the land is a guess. Approximate land is for drawing only, never for simulation. */
  approximate: boolean
}

export const ESTIMATED_PARCEL_ID = 'estimated'

/** The grid of a stored balance document, or null when the document does not state a usable one. */
export function legacyGridOf(config: unknown): number | null {
  if (config === null || typeof config !== 'object') return null
  const grid = (config as { grid?: unknown }).grid
  return typeof grid === 'number' && Number.isSafeInteger(grid) && grid >= 1 && grid <= MAX_TERRITORY_DIMENSION ? grid : null
}

export function territoryFromSnapshot(snapshot: TerritorySnapshot): Territory {
  return {
    startingTileCount: snapshot.startingTileCount,
    parcels: snapshot.parcels.map(
      (parcel): Parcel => ({
        id: parcel.id,
        x: parcel.x,
        y: parcel.y,
        rot: parcel.rot,
        status: parcel.status,
        tiles: decodeRuns(parcel.runs),
      }),
    ),
  }
}

/**
 * Full geometry check of stored land: every parcel legal, parcels disjoint,
 * the whole connected and convex. `parseCityContent` leaves this to its callers
 * because it floods the whole territory.
 */
export function validateSnapshotTerritory(snapshot: TerritorySnapshot): TerritoryCheck {
  return validateTerritory(territoryFromSnapshot(snapshot), {
    maxWidth: MAX_TERRITORY_DIMENSION,
    maxHeight: MAX_TERRITORY_DIMENSION,
  })
}

/**
 * The land under a stored city.
 *
 * Schema 2 stores it. Schema 1 does not: the legacy game only ever had the
 * rectangular grid of its balance document, so `legacyGrid` (from that stored
 * document, never the live table) rebuilds it exactly. Without a usable grid, or
 * when the buildings do not fit in it, the result is an estimate marked approximate.
 */
export function readCityTerritory(content: CitySnapshotContent, legacyGrid: number | null): ReadTerritory {
  if (content.schemaVersion === 2) {
    return { territory: territoryFromSnapshot(content.territory), source: 'stored', approximate: false }
  }
  const cells = content.buildings.flatMap((building) => building.cells)
  if (legacyGrid !== null && cells.every((cell) => cell.x >= 0 && cell.y >= 0 && cell.x < legacyGrid && cell.y < legacyGrid)) {
    return { territory: legacySquareTerritory(legacyGrid), source: 'legacy-config', approximate: false }
  }
  return { territory: estimatedTerritory(cells), source: 'legacy-estimate', approximate: true }
}

function estimatedTerritory(cells: readonly { x: number; y: number }[]): Territory {
  let minX = 0
  let minY = 0
  let maxX = 0
  let maxY = 0
  for (const cell of cells) {
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
  }
  const tiles = []
  for (let y = 0; y <= maxY - minY; y++) {
    for (let x = 0; x <= maxX - minX; x++) tiles.push({ x, y, terrain: 'grass' as const })
  }
  return {
    startingTileCount: tiles.length,
    parcels: [{ id: ESTIMATED_PARCEL_ID, tiles, x: minX, y: minY, rot: 0, status: 'committed' }],
  }
}

/** The territory for simulation. Throws for an approximate territory, which is never simulated. */
export function simulationTerritory(read: ReadTerritory): Territory {
  if (read.approximate) throw new Error('An approximate territory is for drawing only and cannot be simulated.')
  return read.territory
}
