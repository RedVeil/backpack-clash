/**
 * Configuration documents this module can validate.
 *
 * The fingerprinted body is the balance-shaped object. `schemaVersion` lives
 * on the serialized envelope, not inside that body. A body is schema 2 exactly
 * when it has a `territory` section; without one it is schema 1 and hashes the
 * same way as the global `balance` object.
 *
 * Schema 1 documents stay readable and keep their fingerprints. A schema 1
 * body is never rewritten into schema 2 by reading it: `prepareRules` derives
 * the legacy territory rules from its `grid` at run time. `upgradeToSchema2`
 * is the explicit, fingerprint-changing conversion.
 */
export const CONFIG_SCHEMA_VERSION = 2 as const

/** First schema. No territory section; the city is a square of side `grid`. */
export const LEGACY_CONFIG_SCHEMA_VERSION = 1 as const

export type ConfigSchemaVersion = typeof LEGACY_CONFIG_SCHEMA_VERSION | typeof CONFIG_SCHEMA_VERSION

/**
 * Headquarters kind. `createRun`, smash/rush goals, and keep death all look
 * this id up by name. Schema 1 requires it. Renaming it belongs with the
 * simulation change that stops hardcoding the id.
 */
export const HEADQUARTERS_KIND = 'keep'

/**
 * Obstacle kind. `isWallKind` is an id check, not a config flag.
 * A config may omit walls. It may not also make `wall` a producer or a tower.
 */
export const WALL_KIND = 'wall'
