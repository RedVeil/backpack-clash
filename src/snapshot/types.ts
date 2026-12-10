import type { FightEnd, FightOutcome } from '../sim/types'
import type { FullMap } from '../territory/fullMap'
import type { FULL_MAP_SNAPSHOT_SCHEMA_VERSION, LEGACY_SNAPSHOT_SCHEMA_VERSION, SNAPSHOT_SCHEMA_VERSION } from './version'

/** One occupied tile, stored in the order the city had at capture. */
export type SnapshotCell = {
  x: number
  y: number
}

/**
 * One building as it existed at capture.
 * `kind` is the prototype type string, including a specialization that replaced its base.
 * There is no level or specialization field until a later schema.
 * `w`, `h`, and `cells` are the captured footprint, not a footprint recomputed later.
 */
export type BuildingSnapshot = {
  id: string
  kind: string
  x: number
  y: number
  w: number
  h: number
  rot: 0 | 1 | 2 | 3
  facing: 0 | 1 | 2 | 3
  cells: SnapshotCell[]
  scarred: boolean
  locked: boolean
}

/**
 * A run of tiles in consecutive columns of one row of a parcel's own (rotation 0)
 * coordinates. `terrain` has one letter per tile, from `x` rightwards: g grass,
 * f forest, r rock, w water, e fertile, m mineral. A run keeps 900 tiles of
 * legacy land to a few hundred bytes.
 */
export type TerritoryRunSnapshot = {
  x: number
  y: number
  terrain: string
}

/**
 * One parcel as stored. `runs` is the authoritative shape at rotation 0 in local
 * coordinates, in row-major order (y, then x; runs never touch or overlap).
 * `x`, `y` and `rot` place it in the city.
 */
export type ParcelSnapshot = {
  id: string
  x: number
  y: number
  rot: 0 | 1 | 2 | 3
  status: 'new' | 'committed'
  runs: TerritoryRunSnapshot[]
}

/**
 * The land of a city. `parcels` keeps acquisition order, so the first entry is
 * the starting parcel. Owned tiles are derived from the parcels; there is no
 * second list of them.
 */
export type TerritorySnapshot = {
  startingTileCount: number
  parcels: ParcelSnapshot[]
}

type CityBody = {
  rulesVersion: string
  /** Lowercase SHA-256 of the canonical balance document stored under this key. */
  balanceFingerprint: string
  round: number
  wins: number
  losses: number
  gold: number
  nextId: number
  buildings: BuildingSnapshot[]
}

/** Historical city body. It has no territory; see `readCityTerritory`. */
export type CitySnapshotContentV1 = CityBody & { schemaVersion: typeof LEGACY_SNAPSHOT_SCHEMA_VERSION }

/**
 * Immutable city body. Identical bodies share one content row.
 * Round, wins, losses, and gold are part of the body: the same layout on a later round is a new content.
 * `buildings` keeps the captured array order. That order is part of the fingerprint,
 * and so is the order of `territory.parcels`.
 */
export type CitySnapshotContentV2 = CityBody & {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION
  territory: TerritorySnapshot
}

export type FullMapSnapshot = { startingTileCount: number; map: FullMap }

export type CitySnapshotContentV3 = CityBody & {
  schemaVersion: typeof FULL_MAP_SNAPSHOT_SCHEMA_VERSION
  territory: FullMapSnapshot
}

export type CitySnapshotContent = CitySnapshotContentV1 | CitySnapshotContentV2 | CitySnapshotContentV3

/** Immutable balance configuration. The fingerprint is the SHA-256 of the canonical config. */
export type BalanceDocument = {
  fingerprint: string
  config: unknown
}

export type SnapshotOrigin =
  | { type: 'human' }
  | { type: 'ai'; agent?: string; profile?: string }
  | { type: 'scripted'; agent?: string; profile?: string }

/**
 * One capture of a city body. Identical cities keep separate occurrences.
 * The library does not mint ids or read the clock; the caller supplies both.
 */
export type SnapshotOccurrence = {
  occurrenceId: string
  /** SHA-256 fingerprint of the canonical city body. */
  contentId: string
  runId: string
  /** UTC timestamp with a Z suffix. */
  capturedAt: string
  origin: SnapshotOrigin
  appVersion: string
}

/**
 * Summary of one fight. Replay frames are never stored.
 * `duration` and the keep-destruction times are FightResult seconds, not tick indexes.
 * Tick indexes, enemy end gold, and per-building death times are not on FightResult.
 */
export type BattlefieldRecord = {
  width: number
  height: number
  separation: number
  generator: string
  neutralGenerator: string
  neutralSeed: string
  digest: string
}

export type BattleRecord = {
  battleId: string
  playerOccurrenceId: string
  enemyOccurrenceId: string
  rulesVersion: string
  balanceFingerprint: string
  /** Null until a seed contract exists. An empty string is not a seed. */
  seed: string | null
  battlefield?: BattlefieldRecord
  outcome: FightOutcome
  endReason: FightEnd
  duration: number
  playerKeepDestroyedAt: number | null
  enemyKeepDestroyedAt: number | null
  playerSpawned: number
  enemySpawned: number
  playerDestroyedIds: string[]
  enemyDestroyedIds: string[]
  loot: number
  /** Player gold after in-fight economy, before stipend and loot. Enemy end gold is not available. */
  playerEndGold: number
}

export type ArchiveReason = 'unsupported-schema' | 'unsupported-format'

/** A record this library refuses to read as a current city or current file. */
export type ArchivedRecord = {
  archiveId: string
  reason: ArchiveReason
  /** City schema when the payload is one unsupported city record. Null for a whole file. */
  schemaVersion: number | null
  storedAt: string
  payload: unknown
}
