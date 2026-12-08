import type { BalanceDocument, ArchivedRecord, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'

/** Records a transaction can see. Writers share one of these; they do not replace it. */
export type LibraryState = {
  contents: Map<string, CitySnapshotContent>
  occurrences: Map<string, SnapshotOccurrence>
  battles: Map<string, BattleRecord>
  balances: Map<string, BalanceDocument>
  archive: Map<string, ArchivedRecord>
}

export function emptyLibraryState(): LibraryState {
  return {
    contents: new Map(),
    occurrences: new Map(),
    battles: new Map(),
    balances: new Map(),
    archive: new Map(),
  }
}

export function cloneLibraryState(state: LibraryState): LibraryState {
  return {
    contents: cloneMap(state.contents),
    occurrences: cloneMap(state.occurrences),
    battles: cloneMap(state.battles),
    balances: cloneMap(state.balances),
    archive: cloneMap(state.archive),
  }
}

function cloneMap<K, V>(source: Map<K, V>): Map<K, V> {
  const copy = new Map<K, V>()
  for (const [key, value] of source) copy.set(key, structuredClone(value))
  return copy
}
