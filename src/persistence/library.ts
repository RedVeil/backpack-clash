import { SnapshotStorageError } from '../snapshot/errors'
import {
  commitBattle,
  commitSnapshot,
  exportState,
  importInto,
  listArchived,
  queryBattleRecords,
  querySnapshots,
  readBattle,
  readContent,
  readOccurrence,
} from './operations'
import type { LibraryState } from './state'
import type { SnapshotLibrary } from './types'

export interface SnapshotDriver {
  load(): Promise<LibraryState>
  store(state: LibraryState): Promise<void>
  close(): Promise<void>
}

export function createLibrary(driver: SnapshotDriver): SnapshotLibrary {
  let closed = false
  let tail: Promise<void> = Promise.resolve()

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work)
    tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  function gate(): void {
    if (closed) throw new SnapshotStorageError('The snapshot library is closed.')
  }

  async function write<T>(work: (draft: LibraryState) => Promise<T>): Promise<T> {
    gate()
    return enqueue(async () => {
      gate()
      const draft = await driver.load()
      const result = await work(draft)
      await driver.store(draft)
      return result
    })
  }

  async function read<T>(work: (state: LibraryState) => Promise<T> | T): Promise<T> {
    gate()
    return enqueue(async () => {
      gate()
      const state = await driver.load()
      return work(state)
    })
  }

  return {
    commitSnapshot(content, occurrence) {
      return write((draft) => commitSnapshot(draft, content, occurrence))
    },
    commitBattle(battle) {
      return write(async (draft) => {
        await commitBattle(draft, battle)
      })
    },
    getContent(contentId) {
      return read((state) => readContent(state, contentId))
    },
    getOccurrence(occurrenceId) {
      return read((state) => readOccurrence(state, occurrenceId))
    },
    getBattle(battleId) {
      return read((state) => readBattle(state, battleId))
    },
    query(filter) {
      return read((state) => querySnapshots(state, filter))
    },
    queryBattles(filter) {
      return read((state) => queryBattleRecords(state, filter))
    },
    listArchive() {
      return read((state) => listArchived(state))
    },
    exportLibrary(meta) {
      return read((state) => exportState(state, meta))
    },
    importLibrary(data, meta) {
      return write((draft) => importInto(draft, data, meta.storedAt))
    },
    close() {
      return enqueue(async () => {
        if (closed) return
        closed = true
        await driver.close()
      })
    },
  }
}
