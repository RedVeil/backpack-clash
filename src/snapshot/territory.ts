import { MAX_COORDINATE, MAX_TERRITORY_DIMENSION } from '../territory/types'
import type { Parcel, Territory, TerritoryCheck } from '../territory/types'
import { legacySquareTerritory } from '../territory/legacy'
import { boundingRect, ownedTiles } from '../territory/geometry'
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

export type ReadTerritory =
  | {
      status: 'available'
      territory: Territory
      source: TerritorySource
      /** True when the land is a guess. Approximate land is for drawing only, never for simulation. */
      approximate: boolean
    }
  | {
      /**
       * The land cannot be rebuilt within the technical limits, or the stored land is not legal.
       * No territory is invented: callers show that it is unavailable.
       */
      status: 'unavailable'
      source: TerritorySource
      reason: string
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
  if (content.schemaVersion === 3) {
    return {
      status: 'available', source: 'stored', approximate: false,
      territory: { ...content.territory, parcels: [] },
    }
  }
  if (content.schemaVersion === 2) return readStoredTerritory(content.territory)
  const cells = content.buildings.flatMap((building) => building.cells)
  if (legacyGrid !== null && cells.every((cell) => cell.x >= 0 && cell.y >= 0 && cell.x < legacyGrid && cell.y < legacyGrid)) {
    return { status: 'available', territory: legacySquareTerritory(legacyGrid), source: 'legacy-config', approximate: false }
  }
  const estimate = estimatedTerritory(cells)
  if (typeof estimate === 'string') return { status: 'unavailable', source: 'legacy-estimate', reason: estimate }
  return { status: 'available', territory: estimate, source: 'legacy-estimate', approximate: true }
}

/**
 * Stored land is read as recorded: no rule newer than the record is applied, so
 * valid history stays readable. Only the technical limits decide whether it can be
 * drawn: tile count, coordinates and the extent of the whole land.
 */
function readStoredTerritory(snapshot: TerritorySnapshot): ReadTerritory {
  let stored = 0
  for (const parcel of snapshot.parcels) for (const run of parcel.runs) stored += run.terrain.length
  if (stored > MAX_TERRITORY_DIMENSION ** 2) {
    return { status: 'unavailable', source: 'stored', reason: `The stored land has more than ${MAX_TERRITORY_DIMENSION ** 2} tiles.` }
  }
  const territory = territoryFromSnapshot(snapshot)
  const rect = boundingRect(ownedTiles(territory))
  if (rect && (rect.w > MAX_TERRITORY_DIMENSION || rect.h > MAX_TERRITORY_DIMENSION)) {
    return {
      status: 'unavailable',
      source: 'stored',
      reason: `The stored land spans ${rect.w}×${rect.h} tiles, more than the ${MAX_TERRITORY_DIMENSION}×${MAX_TERRITORY_DIMENSION} a territory can have.`,
    }
  }
  return { status: 'available', territory, source: 'stored', approximate: false }
}

/**
 * The rectangle covering the buildings and the origin, or the reason it cannot
 * be drawn. The extent is checked against the technical limits before a single
 * tile is allocated: a record can state any integer coordinate.
 */
function estimatedTerritory(cells: readonly { x: number; y: number }[]): Territory | string {
  let minX = 0
  let minY = 0
  let maxX = 0
  let maxY = 0
  for (const cell of cells) {
    if (!Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.y) || Math.abs(cell.x) > MAX_COORDINATE || Math.abs(cell.y) > MAX_COORDINATE) {
      return `A building lies outside the coordinate limit of ±${MAX_COORDINATE}.`
    }
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
  }
  const width = maxX - minX + 1
  const height = maxY - minY + 1
  if (width > MAX_TERRITORY_DIMENSION || height > MAX_TERRITORY_DIMENSION) {
    return `The captured buildings span ${width}×${height} tiles, more than the ${MAX_TERRITORY_DIMENSION}×${MAX_TERRITORY_DIMENSION} a territory can have.`
  }
  const tiles = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) tiles.push({ x, y, terrain: 'grass' as const })
  }
  return {
    startingTileCount: tiles.length,
    parcels: [{ id: ESTIMATED_PARCEL_ID, tiles, x: minX, y: minY, rot: 0, status: 'committed' }],
  }
}

/** Like `readCityTerritory`, for callers that cannot continue without land. Throws when it is unavailable. */
export function readAvailableTerritory(
  content: CitySnapshotContent,
  legacyGrid: number | null,
): Extract<ReadTerritory, { status: 'available' }> {
  const read = readCityTerritory(content, legacyGrid)
  if (read.status === 'unavailable') throw new Error(`The territory is unavailable: ${read.reason}`)
  return read
}

/** The territory for simulation. Throws for an approximate or unavailable territory, which is never simulated. */
export function simulationTerritory(read: ReadTerritory): Territory {
  if (read.status === 'unavailable') throw new Error(`The territory is unavailable and cannot be simulated: ${read.reason}`)
  if (read.approximate) throw new Error('An approximate territory is for drawing only and cannot be simulated.')
  return read.territory
}
