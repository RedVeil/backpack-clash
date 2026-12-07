import { canonicalEqual, canonicalJson, isPlainObject } from '../snapshot/canonical'
import { ImportRejectedError, SnapshotConflictError, SnapshotValidationError, type ImportIssue } from '../snapshot/errors'
import { contentFingerprint } from '../snapshot/fingerprint'
import { sha256Hex } from '../snapshot/hash'
import type { ArchivedRecord, ArchiveReason, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import { LIBRARY_FORMAT_VERSION, SNAPSHOT_SCHEMA_VERSION } from '../snapshot/version'
import { parseBattleRecord, parseCityContent, parseOccurrence, requireTimestamp } from '../snapshot/validate'
import { assertBattleRules, resolveContentWrite, resolveRecordWrite } from './dedupe'
import type { LibraryState } from './state'
import type { ImportReport } from './types'

const FILE_KEYS = ['appVersion', 'archive', 'battles', 'contents', 'exportedAt', 'formatVersion', 'occurrences'] as const
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+:@-]{0,63}$/
const FILE_KEY_SET = new Set<string>(FILE_KEYS)

/**
 * Merges a library file into `next`.
 * On any malformed record or id conflict, throws and leaves the caller's previous state unused.
 * Unsupported city schemas and unsupported file formats are archived instead of loaded.
 */
export async function fillImport(next: LibraryState, data: unknown, storedAt: string): Promise<ImportReport> {
  if (!isPlainObject(data)) {
    throw new ImportRejectedError([{ code: 'malformed', path: '', message: 'A library file must be an object.' }])
  }
  const formatVersion = positiveInteger(data.formatVersion)
  if (formatVersion !== null && formatVersion !== LIBRARY_FORMAT_VERSION) {
    const report = emptyReport()
    const issues: ImportIssue[] = []
    await putArchive(next, 'unsupported-format', null, data, storedAt, report, issues, '')
    if (issues.length > 0) throw new ImportRejectedError(issues)
    return report
  }
  const issues: ImportIssue[] = []
  if (data.formatVersion !== LIBRARY_FORMAT_VERSION) {
    issues.push({ code: 'malformed', path: 'formatVersion', message: 'formatVersion must be 1.' })
  }
  for (const key of Object.keys(data)) {
    if (!FILE_KEY_SET.has(key)) {
      issues.push({ code: 'malformed', path: key, message: `${key} is not part of library format 1.` })
    }
  }
  if (!issues.some((issue) => issue.path === 'formatVersion') && typeof data.appVersion === 'string' && !TOKEN.test(data.appVersion)) {
    issues.push({ code: 'malformed', path: 'appVersion', message: 'appVersion must be a short token.' })
  }
  if (typeof data.appVersion !== 'string') {
    issues.push({ code: 'malformed', path: 'appVersion', message: 'appVersion is required.' })
  }
  try {
    if ('exportedAt' in data) requireTimestamp(data.exportedAt, 'exportedAt')
    else issues.push({ code: 'malformed', path: 'exportedAt', message: 'exportedAt is required.' })
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path: 'exportedAt', message: error.message })
    } else {
      throw error
    }
  }
  const report = emptyReport()
  if (!Array.isArray(data.contents) || !Array.isArray(data.occurrences) || !Array.isArray(data.battles) || !Array.isArray(data.archive)) {
    issues.push({
      code: 'malformed',
      path: '',
      message: 'contents, occurrences, battles, and archive must be arrays.',
    })
    throw new ImportRejectedError(issues)
  }
  if (issues.length > 0) throw new ImportRejectedError(issues)

  const blockedContent = new Set<string>()
  const blockedOccurrence = new Set<string>()

  for (let index = 0; index < data.contents.length; index += 1) {
    await stageContent(next, data.contents[index], index, storedAt, report, issues, blockedContent)
  }
  for (let index = 0; index < data.occurrences.length; index += 1) {
    await stageOccurrence(next, data.occurrences[index], index, storedAt, report, issues, blockedContent, blockedOccurrence)
  }
  for (let index = 0; index < data.battles.length; index += 1) {
    await stageBattle(next, data.battles[index], index, storedAt, report, issues, blockedOccurrence)
  }
  for (let index = 0; index < data.archive.length; index += 1) {
    await stageArchiveEntry(next, data.archive[index], index, report, issues)
  }
  if (issues.length > 0) throw new ImportRejectedError(issues)
  return report
}

async function stageContent(
  state: LibraryState,
  entry: unknown,
  index: number,
  storedAt: string,
  report: ImportReport,
  issues: ImportIssue[],
  blockedContent: Set<string>,
): Promise<void> {
  const path = `contents[${index}]`
  if (!isPlainObject(entry) || !isPlainObject(entry.content)) {
    issues.push({ code: 'malformed', path, message: `${path} must wrap a content object.` })
    return
  }
  const version = positiveInteger(entry.content.schemaVersion)
  if (version === null) {
    issues.push({ code: 'malformed', path: `${path}.content.schemaVersion`, message: 'schemaVersion must be a positive integer.' })
    return
  }
  if (version !== SNAPSHOT_SCHEMA_VERSION) {
    await putArchive(state, 'unsupported-schema', version, entry, storedAt, report, issues, path)
    if (typeof entry.contentId === 'string' && entry.contentId.length > 0) blockedContent.add(entry.contentId)
    return
  }
  let content: CitySnapshotContent
  try {
    content = structuredClone(parseCityContent(entry.content))
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path, message: error.message })
      return
    }
    throw error
  }
  const actualId = await contentFingerprint(content)
  if (typeof entry.contentId !== 'string' || entry.contentId !== actualId) {
    issues.push({
      code: 'fingerprint-mismatch',
      path: `${path}.contentId`,
      message: `${path}.contentId does not match the city fingerprint.`,
    })
    return
  }
  try {
    const existing = state.contents.get(actualId) ?? null
    const storedHash = existing ? await contentFingerprint(existing) : null
    const decision = resolveContentWrite({
      existing,
      storedId: existing ? actualId : null,
      storedHash,
      incoming: content,
      incomingId: actualId,
    })
    if (decision === 'insert') {
      state.contents.set(actualId, content)
      report.contentsInserted += 1
    } else {
      report.contentsReused += 1
    }
  } catch (error) {
    remember(error, issues, path)
  }
}

async function stageOccurrence(
  state: LibraryState,
  entry: unknown,
  index: number,
  storedAt: string,
  report: ImportReport,
  issues: ImportIssue[],
  blockedContent: Set<string>,
  blockedOccurrence: Set<string>,
): Promise<void> {
  const path = `occurrences[${index}]`
  if (!isPlainObject(entry)) {
    issues.push({ code: 'malformed', path, message: `${path} must be an object.` })
    return
  }
  if (typeof entry.contentId === 'string' && blockedContent.has(entry.contentId)) {
    await putArchive(state, 'unsupported-schema', null, entry, storedAt, report, issues, path)
    if (typeof entry.occurrenceId === 'string' && entry.occurrenceId.length > 0) blockedOccurrence.add(entry.occurrenceId)
    return
  }
  let occurrence: SnapshotOccurrence
  try {
    occurrence = structuredClone(parseOccurrence(entry))
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path, message: error.message })
      return
    }
    throw error
  }
  if (!state.contents.has(occurrence.contentId)) {
    issues.push({
      code: 'missing-reference',
      path,
      message: `${path} references missing snapshot ${occurrence.contentId}.`,
    })
    return
  }
  try {
    const decision = resolveRecordWrite(
      state.occurrences.get(occurrence.occurrenceId) ?? null,
      occurrence,
      `Occurrence ${occurrence.occurrenceId}`,
    )
    if (decision === 'insert') {
      state.occurrences.set(occurrence.occurrenceId, occurrence)
      report.occurrencesInserted += 1
    } else {
      report.occurrencesReused += 1
    }
  } catch (error) {
    remember(error, issues, path)
  }
}

async function stageBattle(
  state: LibraryState,
  entry: unknown,
  index: number,
  storedAt: string,
  report: ImportReport,
  issues: ImportIssue[],
  blockedOccurrence: Set<string>,
): Promise<void> {
  const path = `battles[${index}]`
  if (!isPlainObject(entry)) {
    issues.push({ code: 'malformed', path, message: `${path} must be an object.` })
    return
  }
  const playerId = entry.playerOccurrenceId
  const enemyId = entry.enemyOccurrenceId
  if (
    (typeof playerId === 'string' && blockedOccurrence.has(playerId)) ||
    (typeof enemyId === 'string' && blockedOccurrence.has(enemyId))
  ) {
    await putArchive(state, 'unsupported-schema', null, entry, storedAt, report, issues, path)
    return
  }
  let battle
  try {
    battle = structuredClone(parseBattleRecord(entry))
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path, message: error.message })
      return
    }
    throw error
  }
  const player = state.occurrences.get(battle.playerOccurrenceId)
  const enemy = state.occurrences.get(battle.enemyOccurrenceId)
  if (!player || !enemy) {
    const missing = !player ? battle.playerOccurrenceId : battle.enemyOccurrenceId
    issues.push({ code: 'missing-reference', path, message: `${path} references missing occurrence ${missing}.` })
    return
  }
  const playerCity = state.contents.get(player.contentId)
  const enemyCity = state.contents.get(enemy.contentId)
  if (!playerCity || !enemyCity) {
    issues.push({ code: 'missing-reference', path, message: `${path} references a snapshot that is not in this library.` })
    return
  }
  try {
    assertBattleRules(battle, playerCity, enemyCity)
    const decision = resolveRecordWrite(state.battles.get(battle.battleId) ?? null, battle, `Battle ${battle.battleId}`)
    if (decision === 'insert') {
      state.battles.set(battle.battleId, battle)
      report.battlesInserted += 1
    } else {
      report.battlesReused += 1
    }
  } catch (error) {
    remember(error, issues, path)
  }
}

async function stageArchiveEntry(
  state: LibraryState,
  entry: unknown,
  index: number,
  report: ImportReport,
  issues: ImportIssue[],
): Promise<void> {
  const path = `archive[${index}]`
  if (!isPlainObject(entry)) {
    issues.push({ code: 'malformed', path, message: `${path} must be an object.` })
    return
  }
  const keys = ['archiveId', 'payload', 'reason', 'schemaVersion', 'storedAt']
  for (const key of Object.keys(entry)) {
    if (!keys.includes(key)) {
      issues.push({ code: 'malformed', path: `${path}.${key}`, message: `${path}.${key} is not part of an archive record.` })
      return
    }
  }
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(entry, key)) {
      issues.push({ code: 'malformed', path: `${path}.${key}`, message: `${path}.${key} is required.` })
      return
    }
  }
  if (entry.reason !== 'unsupported-schema' && entry.reason !== 'unsupported-format') {
    issues.push({ code: 'malformed', path: `${path}.reason`, message: `${path}.reason is not a known archive reason.` })
    return
  }
  if (entry.schemaVersion !== null && positiveInteger(entry.schemaVersion) === null) {
    issues.push({ code: 'malformed', path: `${path}.schemaVersion`, message: `${path}.schemaVersion must be null or a positive integer.` })
    return
  }
  try {
    requireTimestamp(entry.storedAt, `${path}.storedAt`)
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path: `${path}.storedAt`, message: error.message })
      return
    }
    throw error
  }
  let payload: unknown
  try {
    payload = JSON.parse(canonicalJson(entry.payload)) as unknown
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path: `${path}.payload`, message: error.message })
      return
    }
    throw error
  }
  const reason = entry.reason
  const schemaVersion = entry.schemaVersion === null ? null : positiveInteger(entry.schemaVersion)
  const archiveId = await archiveIdentity(reason, schemaVersion, payload)
  if (entry.archiveId !== archiveId) {
    issues.push({
      code: 'fingerprint-mismatch',
      path: `${path}.archiveId`,
      message: `${path}.archiveId does not match its payload.`,
    })
    return
  }
  await putArchive(state, reason, schemaVersion, payload, String(entry.storedAt), report, issues, path)
}

async function putArchive(
  state: LibraryState,
  reason: ArchiveReason,
  schemaVersion: number | null,
  payload: unknown,
  storedAt: string,
  report: ImportReport,
  issues: ImportIssue[],
  path: string,
): Promise<void> {
  let canonicalPayload: unknown
  try {
    canonicalPayload = JSON.parse(canonicalJson(payload)) as unknown
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path, message: error.message })
      return
    }
    throw error
  }
  const archiveId = await archiveIdentity(reason, schemaVersion, canonicalPayload)
  const record: ArchivedRecord = {
    archiveId,
    reason,
    schemaVersion,
    storedAt,
    payload: canonicalPayload,
  }
  const existing = state.archive.get(archiveId)
  if (!existing) {
    state.archive.set(archiveId, record)
    report.archived += 1
    return
  }
  if (existing.reason === reason && existing.schemaVersion === schemaVersion && canonicalEqual(existing.payload, canonicalPayload)) {
    report.archiveReused += 1
    return
  }
  issues.push({ code: 'conflict', path, message: `Archive ${archiveId} already stores a different payload.` })
}

async function archiveIdentity(reason: ArchiveReason, schemaVersion: number | null, payload: unknown): Promise<string> {
  return sha256Hex(canonicalJson({ payload, reason, schemaVersion }))
}

function remember(error: unknown, issues: ImportIssue[], path: string): void {
  if (error instanceof SnapshotConflictError) {
    issues.push({ code: 'conflict', path, message: error.message })
    return
  }
  if (error instanceof SnapshotValidationError) {
    issues.push({ code: 'malformed', path, message: error.message })
    return
  }
  throw error
}

function positiveInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return value
  return null
}

function emptyReport(): ImportReport {
  return {
    contentsInserted: 0,
    contentsReused: 0,
    occurrencesInserted: 0,
    occurrencesReused: 0,
    battlesInserted: 0,
    battlesReused: 0,
    archived: 0,
    archiveReused: 0,
  }
}
