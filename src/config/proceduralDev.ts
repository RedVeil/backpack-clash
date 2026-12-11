import { FULL_MAP_VERSION } from '../territory/fullMap'
import {
  FULL_MAP_COMBAT_RULES,
  PROCEDURAL_COMBAT_RULES,
  PROVISIONAL_PROCEDURAL_BATTLEFIELD,
  UNIT_ATTACK_RANGES_COMBAT_RULES,
} from './battlefieldRules'
import { balance } from '../balance'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain/table'
import { compactBuildings, COMPACT_KEEP } from './compactCatalogue'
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
 * uses this territory-only document.
 */
export function proceduralDevelopmentConfig(options: ProceduralDevOptions = {}): GameConfig {
  return withTerritory(options, {
    limits: { maxWidth: 24, maxHeight: 24, minAttachmentTiles: 3 },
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
 * PROVISIONAL. It is the compact catalogue's 4×4 keep (`COMPACT_KEEP`), not the
 * shipped 8×8. An 8×8 buildable block still cannot fit a 48..64 tile start:
 * it needs 64 buildable tiles plus at least 5% forest, which is 68 tiles.
 */
export const SMALL_START_KEEP = COMPACT_KEEP

/**
 * Representative small-start development configuration: a 48..64 tile start and
 * small acquired parcels, with the hard composition and construction-space
 * constraints of the E02.2b generator, and the compact building catalogue.
 *
 * PROVISIONAL. Every value is a test value, not a balance decision. Parcel
 * construction rectangles follow the approved tiers for this catalogue: a 1×2
 * from 4 tiles, a 2×2 from 6 tiles, and a 2×3 from 10 tiles. Each size uses the
 * one tier whose `minParcelTiles` is the greatest value not above that size.
 * The shipped 8×8 keep is not used; see the calibration note in CONFIG.md.
 */
export function smallStartDevelopmentConfig(options: ProceduralDevOptions = {}): GameConfig {
  const config = withTerritory(options, {
    limits: { maxWidth: 24, maxHeight: 24, minAttachmentTiles: 3 },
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
          { minParcelTiles: 4, width: 1, height: 2 },
          { minParcelTiles: 6, width: 2, height: 2 },
          { minParcelTiles: 10, width: 2, height: 3 },
        ],
      },
    },
  }, compactBuildings())
  return config
}

type GenerationSections = Pick<Extract<TerritoryConfig, { mode: 'procedural' }>, 'limits' | 'starting' | 'parcel'>

/** The shared parts: terrain table, pricing and market are the same in every development configuration. */
function withTerritory(options: ProceduralDevOptions, sections: GenerationSections, buildings?: GameConfig['buildings']): GameConfig {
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
  const body = structuredClone(balance) as unknown as GameConfig
  return { ...body, startGold: options.startGold ?? body.startGold, buildings: buildings ?? body.buildings, territory }
}

/** Explicit compact development setup for the prepared combat lifecycle. */
export function proceduralCombatDevelopmentConfig(): GameConfig {
  const config = smallStartDevelopmentConfig()
  const territory = config.territory
  if (territory?.mode !== 'procedural') throw new Error('The combat development setup needs procedural territory.')
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...PROVISIONAL_PROCEDURAL_BATTLEFIELD, combatRules: PROCEDURAL_COMBAT_RULES },
    },
  }
}

/** E06.1 development settings with independent unit attack ranges on the full map. */
export function unitAttackRangesDevelopmentConfig(): GameConfig {
  const config = fullMapDevelopmentConfig()
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) {
    throw new Error('Unit attack ranges need procedural full-map battle settings.')
  }
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES },
    },
  }
}

/** E02.8 development settings. The parcel configuration remains available for historical fixtures. */
export function fullMapDevelopmentConfig(): GameConfig {
  const config = proceduralCombatDevelopmentConfig()
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Full-map play needs procedural battle settings.')
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules: FULL_MAP_COMBAT_RULES },
      fullMap: {
        version: FULL_MAP_VERSION,
        width: 14, height: 14, neutralWidth: 4, maxAttempts: 128,
        land: {
          weights: territory.starting.terrain.weights,
          weightJitter: territory.starting.terrain.weightJitter,
          composition: territory.starting.terrain.composition,
          groups: {
            forest: { min: 3, max: 8 }, rock: { min: 2, max: 5 }, water: { min: 2, max: 5 },
            fertile: { min: 3, max: 8 }, mineral: { min: 2, max: 5 },
          },
        },
        neutral: {
          weights: { grass: 75, forest: 15, rock: 5, water: 5 },
          composition: { min: { grass: 0.7, forest: 0.1 }, max: { grass: 0.8, forest: 0.2, rock: 0.1, water: 0.1 } },
          groups: { forest: { min: 3, max: 6 }, rock: { min: 2, max: 4 }, water: { min: 2, max: 5 } },
        },
        pricing: { basePrice: 4, priceIncreaseInterval: 5, priceIncreaseAmount: 2 },
        freeUnlocksPerReward: 0,
      },
    },
  }
}
