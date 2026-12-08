import { canonicalEqual } from '../snapshot/canonical'
import { SnapshotConflictError, SnapshotStorageError, SnapshotValidationError } from '../snapshot/errors'
import type { BalanceDocument, BattleRecord, CitySnapshotContent } from '../snapshot/types'

export type WriteDecision = 'insert' | 'reuse'

/**
 * Same fingerprint is not enough. Equal canonical bodies reuse the row.
 * A stored body that does not hash to its id is left in place and reported as storage corruption.
 * A body that does hash to that id but differs is a fingerprint collision and is not merged.
 */
export function resolveContentWrite(input: {
  existing: CitySnapshotContent | null
  storedId: string | null
  storedHash: string | null
  incoming: CitySnapshotContent
  incomingId: string
}): WriteDecision {
  if (input.existing === null) return 'insert'
  if (canonicalEqual(input.existing, input.incoming)) return 'reuse'
  if (input.storedHash !== input.storedId) {
    throw new SnapshotStorageError(
      `Stored snapshot ${input.storedId ?? ''} does not match its saved city and was left unchanged.`,
    )
  }
  throw new SnapshotConflictError(
    `Snapshot ${input.incomingId} already stores a different city with the same fingerprint.`,
  )
}

/** A recorded fight uses the rules and balance of both cities. It does not retarget them. */
export function assertBattleRules(battle: BattleRecord, player: CitySnapshotContent, enemy: CitySnapshotContent): void {
  if (player.schemaVersion !== enemy.schemaVersion) {
    throw new SnapshotValidationError('Battle cities use different snapshot schemas.')
  }
  if (player.rulesVersion !== enemy.rulesVersion || player.rulesVersion !== battle.rulesVersion) {
    throw new SnapshotValidationError(
      'Battle rulesVersion must match both cities. This library does not record a fight under a different rules version.',
    )
  }
  if (
    player.balanceFingerprint !== enemy.balanceFingerprint ||
    player.balanceFingerprint !== battle.balanceFingerprint
  ) {
    throw new SnapshotValidationError('Battle balance fingerprint must match both cities.')
  }
}

/**
 * Balance documents are immutable and keyed by their fingerprint.
 * A stored document that does not hash to that key is left in place.
 * A different body under the same fingerprint is a collision and is not written.
 */
export function resolveBalanceWrite(input: {
  existing: BalanceDocument | null
  storedHash: string | null
  incoming: BalanceDocument
}): WriteDecision {
  if (input.existing === null) return 'insert'
  if (input.storedHash !== input.existing.fingerprint) {
    throw new SnapshotStorageError(
      `Stored balance ${input.existing.fingerprint} does not match its saved document and was left unchanged.`,
    )
  }
  if (input.existing.fingerprint === input.incoming.fingerprint && canonicalEqual(input.existing.config, input.incoming.config)) {
    return 'reuse'
  }
  throw new SnapshotConflictError(`Balance ${input.incoming.fingerprint} already stores a different configuration.`)
}

export function resolveRecordWrite<T>(existing: T | null, incoming: T, label: string): WriteDecision {
  if (existing === null) return 'insert'
  if (canonicalEqual(existing, incoming)) return 'reuse'
  throw new SnapshotConflictError(`${label} already exists with a different record.`)
}
