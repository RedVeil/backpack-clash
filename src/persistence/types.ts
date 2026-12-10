import type { FightOutcome } from '../sim/types'
import type { ImportIssue } from '../snapshot/errors'
import type {
  ArchivedRecord,
  BalanceDocument,
  BattleRecord,
  CitySnapshotContent,
  SnapshotOccurrence,
} from '../snapshot/types'
import type { LIBRARY_FORMAT_VERSION } from '../snapshot/version'
import type { WriteDecision } from './dedupe'

export type PersistFault = {
  /** When true, the next save is aborted once and the library is left unchanged. */
  failNext: boolean
}

export type CommitSnapshotResult = {
  contentId: string
  occurrenceId: string
  contentInserted: boolean
  occurrenceInserted: boolean
  balanceInserted: boolean
}

export type ImportReport = {
  contentsInserted: number
  contentsReused: number
  occurrencesInserted: number
  occurrencesReused: number
  battlesInserted: number
  battlesReused: number
  balancesInserted: number
  balancesReused: number
  archived: number
  archiveReused: number
}

export type SnapshotQuery = {
  round?: number
  /** Win count stored on the city body. */
  wins?: number
  /** Loss count stored on the city body. */
  losses?: number
  origin?: 'human' | 'ai' | 'scripted'
  schemaVersion?: number
  rulesVersion?: string
  balanceFingerprint?: string
  contentId?: string
  runId?: string
}

export type BattleQuery = {
  rulesVersion?: string
  balanceFingerprint?: string
  outcome?: FightOutcome
  /** Matches either participating occurrence. */
  occurrenceId?: string
}

export type SnapshotEntry = {
  contentId: string
  content: CitySnapshotContent
  occurrence: SnapshotOccurrence
}

export type ContentEnvelope = {
  contentId: string
  content: CitySnapshotContent
}

export type SnapshotLibraryFile = {
  formatVersion: typeof LIBRARY_FORMAT_VERSION
  appVersion: string
  exportedAt: string
  contents: ContentEnvelope[]
  occurrences: SnapshotOccurrence[]
  battles: BattleRecord[]
  balances: BalanceDocument[]
  archive: ArchivedRecord[]
}

export interface SnapshotLibrary {
  commitSnapshot(
    content: CitySnapshotContent,
    occurrence: SnapshotOccurrence,
    balanceConfig: unknown,
  ): Promise<CommitSnapshotResult>
  /** Reports whether this transaction inserted or reused the battle row. */
  commitBattle(battle: BattleRecord): Promise<WriteDecision>
  getContent(contentId: string): Promise<CitySnapshotContent | null>
  getOccurrence(occurrenceId: string): Promise<SnapshotOccurrence | null>
  getBattle(battleId: string): Promise<BattleRecord | null>
  getBalance(fingerprint: string): Promise<BalanceDocument | null>
  query(filter?: SnapshotQuery): Promise<SnapshotEntry[]>
  queryBattles(filter?: BattleQuery): Promise<BattleRecord[]>
  listArchive(): Promise<ArchivedRecord[]>
  exportLibrary(meta: { appVersion: string; exportedAt: string }): Promise<SnapshotLibraryFile>
  importLibrary(data: unknown, meta: { storedAt: string }): Promise<ImportReport>
  close(): Promise<void>
}

export type { ImportIssue }
