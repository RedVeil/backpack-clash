export { ConfigValidationError } from './errors'
export type { ConfigIssue, ConfigIssueCode } from './errors'
export { CONFIG_LIMITS, FLOW_INT32_MAX, FLOW_UNREACHABLE, MAX_SIM_TICKS, OPEN_TILE_COST } from './limits'
export {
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
export type {
  BuildingConfig,
  CombatConfig,
  EconomySettings,
  EditableConfig,
  GameConfig,
  ProgressionSettings,
  UnitConfig,
  UpgradeOptionConfig,
  ValidatedConfig,
  WorldSettings,
} from './types'
export { accumulatedExceeds, lanePathSteps, maxBreakCost, validateConfig } from './validate'
export { CONFIG_SCHEMA_VERSION, HEADQUARTERS_KIND, WALL_KIND } from './version'
