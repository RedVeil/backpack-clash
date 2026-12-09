import type { ParcelTile, Territory } from './types'

/** Id of the single parcel that stands for the legacy rectangular city. */
export const LEGACY_PARCEL_ID = 'legacy'

const squares = new Map<number, Territory>()

/**
 * The shipped rectangular city as a territory: one committed, all-grass
 * parcel of `grid` x `grid` tiles at (0, 0). `grid` comes from the configuration
 * document, so a document with another grid size gets its own square.
 *
 * One frozen object is shared per grid size. Territories are never edited in
 * place, so sharing is safe, and a stray write fails instead of changing every
 * legacy city at once.
 */
export function legacySquareTerritory(grid: number): Territory {
  if (!Number.isSafeInteger(grid) || grid < 1) throw new Error(`Legacy grid must be a positive integer. Received ${grid}.`)
  const known = squares.get(grid)
  if (known) return known
  const tiles: ParcelTile[] = []
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) tiles.push(Object.freeze({ x, y, terrain: 'grass' as const }))
  }
  const parcel = Object.freeze({ id: LEGACY_PARCEL_ID, tiles: Object.freeze(tiles), x: 0, y: 0, rot: 0 as const, status: 'committed' as const })
  const square: Territory = Object.freeze({ startingTileCount: grid * grid, parcels: Object.freeze([parcel]) })
  squares.set(grid, square)
  return square
}

/** True for exactly the territory `legacySquareTerritory(grid)` builds. */
export function isLegacySquare(territory: Territory, grid: number): boolean {
  if (territory === squares.get(grid)) return true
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
