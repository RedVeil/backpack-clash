import { proceduralCombatDevelopmentConfig } from '../../config'
import { buildProceduralFixture } from '../../content/proceduralRivals'
import { priceForTerritory } from '../../market'
import { executeCommand } from '../../sim/commands'
import { createRng, formatSeed } from '../../sim/rng'
import { createRun } from '../../sim/run'
import type { RunState } from '../../sim/types'
import type { Rotation } from '../../territory'

export type TerritoryFixture = 'small' | 'expanded'

const EXPANSIONS = [
  { offerId: 'offer-1', x: -5, y: 3, rot: 0 },
  { offerId: 'offer-0', x: 2, y: -3, rot: 3 },
] as const satisfies readonly { offerId: string; x: number; y: number; rot: Rotation }[]

/** Generate real cities with the same configuration and placement recipe as the combat fixture. */
export function createTerritoryFixture(fixture: TerritoryFixture): RunState {
  const seed = formatSeed(fixture === 'small' ? 1 : 8)
  const initial = createRun({ config: proceduralCombatDevelopmentConfig(), seed })
  const built = buildProceduralFixture(initial, 'mixed', createRng(seed))
  if (!built.ok) throw new Error(built.message)
  let run = built.run
  if (fixture === 'small') return run
  for (const placement of EXPANSIONS) {
    const offer = run.market.state.offers.find(({ id }) => id === placement.offerId)
    const rules = run.rules.territory.procedural
    if (!offer || !rules) throw new Error('An expanded territory fixture offer is missing.')
    const quote = priceForTerritory(offer.tiles, run.city.territory, rules.pricing)
    if (!quote.ok) throw new Error(quote.message)
    const bought = executeCommand(run, { type: 'buyParcel', ...placement, expectedPrice: quote.price })
    if (!bought.ok) throw new Error(bought.message)
    run = bought.run
  }
  return run
}
