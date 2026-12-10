import type { Rng } from '../../sim/rng'
import { normalizeShape } from '../geometry'
import type { Parcel, ParcelTile, TerrainKind, Territory } from '../types'
import { TERRAIN_KINDS } from '../types'
import { validateTerritory } from '../validate'
import { carveBox } from './carve'
import { rasterize, rectanglePositions } from './grid'
import { measureTerritory } from './metrics'
import type { TerritoryMetrics } from './metrics'
import { feasibleStartingSizes, startingBoxes, startingBuildableNeed, startingIsConstrained, validateStartingParams } from './params'
import { constructionProblems } from './verify'
import { assignCounted, buildCountConstraints, compositionViolations, sampleTargetCounts, solveCounts } from './composition'
import type { CountConstraints } from './composition'
import { randomInt, shuffle, takeStream } from './random'
import { assignTerrain, baseWeights, buildableWeights, drawTerrain, resolveWeights } from './terrain'
import { DEFAULT_MAX_ATTEMPTS, TerritoryGenerationError } from './types'
import type { StartingAcceptance, StartingTerritoryParams } from './types'

function headquartersGrassSize(params: StartingTerritoryParams): { w: number; h: number } {
  const reserve = params.headquartersGrass
  return reserve ? { w: reserve.width, h: reserve.height } : { w: params.buildable.minRectWidth, h: params.buildable.minRectHeight }
}

function grassReservationRect(
  rng: Rng,
  spot: { x: number; y: number; w: number; h: number },
  size: { w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  const offX = spot.w > size.w ? randomInt(rng, spot.w - size.w + 1) : 0
  const offY = spot.h > size.h ? randomInt(rng, spot.h - size.h + 1) : 0
  return { x: spot.x + offX, y: spot.y + offY, w: size.w, h: size.h }
}

function tileInRect(tile: { x: number; y: number }, rect: { x: number; y: number; w: number; h: number }): boolean {
  return tile.x >= rect.x && tile.x < rect.x + rect.w && tile.y >= rect.y && tile.y < rect.y + rect.h
}

export type StartingTerritoryResult = {
  territory: Territory
  metrics: TerritoryMetrics
  /** Attempts used, starting at 1. */
  attempts: number
}

/**
 * One deterministic starting territory.
 *
 * The result is one `committed` parcel at (0, 0), rotation 0, with exactly
 * `tileCount` tiles (or a count drawn from `tileRange`), `startingTileCount` equal to that count, and it
 * has passed `validateTerritory` with `params.limits`.
 *
 * Draws exactly one value from `rng`. Two callers that start from equal seeds
 * and equal parameters get equal territories. Throws `TerritoryGenerationError`
 * for invalid or unsatisfiable parameters, and when `maxAttempts` attempts end
 * without an acceptable result. It never returns an invalid territory.
 */
export function generateStartingTerritory(rng: Rng, params: StartingTerritoryParams): Territory {
  return generateStartingTerritoryDetailed(rng, params).territory
}

export function generateStartingTerritoryDetailed(rng: Rng, params: StartingTerritoryParams): StartingTerritoryResult {
  const check = validateStartingParams(params)
  if (!check.ok) throw new TerritoryGenerationError(check.code, check.message)

  const root = takeStream(rng)
  const maxAttempts = params.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const { buildable } = params
  const constrained = startingIsConstrained(params)
  const sizes = feasibleStartingSizes(params)
  const pools = new Map<number, Array<[number, number]>>()
  const countConstraints = new Map<number, CountConstraints>()
  let lastReason = 'no attempt ran'
  let made = 0

  for (let attempt = 0; attempt < maxAttempts && sizes.length > 0; attempt++) {
    made++
    const stream = root.derive(`attempt:${attempt}`)
    const shapeRng = stream.derive('shape')
    const terrainRng = stream.derive('terrain')

    const tileCount = params.tileRange ? sizes[randomInt(stream.derive('size'), sizes.length)] : sizes[0]
    let boxes = pools.get(tileCount)
    if (!boxes) pools.set(tileCount, (boxes = startingBoxes(params, tileCount)))
    const pick = randomInt(shapeRng, boxes.length)
    const [w, h] = boxes[pick]
    const carved = carveBox(shapeRng, w, h, w * h - tileCount, params.shape.minThickness)
    if (!carved) {
      boxes.splice(pick, 1)
      lastReason = `a ${w}x${h} box could not be carved down to ${tileCount} tiles with thickness ${params.shape.minThickness}`
      if (boxes.length === 0) sizes.splice(sizes.indexOf(tileCount), 1)
      continue
    }
    const coords = normalizeShape(carved)

    const grid = rasterize(coords)
    const rectW = buildable.minRectWidth
    const rectH = buildable.minRectHeight
    const spots = [
      ...rectanglePositions(grid!, rectW, rectH).map((p) => ({ ...p, w: rectW, h: rectH })),
      ...(rectW === rectH ? [] : rectanglePositions(grid!, rectH, rectW).map((p) => ({ ...p, w: rectH, h: rectW }))),
    ]
    if (spots.length === 0) {
      lastReason = `the carved shape has no ${rectW}x${rectH} rectangle`
      continue
    }

    const spot = spots[randomInt(terrainRng, spots.length)]
    const grassRect = grassReservationRect(terrainRng, spot, headquartersGrassSize(params))
    const headquartersReserve = { rect: grassRect, kinds: ['grass' as const] as readonly TerrainKind[] }

    let tiles: ParcelTile[]
    if (constrained) {
      let cc = countConstraints.get(tileCount)
      if (!cc) {
        cc = buildCountConstraints(tileCount, params.terrain, startingBuildableNeed(params))
        countConstraints.set(tileCount, cc)
      }
      const solved = solveCounts(cc, sampleTargetCounts(terrainRng, params.terrain, tileCount))
      if (!solved.ok) {
        lastReason = solved.reason
        continue
      }
      tiles = assignCounted(terrainRng, coords, solved.counts, params.terrain.clustering, headquartersReserve)
      const broken = compositionViolations(tiles, cc)
      if (broken.length > 0) {
        lastReason = `headquarters grass reservation broke composition: ${broken.join('; ')}`
        continue
      }
    } else {
      const weights = resolveWeights(terrainRng, params.terrain)
      const forBuildable = buildableWeights(weights, baseWeights(params.terrain), buildable.terrains)
      tiles = assignTerrain(terrainRng, coords, weights, params.terrain.clustering)

      for (const t of tiles) {
        if (tileInRect(t, grassRect)) t.terrain = 'grass'
        else if (tileInRect(t, spot)) t.terrain = drawTerrain(terrainRng, forBuildable)
      }
      topUpBuildable(terrainRng, tiles, buildable.terrains, buildable.minTiles, forBuildable)
    }

    const parcel: Parcel = { id: params.parcelId ?? 'starting', tiles, x: 0, y: 0, rot: 0, status: 'committed' }
    const territory: Territory = { startingTileCount: tileCount, parcels: [parcel] }
    const metrics = measureTerritory(territory, { limits: params.limits, buildableTerrains: buildable.terrains })
    const violations = acceptanceViolations(metrics, params.acceptance)
    if (violations.length > 0) {
      lastReason = violations.join('; ')
      continue
    }

    const broken = constructionProblems(tiles, {
      terrains: buildable.terrains,
      minTiles: buildable.minTiles,
      minFraction: buildable.minFraction,
      rects: [{ width: buildable.minRectWidth, height: buildable.minRectHeight }],
    })
    if (broken.length > 0) throw new TerritoryGenerationError('internal-invalid', `Generated territory broke its construction guarantees: ${broken.join('; ')}`)
    const valid = validateTerritory(territory, params.limits)
    if (!valid.ok) throw new TerritoryGenerationError('internal-invalid', `Generated territory failed validation: ${valid.code}: ${valid.message}`)
    return { territory, metrics, attempts: attempt + 1 }
  }
  throw new TerritoryGenerationError(
    'attempts-exhausted',
    `No acceptable starting territory after ${made} attempt${made === 1 ? '' : 's'} (limit ${maxAttempts}). Last reason: ${lastReason}.`,
  )
}

/**
 * Turns non-buildable tiles into buildable ones, in a random but seeded order,
 * until at least `minTiles` are buildable. Constructive: it never discards.
 */
function topUpBuildable(
  rng: Rng,
  tiles: ParcelTile[],
  buildable: readonly TerrainKind[],
  minTiles: number,
  buildableWeights: readonly number[],
): void {
  const have = tiles.filter((t) => buildable.includes(t.terrain)).length
  if (have >= minTiles) return
  const blocked = shuffle(
    rng,
    tiles.filter((t) => !buildable.includes(t.terrain)),
  )
  for (const t of blocked.slice(0, minTiles - have)) t.terrain = drawTerrain(rng, buildableWeights)
}

/** Reasons a measured territory fails the acceptance constraints. Empty when it passes or none are set. */
export function acceptanceViolations(metrics: TerritoryMetrics, acceptance: StartingAcceptance | undefined): string[] {
  if (!acceptance) return []
  const out: string[] = []
  if (acceptance.minBuildableFraction !== undefined && metrics.buildableFraction < acceptance.minBuildableFraction) {
    out.push(`buildable fraction ${metrics.buildableFraction.toFixed(3)} is below ${acceptance.minBuildableFraction}`)
  }
  const rect = metrics.largestBuildableRect
  const rectArea = rect ? rect.w * rect.h : 0
  if (acceptance.minLargestBuildableRectArea !== undefined && rectArea < acceptance.minLargestBuildableRectArea) {
    out.push(`largest buildable rectangle ${rectArea} is below ${acceptance.minLargestBuildableRectArea}`)
  }
  if (acceptance.minFrontierTiles !== undefined && metrics.expansion.frontierTiles < acceptance.minFrontierTiles) {
    out.push(`${metrics.expansion.frontierTiles} frontier tiles is below ${acceptance.minFrontierTiles}`)
  }
  for (const kind of TERRAIN_KINDS) {
    const limit = acceptance.maxTerrainFraction?.[kind]
    if (limit !== undefined && metrics.terrain[kind] > limit * metrics.totalTiles) {
      out.push(`${kind} is ${(metrics.terrain[kind] / metrics.totalTiles).toFixed(3)} of the territory, above ${limit}`)
    }
  }
  return out
}
