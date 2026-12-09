import type { Rng } from '../../sim/rng'
import { normalizeShape } from '../geometry'
import type { Parcel } from '../types'
import { validateParcel } from '../validate'
import { rasterize } from './grid'
import { validateParcelParams } from './params'
import { sampleShape } from './parcelShapes'
import { pickWeighted, takeStream } from './random'
import { assignTerrain, resolveWeights } from './terrain'
import { PARCEL_SHAPE_KINDS, TerritoryGenerationError } from './types'
import type { ParcelParams, ParcelShapeKind } from './types'

export type ParcelResult = { parcel: Parcel; kind: ParcelShapeKind }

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
  return { parcel, kind }
}
