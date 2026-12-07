import { describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { SnapshotStorageError } from '../snapshot/errors'
import { bindSnapshotLibraryContract } from './library.contract'
import { openIndexedDbLibrary } from './index'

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
