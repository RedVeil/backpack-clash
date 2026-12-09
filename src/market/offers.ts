import { enumeratePlacements, normalizeShape, tileCount, validateLimits, validateTerritory } from '../territory'
import type { ParcelTile, Placement, Territory, TerritoryLimits } from '../territory'
import { priceForTerritory, validateMarketConfig } from './pricing'
import { ParcelGenerationError } from './types'
import type { GeneratorRng, GenerationFailure, MarketConfig, MarketOffer, MarketRejection, MarketState, ParcelGenerator, PricingParams } from './types'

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
  /** Generator calls that reported an expected failure. */
  failed: number
  /** Set when fewer offers than requested were produced. `message` comes from an `impossible` generator failure. */
  shortfall?: { reason: 'attempts-exhausted' | 'invalid-territory' | 'territory-full' | 'generator-impossible'; message?: string }
}

export type RefreshResult = { ok: true; market: MarketState; report: RefreshReport } | MarketRejection

/**
 * Replaces every offer (purchased ones included) with freshly generated,
 * placeable ones. `rng` is the stable root stream (for example derived from
 * the run seed); the generator receives `rng.derive("market-refresh-<n>")`
 * where n is `market.refreshCount`. Deriving does not advance `rng`, and a
 * rejected operation returns no market, so the count and the next stream stay
 * the same; a successful refresh increments the count and so moves to a new
 * stream. Each generated shape is kept only when `enumeratePlacements`
 * finds at least one legal placement; nothing is optimized or repaired. At
 * most `maxGenerationAttempts` generator calls are made. A territory that
 * has reached `maxWidth x maxHeight` tiles cannot take any tile, so it returns
 * an empty market (`territory-full`) without calling the generator. Expected
 * generator failures are counted and reported; other errors propagate.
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
  const base: RefreshReport = { requested: config.offerCount, produced: 0, attempts: 0, rejected: 0, failed: 0 }
  const next = (offers: MarketOffer[], serial: number, report: RefreshReport): RefreshResult => ({
    ok: true,
    market: { offers, nextOfferSerial: serial, refreshCount: market.refreshCount + 1 },
    report: report.produced < report.requested && !report.shortfall ? { ...report, shortfall: { reason: 'attempts-exhausted' } } : report,
  })
  if (!validateTerritory(territory, limits).ok) {
    return next([], market.nextOfferSerial, config.offerCount > 0 ? { ...base, shortfall: { reason: 'invalid-territory' } } : base)
  }

  if (config.offerCount > 0 && tileCount(territory) >= limits.maxWidth * limits.maxHeight) {
    return next([], market.nextOfferSerial, { ...base, shortfall: { reason: 'territory-full' } })
  }

  const offers: MarketOffer[] = []
  let serial = market.nextOfferSerial
  const report = { ...base }
  const stream = rng.derive(`market-refresh-${market.refreshCount}`)
  while (offers.length < config.offerCount && report.attempts < config.maxGenerationAttempts) {
    report.attempts++
    const drawn = draw(generate, stream)
    if ('ok' in drawn) {
      report.failed++
      if (drawn.code === 'impossible') {
        report.shortfall = { reason: 'generator-impossible', message: drawn.message }
        break
      }
      continue
    }
    const shape = drawn
    if (enumeratePlacements(territory, shape, limits).length === 0) {
      report.rejected++
      continue
    }
    offers.push({ id: `offer-${serial++}`, tiles: normalizeShape(shape), status: 'available' })
  }
  report.produced = offers.length
  return next(offers, serial, report)
}

function draw(generate: ParcelGenerator, rng: GeneratorRng): readonly ParcelTile[] | GenerationFailure {
  let out: ReturnType<ParcelGenerator>
  try {
    out = generate(rng)
  } catch (e) {
    if (e instanceof ParcelGenerationError) return e.failure
    throw e
  }
  if (Array.isArray(out)) return out
  if (out && typeof out === 'object' && (out as GenerationFailure).ok === false) return out as GenerationFailure
  throw new TypeError('A parcel generator must return a tile array or a GenerationFailure.')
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
