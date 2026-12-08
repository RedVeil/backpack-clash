import { SnapshotStorageError } from '../snapshot/errors'
import type { KeySet, Wave, WriteBatch } from './batch'
import { isWave, viewFrom } from './batch'
import { createLibrary, type SnapshotDriver } from './library'
import { cloneLibraryState, emptyLibraryState, type LibraryState } from './state'
import type { PersistFault, SnapshotLibrary } from './types'

export type MemoryWrite = {
  store: string
  key: string
}

/**
 * Shared maps plus the lock every connection on this object waits for.
 * `reads` and `writes` record the keys a commit touched. They are not stored records.
 */
export type MemoryDatabase = LibraryState & {
  lock: Promise<void>
  reads: MemoryWrite[]
  writes: MemoryWrite[]
}

export function createMemoryDatabase(): MemoryDatabase {
  return {
    ...emptyLibraryState(),
    lock: Promise.resolve(),
    reads: [],
    writes: [],
  }
}

export function openMemoryLibrary(
  database: MemoryDatabase = createMemoryDatabase(),
  options?: { persistFault?: PersistFault },
): SnapshotLibrary {
  return createLibrary(memoryDriver(database, options?.persistFault))
}

function memoryDriver(database: MemoryDatabase, fault: PersistFault | undefined): SnapshotDriver {
  return {
    modify(wave) {
      return exclusive(database, () => runWave(database, fault, wave))
    },
    async getContent(contentId) {
      return database.contents.get(contentId) ?? null
    },
    async getOccurrence(occurrenceId) {
      return database.occurrences.get(occurrenceId) ?? null
    },
    async getBattle(battleId) {
      return database.battles.get(battleId) ?? null
    },
    async getBalance(fingerprint) {
      return database.balances.get(fingerprint) ?? null
    },
    scan() {
      return exclusive(database, () => cloneLibraryState(database))
    },
    async close() {
      return undefined
    },
  }
}

function exclusive<T>(database: MemoryDatabase, work: () => T): Promise<T> {
  const run = database.lock.then(work, work)
  database.lock = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function runWave<T>(database: MemoryDatabase, fault: PersistFault | undefined, wave: Wave<T>): T {
  const loaded = emptyLibraryState()
  let step: ReturnType<Wave<T>['next']> | Wave<T> = wave
  while (isWave(step)) {
    copyTouched(database, loaded, step.keys)
    step = step.next(viewFrom(loaded))
  }
  if (fault?.failNext) {
    fault.failNext = false
    throw new SnapshotStorageError('The snapshot write failed and was not saved.')
  }
  applyBatch(database, step.batch)
  return step.value
}

function copyTouched(database: MemoryDatabase, loaded: LibraryState, keys: KeySet): void {
  take(database.contents, loaded.contents, keys.contents, 'contents', database.reads)
  take(database.occurrences, loaded.occurrences, keys.occurrences, 'occurrences', database.reads)
  take(database.battles, loaded.battles, keys.battles, 'battles', database.reads)
  take(database.balances, loaded.balances, keys.balances, 'balances', database.reads)
  take(database.archive, loaded.archive, keys.archive, 'archive', database.reads)
}

function take<T>(source: Map<string, T>, target: Map<string, T>, ids: readonly string[] | undefined, store: string, reads: MemoryWrite[]): void {
  if (!ids) return
  for (const id of new Set(ids)) {
    reads.push({ store, key: id })
    const value = source.get(id)
    if (value !== undefined) target.set(id, value)
  }
}

function applyBatch(database: MemoryDatabase, batch: WriteBatch): void {
  put(database.contents, batch.contents, 'contents', database.writes)
  put(database.occurrences, batch.occurrences, 'occurrences', database.writes)
  put(database.battles, batch.battles, 'battles', database.writes)
  put(database.balances, batch.balances, 'balances', database.writes)
  put(database.archive, batch.archive, 'archive', database.writes)
}

function put<T>(target: Map<string, T>, source: Map<string, T>, store: string, writes: MemoryWrite[]): void {
  for (const [key, value] of source) {
    target.set(key, structuredClone(value))
    writes.push({ store, key })
  }
}
