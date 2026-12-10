import { evaluateOffers, priceForTerritory, type OfferEvaluation } from '../../../market'
import type { ReadonlyRunState } from '../interaction'
import type { MarketOffer } from '../../../market/types'

export type OfferRow = OfferEvaluation & {
  offer: MarketOffer
  tileCount: number
  affordable: boolean
}

export function proceduralPricing(run: ReadonlyRunState) {
  return run.rules.territory.procedural?.pricing ?? null
}

export function listOfferRows(run: ReadonlyRunState): OfferRow[] {
  const pricing = proceduralPricing(run)
  const limits = run.rules.territory.limits
  if (!pricing) return []
  const evaluated = evaluateOffers(run.market.state, run.city.territory, limits, pricing)
  return evaluated.map((entry) => {
    const offer = run.market.state.offers.find(({ id }) => id === entry.offerId)
    if (!offer) throw new Error(`Market is missing offer ${entry.offerId}.`)
    return {
      ...entry,
      offer,
      tileCount: offer.tiles.length,
      affordable: entry.price !== null && run.city.gold >= entry.price,
    }
  })
}

export function quotePriceForOffer(run: ReadonlyRunState, offerId: string): number | null {
  const offer = run.market.state.offers.find(({ id }) => id === offerId)
  const pricing = proceduralPricing(run)
  if (!offer || !pricing || offer.status !== 'available') return null
  const priced = priceForTerritory(offer.tiles, run.city.territory, pricing)
  return priced.ok ? priced.price : null
}

export function rerollCost(run: ReadonlyRunState): number | null {
  const cost = run.rules.territory.procedural?.market.reroll?.cost
  return typeof cost === 'number' ? cost : null
}