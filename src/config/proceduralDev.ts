import { balance } from '../balance'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain/table'
import type { GameConfig, MarketRefreshPolicy, TerritoryConfig } from './types'

export type ProceduralDevOptions = {
  startGold?: number
  offerCount?: number
  refresh?: MarketRefreshPolicy
  /** Present enables paid rerolls. Rerolls are off otherwise. */
  rerollCost?: number
}

/**
 * Explicit development configuration for procedural territory mode. It is the
 * shipped catalogue plus a `territory` section.
 *
 * PROVISIONAL. Every number in the section is a test value, not a balance
 * decision: the GDD leaves the starting area, limits, parcel sizes, terrain
 * mix, prices, offer count and refresh timing open. The `each-build-phase`
 * refresh is a test policy, not an approved market rule. The shipped game never
 * uses this document; procedural combat is not available until E02.5.
 */
export function proceduralDevelopmentConfig(options: ProceduralDevOptions = {}): GameConfig {
  const territory: TerritoryConfig = {
    mode: 'procedural',
    limits: { maxWidth: 24, maxHeight: 24 },
    starting: {
      tileCount: 320,
      shape: { minFillRatio: 0.75, maxFillRatio: 0.95, maxAspectRatio: 1.5, minThickness: 8 },
      buildable: { minTiles: 220, minRectWidth: 8, minRectHeight: 8 },
      terrain: { weights: { grass: 60, forest: 18, rock: 6, water: 6, fertile: 7, mineral: 3 }, clustering: 0.7 },
      acceptance: { minBuildableFraction: 0.7, minLargestBuildableRectArea: 64, minFrontierTiles: 20 },
    },
    parcel: {
      minTiles: 4,
      maxTiles: 16,
      maxWidth: 6,
      maxHeight: 6,
      shape: {
        weights: { rectangle: 3, elongated: 2, lShaped: 2, stepped: 3 },
        compactMaxAspect: 2,
        elongatedMinAspect: 2.5,
        steppedMinFill: 0.6,
      },
      terrain: {
        weights: { grass: 55, forest: 15, rock: 8, water: 8, fertile: 9, mineral: 5 },
        clustering: 0.5,
        weightJitter: 0.5,
      },
    },
    terrain: structuredClone(PROVISIONAL_TERRAIN_TABLE),
    pricing: {
      baseTilePrice: 2,
      terrainModifiers: { grass: 1, forest: 0.5, rock: 0.3, water: 0.3, fertile: 1.5, mineral: 1.5 },
      expansionRate: 0.01,
    },
    market: {
      offerCount: options.offerCount ?? 3,
      maxGenerationAttempts: 60,
      refresh: options.refresh ?? 'each-build-phase',
      ...(options.rerollCost !== undefined ? { reroll: { cost: options.rerollCost } } : {}),
    },
  }
  return { ...structuredClone(balance), startGold: options.startGold ?? balance.startGold, territory } as GameConfig
}
