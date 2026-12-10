import { canonicalJson } from '../snapshot/canonical'
import { contentFingerprint } from '../snapshot/fingerprint'
import { sha256Hex } from '../snapshot/hash'
import { ImportRejectedError, SnapshotReferenceError, SnapshotStorageError, SnapshotValidationError } from '../snapshot/errors'
import type { ArchivedRecord, BalanceDocument, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import { LIBRARY_FORMAT_VERSION } from '../snapshot/version'
import { parseBattleRecord, parseCityContent, parseOccurrence, requireTimestamp } from '../snapshot/validate'
import type { KeySet, RecordView, Wave } from './batch'
import { emptyBatch } from './batch'
import { assertBattleRules, resolveBalanceWrite, resolveContentWrite, resolveRecordWrite, type WriteDecision } from './dedupe'
import type { LibraryState } from './state'
import type {
  BattleQuery,
  CommitSnapshotResult,
  ContentEnvelope,
  SnapshotEntry,
  SnapshotLibraryFile,
  SnapshotQuery,
} from './types'

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+:@-]{0,63}$/

export type PreparedSnapshot = {
  content: CitySnapshotContent
  contentId: string
  occurrence: SnapshotOccurrence
  balance: BalanceDocument
}

export function prepareSnapshot(contentInput: unknown, occurrenceInput: unknown, balanceInput: unknown): PreparedSnapshot {
  const content = structuredClone(parseCityContent(contentInput))
  const contentId = contentFingerprint(content)
  const occurrence = structuredClone(parseOccurrence(occurrenceInput))
  if (occurrence.contentId !== contentId) {
    throw new SnapshotValidationError('Occurrence contentId does not match the city fingerprint.')
  }
  const balance = balanceDocument(balanceInput)
  if (balance.fingerprint !== content.balanceFingerprint) {
    throw new SnapshotValidationError('Balance document does not match the city fingerprint.')
  }
  return { content, contentId, occurrence, balance }
}

export function balanceDocument(config: unknown): BalanceDocument {
  const canonical = JSON.parse(canonicalJson(config)) as unknown
  return { fingerprint: sha256Hex(canonicalJson(canonical)), config: canonical }
}

/** Reads the content, occurrence, and balance keys, then inserts only the missing rows. */
export function snapshotWave(prepared: PreparedSnapshot): Wave<CommitSnapshotResult> {
  const keys: KeySet = {
    contents: [prepared.contentId],
    occurrences: [prepared.occurrence.occurrenceId],
    balances: [prepared.balance.fingerprint],
  }
  return {
    keys,
    next(view) {
      const existing = view.content(prepared.contentId)
      const contentDecision = resolveContentWrite({
        existing,
        storedId: existing ? prepared.contentId : null,
        storedHash: existing ? sha256Hex(canonicalJson(existing)) : null,
        incoming: prepared.content,
        incomingId: prepared.contentId,
      })
      const occurrenceDecision = resolveRecordWrite(
        view.occurrence(prepared.occurrence.occurrenceId),
        prepared.occurrence,
        `Occurrence ${prepared.occurrence.occurrenceId}`,
      )
      const storedBalance = view.balance(prepared.balance.fingerprint)
      const balanceDecision = resolveBalanceWrite({
        existing: storedBalance,
        storedHash: storedBalance ? sha256Hex(canonicalJson(storedBalance.config)) : null,
        incoming: prepared.balance,
      })
      const batch = emptyBatch()
      if (contentDecision === 'insert') batch.contents.set(prepared.contentId, prepared.content)
      if (occurrenceDecision === 'insert') batch.occurrences.set(prepared.occurrence.occurrenceId, prepared.occurrence)
      if (balanceDecision === 'insert') batch.balances.set(prepared.balance.fingerprint, prepared.balance)
      const value: CommitSnapshotResult = {
        contentId: prepared.contentId,
        occurrenceId: prepared.occurrence.occurrenceId,
        contentInserted: contentDecision === 'insert',
        occurrenceInserted: occurrenceDecision === 'insert',
        balanceInserted: balanceDecision === 'insert',
      }
      return { value, batch }
    },
  }
}

export function prepareBattle(battleInput: unknown): BattleRecord {
  return structuredClone(parseBattleRecord(battleInput))
}

/**
 * Reads the two occurrences, then their cities, then their balance documents.
 * The only write is the battle row, and only when that id is new.
 */
export function battleWave(battle: BattleRecord): Wave<WriteDecision> {
  return {
    keys: {
      battles: [battle.battleId],
      occurrences: [battle.playerOccurrenceId, battle.enemyOccurrenceId],
    },
    next(view) {
      const player = view.occurrence(battle.playerOccurrenceId)
      const enemy = view.occurrence(battle.enemyOccurrenceId)
      if (!player) throw new SnapshotValidationError(`Battle references missing occurrence ${battle.playerOccurrenceId}.`)
      if (!enemy) throw new SnapshotValidationError(`Battle references missing occurrence ${battle.enemyOccurrenceId}.`)
      return {
        keys: { contents: [player.contentId, enemy.contentId] },
        next(cities) {
          const playerCity = requireCity(cities, player.contentId)
          const enemyCity = requireCity(cities, enemy.contentId)
          return {
            keys: { balances: [playerCity.balanceFingerprint, enemyCity.balanceFingerprint] },
            next(balances) {
              assertBalanceLink(playerCity, balances.balance(playerCity.balanceFingerprint))
              assertBalanceLink(enemyCity, balances.balance(enemyCity.balanceFingerprint))
              assertBattleRules(battle, playerCity, enemyCity)
              const decision = resolveRecordWrite(balances.battle(battle.battleId), battle, `Battle ${battle.battleId}`)
              const batch = emptyBatch()
              if (decision === 'insert') batch.battles.set(battle.battleId, battle)
              return { value: decision, batch }
            },
          }
        },
      }
    },
  }
}

export function publishContent(
  contentId: string,
  content: CitySnapshotContent,
  balance: BalanceDocument | null,
): CitySnapshotContent {
  assertStoredHash(contentId, content)
  assertBalanceLink(content, balance)
  return freeze(content)
}

export function publishOccurrence(
  occurrence: SnapshotOccurrence,
  content: CitySnapshotContent | null,
  balance: BalanceDocument | null,
): SnapshotOccurrence {
  if (!content) throw new SnapshotReferenceError('snapshot', `Snapshot ${occurrence.contentId} is missing.`)
  publishContent(occurrence.contentId, content, balance)
  return freeze(occurrence)
}

export function publishBattle(
  battle: BattleRecord,
  player: SnapshotOccurrence | null,
  enemy: SnapshotOccurrence | null,
  playerCity: CitySnapshotContent | null,
  enemyCity: CitySnapshotContent | null,
  playerBalance: BalanceDocument | null,
  enemyBalance: BalanceDocument | null,
): BattleRecord {
  if (!player) throw new SnapshotReferenceError('snapshot', `Battle points at missing occurrence ${battle.playerOccurrenceId}.`)
  if (!enemy) throw new SnapshotReferenceError('snapshot', `Battle points at missing occurrence ${battle.enemyOccurrenceId}.`)
  if (!playerCity) throw new SnapshotReferenceError('snapshot', `Snapshot ${player.contentId} is missing.`)
  if (!enemyCity) throw new SnapshotReferenceError('snapshot', `Snapshot ${enemy.contentId} is missing.`)
  publishContent(player.contentId, playerCity, playerBalance)
  publishContent(enemy.contentId, enemyCity, enemyBalance)
  return freeze(battle)
}

export function publishBalance(fingerprint: string, balance: BalanceDocument | null): BalanceDocument | null {
  if (!balance) return null
  const hash = sha256Hex(canonicalJson(balance.config))
  if (hash !== balance.fingerprint || balance.fingerprint !== fingerprint) {
    throw new SnapshotStorageError(
      `Stored balance ${fingerprint} does not match its saved document and was left unchanged.`,
    )
  }
  return freeze(balance)
}

export function querySnapshots(state: LibraryState, filter: SnapshotQuery = {}): SnapshotEntry[] {
  const occurrences = [...state.occurrences.values()].sort(byId((occurrence) => occurrence.occurrenceId))
  const checked = new Set<string>()
  const entries: SnapshotEntry[] = []
  for (const occurrence of occurrences) {
    const content = state.contents.get(occurrence.contentId)
    if (!content) {
      throw new SnapshotStorageError(
        `Occurrence ${occurrence.occurrenceId} points at missing snapshot ${occurrence.contentId}.`,
      )
    }
    if (!matchesSnapshot(occurrence, content, filter)) continue
    assertStoredHash(occurrence.contentId, content)
    assertBalanceOnce(state, content, checked)
    entries.push({
      contentId: occurrence.contentId,
      content: freeze(content),
      occurrence: freeze(occurrence),
    })
  }
  return entries
}

export function queryBattleRecords(state: LibraryState, filter: BattleQuery = {}): BattleRecord[] {
  const battles = [...state.battles.values()].filter((battle) => matchesBattle(battle, filter)).sort(byId((battle) => battle.battleId))
  const checked = new Set<string>()
  const published: BattleRecord[] = []
  for (const battle of battles) {
    const player = linkedCity(state, battle.playerOccurrenceId)
    const enemy = linkedCity(state, battle.enemyOccurrenceId)
    assertBalanceOnce(state, player, checked)
    assertBalanceOnce(state, enemy, checked)
    published.push(freeze(battle))
  }
  return published
}

export function listArchived(state: LibraryState): ArchivedRecord[] {
  return [...state.archive.values()].sort(byId((record) => record.archiveId)).map((record) => freeze(record))
}

export function exportState(state: LibraryState, meta: { appVersion: string; exportedAt: string }): SnapshotLibraryFile {
  requireToken(meta.appVersion, 'appVersion')
  requireTimestamp(meta.exportedAt, 'exportedAt')
  const checked = new Set<string>()
  const contents: ContentEnvelope[] = []
  for (const contentId of [...state.contents.keys()].sort()) {
    const content = state.contents.get(contentId)
    if (!content) continue
    assertStoredHash(contentId, content)
    assertBalanceOnce(state, content, checked)
    contents.push({ contentId, content: structuredClone(content) })
  }
  const balances = [...state.balances.values()]
    .sort(byId((document) => document.fingerprint))
    .map((document) => {
      publishBalance(document.fingerprint, document)
      return structuredClone(document)
    })
  return {
    formatVersion: LIBRARY_FORMAT_VERSION,
    appVersion: meta.appVersion,
    exportedAt: meta.exportedAt,
    contents,
    occurrences: cloneSorted(state.occurrences.values(), (occurrence) => occurrence.occurrenceId),
    battles: cloneSorted(state.battles.values(), (battle) => battle.battleId),
    balances,
    archive: cloneSorted(state.archive.values(), (record) => record.archiveId),
  }
}

export function serializeLibraryFile(file: SnapshotLibraryFile): string {
  return canonicalJson(file)
}

export function parseLibraryJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new ImportRejectedError([{ code: 'malformed', path: '', message: 'Library JSON is not valid.' }])
  }
}

function requireCity(view: RecordView, contentId: string): CitySnapshotContent {
  const content = view.content(contentId)
  if (!content) throw new SnapshotStorageError(`Snapshot ${contentId} is missing.`)
  assertStoredHash(contentId, content)
  return content
}

function linkedCity(state: LibraryState, occurrenceId: string): CitySnapshotContent {
  const occurrence = state.occurrences.get(occurrenceId)
  if (!occurrence) throw new SnapshotStorageError(`Battle points at missing occurrence ${occurrenceId}.`)
  const content = state.contents.get(occurrence.contentId)
  if (!content) throw new SnapshotReferenceError('snapshot', `Snapshot ${occurrence.contentId} is missing.`)
  assertStoredHash(occurrence.contentId, content)
  return content
}

function assertStoredHash(contentId: string, content: CitySnapshotContent): void {
  if (sha256Hex(canonicalJson(content)) !== contentId) {
    throw new SnapshotStorageError(`Stored snapshot ${contentId} does not match its saved city and was left unchanged.`)
  }
}

function assertBalanceLink(content: CitySnapshotContent, balance: BalanceDocument | null): void {
  if (!balance || balance.fingerprint !== content.balanceFingerprint) {
    throw new SnapshotReferenceError('config', `Snapshot is missing balance ${content.balanceFingerprint}.`)
  }
  if (sha256Hex(canonicalJson(balance.config)) !== balance.fingerprint) {
    throw new SnapshotStorageError(
      `Stored balance ${balance.fingerprint} does not match its saved document and was left unchanged.`,
    )
  }
}

function assertBalanceOnce(state: LibraryState, content: CitySnapshotContent, checked: Set<string>): void {
  if (checked.has(content.balanceFingerprint)) return
  assertBalanceLink(content, state.balances.get(content.balanceFingerprint) ?? null)
  checked.add(content.balanceFingerprint)
}

function matchesSnapshot(occurrence: SnapshotOccurrence, content: CitySnapshotContent, filter: SnapshotQuery): boolean {
  if (filter.round !== undefined && content.round !== filter.round) return false
  if (filter.wins !== undefined && content.wins !== filter.wins) return false
  if (filter.losses !== undefined && content.losses !== filter.losses) return false
  if (filter.origin !== undefined && occurrence.origin.type !== filter.origin) return false
  if (filter.schemaVersion !== undefined && content.schemaVersion !== filter.schemaVersion) return false
  if (filter.rulesVersion !== undefined && content.rulesVersion !== filter.rulesVersion) return false
  if (filter.balanceFingerprint !== undefined && content.balanceFingerprint !== filter.balanceFingerprint) return false
  if (filter.contentId !== undefined && occurrence.contentId !== filter.contentId) return false
  if (filter.runId !== undefined && occurrence.runId !== filter.runId) return false
  return true
}

function matchesBattle(battle: BattleRecord, filter: BattleQuery): boolean {
  if (filter.rulesVersion !== undefined && battle.rulesVersion !== filter.rulesVersion) return false
  if (filter.balanceFingerprint !== undefined && battle.balanceFingerprint !== filter.balanceFingerprint) return false
  if (filter.outcome !== undefined && battle.outcome !== filter.outcome) return false
  if (
    filter.occurrenceId !== undefined &&
    battle.playerOccurrenceId !== filter.occurrenceId &&
    battle.enemyOccurrenceId !== filter.occurrenceId
  ) {
    return false
  }
  return true
}

function requireToken(value: string, path: string): void {
  if (!TOKEN.test(value)) throw new SnapshotValidationError(`${path} must be a short token.`)
}

function byId<T>(idOf: (value: T) => string): (left: T, right: T) => number {
  return (left, right) => {
    const leftId = idOf(left)
    const rightId = idOf(right)
    if (leftId < rightId) return -1
    if (leftId > rightId) return 1
    return 0
  }
}

function cloneSorted<T>(values: Iterable<T>, idOf: (value: T) => string): T[] {
  return [...values].sort(byId(idOf)).map((value) => structuredClone(value))
}

function freeze<T>(value: T): T {
  return freezeDeep(structuredClone(value))
}

function freezeDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  if (Array.isArray(value)) {
    for (const entry of value) freezeDeep(entry)
  } else {
    for (const key of Object.keys(value)) freezeDeep((value as Record<string, unknown>)[key])
  }
  return Object.freeze(value)
}
