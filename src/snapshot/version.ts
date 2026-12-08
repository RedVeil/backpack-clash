/**
 * City records this library can read as current cities.
 * A different positive integer is archived, not loaded.
 *
 * Schema 2 and later are reserved for systems that do not exist yet:
 * territory and parcels, terrain, building level, specialization
 * (distinct from today's upgrade-as-kind), resource allocation priorities, and boons.
 * Do not add those fields to schema 1.
 */
export const SNAPSHOT_SCHEMA_VERSION = 1 as const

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
 * Snapshots already stored as prototype-0.1 keep that string.
 */
export const RULES_VERSION = 'prototype-0.2'

/** Browser database name for the IndexedDB adapter. */
export const SNAPSHOT_DATABASE_NAME = 'backpack-clash.snapshots'
