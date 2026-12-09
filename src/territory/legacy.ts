import type { ParcelTile, Territory } from './types'

/** Id of the single parcel that stands for the legacy rectangular city. */
export const LEGACY_PARCEL_ID = 'legacy'

/**
 * The shipped rectangular city as a territory: one committed, all-grass
 * parcel of `grid` x `grid` tiles at (0, 0). `grid` comes from the configuration
 * document, so a document with another grid size gets its own square.
 */
export function legacySquareTerritory(grid: number): Territory {
  if (!Number.isSafeInteger(grid) || grid < 1) throw new Error(`Legacy grid must be a positive integer. Received ${grid}.`)
  const tiles: ParcelTile[] = []
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) tiles.push({ x, y, terrain: 'grass' })
  }
  return { startingTileCount: grid * grid, parcels: [{ id: LEGACY_PARCEL_ID, tiles, x: 0, y: 0, rot: 0, status: 'committed' }] }
}

/** True for exactly the territory `legacySquareTerritory(grid)` builds. */
export function isLegacySquare(territory: Territory, grid: number): boolean {
  if (territory.parcels.length !== 1 || territory.startingTileCount !== grid * grid) return false
  const parcel = territory.parcels[0]!
  if (parcel.id !== LEGACY_PARCEL_ID || parcel.x !== 0 || parcel.y !== 0 || parcel.rot !== 0) return false
  if (parcel.status !== 'committed' || parcel.tiles.length !== grid * grid) return false
  for (let i = 0; i < parcel.tiles.length; i++) {
    const tile = parcel.tiles[i]!
    if (tile.terrain !== 'grass' || tile.x !== i % grid || tile.y !== Math.floor(i / grid)) return false
  }
  return true
}
