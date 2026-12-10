export { SnapshotConflictError, SnapshotLibraryError, SnapshotStorageError, SnapshotValidationError } from './errors'
export type { ImportIssue, ImportIssueCode } from './errors'
export { ImportRejectedError } from './errors'
export { canonicalEqual, canonicalJson } from './canonical'
export { contentFingerprint, fingerprintBalance } from './fingerprint'
export { battleRecordFromFight, buildingFootprintIssue, captureCityContent, createOccurrence } from './validate'
export { parseBattleRecord, parseCityContent, parseOccurrence } from './validate'
export {
  ESTIMATED_PARCEL_ID,
  legacyGridOf,
  readAvailableTerritory,
  readCityTerritory,
  simulationTerritory,
  territoryFromSnapshot,
  validateSnapshotTerritory,
} from './territory'
export type { ReadTerritory, TerritorySource } from './territory'
export type {
  ArchivedRecord,
  ArchiveReason,
  BalanceDocument,
  BattleRecord,
  BattlefieldRecord,
  BuildingSnapshot,
  CitySnapshotContent,
  CitySnapshotContentV1,
  CitySnapshotContentV2,
  CitySnapshotContentV3,
  FullMapSnapshot,
  ParcelSnapshot,
  SnapshotCell,
  SnapshotOccurrence,
  SnapshotOrigin,
  TerritorySnapshot,
  TerritoryRunSnapshot,
} from './types'
export {
  FULL_MAP_SNAPSHOT_SCHEMA_VERSION,
  LEGACY_SNAPSHOT_SCHEMA_VERSION,
  LIBRARY_FORMAT_VERSION,
  RULES_VERSION,
  SNAPSHOT_DATABASE_NAME,
  SNAPSHOT_SCHEMA_VERSION,
  isReadableSnapshotSchema,
} from './version'
