import { balance } from '../balance'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain/table'
import { HEADQUARTERS_KIND } from './version'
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
  return withTerritory(options, {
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
  })
}

/**
 * Headquarters footprint of the small-start configuration, width by height.
 * PROVISIONAL, and a deliberate deviation from the shipped 8x8. A 48..64 tile
 * start cannot hold an 8x8 buildable block: it needs 64 buildable tiles plus at
 * least 5% forest, which is 68 tiles. 7x6 is the largest footprint (42 tiles)
 * for which every count in 48..64 stays feasible under the composition limits
 * below, measured with `feasibleStartingSizes`.
 */
export const SMALL_START_KEEP = { w: 7, h: 6 } as const

/**
 * Representative small-start development configuration: a 48..64 tile start and
 * small acquired parcels, with the hard composition and construction-space
 * constraints of the E02.2b generator. Same shipped catalogue as
 * `proceduralDevelopmentConfig` except for the headquarters footprint
 * (`SMALL_START_KEEP`).
 *
 * PROVISIONAL. Every value is a test value, not a balance decision. The parcel
 * rectangle tiers follow the catalogue footprints: a wall is 2x2, every other
 * building is 4x4 or larger. Only a 2x2 is guaranteed from 6 tiles and a 2x4
 * (two walls side by side) from 12 tiles; a 4x4 can be guaranteed only on a
 * 16 tile parcel that is itself a 4x4 square, so it is not requested.
 */
export function smallStartDevelopmentConfig(options: ProceduralDevOptions = {}): GameConfig {
  const config = withTerritory(options, {
    limits: { maxWidth: 24, maxHeight: 24 },
    starting: {
      tileRange: { min: 48, max: 64 },
      shape: { minFillRatio: 0.7, maxFillRatio: 1, maxAspectRatio: 1.5, minThickness: 2 },
      buildable: { minTiles: 0, minRectWidth: SMALL_START_KEEP.w, minRectHeight: SMALL_START_KEEP.h, minFraction: 0.65 },
      terrain: {
        weights: { grass: 62, forest: 14, rock: 4, water: 4, fertile: 10, mineral: 6 },
        clustering: 0.6,
        weightJitter: 0.3,
        composition: {
          min: { grass: 0.45, forest: 0.05 },
          max: { grass: 0.8, forest: 0.25, rock: 0.1, water: 0.1, fertile: 0.2, mineral: 0.1 },
          groups: [{ kinds: ['rock', 'water'], max: 0.15 }],
        },
      },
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
        composition: {
          min: { grass: 0.4 },
          max: { grass: 0.85, forest: 0.3, rock: 0.15, water: 0.15, fertile: 0.4, mineral: 0.25 },
          groups: [{ kinds: ['rock', 'water'], max: 0.2 }],
        },
      },
      buildable: {
        minFraction: 0.6,
        rects: [
          { minParcelTiles: 6, width: 2, height: 2 },
          { minParcelTiles: 12, width: 2, height: 4 },
        ],
      },
    },
  })
  const keep = config.buildings[HEADQUARTERS_KIND]
  const buildings = { ...config.buildings, [HEADQUARTERS_KIND]: { ...keep, w: SMALL_START_KEEP.w, h: SMALL_START_KEEP.h } }
  return { ...config, buildings }
}

type GenerationSections = Pick<Extract<TerritoryConfig, { mode: 'procedural' }>, 'limits' | 'starting' | 'parcel'>

/** The shared parts: terrain table, pricing and market are the same in every development configuration. */
function withTerritory(options: ProceduralDevOptions, sections: GenerationSections): GameConfig {
  const territory: TerritoryConfig = {
    mode: 'procedural',
    ...sections,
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
