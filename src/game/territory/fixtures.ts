import { proceduralCombatDevelopmentConfig } from '../../config'
import { buildProceduralFixture } from '../../content/proceduralRivals'
import { priceForTerritory } from '../../market'
import { executeCommand } from '../../sim/commands'
import { createRng, formatSeed } from '../../sim/rng'
import { createRun } from '../../sim/run'
import type { RunState } from '../../sim/types'
import { enumeratePlacements, parcelTiles, type Placement } from '../../territory'

export type TerritoryFixture = 'small' | 'expanded'

const EXPANSION_OFFERS = ['offer-1', 'offer-0'] as const

function westBiasedPlacement(territory: RunState['city']['territory'], tiles: RunState['market']['state']['offers'][0]['tiles'], limits: RunState['rules']['territory']['limits']): Placement {
  const placements = enumeratePlacements(territory, tiles, limits)
  if (!placements[0]) throw new Error('No legal placement for expansion fixture offer.')
  const minX = (placement: Placement) =>
    Math.min(...parcelTiles({ tiles, ...placement }).map((tile) => tile.x))
  return [...placements].sort((a, b) => minX(a) - minX(b))[0]!
}

/** Generate real cities with the same configuration and placement recipe as the combat fixture. */
export function createTerritoryFixture(fixture: TerritoryFixture): RunState {
  const seed = formatSeed(fixture === 'small' ? 1 : 8)
  const initial = createRun({ config: proceduralCombatDevelopmentConfig(), seed })
  const built = buildProceduralFixture(initial, 'mixed', createRng(seed))
  if (!built.ok) throw new Error(built.message)
  let run = built.run
  if (fixture === 'small') return run
  const limits = run.rules.territory.limits
  for (const offerId of EXPANSION_OFFERS) {
    const offer = run.market.state.offers.find(({ id }) => id === offerId)
    const rules = run.rules.territory.procedural
    if (!offer || !rules) throw new Error('An expanded territory fixture offer is missing.')
    const placement = westBiasedPlacement(run.city.territory, offer.tiles, limits)
    const quote = priceForTerritory(offer.tiles, run.city.territory, rules.pricing)
    if (!quote.ok) throw new Error(quote.message)
    const bought = executeCommand(run, { type: 'buyParcel', offerId, ...placement, expectedPrice: quote.price })
    if (!bought.ok) throw new Error(bought.message)
    run = bought.run
  }
  return run
}

/** First legal placement for a market offer in a fixture run (tests only). */
export function placementForOffer(run: import('./interaction').ReadonlyRunState, offerId: string) {
  const offer = run.market.state.offers.find(({ id }) => id === offerId)
  const limits = run.rules.territory.limits
  if (!offer) throw new Error(`Missing offer ${offerId}.`)
  const placement = enumeratePlacements(run.city.territory, offer.tiles, limits)[0]
  if (!placement) throw new Error(`No legal placement for offer ${offerId}.`)
  return placement
}