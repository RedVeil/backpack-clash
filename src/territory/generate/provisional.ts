import type { ParcelParams, StartingTerritoryParams } from './types'

/**
 * PROVISIONAL TEST CONFIGURATIONS. These exercise the generator and feed the
 * generation analysis. They are not approved gameplay defaults: the starting
 * area, the limits, parcel sizes and terrain mix are open design decisions.
 * Nothing outside tests and analysis may import this file, and it is not
 * re-exported from the generator's index.
 */

export const PROVISIONAL_BUILDABLE = ['grass', 'fertile', 'mineral'] as const

export const PROVISIONAL_STARTING: Record<string, StartingTerritoryParams> = {
  small: {
    limits: { maxWidth: 14, maxHeight: 14 },
    tileCount: 96,
    shape: { minFillRatio: 0.7, maxFillRatio: 0.95, maxAspectRatio: 1.6, minThickness: 5 },
    buildable: { terrains: PROVISIONAL_BUILDABLE, minTiles: 64, minRectWidth: 5, minRectHeight: 5 },
    terrain: { weights: { grass: 70, forest: 12, rock: 5, water: 4, fertile: 6, mineral: 3 }, clustering: 0.5 },
  },
  medium: {
    limits: { maxWidth: 24, maxHeight: 24 },
    tileCount: 320,
    shape: { minFillRatio: 0.75, maxFillRatio: 0.95, maxAspectRatio: 1.5, minThickness: 8 },
    buildable: { terrains: PROVISIONAL_BUILDABLE, minTiles: 220, minRectWidth: 8, minRectHeight: 8 },
    terrain: { weights: { grass: 60, forest: 18, rock: 6, water: 6, fertile: 7, mineral: 3 }, clustering: 0.7 },
    acceptance: { minBuildableFraction: 0.7, minLargestBuildableRectArea: 64, minFrontierTiles: 20 },
  },
  rectangleOnly: {
    limits: { maxWidth: 12, maxHeight: 12 },
    tileCount: 72,
    shape: { minFillRatio: 1, maxFillRatio: 1, maxAspectRatio: 2, minThickness: 4 },
    buildable: { terrains: PROVISIONAL_BUILDABLE, minTiles: 72, minRectWidth: 6, minRectHeight: 6 },
    terrain: { weights: { grass: 1 }, clustering: 0 },
  },
}

export const PROVISIONAL_PARCEL: ParcelParams = {
  id: 'provisional-parcel',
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
  terrain: { weights: { grass: 55, forest: 15, rock: 8, water: 8, fertile: 9, mineral: 5 }, clustering: 0.5, weightJitter: 0.5 },
}
