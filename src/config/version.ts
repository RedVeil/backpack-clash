/**
 * Configuration documents this module can validate.
 * A different version is rejected. This module does not migrate it.
 *
 * The fingerprinted body is the balance-shaped object. `schemaVersion` lives
 * on the serialized envelope, not inside that body, so a schema 1 body hashes
 * the same way as the global `balance` object.
 */
export const CONFIG_SCHEMA_VERSION = 1 as const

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
