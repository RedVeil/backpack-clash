import type { Rng } from '../../sim/rng'
import { isFullMapVersion, MAP_DIRECTIONS, mapIndex, validFullMapDimensions, type FullMap, type FullMapVersion } from '../fullMap'
import { isOrthogonallyConnected, normalizeShape, type Coord, type Territory } from '..'
import { TERRAIN_KINDS, type TerrainKind } from '../types'
import { carveBox } from './carve'
import { growCluster } from './cluster'
import { buildCountConstraints, compositionIssue, compositionViolations, expectedCounts, minCount, sampleTargetCounts, solveCounts } from './composition'
import { largestRectangle, rasterize, rectanglePositions } from './grid'
import { feasibleStartingSizes, startingBoxes } from './params'
import { randomInt, shuffle } from './random'
import { terrainParamsIssue } from './terrain'
import { TerritoryGenerationError, type StartingTerritoryParams, type TerrainParams, type TileRange } from './types'
import { constructionProblems } from './verify'

type ClusterTerrain = Omit<TerrainParams, 'clustering'> & {
  groups: Readonly<Partial<Record<Exclude<TerrainKind, 'grass'>, TileRange>>>
}

export type FullMapConfig = Readonly<{
  version: FullMapVersion
  width: number
  height: number
  neutralWidth: number
  land: ClusterTerrain
  neutral: ClusterTerrain
  maxAttempts: number
  pricing: Readonly<{ basePrice: number; priceIncreaseInterval: number; priceIncreaseAmount: number }>
  freeUnlocksPerReward: number
}>

function groupAllows(range: TileRange | undefined, count: number): boolean {
  return count === 0 || Boolean(range && Math.ceil(count / range.max) * range.min <= count)
}

function regionCounts(width: number, height: number, params: ClusterTerrain, buildable?: StartingTerritoryParams['buildable']) {
  return buildCountConstraints(width * height, { ...params, clustering: 1 }, buildable)
}

export function fullMapConfigIssue(value: unknown, starting: StartingTerritoryParams): string | null {
  if (!value || typeof value !== 'object') return 'Full-map settings must be an object.'
  const p = value as FullMapConfig
  if (Object.keys(p).length !== 9 || !isFullMapVersion(p.version) ||
      !validFullMapDimensions(p.width, p.height, p.neutralWidth)) return 'Invalid full-map settings, version or dimensions.'
  if (!Number.isSafeInteger(p.maxAttempts) || p.maxAttempts < 1 || p.maxAttempts > 1000) return 'Invalid generation attempt limit.'
  const pricing = p.pricing
  if (!pricing || Object.keys(pricing).length !== 3 ||
      ![pricing.basePrice, pricing.priceIncreaseAmount, pricing.priceIncreaseInterval, p.freeUnlocksPerReward]
        .every(n => Number.isSafeInteger(n) && n >= 0) || pricing.priceIncreaseInterval < 1 ||
      !Number.isSafeInteger(pricing.basePrice + Math.floor(p.width * p.height / pricing.priceIncreaseInterval) * pricing.priceIncreaseAmount)) {
    return 'Invalid full-map pricing or free-unlock settings.'
  }
  const start = { ...starting, limits: { maxWidth: p.width, maxHeight: p.height } }
  const sizes = feasibleStartingSizes(start)
  if (!sizes.length || sizes.at(-1)! >= p.width * p.height) return 'The map must fit a starting territory and leave purchasable land.'
  for (const [label, region, width] of [['land', p.land, p.width], ['neutral', p.neutral, p.neutralWidth]] as const) {
    const terrain = region && { ...region, clustering: 1 }
    const issue = terrainParamsIssue(terrain, label) ?? compositionIssue(region.composition, `${label}.composition`)
    if (issue) return issue
    if (Object.keys(region).some(key => !['weights', 'weightJitter', 'composition', 'groups'].includes(key)) ||
        !region.groups || typeof region.groups !== 'object' || Array.isArray(region.groups)) return `Invalid ${label} terrain groups.`
    if (label === 'neutral' && ((region.weights.fertile ?? 0) > 0 || (region.weights.mineral ?? 0) > 0)) {
      return 'Neutral terrain permits grass, forest, rock and water.'
    }
    for (const [name, range] of Object.entries(region.groups)) {
      if (!(TERRAIN_KINDS.slice(1) as readonly string[]).includes(name) || !range || Object.keys(range).length !== 2 ||
          !Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max) || range.min < 1 ||
          range.max < range.min || range.max > width * p.height) return `Invalid group size for ${label} ${name}.`
    }
    for (const kind of TERRAIN_KINDS.slice(1) as Exclude<TerrainKind, 'grass'>[]) {
      if ((region.weights[kind] ?? 0) > 0 && !region.groups[kind]) return `Missing group sizes for ${label} ${kind}.`
    }
    const counts = regionCounts(width, p.height, region, label === 'land' ? starting.buildable : undefined)
    if (label === 'land') counts.lo[0] = Math.max(counts.lo[0], starting.buildable.minRectWidth * starting.buildable.minRectHeight)
    const solved = solveCounts(counts, expectedCounts(terrain, counts.total),
      (i, n) => i === 0 || groupAllows(region.groups[TERRAIN_KINDS[i] as Exclude<TerrainKind, 'grass'>], n))
    if (!solved.ok) return `Invalid ${label} terrain allocation: ${solved.reason}.`
  }
  return null
}

function neighbors(width: number, height: number, index: number): number[] {
  const x = index % width
  const y = Math.floor(index / width)
  return MAP_DIRECTIONS.flatMap(step => {
    const neighbor = mapIndex(width, height, { x: x + step.x, y: y + step.y })
    return neighbor === undefined ? [] : [neighbor]
  })
}

/** An allocated group is grown from a seed, with a one-cell separation from other groups of its kind. */
function paintRegion(
  rng: Rng, width: number, height: number, params: ClusterTerrain, reserved: readonly number[] = [],
  buildable?: StartingTerritoryParams['buildable'],
): Uint8Array | null {
  const bounds = regionCounts(width, height, params, buildable)
  bounds.lo[0] = Math.max(bounds.lo[0], reserved.length)
  const solved = solveCounts(bounds, sampleTargetCounts(rng, { ...params, clustering: 1 }, bounds.total),
    (i, n) => i === 0 || groupAllows(params.groups[TERRAIN_KINDS[i] as Exclude<TerrainKind, 'grass'>], n))
  if (!solved.ok) return null
  const result = new Uint8Array(bounds.total)
  const cells = Array.from(result.keys())
  const adjacency = cells.map(index => neighbors(width, height, index))
  const reserve = new Set(reserved)
  const groups: { kind: number; size: number }[] = []
  for (const [kind, count] of solved.counts.entries()) {
    if (!kind || !count) continue
    const range = params.groups[TERRAIN_KINDS[kind] as Exclude<TerrainKind, 'grass'>]!
    let left = count
    while (left) {
      const sizes = Array.from({ length: Math.min(left, range.max) - range.min + 1 }, (_, i) => i + range.min)
        .filter(size => groupAllows(range, left - size))
      const size = sizes[randomInt(rng, sizes.length)]
      groups.push({ kind, size })
      left -= size
    }
  }
  shuffle(rng, groups)
  groups.sort((a, b) => b.size - a.size)
  for (const { kind, size } of groups) {
    const allowed = (i: number) => result[i] === 0 && !reserve.has(i) && !adjacency[i].some(j => result[j] === kind)
    shuffle(rng, cells)
    let grown = false
    for (const start of cells) {
      if (!allowed(start)) continue
      const frontier: number[] = []
      const claimed: number[] = []
      const claim = (i: number) => {
        result[i] = 255
        claimed.push(i)
        for (const j of adjacency[i]) if (allowed(j)) frontier.push(j)
      }
      claim(start)
      growCluster(rng, size, frontier, allowed, claim)
      grown = claimed.length === size
      for (const i of claimed) result[i] = grown ? kind : 0
      if (grown) break
    }
    if (!grown) return null
  }
  return result
}

function startingShape(rng: Rng, p: FullMapConfig, starting: StartingTerritoryParams, sizes: readonly number[]) {
  const count = sizes[randomInt(rng, sizes.length)]
  const boxes = startingBoxes(starting, count)
  const [w, h] = boxes[randomInt(rng, boxes.length)]
  const shape = carveBox(rng, w, h, w * h - count, starting.shape.minThickness)
  if (!shape) return null
  const cells = normalizeShape(shape).map(({ x, y }) => ({ x, y: y + Math.floor((p.height - h) / 2) }))
  const grid = rasterize(cells)!
  const { minRectWidth, minRectHeight } = starting.buildable
  const spots = rectanglePositions(grid, minRectWidth, minRectHeight).map(cell => ({ ...cell, w: minRectWidth, h: minRectHeight }))
  if (minRectWidth !== minRectHeight) {
    spots.push(...rectanglePositions(grid, minRectHeight, minRectWidth).map(cell => ({ ...cell, w: minRectHeight, h: minRectWidth })))
  }
  if (!spots.length) return null
  // Reserve the buildable rectangle nearest the starting area's centre.
  const score = ({ x, y, w, h }: (typeof spots)[number]) =>
    (2 * (x - grid.x) + w - grid.w) ** 2 + (2 * (y - grid.y) + h - grid.h) ** 2
  const spot = spots.sort((a, b) => score(a) - score(b))[0]
  const reserved = Array.from({ length: spot.w * spot.h }, (_, i) =>
    (spot.y + Math.floor(i / spot.w)) * p.width + spot.x + i % spot.w)
  return { cells, reserved }
}

function viableStart(cells: readonly Coord[], land: Uint8Array, width: number, starting: StartingTerritoryParams) {
  const tiles = cells.map(cell => ({ ...cell, terrain: TERRAIN_KINDS[land[cell.y * width + cell.x]] }))
  const counts = buildCountConstraints(tiles.length, starting.terrain, starting.buildable)
  if (compositionViolations(tiles, counts).length) return false
  const acceptance = starting.acceptance
  if (acceptance?.maxTerrainFraction && Object.entries(acceptance.maxTerrainFraction).some(([kind, limit]) =>
    tiles.filter(tile => tile.terrain === kind).length / tiles.length > limit)) return false
  if (acceptance?.minFrontierTiles) {
    const grid = rasterize(cells)!
    const frontier = cells.filter(cell => MAP_DIRECTIONS.some(step => {
      const i = mapIndex(grid.w, grid.h, { x: cell.x - grid.x + step.x, y: cell.y - grid.y + step.y })
      return i === undefined || grid.cells[i] === 0
    }))
    if (frontier.length < acceptance.minFrontierTiles) return false
  }
  return constructionProblems(tiles, {
    terrains: starting.buildable.terrains,
    minTiles: Math.max(starting.buildable.minTiles, minCount(acceptance?.minBuildableFraction ?? 0, tiles.length)),
    minFraction: starting.buildable.minFraction,
    rects: [{ width: starting.buildable.minRectWidth, height: starting.buildable.minRectHeight }],
  }).length === 0 && (!acceptance?.minLargestBuildableRectArea ||
    largestBuildableArea(tiles, starting) >= acceptance.minLargestBuildableRectArea)
}

function largestBuildableArea(tiles: readonly (Coord & { terrain: TerrainKind })[], starting: StartingTerritoryParams): number {
  const grid = rasterize(tiles, tile => starting.buildable.terrains.includes(tile.terrain))!
  const rect = largestRectangle(grid)
  return rect ? rect.w * rect.h : 0
}

/** The connected passable area must reach a majority of seam rows so any two halves have a common crossing. */
function viableGeography(terrain: string, width: number, height: number): boolean {
  const open: Coord[] = []
  let seam = 0
  for (let i = 0; i < terrain.length; i++) {
    if (terrain[i] === '2' || terrain[i] === '3') continue
    const x = i % width
    open.push({ x, y: Math.floor(i / width) })
    if (x === width - 1) seam++
  }
  return seam > height / 2 && isOrthogonallyConnected(open)
}

export function generateFullMap(rng: Rng, p: FullMapConfig, params: StartingTerritoryParams, seed = rng.seed): {
  territory: Territory; attempts: number
} {
  const issue = fullMapConfigIssue(p, params)
  if (issue) throw new TerritoryGenerationError('invalid-params', issue)
  const starting = { ...params, limits: { maxWidth: p.width, maxHeight: p.height } }
  const sizes = feasibleStartingSizes(starting)
  for (let attempt = 1; attempt <= p.maxAttempts; attempt++) {
    const stream = rng.derive(`${p.version}:${attempt}`)
    const shape = startingShape(stream.derive('shape'), p, starting, sizes)
    if (!shape) continue
    const land = paintRegion(stream.derive('land'), p.width, p.height, p.land, shape.reserved, starting.buildable)
    if (!land || !viableStart(shape.cells, land, p.width, starting)) continue
    const neutral = paintRegion(stream.derive('neutral'), p.neutralWidth, p.height, p.neutral)
    if (!neutral) continue
    let terrain = ''
    for (let y = 0; y < p.height; y++) {
      terrain += land.subarray(y * p.width, (y + 1) * p.width).join('')
      terrain += neutral.subarray(y * p.neutralWidth, (y + 1) * p.neutralWidth).join('')
    }
    if (!viableGeography(terrain, p.width + p.neutralWidth, p.height)) continue
    const owned = Array.from({ length: p.width * p.height }, () => '0')
    for (const { x, y } of shape.cells) owned[y * p.width + x] = '1'
    const map: FullMap = Object.freeze({
      version: p.version, seed, width: p.width, height: p.height, neutralWidth: p.neutralWidth,
      terrain, ownership: owned.join(''), acquired: 0,
    })
    return { territory: { map, startingTileCount: shape.cells.length, parcels: [] }, attempts: attempt }
  }
  throw new TerritoryGenerationError('attempts-exhausted', `No viable complete map after ${p.maxAttempts} attempts.`)
}
