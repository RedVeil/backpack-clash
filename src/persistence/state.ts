import type { ArchivedRecord, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'

/** In-memory picture of the library. Adapters clone this across the storage boundary. */
export type LibraryState = {
  contents: Map<string, CitySnapshotContent>
  occurrences: Map<string, SnapshotOccurrence>
  battles: Map<string, BattleRecord>
  archive: Map<string, ArchivedRecord>
}

export function emptyLibraryState(): LibraryState {
  return {
    contents: new Map(),
    occurrences: new Map(),
    battles: new Map(),
    archive: new Map(),
  }
}

export function cloneLibraryState(state: LibraryState): LibraryState {
  return {
    contents: cloneMap(state.contents),
    occurrences: cloneMap(state.occurrences),
    battles: cloneMap(state.battles),
    archive: cloneMap(state.archive),
  }
}

/** Replaces the entries of `target` without replacing the Map objects. */
export function copyLibraryState(target: LibraryState, source: LibraryState): void {
  copyMap(target.contents, source.contents)
  copyMap(target.occurrences, source.occurrences)
  copyMap(target.battles, source.battles)
  copyMap(target.archive, source.archive)
}

function cloneMap<K, V>(source: Map<K, V>): Map<K, V> {
  const copy = new Map<K, V>()
  for (const [key, value] of source) copy.set(key, structuredClone(value))
  return copy
}

function copyMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
  target.clear()
  for (const [key, value] of source) target.set(key, structuredClone(value))
}
