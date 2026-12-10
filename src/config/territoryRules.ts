import type { PricingParams, MarketConfig } from '../market/types'
import { legacySquareTerritory } from '../territory/legacy'
import type { Territory, TerrainKind, TerritoryLimits } from '../territory/types'
import { TERRAIN_KINDS } from '../territory/types'
import type { ParcelParams, StartingTerritoryParams } from '../territory/generate/types'
import type { ConstructionRequirements } from '../terrain/construction'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain/table'
import type { TerrainTable } from '../terrain/types'
import { PROVISIONAL_PROCEDURAL_BATTLEFIELD, type ProceduralBattlefieldConfig } from './battlefieldRules'
import type { GameConfig, MarketRefreshPolicy, ParcelGenerationConfig } from './types'

/** Id of the starting parcel of a procedural territory. */
export const STARTING_PARCEL_ID = 'starting'

/** Placeholder id for validating parcel parameters. The market assigns every real offer id. */
export const MARKET_PARCEL_PLACEHOLDER_ID = 'market'

export type ProceduralRules = {
  /** Ready for `generateStartingTerritory`: limits and buildable terrain are filled in. */
  readonly starting: StartingTerritoryParams
  /** Ready for `generateParcel`. The id is a placeholder; the market names offers. */
  readonly parcel: ParcelParams
  readonly battlefield: ProceduralBattlefieldConfig
  readonly fullMap?: import('../territory/generate/fullMap').FullMapConfig
  readonly pricing: PricingParams
  readonly market: MarketConfig
  readonly refresh: MarketRefreshPolicy
}

/**
 * Territory rules prepared once from a validated configuration document and
 * frozen with the rest of `SimRules`. Gameplay commands read this object; they
 * never validate or clone the document.
 */
export type TerritoryRules = {
  readonly mode: 'legacy' | 'procedural'
  /** Largest territory. Legacy: the document's grid on both axes. */
  readonly limits: TerritoryLimits
  readonly terrain: TerrainTable
  /** Terrain kinds the table allows ordinary construction on. Derived, never configured twice. */
  readonly buildableTerrains: readonly TerrainKind[]
  /** Building kinds with their own terrain eligibility. Absent kinds use the table. */
  readonly construction: { readonly [buildingId: string]: ConstructionRequirements }
  /** Null in legacy mode: there is no generator, market or pricing. */
  readonly procedural: ProceduralRules | null
}

export function buildableTerrains(table: TerrainTable): TerrainKind[] {
  return TERRAIN_KINDS.filter((kind) => table[kind].construction === 'allowed')
}

/**
 * The starting land of a legacy run. Dimensions come from the stored `grid`,
 * not from a built-in 30. The same square rebuilds the territory of a schema 1
 * city when its balance document is known.
 */
export function legacyStartingTerritory(config: GameConfig): Territory {
  return legacySquareTerritory(config.grid)
}

/**
 * Derive the prepared rules of a document that `validateConfig` accepted.
 * A document without a `territory` section is schema 1 and gets the legacy
 * rules reproduced from its `grid`. It is not modified.
 */
export function prepareTerritoryRules(config: GameConfig): TerritoryRules {
  const section = config.territory
  if (!section || section.mode === 'legacy') {
    const side = config.grid
    const terrain = structuredClone(PROVISIONAL_TERRAIN_TABLE)
    return deepFreeze({
      mode: 'legacy',
      limits: { maxWidth: side, maxHeight: side },
      terrain,
      buildableTerrains: buildableTerrains(terrain),
      construction: {},
      procedural: null,
    })
  }
  const terrains = buildableTerrains(section.terrain)
  const construction: Record<string, ConstructionRequirements> = {}
  for (const id of Object.keys(section.constructionRules ?? {})) {
    construction[id] = { allowedTerrain: [...(section.constructionRules?.[id]?.allowedTerrain ?? [])] }
  }
  const market: MarketConfig = {
    offerCount: section.market.offerCount,
    maxGenerationAttempts: section.market.maxGenerationAttempts,
    ...(section.market.reroll ? { reroll: { cost: section.market.reroll.cost } } : {}),
  }
  const limits = {
    maxWidth: section.limits.maxWidth,
    maxHeight: section.limits.maxHeight,
    minAttachmentTiles: section.limits.minAttachmentTiles ?? 3,
  }
  return deepFreeze({
    mode: 'procedural',
    limits,
    terrain: structuredClone(section.terrain),
    buildableTerrains: terrains,
    construction,
    procedural: {
      starting: {
        ...structuredClone(section.starting),
        limits,
        parcelId: STARTING_PARCEL_ID,
        buildable: { ...section.starting.buildable, terrains },
        headquartersGrass: headquartersGrassReserve(config),
      },
      parcel: parcelRules(section.parcel, terrains),
      battlefield: section.battlefield ? structuredClone(section.battlefield) : PROVISIONAL_PROCEDURAL_BATTLEFIELD,
      ...(section.fullMap ? { fullMap: structuredClone(section.fullMap) } : {}),
      pricing: structuredClone(section.pricing),
      market,
      refresh: section.market.refresh,
    },
  })
}

function headquartersGrassReserve(config: GameConfig): { width: number; height: number } {
  const keep = config.buildings.keep
  if (keep.shape === 'rect') return { width: keep.w, height: keep.h }
  let width = 0
  let height = 0
  for (const cell of keep.cells) {
    width = Math.max(width, cell.x + 1)
    height = Math.max(height, cell.y + 1)
  }
  return { width, height }
}

function parcelRules(config: ParcelGenerationConfig, terrains: readonly TerrainKind[]): ParcelParams {
  const { buildable, ...rest } = structuredClone(config)
  return { ...rest, id: MARKET_PARCEL_PLACEHOLDER_ID, ...(buildable ? { buildable: { ...buildable, terrains } } : {}) }
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key])
  return value
}
