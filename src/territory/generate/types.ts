import type { TerrainKind, TerritoryLimits } from '../types'

export type GenerationErrorCode =
  /** A parameter has the wrong type or lies outside its documented range. */
  | 'invalid-params'
  /** The parameters are well formed but no output can satisfy them. */
  | 'unsatisfiable'
  /** The bounded number of attempts ended without an acceptable result. */
  | 'attempts-exhausted'
  /** A generated value failed the shared validator. This is a generator defect, never returned to a caller. */
  | 'internal-invalid'

export type GenerationCheck = { ok: true } | { ok: false; code: GenerationErrorCode; message: string }

export class TerritoryGenerationError extends Error {
  readonly code: GenerationErrorCode
  constructor(code: GenerationErrorCode, message: string) {
    super(message)
    this.name = 'TerritoryGenerationError'
    this.code = code
  }
}

/** Relative terrain weights. A missing kind has weight 0. Weights need not sum to 1. */
export type TerrainWeights = Partial<Record<TerrainKind, number>>

/** A hard limit on the combined share of several terrain kinds, as fractions of the tiles in 0..1. */
export type TerrainGroupConstraint = {
  kinds: readonly TerrainKind[]
  min?: number
  max?: number
}

/**
 * Hard composition constraints, as inclusive fractions of the tile count in 0..1.
 * Unlike `weights` they are guaranteed: the generator picks integer counts that
 * satisfy every one, or reports a structured failure. See `compositionBounds`
 * for the integer rounding.
 */
export type CompositionConstraints = {
  min?: Partial<Record<TerrainKind, number>>
  max?: Partial<Record<TerrainKind, number>>
  groups?: readonly TerrainGroupConstraint[]
}

export type TerrainParams = {
  weights: TerrainWeights
  /**
   * 0..1. Probability that a tile copies the terrain of its west or north
   * neighbour instead of drawing from the weights. Each tile's marginal
   * distribution is still the weights; only the spatial correlation changes.
   */
  clustering: number
  /**
   * 0..1, default 0. Each call scales every weight by a factor drawn from
   * [1 - weightJitter, 1 + weightJitter], so compositions differ between calls.
   */
  weightJitter?: number
  /** Optional hard constraints. Absent: terrain is sampled tile by tile exactly as before. */
  composition?: CompositionConstraints
}

export type StartingShapeParams = {
  /** Lowest allowed tiles / bounding-box area, in (0, 1]. This is the compactness floor. */
  minFillRatio: number
  /** Highest allowed tiles / bounding-box area, in (0, 1]. Below 1 it forces irregularity. */
  maxFillRatio: number
  /** Longest bounding side / shortest bounding side, at least 1. */
  maxAspectRatio: number
  /** Every occupied row and column holds at least this many tiles. Rules out narrow extensions. */
  minThickness: number
}

export type StartingBuildableParams = {
  /** Terrain kinds that count as buildable. The terrain slice owns the real table; this is an input. */
  terrains: readonly TerrainKind[]
  /** Fewest buildable tiles in the whole territory. */
  minTiles: number
  /** A contiguous all-buildable rectangle of at least this size must exist, in either orientation. */
  minRectWidth: number
  minRectHeight: number
  /** Optional. Fewest buildable tiles as a fraction of the territory, in 0..1, rounded up. Guaranteed. */
  minFraction?: number
}

/** Optional inclusive range of owned tile counts. The generator picks one deterministically. */
export type TileRange = { min: number; max: number }

/** Extra measurable constraints. A result that violates one is discarded and the attempt repeats. */
export type StartingAcceptance = {
  minBuildableFraction?: number
  minLargestBuildableRectArea?: number
  minFrontierTiles?: number
  /** Highest allowed share of the territory, per terrain kind, in 0..1. */
  maxTerrainFraction?: Partial<Record<TerrainKind, number>>
}

export type HeadquartersGrassParams = {
  /** Width of the reserved ordinary-grass block for headquarters placement. */
  width: number
  /** Height of the reserved ordinary-grass block for headquarters placement. */
  height: number
}

export type StartingTerritoryParams = {
  limits: TerritoryLimits
  /** Exact number of owned tiles. Give exactly one of `tileCount` and `tileRange`. */
  tileCount?: number
  /** Randomized owned tile count, inclusive. The result's `startingTileCount` is the count drawn. */
  tileRange?: TileRange
  /** Id of the single committed starting parcel. Default `starting`. */
  parcelId?: string
  shape: StartingShapeParams
  buildable: StartingBuildableParams
  /**
   * Headquarters footprint reserved as ordinary grass inside the buildable block.
   * When omitted, equals `buildable.minRectWidth` × `buildable.minRectHeight`.
   */
  headquartersGrass?: HeadquartersGrassParams
  terrain: TerrainParams
  acceptance?: StartingAcceptance
  /** Bound on whole-territory attempts, 1..10000. Default `DEFAULT_MAX_ATTEMPTS`. */
  maxAttempts?: number
}

export const PARCEL_SHAPE_KINDS = ['rectangle', 'elongated', 'lShaped', 'stepped'] as const
export type ParcelShapeKind = (typeof PARCEL_SHAPE_KINDS)[number]

export type ParcelShapeParams = {
  /** Relative frequency of each kind. A missing kind has weight 0. At least one must be positive. */
  weights: Partial<Record<ParcelShapeKind, number>>
  /** Compact rectangles: longest side / shortest side is at most this. At least 1. */
  compactMaxAspect: number
  /** Elongated rectangles: longest side / shortest side is at least this. Greater than 1. */
  elongatedMinAspect: number
  /** Stepped parcels: tiles / bounding-box area is at least this, in [0.5, 1). */
  steppedMinFill: number
}

/** Contiguous all-buildable rectangle a parcel of at least `minParcelTiles` tiles must contain, in either orientation. */
export type ParcelRectRequirement = { minParcelTiles: number; width: number; height: number }

export type ParcelBuildableParams = {
  /** Terrain kinds that count as buildable. An explicit input, never inferred. */
  terrains: readonly TerrainKind[]
  /** Fewest buildable tiles. Default 0. */
  minTiles?: number
  /** Fewest buildable tiles as a fraction of the parcel in 0..1, rounded up. */
  minFraction?: number
  /**
   * Size-appropriate rectangle requirements. A parcel must satisfy the entry
   * with the largest `minParcelTiles` that is at most its tile count; a parcel
   * smaller than every entry has no rectangle requirement.
   */
  rects?: readonly ParcelRectRequirement[]
}

export type ParcelParams = {
  /** Caller-controlled identity. Generation never invents one. */
  id: string
  minTiles: number
  maxTiles: number
  maxWidth: number
  maxHeight: number
  shape: ParcelShapeParams
  terrain: TerrainParams
  /** Optional guaranteed construction space. */
  buildable?: ParcelBuildableParams
  /** Bound on shape attempts when constraints are enabled, 1..10000. Default `DEFAULT_MAX_ATTEMPTS`. */
  maxAttempts?: number
}

/**
 * Largest accepted terrain or shape weight. Weights are relative, so any
 * ordinary scale works; the cap keeps every sum, and every sum after weight
 * jitter (at most twice a weight), far inside the finite range.
 */
export const MAX_WEIGHT = 1e9

/** Bound on whole-territory attempts when `maxAttempts` is omitted. An algorithm bound, not a gameplay value. */
export const DEFAULT_MAX_ATTEMPTS = 32
