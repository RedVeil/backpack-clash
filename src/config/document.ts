import { canonicalJson, isPlainObject } from '../snapshot/canonical'
import { fingerprintBalance } from '../snapshot/fingerprint'
import { ConfigValidationError, type ConfigIssue } from './errors'
import { parseStrictJson } from './json'
import type {
  EconomySettings,
  Editable,
  EditableConfig,
  GameConfig,
  ProgressionSettings,
  ValidatedConfig,
  WorldSettings,
} from './types'
import { validateConfig } from './validate'
import { CONFIG_SCHEMA_VERSION, LEGACY_CONFIG_SCHEMA_VERSION, type ConfigSchemaVersion } from './version'

const ENVELOPE_KEYS = ['config', 'schemaVersion'] as const

/**
 * Schema of a body. A body with a `territory` section is schema 2. Anything
 * else is schema 1, so a stored balance document keeps its schema and its
 * fingerprint when it is read.
 */
export function bodySchemaVersion(config: unknown): ConfigSchemaVersion {
  return isPlainObject(config) && Object.prototype.hasOwnProperty.call(config, 'territory')
    ? CONFIG_SCHEMA_VERSION
    : LEGACY_CONFIG_SCHEMA_VERSION
}

/**
 * Validate a schema 1 or schema 2 body and return a frozen copy.
 * The input is left as it was, including the global `balance` object.
 * A schema 1 body is not given a territory section.
 */
export function loadConfig(value: unknown): ValidatedConfig {
  const issues = validateConfig(value)
  if (issues.length > 0) throw new ConfigValidationError(issues)
  return seal(value as GameConfig)
}

/** Deep writable copy. Editing it does not change the sealed document or any other copy. */
export function cloneConfig(doc: ValidatedConfig): EditableConfig {
  return cloneData(doc.config)
}

/**
 * Canonical envelope. `schemaVersion` is outside the object that
 * `configFingerprint` hashes.
 */
export function serializeConfig(doc: ValidatedConfig): string {
  return canonicalJson({
    schemaVersion: doc.schemaVersion,
    config: doc.config,
  })
}

/**
 * Accept an envelope of either schema, or a bare body such as a balance
 * document already stored by the snapshot library.
 */
export function deserializeConfig(text: string): ValidatedConfig {
  return loadDocument(parseStrictJson(text))
}

/** SHA-256 of the canonical config body. This is `fingerprintBalance`, not a second format. */
export function configFingerprint(doc: ValidatedConfig): string {
  return fingerprintBalance(doc.config)
}

/** Read-only view. `startGold` and `stipend` are the same stored numbers as progression. */
export function economySettings(config: GameConfig): EconomySettings {
  return Object.freeze({
    startGold: config.startGold,
    stipend: config.stipend,
    scarYield: config.scarYield,
    moveFeeFraction: config.shop.moveFeeFraction,
  })
}

/** Grid and the neutral gap. Lane width is derived later as grid + neutral + grid; it is not stored. */
export function worldSettings(config: GameConfig): WorldSettings {
  return Object.freeze({
    grid: config.grid,
    keepOrigin: Object.freeze({ x: config.keepOrigin.x, y: config.keepOrigin.y }),
    neutralTiles: config.fight.neutralTiles,
    towerNeutralReach: config.fight.towerNeutralReach,
  })
}

export function progressionSettings(config: GameConfig): ProgressionSettings {
  return Object.freeze({
    startGold: config.startGold,
    stipend: config.stipend,
    winsToEnd: config.winsToEnd,
    lossesToEnd: config.lossesToEnd,
  })
}

function loadDocument(value: unknown): ValidatedConfig {
  if (!isPlainObject(value)) {
    throw new ConfigValidationError([
      { code: 'type', path: '$', message: 'Configuration must be a JSON object.' },
    ])
  }
  if (isEnvelope(value)) return loadEnvelope(value)
  return loadConfig(value)
}

function isEnvelope(value: Record<string, unknown>): boolean {
  if (Object.prototype.hasOwnProperty.call(value, 'schemaVersion')) return true
  return (
    Object.prototype.hasOwnProperty.call(value, 'config') &&
    !Object.prototype.hasOwnProperty.call(value, 'buildings') &&
    !Object.prototype.hasOwnProperty.call(value, 'units')
  )
}

function loadEnvelope(value: Record<string, unknown>): ValidatedConfig {
  const issues: ConfigIssue[] = []
  for (const key of Object.keys(value)) {
    if (!ENVELOPE_KEYS.includes(key as (typeof ENVELOPE_KEYS)[number])) {
      issues.push({ code: 'unknown-field', path: key, message: `${key} is not part of a configuration document.` })
    }
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'schemaVersion')) {
    issues.push({ code: 'required', path: 'schemaVersion', message: 'schemaVersion is required.' })
  } else if (value.schemaVersion !== LEGACY_CONFIG_SCHEMA_VERSION && value.schemaVersion !== CONFIG_SCHEMA_VERSION) {
    issues.push({
      code: 'schema',
      path: 'schemaVersion',
      message: `schemaVersion must be ${LEGACY_CONFIG_SCHEMA_VERSION} or ${CONFIG_SCHEMA_VERSION}. This module does not migrate other versions.`,
    })
    throw new ConfigValidationError(issues)
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'config')) {
    issues.push({ code: 'required', path: 'config', message: 'config is required.' })
    throw new ConfigValidationError(issues)
  }
  const inner = validateConfig(value.config)
  const actual = bodySchemaVersion(value.config)
  if (value.schemaVersion !== actual) {
    issues.push({
      code: 'schema',
      path: 'schemaVersion',
      message:
        actual === CONFIG_SCHEMA_VERSION
          ? 'A body with a territory section is schema 2.'
          : 'A schema 2 envelope requires a territory section. Use upgradeToSchema2 to convert a schema 1 body.',
    })
  }
  if (issues.length > 0 || inner.length > 0) throw new ConfigValidationError([...issues, ...inner])
  return seal(value.config as GameConfig)
}

function seal(config: GameConfig): ValidatedConfig {
  const doc: ValidatedConfig = {
    schemaVersion: bodySchemaVersion(config),
    config: cloneData(config),
  }
  freezeDeep(doc)
  return doc
}

function cloneData<T>(value: T): Editable<T> {
  if (Array.isArray(value)) return value.map((entry) => cloneData(entry)) as Editable<T>
  if (isPlainObject(value)) {
    const copy: Record<string, unknown> = {}
    for (const key of Object.keys(value)) copy[key] = cloneData(value[key])
    return copy as Editable<T>
  }
  return value as Editable<T>
}

function freezeDeep(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const key of Object.keys(value)) freezeDeep((value as Record<string, unknown>)[key])
}
