import {
  MAX_TERRITORY_DIMENSION,
  TERRAIN_KINDS,
  boundingRect,
  ownedTiles,
  validateTerritory,
  type Coord,
  type OwnedTile,
  type Rect,
  type TerrainKind,
  type Territory,
  type TerritoryLimits,
  type TerritoryRejection,
} from '../territory'
import { mapTiles, type FullMap } from '../territory/fullMap'
import { localToWorldCell, type BattlefieldSide, type CityRegion } from './geometry'

/** Safety ceilings for assembly storage. Final balance and combat budget are separate. */
export const BATTLEFIELD_LIMITS = Object.freeze({
  maxWidth: 2 * MAX_TERRITORY_DIMENSION + 64,
  maxHeight: MAX_TERRITORY_DIMENSION,
})
const CITY_LIMITS = { maxWidth: MAX_TERRITORY_DIMENSION, maxHeight: MAX_TERRITORY_DIMENSION }

export type BattlefieldParams = Readonly<{
  neutralTiles: number
  minHeight: number
  maxWidth: number
  maxHeight: number
}>

/** Example development parameters. Assembly always requires explicit values. */
export const PROVISIONAL_BATTLEFIELD_PARAMS: BattlefieldParams = Object.freeze({
  neutralTiles: 8,
  minHeight: 12,
  maxWidth: 128,
  maxHeight: 64,
})

export type NeutralTerrain = 'grass' | 'forest' | 'rock' | 'water'
const NEUTRAL_TERRAIN: readonly NeutralTerrain[] = ['grass', 'forest', 'rock', 'water']

export type BattlefieldCell =
  | { readonly region: 'owned-city'; readonly owner: BattlefieldSide; readonly terrain: TerrainKind }
  | { readonly region: 'locked-city'; readonly owner: null; readonly city: BattlefieldSide; readonly terrain: TerrainKind }
  | { readonly region: 'city-gap'; readonly owner: null; readonly city: BattlefieldSide; readonly terrain: 'grass' }
  | { readonly region: 'central-neutral'; readonly owner: null; readonly terrain: NeutralTerrain }
  | { readonly region: 'extra-neutral'; readonly owner: null; readonly city: BattlefieldSide; readonly terrain: NeutralTerrain }

export type WorldOwnedCell = Readonly<Coord & { terrain: TerrainKind }>
export type NeutralTerrainAssignment = Readonly<{ index: number; terrain: NeutralTerrain }>
export type NeutralTerrainResult =
  | { readonly ok: true; readonly battlefield: Battlefield }
  | { readonly ok: false; readonly code: 'invalid-neutral-assignment'; readonly index: number; readonly message: string }

type BattlefieldLayout = Readonly<{
  width: number
  height: number
  cities: readonly [CityRegion, CityRegion]
  neutral: Readonly<Rect>
}>

/** Immutable per-battle geometry and terrain, independent of dynamic occupancy. */
export type Battlefield = Readonly<BattlefieldLayout & {
  indexOf(cell: Readonly<Coord>): number | undefined
  coordinateAt(index: number): Coord | undefined
  terrainAtIndex(index: number): TerrainKind | undefined
  cellAt(cell: Readonly<Coord>): BattlefieldCell | undefined
  ownedCells(side: BattlefieldSide): IterableIterator<WorldOwnedCell>
  withNeutralTerrain(assignments: Iterable<NeutralTerrainAssignment>): NeutralTerrainResult
}>

export type BattlefieldRejection =
  | { ok: false; code: 'incompatible-maps'; message: string }
  | { ok: false; code: 'invalid-parameters'; parameter: keyof BattlefieldParams; message: string }
  | { ok: false; code: 'empty-territory'; side: BattlefieldSide; message: string }
  | { ok: false; code: 'invalid-territory'; side: BattlefieldSide; cause: TerritoryRejection; message: string }
  | { ok: false; code: 'dimensions-exceeded'; width: number; height: number; maxWidth: number; maxHeight: number; message: string }

export type BattlefieldAssemblyResult = { ok: true; battlefield: Battlefield } | BattlefieldRejection

function validInteger(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max
}

function invalidParameter(parameter: keyof BattlefieldParams, min: number, max: number): BattlefieldRejection {
  return { ok: false, code: 'invalid-parameters', parameter, message: `${parameter} must be an integer from ${min} to ${max}.` }
}

function readCity(territory: Territory, side: BattlefieldSide, limits: TerritoryLimits) {
  const check = validateTerritory(territory, limits)
  if (!check.ok) {
    return { ok: false, code: 'invalid-territory', side, cause: check, message: check.message } as const
  }
  const tiles = ownedTiles(territory)
  const bounds = boundingRect(tiles)
  if (!bounds) {
    return { ok: false, code: 'empty-territory', side, message: 'Each city must own at least one tile.' } as const
  }
  return { ok: true, tiles, bounds } as const
}

function cityRegion(side: BattlefieldSide, bounds: Rect, x: number, height: number): CityRegion {
  const y = Math.floor((height - bounds.h) / 2)
  return Object.freeze({
    side,
    localBounds: Object.freeze(bounds),
    worldBounds: Object.freeze({ x, y, w: bounds.w, h: bounds.h }),
  })
}

function paintOwned(codes: Uint8Array, width: number, city: CityRegion, tiles: readonly OwnedTile[]): void {
  for (const tile of tiles) {
    const { x, y } = localToWorldCell(city, tile)
    codes[y * width + x] = TERRAIN_KINDS.indexOf(tile.terrain) + 1
  }
}

/** Project two legal territories. The bounds are checked before allocating the world grid. */
export function assembleBattlefield(
  player: Territory,
  opponent: Territory,
  params: BattlefieldParams,
  cityLimits: TerritoryLimits = CITY_LIMITS,
): BattlefieldAssemblyResult {
  if (!params || !validInteger(params.maxWidth, 2, BATTLEFIELD_LIMITS.maxWidth)) {
    return invalidParameter('maxWidth', 2, BATTLEFIELD_LIMITS.maxWidth)
  }
  if (!validInteger(params.maxHeight, 1, BATTLEFIELD_LIMITS.maxHeight)) {
    return invalidParameter('maxHeight', 1, BATTLEFIELD_LIMITS.maxHeight)
  }
  if (!validInteger(params.minHeight, 1, params.maxHeight)) {
    return invalidParameter('minHeight', 1, params.maxHeight)
  }
  if (!validInteger(params.neutralTiles, 0, BATTLEFIELD_LIMITS.maxWidth - 2)) {
    return invalidParameter('neutralTiles', 0, BATTLEFIELD_LIMITS.maxWidth - 2)
  }

  if (player?.map || opponent?.map) {
    return { ok: false, code: 'incompatible-maps', message: 'Complete maps require fixed battlefield assembly.' }
  }

  const left = readCity(player, 0, cityLimits)
  if (!left.ok) return left
  const right = readCity(opponent, 1, cityLimits)
  if (!right.ok) return right

  const opponentX = left.bounds.w + params.neutralTiles
  const width = opponentX + right.bounds.w
  const height = Math.max(left.bounds.h, right.bounds.h, params.minHeight)
  const { maxWidth, maxHeight } = params
  if (width > maxWidth || height > maxHeight) {
    return {
      ok: false, code: 'dimensions-exceeded', width, height, maxWidth, maxHeight,
      message: `Battlefield ${width}×${height} exceeds the ${maxWidth}×${maxHeight} limit.`,
    }
  }

  const cities = Object.freeze([cityRegion(0, left.bounds, 0, height), cityRegion(1, right.bounds, opponentX, height)] as const)
  const neutral = Object.freeze({ x: left.bounds.w, y: 0, w: params.neutralTiles, h: height })
  const codes = new Uint8Array(width * height)
  paintOwned(codes, width, cities[0], left.tiles)
  paintOwned(codes, width, cities[1], right.tiles)
  return { ok: true, battlefield: makeBattlefield({ width, height, cities, neutral }, codes) }
}

/** Project persistent terrain and its independent ownership layer. */
export function assembleFullMapBattlefield(
  left: FullMap, right: FullMap, limits: Pick<BattlefieldParams, 'maxWidth' | 'maxHeight'>,
): BattlefieldAssemblyResult {
  if (left.width !== right.width || left.height !== right.height || left.neutralWidth !== right.neutralWidth) {
    return { ok: false, code: 'incompatible-maps', message: 'Complete maps must use the same dimensions.' }
  }
  const { height } = left
  const halfWidth = left.width + left.neutralWidth
  const width = 2 * halfWidth
  const { maxWidth, maxHeight } = limits
  if (width > maxWidth || height > maxHeight) {
    return { ok: false, code: 'dimensions-exceeded', width, height, maxWidth, maxHeight,
      message: `Battlefield ${width}×${height} exceeds the ${maxWidth}×${maxHeight} limit.` }
  }
  const cities = Object.freeze([
    cityRegion(0, { x: 0, y: 0, w: left.width, h: height }, 0, height),
    cityRegion(1, { x: 0, y: 0, w: right.width, h: height }, right.width + 2 * right.neutralWidth, height),
  ] as const)
  const neutral = Object.freeze({ x: left.width, y: 0, w: 2 * left.neutralWidth, h: height })
  const terrain = new Uint8Array(width * height)
  const owned = new Uint8Array(terrain.length)
  for (const [side, map] of ([left, right] as const).entries()) {
    for (const tile of mapTiles(map)) {
      const point = localToWorldCell(cities[side], tile)
      const index = point.y * width + point.x
      terrain[index] = TERRAIN_KINDS.indexOf(tile.terrain) + 1
      owned[index] = Number(tile.state === 'owned')
    }
  }
  return { ok: true, battlefield: makeBattlefield({ width, height, cities, neutral }, terrain, owned) }
}

function makeBattlefield(layout: BattlefieldLayout, codes: Uint8Array, owned?: Uint8Array): Battlefield {
  const { width, height, cities, neutral } = layout
  const rightX = cities[1].worldBounds.x
  // Historical gaps have code zero. Full maps store every terrain code and carry a separate ownership mask.
  const terrain = (code: number) => TERRAIN_KINDS[code - 1] ?? 'grass'
  const validIndex = (index: number) => validInteger(index, 0, codes.length - 1)

  function indexOf({ x, y }: Readonly<Coord>): number | undefined {
    if (!validInteger(x, 0, width - 1) || !validInteger(y, 0, height - 1)) return undefined
    return y * width + x
  }

  function coordinateAt(index: number): Coord | undefined {
    if (!validIndex(index)) return undefined
    return { x: index % width, y: Math.floor(index / width) }
  }

  function cellAt(cell: Readonly<Coord>): BattlefieldCell | undefined {
    const index = indexOf(cell)
    if (index === undefined) return undefined
    const code = codes[index]!
    if (cell.x >= neutral.x && cell.x < rightX) {
      return { region: 'central-neutral', owner: null, terrain: terrain(code) as NeutralTerrain }
    }
    const city = cell.x < neutral.x ? 0 : 1
    const rect = cities[city].worldBounds
    if (cell.y < rect.y || cell.y >= rect.y + rect.h) {
      return { region: 'extra-neutral', owner: null, city, terrain: terrain(code) as NeutralTerrain }
    }
    if (owned && !owned[index]) return { region: 'locked-city', owner: null, city, terrain: terrain(code) }
    return code
      ? { region: 'owned-city', owner: city, terrain: terrain(code) }
      : { region: 'city-gap', owner: null, city, terrain: 'grass' }
  }

  function* ownedCells(side: BattlefieldSide): IterableIterator<WorldOwnedCell> {
    const rect = cities[side].worldBounds
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        const code = codes[y * width + x]!
        if (owned ? owned[y * width + x] : code) yield { x, y, terrain: terrain(code) }
      }
    }
  }

  function withNeutralTerrain(assignments: Iterable<NeutralTerrainAssignment>): NeutralTerrainResult {
    let next: Uint8Array | undefined
    for (const { index, terrain: kind } of assignments) {
      const cell = coordinateAt(index)
      const region = cell && cellAt(cell)?.region
      if (owned || (region !== 'central-neutral' && region !== 'extra-neutral') || !NEUTRAL_TERRAIN.includes(kind)) {
        return {
          ok: false, code: 'invalid-neutral-assignment', index,
          message: owned ? 'Persistent neutral terrain cannot be repainted.' : 'Neutral assignments require a central or extra neutral cell and a neutral terrain kind.',
        }
      }
      next ??= codes.slice()
      next[index] = TERRAIN_KINDS.indexOf(kind) + 1
    }
    return { ok: true, battlefield: next ? makeBattlefield(layout, next) : battlefield }
  }

  const battlefield: Battlefield = Object.freeze({
    ...layout,
    indexOf,
    coordinateAt,
    terrainAtIndex: (index: number) => validIndex(index) ? terrain(codes[index]!) : undefined,
    cellAt,
    ownedCells,
    withNeutralTerrain,
  })
  return battlefield
}
