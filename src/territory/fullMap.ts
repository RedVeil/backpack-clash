import { isOrthogonallyConnected } from './geometry'
import { MAX_TERRITORY_DIMENSION, TERRAIN_KINDS, type Coord, type TerrainKind } from './types'

export const FULL_MAP_VERSION = 'full-map:v1' as const
export const FULL_MAP_VERSION_V2 = 'full-map:v2' as const
export const FULL_MAP_VERSIONS = [FULL_MAP_VERSION, FULL_MAP_VERSION_V2] as const
export type FullMapVersion = (typeof FULL_MAP_VERSIONS)[number]

export function isFullMapVersion(value: string): value is FullMapVersion {
  return (FULL_MAP_VERSIONS as readonly string[]).includes(value)
}

export const MAX_NEUTRAL_HALF_WIDTH = 32

/** Row-major terrain indexes into TERRAIN_KINDS. Ownership is stored only for the city rectangle. */
export type FullMap = Readonly<{
  version: FullMapVersion
  seed: string
  width: number
  height: number
  neutralWidth: number
  terrain: string
  ownership: string
  acquired: number
}>

export type MapTile = Coord & {
  terrain: TerrainKind
  state: 'owned' | 'locked' | 'neutral'
}

export const MAP_DIRECTIONS: readonly Coord[] = [
  { x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 },
]

export function mapIndex(width: number, height: number, { x, y }: Coord): number | undefined {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= width || y < 0 || y >= height) return
  return y * width + x
}

export function mapTileAt(map: FullMap, cell: Coord): MapTile | undefined {
  const index = mapIndex(map.width + map.neutralWidth, map.height, cell)
  if (index === undefined) return
  const state = cell.x >= map.width ? 'neutral' : map.ownership[cell.y * map.width + cell.x] === '0' ? 'locked' : 'owned'
  return { ...cell, terrain: TERRAIN_KINDS[Number(map.terrain[index])], state }
}

export function mapTiles(map: FullMap): MapTile[] {
  const stride = map.width + map.neutralWidth
  return Array.from({ length: map.terrain.length }, (_, i) => mapTileAt(map, { x: i % stride, y: Math.floor(i / stride) })!)
}

export function isPurchaseFrontier(map: FullMap, cell: Coord): boolean {
  return mapTileAt(map, cell)?.state === 'locked' && MAP_DIRECTIONS.some(({ x, y }) =>
    mapTileAt(map, { x: cell.x + x, y: cell.y + y })?.state === 'owned')
}

export function replaceMapCode(codes: string, index: number, value: string): string {
  return codes.slice(0, index) + value + codes.slice(index + 1)
}

export function validFullMapDimensions(width: number, height: number, neutralWidth: number): boolean {
  return [width, height, neutralWidth].every(n => Number.isSafeInteger(n) && n > 0) &&
    width <= MAX_TERRITORY_DIMENSION && height <= MAX_TERRITORY_DIMENSION && neutralWidth <= MAX_NEUTRAL_HALF_WIDTH
}

export function fullMapIssue(value: unknown, startingCount: number): string | null {
  if (!value || typeof value !== 'object') return 'A complete map is required.'
  const map = value as FullMap
  if (Object.keys(map).length !== 8 || !isFullMapVersion(map.version) ||
      typeof map.seed !== 'string' || !/^mulberry32-1:(0|[1-9][0-9]{0,9})$/.test(map.seed) ||
      Number(map.seed.slice(13)) > 0xffffffff ||
      !validFullMapDimensions(map.width, map.height, map.neutralWidth)) return 'Invalid complete-map version, seed or dimensions.'
  const stride = map.width + map.neutralWidth
  if (typeof map.terrain !== 'string' || map.terrain.length !== stride * map.height || /[^0-5]/.test(map.terrain) ||
      typeof map.ownership !== 'string' || map.ownership.length !== map.width * map.height || /[^0-2]/.test(map.ownership)) {
    return 'Invalid complete-map terrain or ownership.'
  }
  for (let y = 0; y < map.height; y++) {
    if (/[45]/.test(map.terrain.slice(y * stride + map.width, (y + 1) * stride))) return 'Neutral terrain cannot contain deposits or fertile soil.'
  }
  const starting: Coord[] = []
  const acquired: Coord[] = []
  for (let i = 0; i < map.ownership.length; i++) {
    const cell = { x: i % map.width, y: Math.floor(i / map.width) }
    if (map.ownership[i] === '1') starting.push(cell)
    if (map.ownership[i] === '2') acquired.push(cell)
  }
  if (!starting.length || starting.length !== startingCount || acquired.length !== map.acquired ||
      !isOrthogonallyConnected(starting) || !isOrthogonallyConnected([...starting, ...acquired])) {
    return 'Invalid complete-map starting or acquired ownership.'
  }
  return null
}
