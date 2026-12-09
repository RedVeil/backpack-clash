/**
 * City schema written by this build. Schema 2 adds the `territory` field: the
 * parcels (shape, terrain, position, rotation, commitment) the buildings stand on.
 *
 * Schema 1 records are historical. They stay readable and are never rewritten;
 * their land is reconstructed on read (see `readCityTerritory`). Any other
 * integer is archived, not loaded.
 *
 * Still reserved for later schemas: building level, specialization (distinct
 * from today's upgrade-as-kind), resource allocation priorities, and boons.
 */
export const SNAPSHOT_SCHEMA_VERSION = 2 as const

/** The first city schema. Records of this schema have no territory field. */
export const LEGACY_SNAPSHOT_SCHEMA_VERSION = 1 as const

export function isReadableSnapshotSchema(value: unknown): value is typeof LEGACY_SNAPSHOT_SCHEMA_VERSION | typeof SNAPSHOT_SCHEMA_VERSION {
  return value === LEGACY_SNAPSHOT_SCHEMA_VERSION || value === SNAPSHOT_SCHEMA_VERSION
}

/**
 * Envelope for an exported library. City schema versions travel inside it.
 * A different positive integer archives the whole file.
 */
export const LIBRARY_FORMAT_VERSION = 1 as const

/**
 * Hand-maintained id for the rules that produced a snapshot.
 * prototype-0.2 resolves equal-distance combat symmetrically. A draw is still
 * neither a win nor a loss, facing is still independent, and scars are still
 * generic. Bump it when those rules change. It is not a hash, so an untracked
 * balance edit is caught by the balance fingerprint instead.
 * prototype-0.3 adds territory: owned land, terrain, the land market and
 * terrain-aware construction. Combat is unchanged, so a legacy battle under
 * 0.3 is the battle 0.2 would have fought. Snapshots already stored as
 * prototype-0.1 or prototype-0.2 keep those strings.
 */
export const RULES_VERSION = 'prototype-0.3'

/** Browser database name for the IndexedDB adapter. */
export const SNAPSHOT_DATABASE_NAME = 'backpack-clash.snapshots'
