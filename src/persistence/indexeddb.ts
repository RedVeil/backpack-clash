import { isPlainObject } from '../snapshot/canonical'
import { SnapshotLibraryError, SnapshotStorageError, SnapshotValidationError } from '../snapshot/errors'
import type { ArchivedRecord, BalanceDocument, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import { SNAPSHOT_DATABASE_NAME } from '../snapshot/version'
import type { StoreName, Wave, WriteBatch } from './batch'
import { isWave, uniqueIds, viewFrom } from './batch'
import { createLibrary, type SnapshotDriver } from './library'
import { emptyLibraryState, type LibraryState } from './state'
import type { PersistFault, SnapshotLibrary } from './types'

const DATABASE_VERSION = 2
const STORES = ['contents', 'occurrences', 'battles', 'balances', 'archive'] as const

export type IndexedDbLibraryOptions = {
  /** Defaults to the platform IndexedDB. Tests pass their own factory. */
  factory?: IDBFactory
  /** Defaults to the application database name. */
  name?: string
  persistFault?: PersistFault
}

/**
 * Opens the browser database. Node tests pass a fake factory; this does not fall back to memory.
 * A commit gets and puts only the keys it names. It does not clear a store.
 * Fingerprints are computed before the transaction. The transaction turn does not await.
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
    const request = factory.open(name, DATABASE_VERSION)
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
  function gate(): void {
    if (!open) throw new SnapshotStorageError('The snapshot database connection is closed.')
  }
  return {
    modify(wave) {
      gate()
      return modify(database, fault, wave)
    },
    async getContent(contentId) {
      gate()
      return asContent(await getOne(database, 'contents', contentId))
    },
    async getOccurrence(occurrenceId) {
      gate()
      return asRecord<SnapshotOccurrence>(await getOne(database, 'occurrences', occurrenceId), 'occurrences', 'occurrenceId')
    },
    async getBattle(battleId) {
      gate()
      return asRecord<BattleRecord>(await getOne(database, 'battles', battleId), 'battles', 'battleId')
    },
    async getBalance(fingerprint) {
      gate()
      return asRecord<BalanceDocument>(await getOne(database, 'balances', fingerprint), 'balances', 'fingerprint')
    },
    scan() {
      gate()
      return readAll(database)
    },
    async close() {
      if (!open) return
      open = false
      database.close()
    },
  }
}

type Pending = {
  request: IDBRequest
  store: StoreName
}

function modify<T>(database: IDBDatabase, fault: PersistFault | undefined, wave: Wave<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    let value = undefined as T
    let reason: unknown = null
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error instanceof SnapshotLibraryError ? error : storageError('update the snapshot database', error))
    }
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...STORES], 'readwrite')
    } catch (error) {
      fail(error)
      return
    }
    transaction.oncomplete = () => {
      if (settled) return
      settled = true
      resolve(value)
    }
    transaction.onabort = () => fail(reason ?? transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.onerror = () => fail(reason ?? transaction.error ?? new Error('IndexedDB transaction failed'))

    const loaded = emptyLibraryState()
    const abort = (error: unknown) => {
      reason = error
      try {
        transaction.abort()
      } catch {
        fail(error)
      }
    }
    const settle = (decision: ReturnType<Wave<T>['next']>) => {
      if (isWave(decision)) {
        pump(decision)
        return
      }
      if (fault?.failNext) {
        fault.failNext = false
        throw new SnapshotStorageError('The snapshot write failed and was not saved.')
      }
      putBatch(transaction, decision.batch)
      value = decision.value
    }
    const pump = (current: Wave<T>) => {
      const pending = scheduleGets(transaction, current.keys)
      if (pending.length === 0) {
        settle(current.next(viewFrom(loaded)))
        return
      }
      let left = pending.length
      for (const item of pending) {
        item.request.onerror = () => {
          reason = item.request.error
        }
        item.request.onsuccess = () => {
          try {
            absorb(loaded, item.store, item.request.result)
            left -= 1
            if (left === 0) settle(current.next(viewFrom(loaded)))
          } catch (error) {
            abort(error)
          }
        }
      }
    }
    try {
      pump(wave)
    } catch (error) {
      abort(error)
    }
  })
}

function scheduleGets(transaction: IDBTransaction, keys: Wave<unknown>['keys']): Pending[] {
  const pending: Pending[] = []
  const groups: [StoreName, readonly string[]][] = [
    ['contents', uniqueIds(keys.contents ?? [])],
    ['occurrences', uniqueIds(keys.occurrences ?? [])],
    ['battles', uniqueIds(keys.battles ?? [])],
    ['balances', uniqueIds(keys.balances ?? [])],
    ['archive', uniqueIds(keys.archive ?? [])],
  ]
  for (const [store, ids] of groups) {
    const objectStore = transaction.objectStore(store)
    for (const id of ids) pending.push({ request: objectStore.get(id), store })
  }
  return pending
}

function putBatch(transaction: IDBTransaction, batch: WriteBatch): void {
  const contents = transaction.objectStore('contents')
  for (const [contentId, content] of batch.contents) contents.put({ contentId, content: structuredClone(content) })
  const occurrences = transaction.objectStore('occurrences')
  for (const occurrence of batch.occurrences.values()) occurrences.put(structuredClone(occurrence))
  const battles = transaction.objectStore('battles')
  for (const battle of batch.battles.values()) battles.put(structuredClone(battle))
  const balances = transaction.objectStore('balances')
  for (const balance of batch.balances.values()) balances.put(structuredClone(balance))
  const archive = transaction.objectStore('archive')
  for (const record of batch.archive.values()) archive.put(structuredClone(record))
}

function getOne(database: IDBDatabase, store: StoreName, id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(store, 'readonly')
    } catch (error) {
      reject(storageError('read the snapshot database', error))
      return
    }
    const request = transaction.objectStore(store).get(id)
    request.onsuccess = () => resolve(request.result ?? null)
    request.onerror = () => reject(storageError('read the snapshot database', request.error))
  })
}

function readAll(database: IDBDatabase): Promise<LibraryState> {
  return new Promise((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...STORES], 'readonly')
    } catch (error) {
      reject(storageError('read the snapshot database', error))
      return
    }
    const requests = {
      contents: transaction.objectStore('contents').getAll(),
      occurrences: transaction.objectStore('occurrences').getAll(),
      battles: transaction.objectStore('battles').getAll(),
      balances: transaction.objectStore('balances').getAll(),
      archive: transaction.objectStore('archive').getAll(),
    }
    transaction.oncomplete = () => {
      try {
        resolve(rowsToState(requests))
      } catch (error) {
        reject(error instanceof SnapshotLibraryError ? error : storageError('read the snapshot database', error))
      }
    }
    transaction.onerror = () => reject(storageError('read the snapshot database', transaction.error))
  })
}

function absorb(loaded: LibraryState, store: StoreName, result: unknown): void {
  if (result === undefined || result === null) return
  if (store === 'contents') {
    const content = asContent(result)
    if (!content || !isPlainObject(result) || typeof result.contentId !== 'string') {
      throw new SnapshotStorageError('A stored snapshot is not a content record.')
    }
    loaded.contents.set(result.contentId, content)
    return
  }
  if (store === 'occurrences') {
    const row = asRecord<SnapshotOccurrence>(result, store, 'occurrenceId')
    if (row) loaded.occurrences.set(row.occurrenceId, row)
    return
  }
  if (store === 'battles') {
    const row = asRecord<BattleRecord>(result, store, 'battleId')
    if (row) loaded.battles.set(row.battleId, row)
    return
  }
  if (store === 'balances') {
    const row = asRecord<BalanceDocument>(result, store, 'fingerprint')
    if (row) loaded.balances.set(row.fingerprint, row)
    return
  }
  const row = asRecord<ArchivedRecord>(result, store, 'archiveId')
  if (row) loaded.archive.set(row.archiveId, row)
}

function rowsToState(requests: {
  contents: IDBRequest<unknown[]>
  occurrences: IDBRequest<unknown[]>
  battles: IDBRequest<unknown[]>
  balances: IDBRequest<unknown[]>
  archive: IDBRequest<unknown[]>
}): LibraryState {
  const state = emptyLibraryState()
  for (const row of asRows(requests.contents.result, 'contents')) absorb(state, 'contents', row)
  for (const row of asRows(requests.occurrences.result, 'occurrences')) absorb(state, 'occurrences', row)
  for (const row of asRows(requests.battles.result, 'battles')) absorb(state, 'battles', row)
  for (const row of asRows(requests.balances.result, 'balances')) absorb(state, 'balances', row)
  for (const row of asRows(requests.archive.result, 'archive')) absorb(state, 'archive', row)
  return state
}

function asContent(value: unknown): CitySnapshotContent | null {
  if (value === null || value === undefined) return null
  if (!isPlainObject(value) || typeof value.contentId !== 'string' || !isPlainObject(value.content)) {
    throw new SnapshotStorageError('A stored snapshot is not a content record.')
  }
  return value.content as CitySnapshotContent
}

function asRecord<T>(value: unknown, store: string, key: string): T | null {
  if (value === null || value === undefined) return null
  if (!isPlainObject(value) || typeof value[key] !== 'string') {
    throw new SnapshotStorageError(`A stored ${store} row is missing ${key}.`)
  }
  return value as T
}

function asRows(value: unknown, store: string): unknown[] {
  if (!Array.isArray(value)) throw new SnapshotStorageError(`Snapshot store ${store} did not return a list.`)
  return value
}

function storeKey(store: (typeof STORES)[number]): string {
  if (store === 'contents') return 'contentId'
  if (store === 'occurrences') return 'occurrenceId'
  if (store === 'battles') return 'battleId'
  if (store === 'balances') return 'fingerprint'
  return 'archiveId'
}

function storageError(action: string, cause: unknown): SnapshotStorageError {
  const message = cause instanceof Error ? cause.message : 'Unknown database error'
  return new SnapshotStorageError(`Could not ${action}: ${message}`, { cause })
}
