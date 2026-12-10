import { MAX_TERRITORY_DIMENSION, TERRAIN_KINDS } from '../types'
import type { TerrainKind } from '../types'
import { validateLimits } from '../validate'
import { parcelCountIssue, parcelCountOk, parcelIsConstrained } from './parcelConstraints'
import { lSolutionsFor, rectanglePairsFor, steppedBoxesFor } from './parcelShapes'
import { buildCountConstraints, compositionIssue, expectedCounts, solveCounts } from './composition'
import type { BuildableNeed } from './composition'
import { terrainParamsIssue } from './terrain'
import { MAX_WEIGHT, PARCEL_SHAPE_KINDS } from './types'
import type {
  GenerationCheck,
  GenerationErrorCode,
  ParcelParams,
  ParcelShapeKind,
  StartingTerritoryParams,
} from './types'

const MAX_ATTEMPT_BOUND = 10_000
/** Widest `tileRange`, in sizes. Each size costs a scan of the limits' box area, so the bound keeps validation near 512 x (maxWidth x maxHeight) steps. */
export const MAX_TILE_RANGE_SPAN = 512

function fail(code: GenerationErrorCode, message: string): GenerationCheck {
  return { ok: false, code, message }
}

const isInt = (n: unknown, min: number, max = Number.MAX_SAFE_INTEGER): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max

const isFraction = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1

/** Bounding boxes `[width, height]` a starting territory may be carved from, ordered by width then height. */
export function startingBoxes(params: StartingTerritoryParams, count?: number, limit = Infinity): Array<[number, number]> {
  const { limits, shape, buildable } = params
  const n = count ?? (params.tileCount as number)
  const rw = buildable.minRectWidth
  const rh = buildable.minRectHeight
  const boxes: Array<[number, number]> = []
  for (let w = shape.minThickness; w <= limits.maxWidth; w++) {
    for (let h = shape.minThickness; h <= limits.maxHeight; h++) {
      const area = w * h
      if (area < n) continue
      if (n < shape.minFillRatio * area || n > shape.maxFillRatio * area) continue
      if (Math.max(w, h) > shape.maxAspectRatio * Math.min(w, h)) continue
      if (!((w >= rw && h >= rh) || (w >= rh && h >= rw))) continue
      boxes.push([w, h])
      if (boxes.length >= limit) return boxes
    }
  }
  return boxes
}

/** Checks everything that can be decided from the parameters alone. First problem wins. */
export function validateStartingParams(params: StartingTerritoryParams): GenerationCheck {
  if (!params || typeof params !== 'object') return fail('invalid-params', 'Starting territory parameters are required.')
  const limits = validateLimits(params.limits)
  if (!limits.ok) return fail('invalid-params', `limits: ${limits.message}`)
  const { maxWidth, maxHeight } = params.limits
  const range = params.tileRange
  if (range !== undefined) {
    if (params.tileCount !== undefined) return fail('invalid-params', 'Give tileCount or tileRange, not both.')
    if (!range || typeof range !== 'object' || !isInt(range.min, 1) || !isInt(range.max, 1, MAX_TERRITORY_DIMENSION ** 2) || range.min > range.max) {
      return fail('invalid-params', 'tileRange needs integers min and max of at least 1 with min at most max.')
    }
    if (range.max - range.min + 1 > MAX_TILE_RANGE_SPAN) {
      return fail('invalid-params', `tileRange spans ${range.max - range.min + 1} sizes; at most ${MAX_TILE_RANGE_SPAN} are allowed.`)
    }
    if (range.min > maxWidth * maxHeight) {
      return fail('unsatisfiable', `tileRange ${range.min}..${range.max} lies above the ${maxWidth}x${maxHeight} limits (${maxWidth * maxHeight} tiles).`)
    }
  } else {
    if (!isInt(params.tileCount, 1)) return fail('invalid-params', 'tileCount must be a positive integer (or give tileRange).')
    if (params.tileCount > maxWidth * maxHeight) {
      return fail('unsatisfiable', `tileCount ${params.tileCount} exceeds the ${maxWidth}x${maxHeight} limits (${maxWidth * maxHeight} tiles).`)
    }
  }
  if (params.parcelId !== undefined && (typeof params.parcelId !== 'string' || params.parcelId === '')) {
    return fail('invalid-params', 'parcelId must be a non-empty string.')
  }
  if (params.maxAttempts !== undefined && !isInt(params.maxAttempts, 1, MAX_ATTEMPT_BOUND)) {
    return fail('invalid-params', `maxAttempts must be an integer from 1 to ${MAX_ATTEMPT_BOUND}.`)
  }

  const shape = params.shape
  if (!shape || typeof shape !== 'object') return fail('invalid-params', 'shape is required.')
  const ratio = (n: unknown) => typeof n === 'number' && n > 0 && n <= 1
  if (!ratio(shape.minFillRatio) || !ratio(shape.maxFillRatio) || shape.minFillRatio > shape.maxFillRatio) {
    return fail('invalid-params', 'shape.minFillRatio and shape.maxFillRatio must be in (0, 1] with min at most max.')
  }
  if (typeof shape.maxAspectRatio !== 'number' || !Number.isFinite(shape.maxAspectRatio) || shape.maxAspectRatio < 1) {
    return fail('invalid-params', 'shape.maxAspectRatio must be a finite number of at least 1.')
  }
  if (!isInt(shape.minThickness, 1, MAX_TERRITORY_DIMENSION)) {
    return fail('invalid-params', `shape.minThickness must be an integer from 1 to ${MAX_TERRITORY_DIMENSION}.`)
  }

  const buildable = params.buildable
  if (!buildable || typeof buildable !== 'object') return fail('invalid-params', 'buildable is required.')
  if (
    !Array.isArray(buildable.terrains) ||
    buildable.terrains.length === 0 ||
    buildable.terrains.some((t: TerrainKind) => !TERRAIN_KINDS.includes(t)) ||
    new Set(buildable.terrains).size !== buildable.terrains.length
  ) {
    return fail('invalid-params', 'buildable.terrains must list at least one known terrain kind, each at most once.')
  }
  if (!isInt(buildable.minTiles, 0)) return fail('invalid-params', 'buildable.minTiles must be an integer of at least 0.')
  if (!isInt(buildable.minRectWidth, 1) || !isInt(buildable.minRectHeight, 1)) {
    return fail('invalid-params', 'buildable.minRectWidth and buildable.minRectHeight must be integers of at least 1.')
  }
  if (buildable.minFraction !== undefined && !isFraction(buildable.minFraction)) {
    return fail('invalid-params', 'buildable.minFraction must be a number from 0 to 1.')
  }
  const terrainIssue = terrainParamsIssue(params.terrain, 'terrain') ?? compositionIssue(params.terrain.composition, 'terrain.composition')
  if (terrainIssue) return fail('invalid-params', terrainIssue)
  const acceptanceIssue = acceptanceParamsIssue(params)
  if (acceptanceIssue) return fail('invalid-params', acceptanceIssue)

  const rw = buildable.minRectWidth
  const rh = buildable.minRectHeight
  const hq = params.headquartersGrass
  if (hq !== undefined) {
    if (!hq || typeof hq !== 'object' || !isInt(hq.width, 1) || !isInt(hq.height, 1)) {
      return fail('invalid-params', 'headquartersGrass needs positive integer width and height.')
    }
    const fitsBlock = (hq.width <= rw && hq.height <= rh) || (hq.width <= rh && hq.height <= rw)
    if (!fitsBlock) {
      return fail('unsatisfiable', `headquartersGrass ${hq.width}x${hq.height} does not fit in the ${rw}x${rh} buildable block.`)
    }
  }
  const fitsLimits = (rw <= maxWidth && rh <= maxHeight) || (rh <= maxWidth && rw <= maxHeight)
  if (!fitsLimits) {
    return fail('unsatisfiable', `A ${rw}x${rh} buildable rectangle does not fit within ${maxWidth}x${maxHeight}.`)
  }
  if (!buildable.terrains.some((t: TerrainKind) => (params.terrain.weights[t] ?? 0) > 0)) {
    return fail('unsatisfiable', 'No buildable terrain has a positive weight, so buildable space cannot be generated.')
  }
  if (range === undefined) {
    const issue = startingSizeIssue(params, params.tileCount as number)
    return issue ? fail('unsatisfiable', issue) : { ok: true }
  }
  if (feasibleStartingSizes(params).length === 0) {
    const first = startingSizeIssue(params, range.min)
    return fail('unsatisfiable', `No tile count in ${range.min}..${range.max} is feasible. Every size fails; the smallest says: ${first}`)
  }
  return { ok: true }
}

/** The tile counts a starting territory may take: the exact count, or every count of the range. */
export function startingSizes(params: StartingTerritoryParams): number[] {
  if (params.tileRange) {
    const out: number[] = []
    for (let n = params.tileRange.min; n <= params.tileRange.max; n++) out.push(n)
    return out
  }
  return [params.tileCount as number]
}

/** The buildable group constraint: the larger of the configured minimum and the reserved rectangle. */
export function startingBuildableNeed(params: StartingTerritoryParams): BuildableNeed {
  const { terrains, minTiles, minFraction, minRectWidth, minRectHeight } = params.buildable
  return { terrains, minTiles: Math.max(minTiles, minRectWidth * minRectHeight), minFraction }
}

/** Whether the constrained (exact-count) terrain path is enabled. Otherwise terrain is sampled tile by tile as before. */
export function startingIsConstrained(params: StartingTerritoryParams): boolean {
  return params.terrain.composition !== undefined || params.buildable.minFraction !== undefined
}

/** Why a starting territory of exactly `n` tiles cannot be generated from the parameters alone, or `null`. */
export function startingSizeIssue(params: StartingTerritoryParams, n: number): string | null {
  const { limits, buildable, shape } = params
  const rw = buildable.minRectWidth
  const rh = buildable.minRectHeight
  const label = params.tileRange ? `A starting territory of ${n} tiles` : `tileCount ${n}`
  if (n > limits.maxWidth * limits.maxHeight) {
    return `${label} exceeds the ${limits.maxWidth}x${limits.maxHeight} limits (${limits.maxWidth * limits.maxHeight} tiles).`
  }
  if (buildable.minTiles > n) return `buildable.minTiles ${buildable.minTiles} exceeds ${params.tileRange ? `the ${n}-tile territory` : `tileCount ${n}`}.`
  if (rw * rh > n) return `A ${rw}x${rh} buildable rectangle needs more than ${params.tileRange ? `the ${n}-tile territory` : `tileCount ${n}`} tiles.`
  if (startingBoxes(params, n, 1).length === 0) {
    return `No bounding box within ${limits.maxWidth}x${limits.maxHeight} fits ${n} tiles with fill ratio ${shape.minFillRatio}..${shape.maxFillRatio}, aspect ratio at most ${shape.maxAspectRatio}, thickness at least ${shape.minThickness} and room for a ${rw}x${rh} buildable rectangle.`
  }
  if (startingIsConstrained(params)) {
    const solved = solveCounts(buildCountConstraints(n, params.terrain, startingBuildableNeed(params)), expectedCounts(params.terrain, n))
    if (!solved.ok && solved.proven) return `${params.tileRange ? `${n} tiles` : `tileCount ${n}`}: ${solved.reason}.`
  }
  return null
}

/** Tile counts that pass `startingSizeIssue`. Never empty for parameters that `validateStartingParams` accepts. */
export function feasibleStartingSizes(params: StartingTerritoryParams): number[] {
  return startingSizes(params).filter((n) => startingSizeIssue(params, n) === null)
}

function acceptanceParamsIssue(params: StartingTerritoryParams): string | null {
  const a = params.acceptance
  if (a === undefined) return null
  if (!a || typeof a !== 'object' || Array.isArray(a)) return 'acceptance must be an object.'
  if (a.minBuildableFraction !== undefined && !isFraction(a.minBuildableFraction)) {
    return 'acceptance.minBuildableFraction must be a number from 0 to 1.'
  }
  for (const key of ['minLargestBuildableRectArea', 'minFrontierTiles'] as const) {
    const v = a[key]
    if (v !== undefined && !isInt(v, 0)) return `acceptance.${key} must be an integer of at least 0.`
  }
  if (a.maxTerrainFraction !== undefined) {
    if (!a.maxTerrainFraction || typeof a.maxTerrainFraction !== 'object' || Array.isArray(a.maxTerrainFraction)) {
      return 'acceptance.maxTerrainFraction must be an object of terrain fractions.'
    }
    for (const [kind, value] of Object.entries(a.maxTerrainFraction)) {
      if (!TERRAIN_KINDS.includes(kind as TerrainKind)) return `acceptance.maxTerrainFraction has unknown terrain "${kind}".`
      if (value !== undefined && !isFraction(value)) return `acceptance.maxTerrainFraction.${kind} must be a number from 0 to 1.`
    }
  }
  return null
}

/** Checks everything that can be decided from the parameters alone, including that every positive-weight shape kind can occur. */
export function validateParcelParams(params: ParcelParams): GenerationCheck {
  if (!params || typeof params !== 'object') return fail('invalid-params', 'Parcel parameters are required.')
  if (typeof params.id !== 'string' || params.id === '') return fail('invalid-params', 'id must be a non-empty string.')
  const cap = MAX_TERRITORY_DIMENSION ** 2
  if (!isInt(params.minTiles, 1, cap) || !isInt(params.maxTiles, 1, cap) || params.minTiles > params.maxTiles) {
    return fail('invalid-params', `minTiles and maxTiles must be integers from 1 to ${cap} with min at most max.`)
  }
  if (!isInt(params.maxWidth, 1, MAX_TERRITORY_DIMENSION) || !isInt(params.maxHeight, 1, MAX_TERRITORY_DIMENSION)) {
    return fail('invalid-params', `maxWidth and maxHeight must be integers from 1 to ${MAX_TERRITORY_DIMENSION}.`)
  }
  const shape = params.shape
  if (!shape || typeof shape !== 'object' || !shape.weights || typeof shape.weights !== 'object') {
    return fail('invalid-params', 'shape.weights is required.')
  }
  let positive = false
  for (const [kind, value] of Object.entries(shape.weights)) {
    if (!PARCEL_SHAPE_KINDS.includes(kind as ParcelShapeKind)) return fail('invalid-params', `shape.weights has unknown kind "${kind}".`)
    if (value === undefined) continue
    if (typeof value !== 'number' || !(value >= 0 && value <= MAX_WEIGHT)) {
      return fail('invalid-params', `shape.weights.${kind} must be a number from 0 to ${MAX_WEIGHT}.`)
    }
    if (value > 0) positive = true
  }
  if (!positive) return fail('invalid-params', 'shape.weights needs at least one positive weight.')
  if (typeof shape.compactMaxAspect !== 'number' || !Number.isFinite(shape.compactMaxAspect) || shape.compactMaxAspect < 1) {
    return fail('invalid-params', 'shape.compactMaxAspect must be a finite number of at least 1.')
  }
  if (typeof shape.elongatedMinAspect !== 'number' || !Number.isFinite(shape.elongatedMinAspect) || shape.elongatedMinAspect <= 1) {
    return fail('invalid-params', 'shape.elongatedMinAspect must be a finite number greater than 1.')
  }
  if (typeof shape.steppedMinFill !== 'number' || !(shape.steppedMinFill >= 0.5 && shape.steppedMinFill < 1)) {
    return fail('invalid-params', 'shape.steppedMinFill must be a number from 0.5 up to, not including, 1.')
  }
  const terrainIssue = terrainParamsIssue(params.terrain, 'terrain') ?? compositionIssue(params.terrain.composition, 'terrain.composition')
  if (terrainIssue) return fail('invalid-params', terrainIssue)

  const constraintIssue = parcelConstraintIssue(params)
  if (constraintIssue) return fail(constraintIssue.code, constraintIssue.message)

  for (const kind of PARCEL_SHAPE_KINDS) {
    if ((shape.weights[kind] ?? 0) > 0 && !shapeKindFeasible(kind, params)) {
      return fail(
        'unsatisfiable',
        `Shape kind "${kind}" has a positive weight but no ${kind} parcel has ${params.minTiles}..${params.maxTiles} tiles within ${params.maxWidth}x${params.maxHeight}. Lower its weight to 0 or relax the constraints.`,
      )
    }
  }
  return { ok: true }
}

/** True when some tile count in range has at least one solution for the kind. */
export function shapeKindFeasible(kind: ParcelShapeKind, params: ParcelParams): boolean {
  for (let n = params.minTiles; n <= params.maxTiles; n++) {
    if (kindHasSolution(kind, n, params)) return true
  }
  return false
}

/** True when the kind has a shape with exactly `n` tiles. For `stepped` this is necessary, not sufficient. */
export function kindHasSolution(kind: ParcelShapeKind, n: number, params: ParcelParams): boolean {
  if (!parcelCountOk(params, n)) return false
  switch (kind) {
    case 'rectangle':
    case 'elongated':
      return rectanglePairsFor(kind, n, params).length > 0
    case 'lShaped':
      return lSolutionsFor(n, params, 1).length > 0
    case 'stepped':
      return steppedBoxesFor(n, params).length > 0
  }
}

function parcelConstraintIssue(params: ParcelParams): { code: GenerationErrorCode; message: string } | null {
  const invalid = (message: string) => ({ code: 'invalid-params' as const, message })
  if (params.maxAttempts !== undefined && !isInt(params.maxAttempts, 1, MAX_ATTEMPT_BOUND)) {
    return invalid(`maxAttempts must be an integer from 1 to ${MAX_ATTEMPT_BOUND}.`)
  }
  const b = params.buildable
  if (b !== undefined) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return invalid('buildable must be an object.')
    if (!Array.isArray(b.terrains) || b.terrains.length === 0 || b.terrains.some((t: TerrainKind) => !TERRAIN_KINDS.includes(t)) || new Set(b.terrains).size !== b.terrains.length) {
      return invalid('buildable.terrains must list at least one known terrain kind, each at most once.')
    }
    if (b.minTiles !== undefined && !isInt(b.minTiles, 0)) return invalid('buildable.minTiles must be an integer of at least 0.')
    if (b.minFraction !== undefined && !isFraction(b.minFraction)) return invalid('buildable.minFraction must be a number from 0 to 1.')
    if (b.rects !== undefined) {
      if (!Array.isArray(b.rects)) return invalid('buildable.rects must be an array.')
      for (const [i, r] of b.rects.entries()) {
        if (!r || typeof r !== 'object' || !isInt(r.minParcelTiles, 1) || !isInt(r.width, 1) || !isInt(r.height, 1)) {
          return invalid(`buildable.rects[${i}] needs integer minParcelTiles, width and height of at least 1.`)
        }
      }
    }
  }
  const composition = compositionIssue(params.terrain.composition, 'terrain.composition')
  if (composition) return invalid(composition)
  if (!parcelIsConstrained(params)) return null

  if (b && !b.terrains.some((t: TerrainKind) => (params.terrain.weights[t] ?? 0) > 0)) {
    return { code: 'unsatisfiable', message: 'No buildable terrain has a positive weight, so buildable space cannot be generated.' }
  }
  let first: string | null = null
  for (let n = params.minTiles; n <= params.maxTiles; n++) {
    const issue = parcelCountIssue(params, n)
    if (issue === null) return null
    first ??= issue
  }
  return { code: 'unsatisfiable', message: `No tile count in ${params.minTiles}..${params.maxTiles} satisfies the terrain and construction constraints. Smallest count: ${first}.` }
}
