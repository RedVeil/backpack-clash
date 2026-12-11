import type { UnitOrder, UnitRole } from '../balance'
import type { PricingParams } from '../market/types'
import type { TerrainKind, TerritoryLimits } from '../territory/types'
import type { TerrainTable } from '../terrain/types'
import type { ParcelBuildableParams, ParcelParams, StartingBuildableParams, StartingTerritoryParams } from '../territory/generate/types'
import type { ConfigSchemaVersion } from './version'
import type { ProceduralBattlefieldConfig } from './battlefieldRules'

/**
 * Wide configuration types. Identifiers are strings, not the current catalogue,
 * so a later document can add or remove kinds without a type change.
 * Roles, orders, and `shape` stay closed: the simulation branches on them.
 * Optional building fields are the ones the current catalogue already uses.
 * Incompatible changes to documents require a schema version bump.
 */
export type UnitAttackKind = 'melee' | 'ranged'

export type UnitConfig = {
  readonly hp: number
  readonly damage: number
  readonly interval: number
  readonly speed: number
  readonly role: UnitRole
  readonly order: UnitOrder
  readonly peelToUnits: boolean
  readonly attackBuildings: boolean
  /** Required when `combatRules` is `procedural-combat:unit-attack-ranges-v1`. Omitted in historical documents. */
  readonly attackRange?: number
  readonly acquisitionRange?: number
  readonly attackKind?: UnitAttackKind
  readonly label: string
}

/** A tile of an explicit footprint, in the building's own local coordinates. */
export type FootprintCellConfig = { readonly x: number; readonly y: number }

/**
 * Where units appear, relative to the canonical (unrotated) footprint, and the
 * direction they leave in: 0 east, 1 south, 2 west, 3 north. Military only.
 * A complete rectangle may omit it and keep the calculated midpoint. An
 * irregular military footprint must state one: there is no midpoint to use.
 */
export type OutputAnchorConfig = { readonly x: number; readonly y: number; readonly facing: 0 | 1 | 2 | 3 }

type BuildingBase = {
  readonly cost: number
  readonly hp: number
  readonly loot: number
  readonly scars: boolean
  readonly label: string
  readonly upkeep?: number
  readonly interval?: number
  readonly goldPulse?: number
  readonly spawns?: string
  readonly spawnCount?: number
  readonly range?: number
  readonly damage?: number
  readonly base?: boolean
  readonly upgradeOf?: string
  /** Schema 2 only. */
  readonly output?: OutputAnchorConfig
}

/** Rectangular shorthand: every tile of a `w` by `h` rectangle. */
export type RectBuildingConfig = BuildingBase & {
  readonly shape: 'rect'
  readonly w: number
  readonly h: number
}

/**
 * Explicit footprint (schema 2 only). Local tile coordinates with the minimum x and y at 0,
 * orthogonally connected, with no enclosed hole. The bounding width and height are derived
 * from `cells`, so they are not stated.
 */
export type CellsBuildingConfig = BuildingBase & {
  readonly shape: 'cells'
  readonly cells: readonly FootprintCellConfig[]
}

export type BuildingConfig = RectBuildingConfig | CellsBuildingConfig

export type UpgradeOptionConfig = {
  readonly into: string
  readonly cost: number
}

/** Combat timings and distances. `breakCost` is the unused alias of `smashBreakCost`. */
export type CombatConfig = {
  readonly tick: number
  readonly duration: number
  readonly breakCost: number
  readonly smashBreakCost: number
  readonly avoidBreakCost: number
  readonly neutralTiles: number
  readonly unitSize: number
  readonly engageRange: number
  readonly rangedEngageRange: number
  readonly meleeRange: number
  readonly towerNeutralReach: number
}

/**
 * Starting land generation. The generator's own parameter type is the source
 * of truth. The document leaves out what the integration layer supplies: the
 * limits come from `territory.limits`, the parcel id is fixed, and the buildable
 * terrain list is derived from the terrain table so it is never stated twice.
 */
export type StartingTerritoryConfig = Omit<StartingTerritoryParams, 'limits' | 'parcelId' | 'buildable'> & {
  readonly buildable: Omit<StartingBuildableParams, 'terrains'>
}

/** Market parcel generation. The offer id is assigned by the market, so the document has none. */
export type ParcelGenerationConfig = Omit<ParcelParams, 'id' | 'buildable'> & {
  readonly buildable?: Omit<ParcelBuildableParams, 'terrains'>
}

/**
 * `each-build-phase`: the market is replaced when a new build phase opens
 * (provisional development policy, not an approved rule).
 * `manual`: only the initial market exists; replacing it needs a reroll.
 */
export type MarketRefreshPolicy = 'each-build-phase' | 'manual'

export type MarketSettings = {
  readonly offerCount: number
  readonly maxGenerationAttempts: number
  readonly refresh: MarketRefreshPolicy
  /** Absent means rerolls are disabled. */
  readonly reroll?: { readonly cost: number }
}

/** Data-driven terrain eligibility for one building kind. Replaces the terrain table's default allowed set. */
export type BuildingTerrainRule = { readonly allowedTerrain: readonly TerrainKind[] }

/** The shipped rectangular city. Its side is the document's `grid`. No land market, no terrain. */
export type LegacyTerritoryConfig = { readonly mode: 'legacy' }

export type ProceduralTerritoryConfig = {
  readonly mode: 'procedural'
  readonly limits: TerritoryLimits
  readonly starting: StartingTerritoryConfig
  readonly parcel: ParcelGenerationConfig
  readonly terrain: TerrainTable
  readonly pricing: PricingParams
  readonly market: MarketSettings
  readonly battlefield?: ProceduralBattlefieldConfig
  readonly fullMap?: import('../territory/generate/fullMap').FullMapConfig
  readonly constructionRules?: { readonly [buildingId: string]: BuildingTerrainRule }
}

export type TerritoryConfig = LegacyTerritoryConfig | ProceduralTerritoryConfig

/**
 * Schema 1 body. This is the object `fingerprintBalance` hashes.
 * Economy, world, and progression are split across these fields; see `sections.ts`.
 * They are not nested a second time, because that would change the fingerprint.
 */
export type GameConfig = {
  readonly grid: number
  readonly startGold: number
  readonly stipend: number
  readonly scarYield: number
  readonly winsToEnd: number
  readonly lossesToEnd: number
  readonly keepOrigin: { readonly x: number; readonly y: number }
  readonly shop: { readonly moveFeeFraction: number }
  readonly fight: CombatConfig
  readonly upgrades: { readonly [id: string]: readonly UpgradeOptionConfig[] }
  readonly units: { readonly [id: string]: UnitConfig }
  readonly buildings: { readonly [id: string]: BuildingConfig }
  /**
   * Schema 2 only. A document without it is schema 1 and runs as the legacy
   * rectangular city. Reading it never adds the field, because adding it would
   * change the document's fingerprint.
   */
  readonly territory?: TerritoryConfig
}

export type EconomySettings = {
  readonly startGold: number
  readonly stipend: number
  readonly scarYield: number
  readonly moveFeeFraction: number
}

export type WorldSettings = {
  readonly grid: number
  readonly keepOrigin: { readonly x: number; readonly y: number }
  readonly neutralTiles: number
  readonly towerNeutralReach: number
}

/** `startGold` and `stipend` are stored once and also reported as economy. */
export type ProgressionSettings = {
  readonly startGold: number
  readonly stipend: number
  readonly winsToEnd: number
  readonly lossesToEnd: number
}

export type ValidatedConfig = {
  readonly schemaVersion: ConfigSchemaVersion
  readonly config: GameConfig
}

/** Deep writable copy of a config body, for a Balance Lab draft. */
export type Editable<T> = T extends readonly (infer Item)[]
  ? Editable<Item>[]
  : T extends object
    ? { -readonly [K in keyof T]: Editable<T[K]> }
    : T

export type EditableConfig = Editable<GameConfig>
