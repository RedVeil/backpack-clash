import type { ParcelTile, TerrainKind } from '../territory/types'
import type { TerritoryRunSnapshot } from './types'

const LETTER_OF: Readonly<Record<TerrainKind, string>> = {
  grass: 'g',
  forest: 'f',
  rock: 'r',
  water: 'w',
  fertile: 'e',
  mineral: 'm',
}

const TERRAIN_OF: Readonly<Record<string, TerrainKind>> = Object.fromEntries(
  Object.entries(LETTER_OF).map(([terrain, letter]) => [letter, terrain as TerrainKind]),
)

export const TERRAIN_LETTERS = Object.values(LETTER_OF).join('')

/** Stable one-letter code used in snapshot terrain runs and battlefield digests. */
export function terrainLetter(kind: TerrainKind): string {
  return LETTER_OF[kind]
}

/** Terrain of one stored letter, or null for a letter this format does not define. */
export function terrainOfLetter(letter: string): TerrainKind | null {
  return TERRAIN_OF[letter] ?? null
}

/**
 * Encode row-major tiles as runs. Tiles must already be in row-major order with
 * no repeats, which every territory built by the territory module is; anything
 * else cannot be restored in its original order and is refused.
 */
export function encodeRuns(tiles: readonly ParcelTile[]): TerritoryRunSnapshot[] {
  const runs: TerritoryRunSnapshot[] = []
  let last: ParcelTile | null = null
  for (const tile of tiles) {
    if (last && (tile.y < last.y || (tile.y === last.y && tile.x <= last.x))) {
      throw new RangeError('Parcel tiles must be in row-major order without repeats to be stored.')
    }
    const open = runs[runs.length - 1]
    const letter = terrainLetter(tile.terrain)
    if (open && last && last.y === tile.y && last.x + 1 === tile.x) open.terrain += letter
    else runs.push({ x: tile.x, y: tile.y, terrain: letter })
    last = tile
  }
  return runs
}

export function decodeRuns(runs: readonly TerritoryRunSnapshot[]): ParcelTile[] {
  const tiles: ParcelTile[] = []
  for (const run of runs) {
    for (let offset = 0; offset < run.terrain.length; offset++) {
      tiles.push({ x: run.x + offset, y: run.y, terrain: TERRAIN_OF[run.terrain[offset]!]! })
    }
  }
  return tiles
}
