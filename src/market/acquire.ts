import { attachParcel, repositionParcel, validateLimits } from '../territory'
import type { Parcel, Placement } from '../territory'
import { priceForTerritory, validatePricing } from './pricing'
import { refreshMarket } from './offers'
import type { RefreshReport } from './offers'
import type {
  AcquisitionResult,
  BuildingCheck,
  GeneratorRng,
  MarketConfig,
  MarketContext,
  MarketRejection,
  MarketRejectionCode,
  ParcelGenerator,
  PricingParams,
} from './types'
import { validateMarketConfig } from './pricing'

const fail = (code: MarketRejectionCode, message: string): MarketRejection => ({ ok: false, code, message })

function checkGold(gold: number): MarketRejection | null {
  return Number.isSafeInteger(gold) && gold >= 0 ? null : fail('invalid-gold', 'gold must be a non-negative integer.')
}

function checkBuildings(
  ctx: MarketContext,
  next: MarketContext['territory'],
  buildings: BuildingCheck | undefined,
): MarketRejection | null {
  const verdict = buildings?.(next, ctx.territory)
  return verdict && !verdict.ok ? fail('building-conflict', verdict.message) : null
}

export type BuyInput = MarketContext & {
  offerId: string
  placement: Placement
  pricing: PricingParams
  buildings?: BuildingCheck
}

/**
 * Preview of a purchase: runs every check against the current state and
 * returns the state a purchase would produce, with the price. Nothing is
 * changed. Order of checks: gold value, limits, pricing, offer exists, offer
 * available, affordability, whole-territory legality, buildings.
 */
export function evaluateBuyParcel(input: BuyInput): AcquisitionResult & { price?: number } {
  const { market, territory, gold, limits, offerId, placement, pricing } = input
  const goldIssue = checkGold(gold)
  if (goldIssue) return goldIssue
  const lim = validateLimits(limits)
  if (!lim.ok) return lim
  const pricingCheck = validatePricing(pricing)
  if (!pricingCheck.ok) return fail('invalid-pricing', pricingCheck.message)
  const offer = market.offers.find((o) => o.id === offerId)
  if (!offer) return fail('unknown-offer', `No offer has id ${offerId}.`)
  if (offer.status !== 'available') return fail('offer-unavailable', `Offer ${offerId} was already purchased.`)
  const priced = priceForTerritory(offer.tiles, territory, pricing)
  if (!priced.ok) return fail(priced.code, priced.message)
  if (gold < priced.price) return fail('insufficient-gold', `Offer ${offerId} costs ${priced.price}; only ${gold} gold is available.`)
  const parcel: Parcel = { id: offer.id, tiles: offer.tiles, x: placement?.x, y: placement?.y, rot: placement?.rot, status: 'new' }
  const attached = attachParcel(territory, parcel, limits)
  if (!attached.ok) return attached
  const conflict = checkBuildings(input, attached.territory, input.buildings)
  if (conflict) return conflict
  return {
    ok: true,
    price: priced.price,
    territory: attached.territory,
    gold: gold - priced.price,
    market: { ...market, offers: market.offers.map((o) => (o.id === offerId ? { ...o, status: 'purchased' as const } : o)) },
  }
}

/**
 * Executes a purchase. `expectedPrice` is the price the player saw; legality
 * and the price are recomputed here, and a different current price is
 * rejected as `stale-price` before any gold is taken. Rejections return no
 * state, so the caller's market, territory and gold are untouched.
 */
export function buyParcel(input: BuyInput & { expectedPrice: number }): AcquisitionResult {
  const result = evaluateBuyParcel(input)
  if (!result.ok) return result
  if (result.price !== input.expectedPrice) {
    return fail('stale-price', `Price is now ${result.price}, not ${input.expectedPrice}.`)
  }
  const { price: _price, ...state } = result
  return state
}

export type RepositionInput = MarketContext & { parcelId: string; placement: Placement; buildings?: BuildingCheck }

/** Moves or turns a `new` parcel. Free: market and gold come back unchanged and territory size does not change. */
export function repositionNewParcel(input: RepositionInput): AcquisitionResult {
  const goldIssue = checkGold(input.gold)
  if (goldIssue) return goldIssue
  const moved = repositionParcel(input.territory, input.parcelId, input.placement, input.limits)
  if (!moved.ok) return moved
  const conflict = checkBuildings(input, moved.territory, input.buildings)
  if (conflict) return conflict
  return { ok: true, market: input.market, territory: moved.territory, gold: input.gold }
}

export type RewardInput = MarketContext & { parcel: Parcel; buildings?: BuildingCheck }

/**
 * Grants a free parcel at the position and rotation stored in `parcel`. It is
 * attached as `new`, costs nothing and counts toward later prices. Use ids
 * that cannot equal an offer id (for example `reward-<n>`).
 */
export function grantRewardParcel(input: RewardInput): AcquisitionResult {
  const goldIssue = checkGold(input.gold)
  if (goldIssue) return goldIssue
  const attached = attachParcel(input.territory, input.parcel, input.limits)
  if (!attached.ok) return attached
  const conflict = checkBuildings(input, attached.territory, input.buildings)
  if (conflict) return conflict
  return { ok: true, market: input.market, territory: attached.territory, gold: input.gold }
}

export type RerollInput = MarketContext & { rng: GeneratorRng; config: MarketConfig; generate: ParcelGenerator }

/**
 * Optional paid reroll, only when `config.reroll` is set. Replaces the
 * offers like `refreshMarket` and charges `reroll.cost`. A reroll that would
 * produce no offer is rejected without charge. Not wired to any gameplay.
 * `rng` is the root stream. Offers come from a stream derived from the market's
 * refresh count, so a rejected reroll leaves later offers unchanged.
 */
export function rerollOffers(input: RerollInput): (AcquisitionResult & { report?: RefreshReport }) {
  const cfg = validateMarketConfig(input.config)
  if (!cfg.ok) return fail('invalid-config', cfg.message)
  if (!input.config.reroll) return fail('reroll-disabled', 'Rerolls are not enabled in this configuration.')
  const goldIssue = checkGold(input.gold)
  if (goldIssue) return goldIssue
  const cost = input.config.reroll.cost
  if (input.gold < cost) return fail('insufficient-gold', `A reroll costs ${cost}; only ${input.gold} gold is available.`)
  const refreshed = refreshMarket(input.market, input.rng, input.territory, input.limits, input.config, input.generate)
  if (!refreshed.ok) return refreshed
  if (refreshed.report.produced === 0 && input.config.offerCount > 0) {
    return fail('no-legal-offers', 'No legal offer could be generated; nothing was charged.')
  }
  return { ok: true, market: refreshed.market, territory: input.territory, gold: input.gold - cost, report: refreshed.report }
}
