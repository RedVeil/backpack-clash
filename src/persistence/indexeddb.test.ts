import { describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { SnapshotStorageError } from '../snapshot/errors'
import { bindSnapshotLibraryContract } from './library.contract'
import { openIndexedDbLibrary } from './index'
import { legacySquareTerritory } from '../territory/legacy'

bindSnapshotLibraryContract('IndexedDB snapshot library', () => {
  const factory = new IDBFactory()
  const persistFault = { failNext: false }
  return {
    open: () => openIndexedDbLibrary({ factory, name: 'backpack-clash.snapshots.test', persistFault }),
    failNextPersist: () => {
      persistFault.failNext = true
    },
  }
})

describe('IndexedDB availability', () => {
  it('does not substitute memory when the platform has no IndexedDB', async () => {
    if ((globalThis as { indexedDB?: unknown }).indexedDB) return
    await expect(openIndexedDbLibrary()).rejects.toBeInstanceOf(SnapshotStorageError)
  })
})

describe('IndexedDB incremental writes', () => {
  it('does not clear or rewrite records a later commit does not name', async () => {
    const puts: string[] = []
    const gets: string[] = []
    const scans: string[] = []
    const clears: string[] = []
    const prototype = await objectStorePrototype()
    const original = {
      put: prototype.put,
      get: prototype.get,
      getAll: prototype.getAll,
      clear: prototype.clear,
    }
    prototype.put = function (this: { name: string }, value: unknown, key?: IDBValidKey) {
      puts.push(`${this.name}:${rowKey(this.name, value)}`)
      return original.put.call(this, value, key)
    }
    prototype.get = function (this: { name: string }, key: IDBValidKey | IDBKeyRange) {
      gets.push(`${this.name}:${String(key)}`)
      return original.get.call(this, key)
    }
    prototype.getAll = function (this: { name: string }, ...args: unknown[]) {
      scans.push(this.name)
      return original.getAll.apply(this, args as never)
    }
    prototype.clear = function (this: { name: string }) {
      clears.push(this.name)
      return original.clear.call(this)
    }
    try {
      const factory = new IDBFactory()
      const library = await openIndexedDbLibrary({ factory, name: 'incremental-writes' })
      const first = await save(library, 10, 'occ-a')
      puts.length = 0
      gets.length = 0
      scans.length = 0
      clears.length = 0
      const second = await save(library, 20, 'occ-b')
      expect(clears).toEqual([])
      expect(scans).toEqual([])
      expect(puts.sort()).toEqual([`contents:${second.contentId}`, 'occurrences:occ-b'].sort())
      expect(gets).not.toContain(`contents:${first.contentId}`)
      expect(gets).not.toContain('occurrences:occ-a')
      expect((await library.getContent(first.contentId))?.gold).toBe(10)
      expect((await library.getContent(second.contentId))?.gold).toBe(20)
      await library.close()
    } finally {
      prototype.put = original.put
      prototype.get = original.get
      prototype.getAll = original.getAll
      prototype.clear = original.clear
    }
  })
})

async function objectStorePrototype(): Promise<{
  put: (value: unknown, key?: IDBValidKey) => IDBRequest
  get: (key: IDBValidKey | IDBKeyRange) => IDBRequest
  getAll: (...args: unknown[]) => IDBRequest
  clear: () => IDBRequest
}> {
  const factory = new IDBFactory()
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('prototype-probe', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('probe', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const prototype = Object.getPrototypeOf(database.transaction('probe', 'readonly').objectStore('probe')) as {
    put: (value: unknown, key?: IDBValidKey) => IDBRequest
    get: (key: IDBValidKey | IDBKeyRange) => IDBRequest
    getAll: (...args: unknown[]) => IDBRequest
    clear: () => IDBRequest
  }
  database.close()
  return prototype
}

function rowKey(store: string, value: unknown): string {
  if (!value || typeof value !== 'object') return '?'
  const row = value as Record<string, unknown>
  if (store === 'contents' && typeof row.contentId === 'string') return row.contentId
  if (store === 'occurrences' && typeof row.occurrenceId === 'string') return row.occurrenceId
  if (store === 'balances' && typeof row.fingerprint === 'string') return row.fingerprint
  return '?'
}

async function save(library: Awaited<ReturnType<typeof openIndexedDbLibrary>>, gold: number, occurrenceId: string) {
  const { captureCityContent, contentFingerprint, createOccurrence, fingerprintBalance, RULES_VERSION } = await import(
    '../snapshot/index'
  )
  const config = { id: 'balance-a', stipend: 12 }
  const content = captureCityContent({
    city: {
      territory: legacySquareTerritory(30),
      gold,
      nextId: 2,
      buildings: [
        {
          id: 'keep-1',
          kind: 'keep',
          x: gold,
          y: 0,
          w: 1,
          h: 1,
          rot: 0,
          facing: 0,
          cells: [{ x: gold, y: 0 }],
          scarred: false,
          locked: true,
        },
      ],
    },
    round: 1,
    wins: 0,
    losses: 0,
    rulesVersion: RULES_VERSION,
    balanceFingerprint: fingerprintBalance(config),
  })
  const contentId = contentFingerprint(content)
  await library.commitSnapshot(
    content,
    createOccurrence({
      occurrenceId,
      contentId,
      runId: 'run-1',
      capturedAt: '2026-12-07T12:00:00Z',
      origin: { type: 'human' },
      appVersion: '0.0.1',
    }),
    config,
  )
  return { contentId }
}
