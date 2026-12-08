import type { UnitOrder, UnitRole } from '../balance'
import type { CONFIG_SCHEMA_VERSION } from './version'

/**
 * Wide configuration types. Identifiers are strings, not the current catalogue,
 * so a later document can add or remove kinds without a type change.
 * Roles, orders, and `shape` stay closed: the simulation branches on them.
 * Optional building fields are the ones the current catalogue already uses.
 * Adding a new field is a schema version bump.
 */
export type UnitConfig = {
  readonly hp: number
  readonly damage: number
  readonly interval: number
  readonly speed: number
  readonly role: UnitRole
  readonly order: UnitOrder
  readonly peelToUnits: boolean
  readonly attackBuildings: boolean
  readonly label: string
}

export type BuildingConfig = {
  readonly cost: number
  readonly hp: number
  readonly shape: 'rect'
  readonly w: number
  readonly h: number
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
}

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
  readonly schemaVersion: typeof CONFIG_SCHEMA_VERSION
  readonly config: GameConfig
}

/** Deep writable copy of a config body, for a Balance Lab draft. */
export type Editable<T> = T extends readonly (infer Item)[]
  ? Editable<Item>[]
  : T extends object
    ? { -readonly [K in keyof T]: Editable<T[K]> }
    : T

export type EditableConfig = Editable<GameConfig>
