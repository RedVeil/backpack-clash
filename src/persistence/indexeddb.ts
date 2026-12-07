import { isPlainObject } from '../snapshot/canonical'
import { SnapshotStorageError, SnapshotValidationError } from '../snapshot/errors'
import type { CitySnapshotContent } from '../snapshot/types'
import { SNAPSHOT_DATABASE_NAME } from '../snapshot/version'
import { createLibrary, type SnapshotDriver } from './library'
import { emptyLibraryState, type LibraryState } from './state'
import type { PersistFault, SnapshotLibrary } from './types'

const STORES = ['contents', 'occurrences', 'battles', 'archive'] as const

export type IndexedDbLibraryOptions = {
  /** Defaults to the platform IndexedDB. Tests pass their own factory. */
  factory?: IDBFactory
  /** Defaults to the application database name. */
  name?: string
  persistFault?: PersistFault
}

/**
 * Opens the browser database. Node tests pass a fake factory; this does not fall back to memory.
 * Requests stay inside one transaction turn. IndexedDB commits as soon as the turn awaits anything else.
 */
export async function openIndexedDbLibrary(options: IndexedDbLibraryOptions = {}): Promise<SnapshotLibrary> {
  const name = options.name ?? SNAPSHOT_DATABASE_NAME
  if (name.length === 0) throw new SnapshotValidationError('Database name is required.')
  const database = await openDatabase(options.factory ?? globalFactory(), name)
  return createLibrary(indexedDbDriver(database, options.persistFault))
}

function globalFactory(): IDBFactory {
  const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB
  if (!factory) throw new SnapshotStorageError('IndexedDB is not available in this environment.')
  return factory
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      for (const store of STORES) {
        if (!database.objectStoreNames.contains(store)) database.createObjectStore(store, { keyPath: storeKey(store) })
      }
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
      }
      resolve(database)
    }
    request.onerror = () => reject(storageError('open the snapshot database', request.error))
    request.onblocked = () => reject(new SnapshotStorageError('Opening the snapshot database was blocked by another connection.'))
  })
}

function indexedDbDriver(database: IDBDatabase, fault: PersistFault | undefined): SnapshotDriver {
  let open = true
  return {
    async load() {
      if (!open) throw new SnapshotStorageError('The snapshot database connection is closed.')
      return readAll(database)
    },
    async store(state) {
      if (!open) throw new SnapshotStorageError('The snapshot database connection is closed.')
      const fail = fault?.failNext === true
      if (fault) fault.failNext = false
      await writeAll(database, state, fail)
    },
    async close() {
      if (!open) return
      open = false
      database.close()
    },
  }
}

function readAll(database: IDBDatabase): Promise<LibraryState> {
  return runTransaction(database, 'readonly', (transaction) => {
    return {
      contents: transaction.objectStore('contents').getAll(),
      occurrences: transaction.objectStore('occurrences').getAll(),
      battles: transaction.objectStore('battles').getAll(),
      archive: transaction.objectStore('archive').getAll(),
    }
  }).then((requests) => rowsToState(requests))
}

function writeAll(database: IDBDatabase, state: LibraryState, fail: boolean): Promise<void> {
  return runTransaction(database, 'readwrite', (transaction) => {
    replaceStore(
      transaction.objectStore('contents'),
      [...state.contents].map(([contentId, content]) => ({ contentId, content })),
    )
    replaceStore(transaction.objectStore('occurrences'), [...state.occurrences.values()])
    replaceStore(transaction.objectStore('battles'), [...state.battles.values()])
    replaceStore(transaction.objectStore('archive'), [...state.archive.values()])
    if (fail) throw new SnapshotStorageError('The snapshot write failed and was not saved.')
  }).then(() => undefined)
}

function replaceStore(store: IDBObjectStore, rows: unknown[]): void {
  store.clear()
  for (const row of rows) store.put(structuredClone(row))
}

type ReadRequests = {
  contents: IDBRequest<unknown[]>
  occurrences: IDBRequest<unknown[]>
  battles: IDBRequest<unknown[]>
  archive: IDBRequest<unknown[]>
}

function runTransaction<T>(database: IDBDatabase, mode: IDBTransactionMode, body: (transaction: IDBTransaction) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    let result = undefined as T
    let reason: unknown = null
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error instanceof SnapshotStorageError ? error : storageError('update the snapshot database', error))
    }
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...STORES], mode)
    } catch (error) {
      fail(error)
      return
    }
    transaction.oncomplete = () => {
      if (settled) return
      settled = true
      resolve(result)
    }
    transaction.onabort = () => fail(reason ?? transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.onerror = () => fail(reason ?? transaction.error ?? new Error('IndexedDB transaction failed'))
    try {
      result = body(transaction)
    } catch (error) {
      reason = error
      try {
        transaction.abort()
      } catch {
        fail(error)
      }
    }
  })
}

function rowsToState(requests: ReadRequests): LibraryState {
  const state = emptyLibraryState()
  for (const row of asRows(requests.contents.result, 'contents')) {
    if (!isPlainObject(row) || typeof row.contentId !== 'string' || !isPlainObject(row.content)) {
      throw new SnapshotStorageError('A stored snapshot is not a content record.')
    }
    if (state.contents.has(row.contentId)) {
      throw new SnapshotStorageError(`Snapshot store contents has duplicate key ${row.contentId}.`)
    }
    state.contents.set(row.contentId, row.content as CitySnapshotContent)
  }
  readKeyed(requests.occurrences.result, 'occurrences', 'occurrenceId', state.occurrences)
  readKeyed(requests.battles.result, 'battles', 'battleId', state.battles)
  readKeyed(requests.archive.result, 'archive', 'archiveId', state.archive)
  return state
}

function readKeyed<T>(value: unknown, store: string, key: string, target: Map<string, T>): void {
  for (const row of asRows(value, store)) {
    if (!isPlainObject(row) || typeof row[key] !== 'string') {
      throw new SnapshotStorageError(`A stored ${store} row is missing ${key}.`)
    }
    const id = row[key]
    if (target.has(id)) throw new SnapshotStorageError(`Snapshot store ${store} has duplicate key ${id}.`)
    target.set(id, row as T)
  }
}

function asRows(value: unknown, store: string): unknown[] {
  if (!Array.isArray(value)) throw new SnapshotStorageError(`Snapshot store ${store} did not return a list.`)
  return value
}

function storeKey(store: (typeof STORES)[number]): string {
  if (store === 'contents') return 'contentId'
  if (store === 'occurrences') return 'occurrenceId'
  if (store === 'battles') return 'battleId'
  return 'archiveId'
}

function storageError(action: string, cause: unknown): SnapshotStorageError {
  const message = cause instanceof Error ? cause.message : 'Unknown database error'
  return new SnapshotStorageError(`Could not ${action}: ${message}`, { cause })
}
