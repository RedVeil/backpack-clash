export { ConfigValidationError } from './errors'
export type { ConfigIssue, ConfigIssueCode } from './errors'
export { CONFIG_LIMITS } from './limits'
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
export { validateConfig } from './validate'
export { CONFIG_SCHEMA_VERSION, HEADQUARTERS_KIND, WALL_KIND } from './version'
