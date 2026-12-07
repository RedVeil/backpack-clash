import { SnapshotStorageError } from '../snapshot/errors'
import { createLibrary, type SnapshotDriver } from './library'
import { cloneLibraryState, copyLibraryState, emptyLibraryState, type LibraryState } from './state'
import type { PersistFault, SnapshotLibrary } from './types'

/** Shared map object. A new library opened on the same database sees previous writes. */
export function createMemoryDatabase(): LibraryState {
  return emptyLibraryState()
}

export function openMemoryLibrary(
  database: LibraryState = createMemoryDatabase(),
  options?: { persistFault?: PersistFault },
): SnapshotLibrary {
  return createLibrary(memoryDriver(database, options?.persistFault))
}

function memoryDriver(database: LibraryState, fault: PersistFault | undefined): SnapshotDriver {
  return {
    async load() {
      return cloneLibraryState(database)
    },
    async store(state) {
      if (fault?.failNext) {
        fault.failNext = false
        throw new SnapshotStorageError('The snapshot write failed and was not saved.')
      }
      copyLibraryState(database, state)
    },
    async close() {
      return undefined
    },
  }
}
