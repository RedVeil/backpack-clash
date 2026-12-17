import {
  FULL_MAP_VERSION, FULL_MAP_VERSION_V2,
} from '../territory/fullMap'
import {
  FULL_MAP_COMBAT_RULES,
  FULL_MAP_COMBAT_RULES_V2,
  FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES,
  PROCEDURAL_COMBAT_RULES,
  SAND_MOVEMENT_COMBAT_RULES,
  SAND_MOVEMENT_COMBAT_RULES_V2,
  SAND_MOVEMENT_COMBAT_RULES_V3,
  PROVISIONAL_PROCEDURAL_BATTLEFIELD,
  UNIT_ATTACK_RANGES_COMBAT_RULES,
} from './battlefieldRules'
import type { UnitKind } from '../balance'
import { balance } from '../balance'
const UNIT_ATTACK_FIELD_KEYS = ['attackKind', 'attackRange', 'acquisitionRange'] as const

/** Remove E06.1 fields so historical development documents keep pre-E06.1 fingerprints. */
export function stripUnitAttackFields(config: GameConfig): GameConfig {
  const units = Object.fromEntries(
    Object.entries(config.units).map(([id, unit]) => {
      const loose = { ...unit } as Record<string, unknown>
      for (const key of UNIT_ATTACK_FIELD_KEYS) delete loose[key]
      return [id, loose as UnitConfig]
    }),
  ) as GameConfig['units']
  return { ...config, units }
}

type UnitAttackPatch = Pick<UnitConfig, 'attackKind' | 'attackRange' | 'acquisitionRange'>

function applyUnitAttackPatches(
  body: GameConfig,
  patches: Partial<Record<UnitKind, UnitAttackPatch>>,
): GameConfig {
  const units = Object.fromEntries(
    Object.entries(body.units).map(([id, unit]) => {
      const patch = patches[id as UnitKind]
      return patch ? [id, { ...unit, ...patch }] : [id, unit]
    }),
  ) as GameConfig['units']
  return { ...body, units }
}
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain/table'
import { compactBuildings, COMPACT_KEEP } from './compactCatalogue'
import { revisedGridBuildings, REVISED_KEEP } from './revisedGridCatalogue'
import type { GameConfig, MarketRefreshPolicy, TerritoryConfig, UnitConfig } from './types'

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

/** E02.9 revised-grid headquarters footprint (6×6). */
export const REVISED_GRID_KEEP = REVISED_KEEP

const SMALL_START_SHAPE = { minFillRatio: 0.7, maxFillRatio: 1, maxAspectRatio: 1.5, minThickness: 2 } as const
const SMALL_START_TERRAIN_COMPOSITION = {
  min: { grass: 0.45, forest: 0.05 },
  max: { grass: 0.8, forest: 0.25, rock: 0.1, water: 0.1, fertile: 0.2, mineral: 0.1 },
  groups: [{ kinds: ['rock', 'water'], max: 0.15 }],
} as const

function revisedTerrainTable() {
  const table = structuredClone(PROVISIONAL_TERRAIN_TABLE)
  table.forest.clearing = { clearable: true, cost: 5, becomes: 'grass' }
  return table
}

/** ~1.5× fight distances and unit speeds for revised grid development documents. */
function applyRevisedSpatialScalars(body: GameConfig): GameConfig {
  const units = Object.fromEntries(
    Object.entries(body.units).map(([id, unit]) => {
      const u = unit as UnitConfig
      return [id, { ...u, speed: Math.round(u.speed * 1.5 * 100) / 100 }]
    }),
  ) as GameConfig['units']
  return {
    ...body,
    units,
    fight: {
      ...body.fight,
      engageRange: 5,
      rangedEngageRange: 11,
      meleeRange: 3.75,
      towerNeutralReach: 3,
    },
  }
}

/**
 * Representative small-start development configuration: a 48..64 tile start and
 * small acquired parcels, with the hard composition and construction-space
 * constraints of the E02.2b generator, and the compact building catalogue.
 */
export function smallStartDevelopmentConfig(options: ProceduralDevOptions = {}): GameConfig {
  const config = withTerritory(options, {
    limits: { maxWidth: 24, maxHeight: 24, minAttachmentTiles: 3 },
    starting: {
      tileRange: { min: 48, max: 64 },
      shape: SMALL_START_SHAPE,
      buildable: { minTiles: 0, minRectWidth: SMALL_START_KEEP.w, minRectHeight: SMALL_START_KEEP.h, minFraction: 0.65 },
      terrain: {
        weights: { grass: 62, forest: 14, rock: 4, water: 4, fertile: 10, mineral: 6 },
        clustering: 0.6,
        weightJitter: 0.3,
        composition: SMALL_START_TERRAIN_COMPOSITION,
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

function revisedSmallStartSections(): Parameters<typeof withTerritory>[1] {
  return {
    limits: { maxWidth: 32, maxHeight: 32, minAttachmentTiles: 3 },
    starting: {
      tileRange: { min: 108, max: 144 },
      shape: SMALL_START_SHAPE,
      buildable: { minTiles: 0, minRectWidth: REVISED_KEEP.w, minRectHeight: REVISED_KEEP.h, minFraction: 0.65 },
      terrain: {
        weights: { grass: 62, forest: 14, rock: 4, water: 4, fertile: 10, mineral: 6 },
        clustering: 0.6,
        weightJitter: 0.3,
        composition: SMALL_START_TERRAIN_COMPOSITION,
      },
    },
    parcel: {
      minTiles: 6,
      maxTiles: 24,
      maxWidth: 8,
      maxHeight: 8,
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
          { minParcelTiles: 6, width: 2, height: 3 },
          { minParcelTiles: 9, width: 3, height: 3 },
          { minParcelTiles: 12, width: 3, height: 4 },
        ],
      },
    },
  }
}

/** E02.9 procedural combat base: revised catalogue, starting range and scaled spatial params. */
export function revisedGridCombatDevelopmentConfig(options: ProceduralDevOptions = {}): GameConfig {
  const config = applyRevisedSpatialScalars(
    withTerritory(options, revisedSmallStartSections(), revisedGridBuildings(), revisedTerrainTable()),
  )
  const territory = config.territory
  if (territory?.mode !== 'procedural') throw new Error('The revised combat setup needs procedural territory.')
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...PROVISIONAL_PROCEDURAL_BATTLEFIELD, combatRules: PROCEDURAL_COMBAT_RULES },
    },
  }
}

type GenerationSections = Pick<Extract<TerritoryConfig, { mode: 'procedural' }>, 'limits' | 'starting' | 'parcel'>

/** The shared parts: terrain table, pricing and market are the same in every development configuration. */
function withTerritory(
  options: ProceduralDevOptions,
  sections: GenerationSections,
  buildings?: GameConfig['buildings'],
  terrainTable = structuredClone(PROVISIONAL_TERRAIN_TABLE),
): GameConfig {
  const territory: TerritoryConfig = {
    mode: 'procedural',
    ...sections,
    terrain: terrainTable,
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
  const body = stripUnitAttackFields(structuredClone(balance) as unknown as GameConfig)
  return { ...body, startGold: options.startGold ?? body.startGold, buildings: buildings ?? body.buildings, territory }
}

/** Explicit compact development setup for the prepared combat lifecycle (E02.7 parcel model). */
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

const FULL_MAP_V1_LAND_GROUPS = {
  forest: { min: 3, max: 8 }, rock: { min: 2, max: 5 }, water: { min: 2, max: 5 },
  fertile: { min: 3, max: 8 }, mineral: { min: 2, max: 5 },
} as const

const FULL_MAP_V1_NEUTRAL_GROUPS = {
  forest: { min: 3, max: 6 }, rock: { min: 2, max: 4 }, water: { min: 2, max: 5 },
} as const

const FULL_MAP_V2_LAND_GROUPS = {
  forest: { min: 7, max: 18 }, rock: { min: 5, max: 11 }, water: { min: 5, max: 11 },
  fertile: { min: 7, max: 18 }, mineral: { min: 5, max: 11 },
} as const

const FULL_MAP_V2_NEUTRAL_GROUPS = {
  forest: { min: 7, max: 14 }, rock: { min: 5, max: 9 }, water: { min: 5, max: 11 },
} as const

function attachFullMap(
  config: GameConfig,
  section: {
    version: typeof FULL_MAP_VERSION | typeof FULL_MAP_VERSION_V2
    combatRules:
      | typeof FULL_MAP_COMBAT_RULES
      | typeof FULL_MAP_COMBAT_RULES_V2
      | typeof UNIT_ATTACK_RANGES_COMBAT_RULES
      | typeof FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES
      | typeof SAND_MOVEMENT_COMBAT_RULES
      | typeof SAND_MOVEMENT_COMBAT_RULES_V2
      | typeof SAND_MOVEMENT_COMBAT_RULES_V3
    width: number
    height: number
    neutralWidth: number
    pricing: Readonly<{ basePrice: number; priceIncreaseInterval: number; priceIncreaseAmount: number }>
    landGroups: Readonly<Record<string, { readonly min: number; readonly max: number }>>
    neutralGroups: Readonly<Record<string, { readonly min: number; readonly max: number }>>
  },
): GameConfig {
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) {
    throw new Error('Full-map play needs procedural battle settings.')
  }
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules: section.combatRules },
      fullMap: {
        version: section.version,
        width: section.width,
        height: section.height,
        neutralWidth: section.neutralWidth,
        maxAttempts: 128,
        land: {
          weights: territory.starting.terrain.weights,
          weightJitter: territory.starting.terrain.weightJitter,
          composition: territory.starting.terrain.composition,
          groups: section.landGroups,
        },
        neutral: {
          weights: { grass: 75, forest: 15, rock: 5, water: 5 },
          composition: { min: { grass: 0.7, forest: 0.1 }, max: { grass: 0.8, forest: 0.2, rock: 0.1, water: 0.1 } },
          groups: section.neutralGroups,
        },
        pricing: section.pricing,
        freeUnlocksPerReward: 0,
      },
    },
  }
}

/** Historical E02.8 full-map settings (14×14 + 4 neutral, compact catalogue). */
export function fullMapV1DevelopmentConfig(): GameConfig {
  return attachFullMap(proceduralCombatDevelopmentConfig(), {
    version: FULL_MAP_VERSION,
    combatRules: FULL_MAP_COMBAT_RULES,
    width: 14,
    height: 14,
    neutralWidth: 4,
    pricing: { basePrice: 4, priceIncreaseInterval: 5, priceIncreaseAmount: 2 },
    landGroups: FULL_MAP_V1_LAND_GROUPS,
    neutralGroups: FULL_MAP_V1_NEUTRAL_GROUPS,
  })
}

/** Compact-grid E06.1 regression values (14×14 full-map v1 dev). */
const COMPACT_UNIT_ATTACK: Partial<Record<UnitKind, UnitAttackPatch>> = {
  guard: { attackKind: 'melee', attackRange: 1, acquisitionRange: 3 },
  raider: { attackKind: 'melee', attackRange: 1, acquisitionRange: 3 },
  pikeman: { attackKind: 'melee', attackRange: 2, acquisitionRange: 3 },
  skirmisher: { attackKind: 'ranged', attackRange: 2, acquisitionRange: 3 },
  archer: { attackKind: 'ranged', attackRange: 4, acquisitionRange: 7 },
  crossbow: { attackKind: 'ranged', attackRange: 5, acquisitionRange: 7 },
  longbow: { attackKind: 'ranged', attackRange: 6, acquisitionRange: 7 },
  lightCav: { attackKind: 'melee', attackRange: 1, acquisitionRange: 3 },
  heavyCav: { attackKind: 'melee', attackRange: 1, acquisitionRange: 3 },
  horseArcher: { attackKind: 'ranged', attackRange: 4, acquisitionRange: 7 },
  ram: { attackKind: 'melee', attackRange: 1, acquisitionRange: 3 },
  catapult: { attackKind: 'ranged', attackRange: 9, acquisitionRange: 7 },
  ballista: { attackKind: 'ranged', attackRange: 8, acquisitionRange: 7 },
}

/** Provisional 21×21 fine-grid unit reach for E06.1 on the revised catalogue. */
const FINE_GRID_UNIT_ATTACK: Partial<Record<UnitKind, UnitAttackPatch>> = {
  guard: { attackKind: 'melee', attackRange: 1, acquisitionRange: 5 },
  raider: { attackKind: 'melee', attackRange: 1, acquisitionRange: 5 },
  pikeman: { attackKind: 'melee', attackRange: 2, acquisitionRange: 5 },
  skirmisher: { attackKind: 'ranged', attackRange: 3, acquisitionRange: 5 },
  archer: { attackKind: 'ranged', attackRange: 6, acquisitionRange: 11 },
  crossbow: { attackKind: 'ranged', attackRange: 8, acquisitionRange: 12 },
  longbow: { attackKind: 'ranged', attackRange: 9, acquisitionRange: 13 },
  lightCav: { attackKind: 'melee', attackRange: 1, acquisitionRange: 5 },
  heavyCav: { attackKind: 'melee', attackRange: 1, acquisitionRange: 5 },
  horseArcher: { attackKind: 'ranged', attackRange: 6, acquisitionRange: 11 },
  ram: { attackKind: 'melee', attackRange: 1, acquisitionRange: 5 },
  catapult: { attackKind: 'ranged', attackRange: 14, acquisitionRange: 17 },
  ballista: { attackKind: 'ranged', attackRange: 12, acquisitionRange: 15 },
}

/** Inject compact-grid E06.1 unit fields (isolated regression configs and grass fixtures). */
export function applyCompactUnitAttackRanges(body: GameConfig): GameConfig {
  return applyUnitAttackPatches(body, COMPACT_UNIT_ATTACK)
}

function applyFineGridUnitAttackRanges(body: GameConfig): GameConfig {
  return applyUnitAttackPatches(body, FINE_GRID_UNIT_ATTACK)
}

/** E02.9 revised-grid full map with E02.8-era combat (historical v2 benchmarks and replay). */
export function fullMapV2CombatDevelopmentConfig(): GameConfig {
  return attachFullMap(revisedGridCombatDevelopmentConfig(), {
    version: FULL_MAP_VERSION_V2,
    combatRules: FULL_MAP_COMBAT_RULES_V2,
    width: 21,
    height: 21,
    neutralWidth: 6,
    pricing: { basePrice: 2, priceIncreaseInterval: 12, priceIncreaseAmount: 1 },
    landGroups: FULL_MAP_V2_LAND_GROUPS,
    neutralGroups: FULL_MAP_V2_NEUTRAL_GROUPS,
  })
}

/**
 * E02.9 + E06.1 combined defaults (21×21 + 6 neutral, 54×21 field, unit attack ranges).
 * Flow-field movement. Kept so `/?procedural-play=1&movement=flow` can compare with sand movement.
 */
export function fullMapDevelopmentConfig(): GameConfig {
  return applyFineGridUnitAttackRanges(attachFullMap(revisedGridCombatDevelopmentConfig(), {
    version: FULL_MAP_VERSION_V2,
    combatRules: FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES,
    width: 21,
    height: 21,
    neutralWidth: 6,
    pricing: { basePrice: 2, priceIncreaseInterval: 12, priceIncreaseAmount: 1 },
    landGroups: FULL_MAP_V2_LAND_GROUPS,
    neutralGroups: FULL_MAP_V2_NEUTRAL_GROUPS,
  }))
}

/**
 * Procedural-play default: the revised full map, E06.1 attack ranges, and sand-inspired movement.
 * Unit, building, terrain, and economy numbers match `fullMapDevelopmentConfig()`.
 * Combat rules are sand-movement v3. Recorded v1 and v2 battles keep their rule ids.
 */
export function sandMovementDevelopmentConfig(): GameConfig {
  const body = fullMapDevelopmentConfig()
  if (body.territory?.mode !== 'procedural' || !body.territory.battlefield) {
    throw new Error('Sand movement development config needs a procedural battlefield.')
  }
  return {
    ...body,
    territory: {
      ...body.territory,
      battlefield: { ...body.territory.battlefield, combatRules: SAND_MOVEMENT_COMBAT_RULES_V3 },
    },
  }
}

/** Isolated E06.1 regression document on historical E02.8 full-map v1. */
export function unitAttackRangesDevelopmentConfig(): GameConfig {
  return applyCompactUnitAttackRanges(attachFullMap(proceduralCombatDevelopmentConfig(), {
    version: FULL_MAP_VERSION,
    combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES,
    width: 14,
    height: 14,
    neutralWidth: 4,
    pricing: { basePrice: 4, priceIncreaseInterval: 5, priceIncreaseAmount: 2 },
    landGroups: FULL_MAP_V1_LAND_GROUPS,
    neutralGroups: FULL_MAP_V1_NEUTRAL_GROUPS,
  }))
}