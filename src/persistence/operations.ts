import { canonicalJson } from '../snapshot/canonical'
import { contentFingerprint } from '../snapshot/fingerprint'
import { ImportRejectedError, SnapshotStorageError, SnapshotValidationError } from '../snapshot/errors'
import type { ArchivedRecord, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import { LIBRARY_FORMAT_VERSION } from '../snapshot/version'
import { parseBattleRecord, parseCityContent, parseOccurrence, requireTimestamp } from '../snapshot/validate'
import { assertBattleRules, resolveContentWrite, resolveRecordWrite } from './dedupe'
import { fillImport } from './importLibrary'
import { cloneLibraryState, copyLibraryState, type LibraryState } from './state'
import type {
  BattleQuery,
  CommitSnapshotResult,
  ContentEnvelope,
  ImportReport,
  SnapshotEntry,
  SnapshotLibraryFile,
  SnapshotQuery,
} from './types'

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+:@-]{0,63}$/

export async function commitSnapshot(
  draft: LibraryState,
  contentInput: unknown,
  occurrenceInput: unknown,
): Promise<CommitSnapshotResult> {
  const incoming = structuredClone(parseCityContent(contentInput))
  const incomingId = await contentFingerprint(incoming)
  const existing = draft.contents.get(incomingId) ?? null
  const storedHash = existing ? await contentFingerprint(existing) : null
  const contentDecision = resolveContentWrite({
    existing,
    storedId: existing ? incomingId : null,
    storedHash,
    incoming,
    incomingId,
  })
  const occurrence = structuredClone(parseOccurrence(occurrenceInput))
  if (occurrence.contentId !== incomingId) {
    throw new SnapshotValidationError('Occurrence contentId does not match the city fingerprint.')
  }
  const occurrenceDecision = resolveRecordWrite(
    draft.occurrences.get(occurrence.occurrenceId) ?? null,
    occurrence,
    `Occurrence ${occurrence.occurrenceId}`,
  )
  if (contentDecision === 'insert') draft.contents.set(incomingId, incoming)
  if (occurrenceDecision === 'insert') draft.occurrences.set(occurrence.occurrenceId, occurrence)
  return {
    contentId: incomingId,
    occurrenceId: occurrence.occurrenceId,
    contentInserted: contentDecision === 'insert',
    occurrenceInserted: occurrenceDecision === 'insert',
  }
}

export async function commitBattle(draft: LibraryState, battleInput: unknown): Promise<void> {
  const battle = structuredClone(parseBattleRecord(battleInput))
  const player = await requireCity(draft, battle.playerOccurrenceId)
  const enemy = await requireCity(draft, battle.enemyOccurrenceId)
  assertBattleRules(battle, player, enemy)
  const decision = resolveRecordWrite(draft.battles.get(battle.battleId) ?? null, battle, `Battle ${battle.battleId}`)
  if (decision === 'insert') draft.battles.set(battle.battleId, battle)
}

export async function readContent(state: LibraryState, contentId: string): Promise<CitySnapshotContent | null> {
  const content = state.contents.get(contentId)
  if (!content) return null
  await assertStoredHash(contentId, content)
  return freeze(content)
}

export async function readOccurrence(state: LibraryState, occurrenceId: string): Promise<SnapshotOccurrence | null> {
  const occurrence = state.occurrences.get(occurrenceId)
  if (!occurrence) return null
  await requireStoredCity(state, occurrence.contentId)
  return freeze(occurrence)
}

export async function readBattle(state: LibraryState, battleId: string): Promise<BattleRecord | null> {
  const battle = state.battles.get(battleId)
  if (!battle) return null
  await requireLinkedCity(state, battle.playerOccurrenceId)
  await requireLinkedCity(state, battle.enemyOccurrenceId)
  return freeze(battle)
}

export async function querySnapshots(state: LibraryState, filter: SnapshotQuery = {}): Promise<SnapshotEntry[]> {
  const occurrences = [...state.occurrences.values()].sort(byId((occurrence) => occurrence.occurrenceId))
  const entries: SnapshotEntry[] = []
  for (const occurrence of occurrences) {
    const content = state.contents.get(occurrence.contentId)
    if (!content) {
      throw new SnapshotStorageError(
        `Occurrence ${occurrence.occurrenceId} points at missing snapshot ${occurrence.contentId}.`,
      )
    }
    if (!matchesSnapshot(occurrence, content, filter)) continue
    await assertStoredHash(occurrence.contentId, content)
    entries.push({
      contentId: occurrence.contentId,
      content: freeze(content),
      occurrence: freeze(occurrence),
    })
  }
  return entries
}

export async function queryBattleRecords(state: LibraryState, filter: BattleQuery = {}): Promise<BattleRecord[]> {
  const battles = [...state.battles.values()].filter((battle) => matchesBattle(battle, filter)).sort(byId((battle) => battle.battleId))
  const published: BattleRecord[] = []
  for (const battle of battles) {
    await requireLinkedCity(state, battle.playerOccurrenceId)
    await requireLinkedCity(state, battle.enemyOccurrenceId)
    published.push(freeze(battle))
  }
  return published
}

export function listArchived(state: LibraryState): ArchivedRecord[] {
  return [...state.archive.values()].sort(byId((record) => record.archiveId)).map((record) => freeze(record))
}

export async function exportState(
  state: LibraryState,
  meta: { appVersion: string; exportedAt: string },
): Promise<SnapshotLibraryFile> {
  requireToken(meta.appVersion, 'appVersion')
  requireTimestamp(meta.exportedAt, 'exportedAt')
  const contents: ContentEnvelope[] = []
  const contentIds = [...state.contents.keys()].sort()
  for (const contentId of contentIds) {
    const content = state.contents.get(contentId)
    if (!content) continue
    await assertStoredHash(contentId, content)
    contents.push({ contentId, content: structuredClone(content) })
  }
  const occurrences = [...state.occurrences.values()]
    .sort(byId((occurrence) => occurrence.occurrenceId))
    .map((occurrence) => structuredClone(occurrence))
  const battles = [...state.battles.values()]
    .sort(byId((battle) => battle.battleId))
    .map((battle) => structuredClone(battle))
  const archive = [...state.archive.values()]
    .sort(byId((record) => record.archiveId))
    .map((record) => structuredClone(record))
  return {
    formatVersion: LIBRARY_FORMAT_VERSION,
    appVersion: meta.appVersion,
    exportedAt: meta.exportedAt,
    contents,
    occurrences,
    battles,
    archive,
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

export async function importInto(draft: LibraryState, data: unknown, storedAt: string): Promise<ImportReport> {
  requireTimestamp(storedAt, 'storedAt')
  const next = cloneLibraryState(draft)
  const report = await fillImport(next, data, storedAt)
  copyLibraryState(draft, next)
  return report
}

async function requireCity(state: LibraryState, occurrenceId: string): Promise<CitySnapshotContent> {
  const occurrence = state.occurrences.get(occurrenceId)
  if (!occurrence) {
    throw new SnapshotValidationError(`Battle references missing occurrence ${occurrenceId}.`)
  }
  return requireStoredCity(state, occurrence.contentId)
}

async function requireLinkedCity(state: LibraryState, occurrenceId: string): Promise<CitySnapshotContent> {
  const occurrence = state.occurrences.get(occurrenceId)
  if (!occurrence) {
    throw new SnapshotStorageError(`Battle points at missing occurrence ${occurrenceId}.`)
  }
  return requireStoredCity(state, occurrence.contentId)
}

async function requireStoredCity(state: LibraryState, contentId: string): Promise<CitySnapshotContent> {
  const content = state.contents.get(contentId)
  if (!content) throw new SnapshotStorageError(`Snapshot ${contentId} is missing.`)
  await assertStoredHash(contentId, content)
  return content
}

async function assertStoredHash(contentId: string, content: CitySnapshotContent): Promise<void> {
  const hash = await contentFingerprint(content)
  if (hash !== contentId) {
    throw new SnapshotStorageError(`Stored snapshot ${contentId} does not match its saved city and was left unchanged.`)
  }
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
