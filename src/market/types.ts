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
 * Injected parcel source. Must draw only from the given RNG. E02.2's
 * `generateParcel(rng, params)` fits as `(rng) => generateParcel(rng, params).tiles`.
 */
export type ParcelGenerator = (rng: GeneratorRng) => readonly ParcelTile[]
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
