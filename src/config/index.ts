export {
  PROVISIONAL_PROCEDURAL_BATTLEFIELD,
  UNIT_ATTACK_RANGES_COMBAT_RULES,
  type ProceduralBattlefieldConfig,
  type SupportedCombatRules,
} from './battlefieldRules'
export { ConfigValidationError } from './errors'
export type { ConfigIssue, ConfigIssueCode } from './errors'
export { CONFIG_LIMITS, FLOW_INT32_MAX, FLOW_UNREACHABLE, MAX_SIM_TICKS, OPEN_TILE_COST } from './limits'
export {
  bodySchemaVersion,
  cloneConfig,
  configFingerprint,
  deserializeConfig,
  economySettings,
  loadConfig,
  progressionSettings,
  serializeConfig,
  worldSettings,
} from './document'
export { loadCurrentConfig } from './current'
export { upgradeToSchema2 } from './migrate'
export { COMPACT_KEEP, compactBuildings, compactDevelopmentConfig, compactFootprint } from './compactCatalogue'
export {
  proceduralCombatDevelopmentConfig,
  fullMapDevelopmentConfig,
  unitAttackRangesDevelopmentConfig,
  proceduralDevelopmentConfig,
  SMALL_START_KEEP,
  smallStartDevelopmentConfig,
} from './proceduralDev'
export type { ProceduralDevOptions } from './proceduralDev'
export {
  MARKET_PARCEL_PLACEHOLDER_ID,
  STARTING_PARCEL_ID,
  buildableTerrains,
  legacyStartingTerritory,
  prepareTerritoryRules,
} from './territoryRules'
export type { ProceduralRules, TerritoryRules } from './territoryRules'
export type {
  BuildingConfig,
  BuildingTerrainRule,
  CombatConfig,
  EconomySettings,
  EditableConfig,
  GameConfig,
  LegacyTerritoryConfig,
  MarketRefreshPolicy,
  MarketSettings,
  ParcelGenerationConfig,
  ProceduralTerritoryConfig,
  ProgressionSettings,
  StartingTerritoryConfig,
  TerritoryConfig,
  UnitConfig,
  UpgradeOptionConfig,
  ValidatedConfig,
  WorldSettings,
} from './types'
export { accumulatedExceeds, lanePathSteps, maxBreakCost, validateConfig } from './validate'
export { CONFIG_SCHEMA_VERSION, HEADQUARTERS_KIND, LEGACY_CONFIG_SCHEMA_VERSION, WALL_KIND } from './version'
export type { ConfigSchemaVersion } from './version'
