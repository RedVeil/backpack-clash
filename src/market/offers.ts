import { enumeratePlacements, normalizeShape, validateLimits, validateTerritory } from '../territory'
import type { Placement, Territory, TerritoryLimits } from '../territory'
import { priceForTerritory, validateMarketConfig } from './pricing'
import type { GeneratorRng, MarketConfig, MarketOffer, MarketRejection, MarketState, ParcelGenerator, PricingParams } from './types'

export function createMarket(): MarketState {
  return { offers: [], nextOfferSerial: 0, refreshCount: 0 }
}

export type RefreshReport = {
  requested: number
  produced: number
  /** Generator calls made. Never more than `maxGenerationAttempts`. */
  attempts: number
  /** Generated shapes dropped because they have no legal attachment. */
  rejected: number
  /** Set when fewer offers than requested were produced. */
  shortfall?: { reason: 'attempts-exhausted' | 'invalid-territory' }
}

export type RefreshResult = { ok: true; market: MarketState; report: RefreshReport } | MarketRejection

/**
 * Replaces every offer (purchased ones included) with freshly generated,
 * placeable ones. Each generated shape is kept only when `enumeratePlacements`
 * finds at least one legal placement; nothing is optimized or repaired. At
 * most `maxGenerationAttempts` shapes are drawn, so a full territory returns
 * an empty market with `shortfall` instead of looping.
 */
export function refreshMarket(
  market: MarketState,
  rng: GeneratorRng,
  territory: Territory,
  limits: TerritoryLimits,
  config: MarketConfig,
  generate: ParcelGenerator,
): RefreshResult {
  const cfg = validateMarketConfig(config)
  if (!cfg.ok) return { ok: false, code: 'invalid-config', message: cfg.message }
  const lim = validateLimits(limits)
  if (!lim.ok) return lim
  const base: RefreshReport = { requested: config.offerCount, produced: 0, attempts: 0, rejected: 0 }
  const next = (offers: MarketOffer[], serial: number, report: RefreshReport): RefreshResult => ({
    ok: true,
    market: { offers, nextOfferSerial: serial, refreshCount: market.refreshCount + 1 },
    report: report.produced < report.requested && !report.shortfall ? { ...report, shortfall: { reason: 'attempts-exhausted' } } : report,
  })
  if (!validateTerritory(territory, limits).ok) {
    return next([], market.nextOfferSerial, config.offerCount > 0 ? { ...base, shortfall: { reason: 'invalid-territory' } } : base)
  }

  const offers: MarketOffer[] = []
  let serial = market.nextOfferSerial
  const report = { ...base }
  while (offers.length < config.offerCount && report.attempts < config.maxGenerationAttempts) {
    report.attempts++
    const shape = generate(rng)
    if (!Array.isArray(shape) || enumeratePlacements(territory, shape, limits).length === 0) {
      report.rejected++
      continue
    }
    offers.push({ id: `offer-${serial++}`, tiles: normalizeShape(shape), status: 'available' })
  }
  report.produced = offers.length
  return next(offers, serial, report)
}

export type OfferEvaluation = {
  offerId: string
  /** `purchased` offers cannot be bought. `unplaceable` ones have no legal placement right now but may again later. */
  state: 'purchased' | 'placeable' | 'unplaceable'
  placements: Placement[]
  /** Current price, or `null` when pricing is invalid or the offer is purchased. */
  price: number | null
}

/**
 * Derived view of every offer against the current territory. Nothing here is
 * stored, so after any acquisition or repositioning calling it again shows
 * which offers became unplaceable or placeable.
 */
export function evaluateOffers(
  market: MarketState,
  territory: Territory,
  limits: TerritoryLimits,
  pricing: PricingParams,
): OfferEvaluation[] {
  return market.offers.map((offer) => {
    if (offer.status === 'purchased') return { offerId: offer.id, state: 'purchased', placements: [], price: null }
    const placements = enumeratePlacements(territory, offer.tiles, limits)
    const priced = priceForTerritory(offer.tiles, territory, pricing)
    return {
      offerId: offer.id,
      state: placements.length > 0 ? 'placeable' : 'unplaceable',
      placements,
      price: priced.ok ? priced.price : null,
    }
  })
}
