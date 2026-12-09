import type { Parcel, ParcelTile, Placement, Territory, TerritoryLimits, TerritoryRejection, TerrainKind } from '../territory'

/** One parcel for sale. `tiles` is the shape at rotation 0; position and rotation are chosen at purchase. */
export type MarketOffer = {
  /** Stable for the life of the market. Never reused after a refresh. Becomes the parcel id on purchase. */
  id: string
  tiles: readonly ParcelTile[]
  status: 'available' | 'purchased'
}

/**
 * The market stores only what cannot be derived: the offers and the counters
 * that keep ids unique. Price, legal placements and compatibility with the
 * territory are always computed from the current territory.
 */
export type MarketState = {
  offers: readonly MarketOffer[]
  /** Next number used in an offer id. Only grows. */
  nextOfferSerial: number
  /** How many times the offers were replaced. */
  refreshCount: number
}

export type PricingParams = {
  baseTilePrice: number
  /** One finite, non-negative modifier for every terrain kind. */
  terrainModifiers: Readonly<Record<TerrainKind, number>>
  expansionRate: number
}

export type MarketConfig = {
  /** Offers a refresh tries to produce. Integer 0..MAX_OFFER_COUNT. */
  offerCount: number
  /** Total generator calls one refresh may make, accepted or not. Integer 1..MAX_GENERATION_ATTEMPTS. */
  maxGenerationAttempts: number
  /** Optional paid reroll. Absent means rerolls are not offered. */
  reroll?: { cost: number }
}

export const MAX_OFFER_COUNT = 64
export const MAX_GENERATION_ATTEMPTS = 10_000

/**
 * Expected generation failure. `exhausted`: the generator gave up on this
 * draw (its own internal attempts ran out); the market counts it and tries
 * again. `impossible`: the constraints cannot be met at all; the market stops
 * at once. A generator reports it by returning this object or by throwing
 * `ParcelGenerationError`. Every other throw is a programming error and
 * propagates.
 */
export type GenerationFailure = { ok: false; code: 'exhausted' | 'impossible'; message: string }

export class ParcelGenerationError extends Error {
  readonly failure: GenerationFailure
  constructor(code: GenerationFailure['code'], message: string) {
    super(message)
    this.name = 'ParcelGenerationError'
    this.failure = { ok: false, code, message }
  }
}

/**
 * Injected parcel source. Receives its own RNG stream and must draw only from
 * it. Returns the tiles of one parcel, or a `GenerationFailure`. E02.2's
 * `generateParcel(rng, params): Parcel` fits as
 * `(rng) => generateParcel(rng, params).tiles`, with its failure mapped to a
 * `GenerationFailure` (or a thrown `ParcelGenerationError`).
 */
export type ParcelGenerator = (rng: GeneratorRng) => readonly ParcelTile[] | GenerationFailure
export type GeneratorRng = { nextUint32(): number; nextFloat(): number; derive(label: string): GeneratorRng }

export type MarketRejectionCode =
  | 'invalid-config'
  | 'invalid-pricing'
  | 'invalid-price'
  | 'invalid-gold'
  | 'unknown-offer'
  | 'offer-unavailable'
  | 'stale-price'
  | 'insufficient-gold'
  | 'building-conflict'
  | 'reroll-disabled'
  | 'no-legal-offers'

export type MarketRejection =
  | { ok: false; code: MarketRejectionCode; message: string }
  | TerritoryRejection

/** Explicit callback so buildings stay outside this module. Receives the territory before and after the change. */
export type BuildingCheck = (next: Territory, previous: Territory) => { ok: true } | { ok: false; message: string }

export type MarketContext = {
  market: MarketState
  territory: Territory
  gold: number
  limits: TerritoryLimits
}

export type AcquisitionOk = { ok: true; market: MarketState; territory: Territory; gold: number }
export type AcquisitionResult = AcquisitionOk | MarketRejection

export type { Parcel, Placement }
