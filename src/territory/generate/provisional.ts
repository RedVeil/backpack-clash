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

/** Provisional constrained starting territory: 48..64 owned tiles, hard composition and buildable constraints. */
export const PROVISIONAL_CONSTRAINED_STARTING: StartingTerritoryParams = {
  limits: { maxWidth: 10, maxHeight: 10 },
  tileRange: { min: 48, max: 64 },
  shape: { minFillRatio: 0.7, maxFillRatio: 0.95, maxAspectRatio: 1.6, minThickness: 5 },
  buildable: { terrains: PROVISIONAL_BUILDABLE, minTiles: 0, minRectWidth: 4, minRectHeight: 4, minFraction: 0.65 },
  terrain: {
    weights: { grass: 62, forest: 14, rock: 5, water: 4, fertile: 10, mineral: 5 },
    clustering: 0.5,
    weightJitter: 0.3,
    composition: {
      min: { grass: 0.45, forest: 0.05 },
      max: { grass: 0.8, forest: 0.25, rock: 0.1, water: 0.1, fertile: 0.2, mineral: 0.1 },
      groups: [{ kinds: ['rock', 'water'], max: 0.15 }],
    },
  },
}

/** Provisional constrained parcel: acquired land is allowed wider variation than the starting territory. */
export const PROVISIONAL_CONSTRAINED_PARCEL: ParcelParams = {
  id: 'provisional-constrained-parcel',
  minTiles: 3,
  maxTiles: 16,
  maxWidth: 8,
  maxHeight: 8,
  shape: PROVISIONAL_PARCEL.shape,
  terrain: {
    weights: { grass: 50, forest: 15, rock: 8, water: 8, fertile: 12, mineral: 7 },
    clustering: 0.5,
    weightJitter: 0.5,
    composition: {
      min: { grass: 0.4 },
      max: { grass: 0.85, forest: 0.3, rock: 0.15, water: 0.15, fertile: 0.4, mineral: 0.25 },
      groups: [{ kinds: ['rock', 'water'], max: 0.2 }],
    },
  },
  buildable: {
    terrains: PROVISIONAL_BUILDABLE,
    minFraction: 0.6,
    rects: [
      { minParcelTiles: 3, width: 1, height: 3 },
      { minParcelTiles: 8, width: 2, height: 2 },
      { minParcelTiles: 12, width: 3, height: 2 },
    ],
  },
}
