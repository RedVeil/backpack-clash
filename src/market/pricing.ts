import { additionalTileCount, TERRAIN_KINDS } from '../territory'
import type { ParcelTile, Territory } from '../territory'
import type { MarketConfig, PricingParams } from './types'
import { MAX_GENERATION_ATTEMPTS, MAX_OFFER_COUNT } from './types'

export type PriceResult = { ok: true; price: number } | { ok: false; code: 'invalid-pricing' | 'invalid-price'; message: string }

const nonNegative = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

export function validatePricing(p: PricingParams): { ok: true } | { ok: false; message: string } {
  if (!p || !nonNegative(p.baseTilePrice)) return { ok: false, message: 'baseTilePrice must be a finite number of at least 0.' }
  if (!nonNegative(p.expansionRate)) return { ok: false, message: 'expansionRate must be a finite number of at least 0.' }
  for (const kind of TERRAIN_KINDS) {
    if (!p.terrainModifiers || !nonNegative(p.terrainModifiers[kind])) {
      return { ok: false, message: `terrainModifiers.${kind} must be a finite number of at least 0.` }
    }
  }
  return { ok: true }
}

/**
 * Provisional model (GDD): price = baseTilePrice x sumOfTerrainModifiers x
 * (1 + expansionRate x additionalOwnedTiles).
 *
 * Rounding: the product is computed in floating point and rounded once, to
 * the nearest integer with halves up (`Math.round`). A result that is not a
 * safe integer is rejected as `invalid-price`, so a price is never negative,
 * fractional, NaN or infinite.
 */
export function priceParcel(tiles: readonly ParcelTile[], additionalOwnedTiles: number, pricing: PricingParams): PriceResult {
  const valid = validatePricing(pricing)
  if (!valid.ok) return { ok: false, code: 'invalid-pricing', message: valid.message }
  if (!Number.isSafeInteger(additionalOwnedTiles) || additionalOwnedTiles < 0) {
    return { ok: false, code: 'invalid-price', message: 'additionalOwnedTiles must be a non-negative integer.' }
  }
  let sum = 0
  for (const t of tiles) {
    const m = pricing.terrainModifiers[t.terrain]
    if (!nonNegative(m)) return { ok: false, code: 'invalid-price', message: `Unknown terrain "${String(t.terrain)}".` }
    sum += m
  }
  const price = Math.round(pricing.baseTilePrice * sum * (1 + pricing.expansionRate * additionalOwnedTiles))
  if (!Number.isSafeInteger(price) || price < 0) return { ok: false, code: 'invalid-price', message: 'Price is not a safe non-negative integer.' }
  return { ok: true, price }
}

/** Price of a shape against the current territory. Free reward parcels are already in `additionalTileCount`. */
export function priceForTerritory(tiles: readonly ParcelTile[], territory: Territory, pricing: PricingParams): PriceResult {
  return priceParcel(tiles, additionalTileCount(territory), pricing)
}

export function validateMarketConfig(c: MarketConfig): { ok: true } | { ok: false; message: string } {
  const int = (n: unknown, lo: number, hi: number) => typeof n === 'number' && Number.isSafeInteger(n) && n >= lo && n <= hi
  if (!c || !int(c.offerCount, 0, MAX_OFFER_COUNT)) return { ok: false, message: `offerCount must be an integer from 0 to ${MAX_OFFER_COUNT}.` }
  if (!int(c.maxGenerationAttempts, 1, MAX_GENERATION_ATTEMPTS)) {
    return { ok: false, message: `maxGenerationAttempts must be an integer from 1 to ${MAX_GENERATION_ATTEMPTS}.` }
  }
  if (c.reroll !== undefined && !int(c.reroll?.cost, 0, Number.MAX_SAFE_INTEGER)) {
    return { ok: false, message: 'reroll.cost must be a non-negative integer.' }
  }
  return { ok: true }
}
