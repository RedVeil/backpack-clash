import { SnapshotStorageError } from '../snapshot/errors'
import type { BalanceDocument, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import { requireTimestamp } from '../snapshot/validate'
import type { Wave } from './batch'
import { importWave, planImport } from './importLibrary'
import {
  battleWave,
  exportState,
  listArchived,
  prepareBattle,
  prepareSnapshot,
  publishBalance,
  publishBattle,
  publishContent,
  publishOccurrence,
  queryBattleRecords,
  querySnapshots,
  snapshotWave,
} from './operations'
import type { LibraryState } from './state'
import type { SnapshotLibrary } from './types'

export interface SnapshotDriver {
  /** One exclusive transaction: read `wave.keys`, decide, write only the returned batch. */
  modify<T>(wave: Wave<T>): Promise<T>
  getContent(contentId: string): Promise<CitySnapshotContent | null>
  getOccurrence(occurrenceId: string): Promise<SnapshotOccurrence | null>
  getBattle(battleId: string): Promise<BattleRecord | null>
  getBalance(fingerprint: string): Promise<BalanceDocument | null>
  /** Full read for query and export. Commits do not use this. */
  scan(): Promise<LibraryState>
  close(): Promise<void>
}

/**
 * One instance runs its own calls in order. That queue is not the cross-connection lock.
 * Two instances share the driver transaction, which reads and writes only the keys it names.
 */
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

  return {
    commitSnapshot(content, occurrence, balanceConfig) {
      return enqueue(async () => {
        gate()
        const prepared = prepareSnapshot(content, occurrence, balanceConfig)
        return driver.modify(snapshotWave(prepared))
      })
    },
    commitBattle(battle) {
      return enqueue(async () => {
        gate()
        const prepared = prepareBattle(battle)
        return driver.modify(battleWave(prepared))
      })
    },
    getContent(contentId) {
      return enqueue(async () => {
        gate()
        const content = await driver.getContent(contentId)
        if (!content) return null
        const balance = await driver.getBalance(content.balanceFingerprint)
        return publishContent(contentId, content, balance)
      })
    },
    getOccurrence(occurrenceId) {
      return enqueue(async () => {
        gate()
        const occurrence = await driver.getOccurrence(occurrenceId)
        if (!occurrence) return null
        const content = await driver.getContent(occurrence.contentId)
        const balance = content ? await driver.getBalance(content.balanceFingerprint) : null
        return publishOccurrence(occurrence, content, balance)
      })
    },
    getBattle(battleId) {
      return enqueue(async () => {
        gate()
        const battle = await driver.getBattle(battleId)
        if (!battle) return null
        const player = await driver.getOccurrence(battle.playerOccurrenceId)
        const enemy = await driver.getOccurrence(battle.enemyOccurrenceId)
        const playerCity = player ? await driver.getContent(player.contentId) : null
        const enemyCity = enemy ? await driver.getContent(enemy.contentId) : null
        const playerBalance = playerCity ? await driver.getBalance(playerCity.balanceFingerprint) : null
        const enemyBalance = enemyCity ? await driver.getBalance(enemyCity.balanceFingerprint) : null
        return publishBattle(battle, player, enemy, playerCity, enemyCity, playerBalance, enemyBalance)
      })
    },
    getBalance(fingerprint) {
      return enqueue(async () => {
        gate()
        return publishBalance(fingerprint, await driver.getBalance(fingerprint))
      })
    },
    query(filter) {
      return enqueue(async () => {
        gate()
        return querySnapshots(await driver.scan(), filter)
      })
    },
    queryBattles(filter) {
      return enqueue(async () => {
        gate()
        return queryBattleRecords(await driver.scan(), filter)
      })
    },
    listArchive() {
      return enqueue(async () => {
        gate()
        return listArchived(await driver.scan())
      })
    },
    exportLibrary(meta) {
      return enqueue(async () => {
        gate()
        return exportState(await driver.scan(), meta)
      })
    },
    importLibrary(data, meta) {
      return enqueue(async () => {
        gate()
        requireTimestamp(meta.storedAt, 'storedAt')
        return driver.modify(importWave(planImport(data, meta.storedAt)))
      })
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
