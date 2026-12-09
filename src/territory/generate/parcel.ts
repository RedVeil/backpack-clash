import type { Rng } from '../../sim/rng'
import { normalizeShape } from '../geometry'
import type { Parcel, TerrainKind } from '../types'
import { validateParcel } from '../validate'
import { rasterize, rectanglePositions } from './grid'
import { validateParcelParams } from './params'
import { parcelBuildableNeed, parcelIsConstrained, parcelRectFor } from './parcelConstraints'
import { constructionProblems } from './verify'
import { assignCounted, buildCountConstraints, compositionViolations, sampleTargetCounts, solveCounts } from './composition'
import { sampleShape } from './parcelShapes'
import { pickWeighted, randomInt, takeStream } from './random'
import { assignTerrain, resolveWeights } from './terrain'
import { DEFAULT_MAX_ATTEMPTS, PARCEL_SHAPE_KINDS, TerritoryGenerationError } from './types'
import type { ParcelParams, ParcelShapeKind } from './types'

export type ParcelResult = {
  parcel: Parcel
  kind: ParcelShapeKind
  /** Shape attempts used, starting at 1. Always 1 when no constraints are enabled. */
  attempts: number
}

/**
 * One deterministic parcel for the land market.
 *
 * The parcel has status `new`, rotation 0, origin (0, 0), the caller's `id`,
 * a normalized row-major shape of `minTiles` to `maxTiles` tiles that fits
 * `maxWidth` x `maxHeight`, is orthogonally connected, and has passed
 * `validateParcel`. It is not checked against any territory: whether and where
 * it fits is `enumeratePlacements`' job.
 *
 * Draws exactly one value from `rng`, so a sequence of calls is stable when
 * an earlier call's parameters change. Throws `TerritoryGenerationError` for
 * invalid or unsatisfiable parameters. It never returns an invalid parcel.
 */
export function generateParcel(rng: Rng, params: ParcelParams): Parcel {
  return generateParcelDetailed(rng, params).parcel
}

/** Same as `generateParcel`, and also reports which shape kind was drawn. */
export function generateParcelDetailed(rng: Rng, params: ParcelParams): ParcelResult {
  const check = validateParcelParams(params)
  if (!check.ok) throw new TerritoryGenerationError(check.code, check.message)

  const stream = takeStream(rng)
  if (parcelIsConstrained(params)) return generateConstrainedParcel(stream, params)
  const shapeRng = stream.derive('shape')
  const terrainRng = stream.derive('terrain')

  const kind = PARCEL_SHAPE_KINDS[pickWeighted(shapeRng, PARCEL_SHAPE_KINDS.map((k) => params.shape.weights[k] ?? 0))]
  const coords = sampleShape(shapeRng, kind, params)
  if (!coords) {
    throw new TerritoryGenerationError(
      'attempts-exhausted',
      `Could not draw a "${kind}" parcel with ${params.minTiles}..${params.maxTiles} tiles within ${params.maxWidth}x${params.maxHeight}.`,
    )
  }
  const weights = resolveWeights(terrainRng, params.terrain)
  const tiles = assignTerrain(terrainRng, normalizeShape(coords), weights, params.terrain.clustering)
  const parcel: Parcel = { id: params.id, tiles, x: 0, y: 0, rot: 0, status: 'new' }

  const valid = validateParcel(parcel, { maxWidth: params.maxWidth, maxHeight: params.maxHeight })
  const grid = rasterize(tiles)
  if (!valid.ok || tiles.length < params.minTiles || tiles.length > params.maxTiles || !grid || grid.x !== 0 || grid.y !== 0) {
    throw new TerritoryGenerationError(
      'internal-invalid',
      `Generated parcel failed validation: ${valid.ok ? `${tiles.length} tiles or placement out of range` : `${valid.code}: ${valid.message}`}`,
    )
  }
  return { parcel, kind, attempts: 1 }
}

/**
 * Constrained path. Each attempt draws a kind and a shape whose tile count is
 * already known to admit an integer composition, checks that the shape can hold
 * the required buildable rectangle (L and stepped shapes may not), solves the
 * counts, reserves the rectangle and assigns terrain. Bounded by `maxAttempts`.
 */
function generateConstrainedParcel(root: Rng, params: ParcelParams): ParcelResult {
  const maxAttempts = params.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  let lastReason = 'no attempt ran'
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const stream = root.derive(`attempt:${attempt}`)
    const shapeRng = stream.derive('shape')
    const terrainRng = stream.derive('terrain')

    const kind = PARCEL_SHAPE_KINDS[pickWeighted(shapeRng, PARCEL_SHAPE_KINDS.map((k) => params.shape.weights[k] ?? 0))]
    const sampled = sampleShape(shapeRng, kind, params)
    if (!sampled) {
      lastReason = `no "${kind}" shape could be drawn`
      continue
    }
    const coords = normalizeShape(sampled)
    const n = coords.length

    let reserved: { rect: { x: number; y: number; w: number; h: number }; kinds: readonly TerrainKind[] } | undefined
    const need = parcelRectFor(params, n)
    if (need) {
      const grid = rasterize(coords) as NonNullable<ReturnType<typeof rasterize>>
      const spots = [
        ...rectanglePositions(grid, need.width, need.height).map((p) => ({ ...p, w: need.width, h: need.height })),
        ...(need.width === need.height ? [] : rectanglePositions(grid, need.height, need.width).map((p) => ({ ...p, w: need.height, h: need.width }))),
      ]
      if (spots.length === 0) {
        lastReason = `a ${kind} parcel of ${n} tiles has no ${need.width}x${need.height} rectangle`
        continue
      }
      reserved = { rect: spots[randomInt(terrainRng, spots.length)], kinds: params.buildable?.terrains ?? [] }
    }

    const constraints = buildCountConstraints(n, params.terrain, parcelBuildableNeed(params, n))
    const solved = solveCounts(constraints, sampleTargetCounts(terrainRng, params.terrain, n))
    if (!solved.ok) {
      lastReason = solved.reason
      continue
    }
    const tiles = assignCounted(terrainRng, coords, solved.counts, params.terrain.clustering, reserved)
    const broken = compositionViolations(tiles, constraints)
    if (params.buildable) {
      broken.push(
        ...constructionProblems(tiles, {
          terrains: params.buildable.terrains,
          minTiles: params.buildable.minTiles ?? 0,
          minFraction: params.buildable.minFraction,
          rects: need ? [need] : [],
        }),
      )
    }
    const parcel: Parcel = { id: params.id, tiles, x: 0, y: 0, rot: 0, status: 'new' }
    const valid = validateParcel(parcel, { maxWidth: params.maxWidth, maxHeight: params.maxHeight })
    if (broken.length > 0 || !valid.ok || n < params.minTiles || n > params.maxTiles) {
      throw new TerritoryGenerationError(
        'internal-invalid',
        `Generated parcel failed its checks: ${broken.join('; ') || (valid.ok ? `${n} tiles out of range` : `${valid.code}: ${valid.message}`)}`,
      )
    }
    return { parcel, kind, attempts: attempt + 1 }
  }
  throw new TerritoryGenerationError(
    'attempts-exhausted',
    `No acceptable parcel after ${maxAttempts} attempt${maxAttempts === 1 ? '' : 's'}. Last reason: ${lastReason}.`,
  )
}
