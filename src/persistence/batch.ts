import type { ArchivedRecord, BalanceDocument, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import type { LibraryState } from './state'

export type StoreName = 'contents' | 'occurrences' | 'battles' | 'balances' | 'archive'

/** Keys a write must read. A commit lists only the records it may update. */
export type KeySet = {
  contents?: readonly string[]
  occurrences?: readonly string[]
  battles?: readonly string[]
  balances?: readonly string[]
  archive?: readonly string[]
}

/** Rows to insert. Absent keys are left untouched. */
export type WriteBatch = {
  contents: Map<string, CitySnapshotContent>
  occurrences: Map<string, SnapshotOccurrence>
  battles: Map<string, BattleRecord>
  balances: Map<string, BalanceDocument>
  archive: Map<string, ArchivedRecord>
}

export type RecordView = {
  content(id: string): CitySnapshotContent | null
  occurrence(id: string): SnapshotOccurrence | null
  battle(id: string): BattleRecord | null
  balance(id: string): BalanceDocument | null
  archive(id: string): ArchivedRecord | null
}

/** A final decision, or another set of keys to read before deciding. */
export type Decision<T> = { value: T; batch: WriteBatch } | Wave<T>

export type Wave<T> = {
  keys: KeySet
  next: (view: RecordView) => Decision<T>
}

export function isWave<T>(decision: Decision<T>): decision is Wave<T> {
  return 'keys' in decision
}

export function emptyBatch(): WriteBatch {
  return {
    contents: new Map(),
    occurrences: new Map(),
    battles: new Map(),
    balances: new Map(),
    archive: new Map(),
  }
}

export function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)]
}

export function viewFrom(state: LibraryState): RecordView {
  return {
    content: (id) => state.contents.get(id) ?? null,
    occurrence: (id) => state.occurrences.get(id) ?? null,
    battle: (id) => state.battles.get(id) ?? null,
    balance: (id) => state.balances.get(id) ?? null,
    archive: (id) => state.archive.get(id) ?? null,
  }
}
