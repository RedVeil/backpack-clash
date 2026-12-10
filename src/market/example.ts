import { additionalTileCount, enumeratePlacements } from '../territory'
import type { Parcel, ParcelTile, Territory, TerritoryLimits } from '../territory'
import { buyParcel, grantRewardParcel } from './acquire'
import { createMarket, evaluateOffers, refreshMarket } from './offers'
import type { GeneratorRng, MarketConfig, ParcelGenerator, PricingParams } from './types'

/** Provisional values for the example and tests only; not balance decisions. */
export const EXAMPLE_PRICING: PricingParams = {
  baseTilePrice: 10,
  terrainModifiers: { grass: 1, forest: 1.5, rock: 2, water: 1.25, fertile: 2, mineral: 3 },
  expansionRate: 0.05,
}
export const EXAMPLE_CONFIG: MarketConfig = { offerCount: 3, maxGenerationAttempts: 50 }
export const EXAMPLE_LIMITS: TerritoryLimits = { maxWidth: 12, maxHeight: 12, minAttachmentTiles: 3 }

const domino = (terrain: ParcelTile['terrain']): ParcelTile[] => [
  { x: 0, y: 0, terrain },
  { x: 1, y: 0, terrain },
]

const attachBar = (terrain: ParcelTile['terrain']): ParcelTile[] => [
  { x: 0, y: 0, terrain },
  { x: 1, y: 0, terrain },
  { x: 2, y: 0, terrain },
]

/** Fixed shapes picked by the supplied RNG; stands in for E02.2's generator. */
export const fixtureGenerator: ParcelGenerator = (rng) => {
  const pick = rng.nextUint32() % 3
  if (pick === 0) return attachBar('grass')
  if (pick === 1) return [...attachBar('forest'), { x: 0, y: 1, terrain: 'rock' }]
  return attachBar('mineral')
}

export const startingTerritory = (): Territory => ({
  startingTileCount: 9,
  parcels: [
    {
      id: 'start',
      status: 'committed',
      x: 0,
      y: 0,
      rot: 0,
      tiles: [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => ({ x, y, terrain: 'grass' as const }))),
    },
  ],
})

/** 2×2 committed start for market capacity tests (3×3 `startingTerritory` exceeds small limits). */
export const compactStartingTerritory = (): Territory => ({
  startingTileCount: 4,
  parcels: [
    {
      id: 'start',
      status: 'committed',
      x: 0,
      y: 0,
      rot: 0,
      tiles: [
        { x: 0, y: 0, terrain: 'grass' },
        { x: 1, y: 0, terrain: 'grass' },
        { x: 0, y: 1, terrain: 'grass' },
        { x: 1, y: 1, terrain: 'grass' },
      ],
    },
  ],
})

export type ExampleStep = { step: string; price?: number; gold: number; additionalTiles: number }

/** Headless walk: refresh, buy, take a free reward parcel, buy again, then quote what is left. */
export function runExample(rng: GeneratorRng): ExampleStep[] {
  const limits = EXAMPLE_LIMITS
  const steps: ExampleStep[] = []
  let territory = startingTerritory()
  let gold = 500
  const refreshed = refreshMarket(createMarket(), rng, territory, limits, EXAMPLE_CONFIG, fixtureGenerator)
  if (!refreshed.ok) throw new Error(refreshed.message)
  let market = refreshed.market
  const log = (step: string, price?: number) => steps.push({ step, price, gold, additionalTiles: additionalTileCount(territory) })
  log('refresh')

  const buyFirstPlaceable = (label: string) => {
    const view = evaluateOffers(market, territory, limits, EXAMPLE_PRICING).find((e) => e.state === 'placeable')
    if (!view || view.price === null) return log(`${label}: nothing to buy`)
    const result = buyParcel({
      market, territory, gold, limits, pricing: EXAMPLE_PRICING,
      offerId: view.offerId, placement: view.placements[0], expectedPrice: view.price,
    })
    if (!result.ok) return log(`${label}: rejected ${result.code}`)
    ;({ market, territory, gold } = result)
    log(`${label}: bought ${view.offerId}`, view.price)
  }

  buyFirstPlaceable('purchase 1')
  const reward: Parcel = { id: 'reward-1', status: 'new', x: 0, y: 0, rot: 0, tiles: attachBar('grass') }
  const spot = enumeratePlacements(territory, reward.tiles, limits)[0]
  const granted = grantRewardParcel({ market, territory, gold, limits, parcel: { ...reward, ...spot } })
  if (!granted.ok) throw new Error(granted.message)
  ;({ market, territory, gold } = granted)
  log('reward parcel (free)')
  buyFirstPlaceable('purchase 2')
  for (const e of evaluateOffers(market, territory, limits, EXAMPLE_PRICING)) {
    if (e.state !== 'purchased') log(`quote ${e.offerId} (${e.state})`, e.price ?? undefined)
  }
  return steps
}
