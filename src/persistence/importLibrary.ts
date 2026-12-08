import { canonicalEqual, canonicalJson, isPlainObject } from '../snapshot/canonical'
import { ImportRejectedError, SnapshotConflictError, SnapshotValidationError, type ImportIssue } from '../snapshot/errors'
import { contentFingerprint } from '../snapshot/fingerprint'
import { sha256Hex } from '../snapshot/hash'
import type { ArchivedRecord, ArchiveReason, BalanceDocument, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import { LIBRARY_FORMAT_VERSION, SNAPSHOT_SCHEMA_VERSION } from '../snapshot/version'
import { parseBattleRecord, parseCityContent, parseOccurrence, requireTimestamp } from '../snapshot/validate'
import type { KeySet, RecordView, Wave, WriteBatch } from './batch'
import { emptyBatch, uniqueIds } from './batch'
import { assertBattleRules, resolveBalanceWrite, resolveContentWrite, resolveRecordWrite } from './dedupe'
import type { ImportReport } from './types'

const FILE_KEYS = ['appVersion', 'archive', 'balances', 'battles', 'contents', 'exportedAt', 'formatVersion', 'occurrences'] as const
const FILE_KEY_SET = new Set<string>(FILE_KEYS)
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+:@-]{0,63}$/
const BALANCE_KEYS = ['config', 'fingerprint']
const ARCHIVE_KEYS = ['archiveId', 'payload', 'reason', 'schemaVersion', 'storedAt']

type PlannedRecords = {
  kind: 'records'
  contents: { contentId: string; content: CitySnapshotContent }[]
  contentArchives: ArchivedRecord[]
  occurrences: SnapshotOccurrence[]
  occurrenceArchives: ArchivedRecord[]
  battles: BattleRecord[]
  battleArchives: ArchivedRecord[]
  balances: BalanceDocument[]
  archive: ArchivedRecord[]
}

type PlannedFormat = {
  kind: 'format'
  archive: ArchivedRecord
}

export type PlannedImport = PlannedFormat | PlannedRecords

/**
 * Validates a library file. This does not read the database.
 * Unsupported city schemas and file formats become archive records.
 * A malformed record or a fingerprint mismatch rejects the file before any write.
 */
export function planImport(data: unknown, storedAt: string): PlannedImport {
  if (!isPlainObject(data)) {
    throw new ImportRejectedError([{ code: 'malformed', path: '', message: 'A library file must be an object.' }])
  }
  const formatVersion = positiveInteger(data.formatVersion)
  if (formatVersion !== null && formatVersion !== LIBRARY_FORMAT_VERSION) {
    return { kind: 'format', archive: archiveRecord('unsupported-format', null, canonicalPayload(data, ''), storedAt) }
  }
  const issues: ImportIssue[] = []
  if (data.formatVersion !== LIBRARY_FORMAT_VERSION) {
    issues.push({ code: 'malformed', path: 'formatVersion', message: 'formatVersion must be 1.' })
  }
  for (const key of Object.keys(data)) {
    if (!FILE_KEY_SET.has(key)) issues.push({ code: 'malformed', path: key, message: `${key} is not part of library format 1.` })
  }
  if (typeof data.appVersion !== 'string') {
    issues.push({ code: 'malformed', path: 'appVersion', message: 'appVersion is required.' })
  } else if (!issues.some((issue) => issue.path === 'formatVersion') && !TOKEN.test(data.appVersion)) {
    issues.push({ code: 'malformed', path: 'appVersion', message: 'appVersion must be a short token.' })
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
  if (
    !Array.isArray(data.contents) ||
    !Array.isArray(data.occurrences) ||
    !Array.isArray(data.battles) ||
    !Array.isArray(data.balances) ||
    !Array.isArray(data.archive)
  ) {
    issues.push({
      code: 'malformed',
      path: '',
      message: 'contents, occurrences, battles, balances, and archive must be arrays.',
    })
    throw new ImportRejectedError(issues)
  }
  if (issues.length > 0) throw new ImportRejectedError(issues)

  const planned: PlannedRecords = {
    kind: 'records',
    contents: [],
    contentArchives: [],
    occurrences: [],
    occurrenceArchives: [],
    battles: [],
    battleArchives: [],
    balances: [],
    archive: [],
  }
  const blockedContent = new Set<string>()
  const blockedOccurrence = new Set<string>()
  for (let index = 0; index < data.balances.length; index += 1) stageBalance(planned, data.balances[index], index, issues)
  for (let index = 0; index < data.contents.length; index += 1) {
    stageContent(planned, data.contents[index], index, storedAt, issues, blockedContent)
  }
  for (let index = 0; index < data.occurrences.length; index += 1) {
    stageOccurrence(planned, data.occurrences[index], index, storedAt, issues, blockedContent, blockedOccurrence)
  }
  for (let index = 0; index < data.battles.length; index += 1) {
    stageBattle(planned, data.battles[index], index, storedAt, issues, blockedOccurrence)
  }
  for (let index = 0; index < data.archive.length; index += 1) stageArchiveEntry(planned, data.archive[index], index, issues)
  if (issues.length > 0) throw new ImportRejectedError(issues)
  return planned
}

/** Reads the ids this file mentions, then inserts only rows that are not already stored. */
export function importWave(planned: PlannedImport): Wave<ImportReport> {
  return {
    keys: keysFor(planned),
    next(view) {
      const batch = emptyBatch()
      const report = emptyReport()
      const issues: ImportIssue[] = []
      if (planned.kind === 'format') {
        putArchive(view, batch, planned.archive, report, issues, '')
      } else {
        mergeRecords(view, batch, planned, report, issues)
      }
      if (issues.length > 0) throw new ImportRejectedError(issues)
      return { value: report, batch }
    },
  }
}

function keysFor(planned: PlannedImport): KeySet {
  if (planned.kind === 'format') return { archive: [planned.archive.archiveId] }
  return {
    contents: uniqueIds([...planned.contents.map((item) => item.contentId), ...planned.occurrences.map((item) => item.contentId)]),
    occurrences: uniqueIds([
      ...planned.occurrences.map((item) => item.occurrenceId),
      ...planned.battles.flatMap((item) => [item.playerOccurrenceId, item.enemyOccurrenceId]),
    ]),
    battles: uniqueIds(planned.battles.map((item) => item.battleId)),
    balances: uniqueIds([
      ...planned.balances.map((item) => item.fingerprint),
      ...planned.contents.map((item) => item.content.balanceFingerprint),
    ]),
    archive: uniqueIds([
      ...planned.contentArchives.map((item) => item.archiveId),
      ...planned.occurrenceArchives.map((item) => item.archiveId),
      ...planned.battleArchives.map((item) => item.archiveId),
      ...planned.archive.map((item) => item.archiveId),
    ]),
  }
}

function mergeRecords(
  view: RecordView,
  batch: WriteBatch,
  planned: PlannedRecords,
  report: ImportReport,
  issues: ImportIssue[],
): void {
  planned.contents.forEach((item, index) => stageContentWrite(view, batch, item, index, report, issues))
  planned.balances.forEach((item, index) => stageBalanceWrite(view, batch, item, index, report, issues))
  for (const item of planned.contents) {
    const balance = batch.balances.get(item.content.balanceFingerprint) ?? view.balance(item.content.balanceFingerprint)
    if (!balance) {
      issues.push({
        code: 'missing-reference',
        path: 'balances',
        message: `Snapshot ${item.contentId} requires balance ${item.content.balanceFingerprint}.`,
      })
    }
  }
  planned.occurrences.forEach((item, index) => stageOccurrenceWrite(view, batch, item, index, report, issues))
  planned.battles.forEach((item, index) => stageBattleWrite(view, batch, item, index, report, issues))
  for (const record of [
    ...planned.contentArchives,
    ...planned.occurrenceArchives,
    ...planned.battleArchives,
    ...planned.archive,
  ]) {
    putArchive(view, batch, record, report, issues, record.archiveId)
  }
}

function stageBalance(planned: PlannedRecords, entry: unknown, index: number, issues: ImportIssue[]): void {
  const path = `balances[${index}]`
  if (!isPlainObject(entry)) {
    issues.push({ code: 'malformed', path, message: `${path} must be an object.` })
    return
  }
  for (const key of Object.keys(entry)) {
    if (!BALANCE_KEYS.includes(key)) {
      issues.push({ code: 'malformed', path: `${path}.${key}`, message: `${path}.${key} is not part of a balance document.` })
      return
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, 'fingerprint') || !Object.prototype.hasOwnProperty.call(entry, 'config')) {
    issues.push({ code: 'malformed', path, message: `${path} requires fingerprint and config.` })
    return
  }
  const config = canonicalPayload(entry.config, `${path}.config`, issues)
  if (config === undefined) return
  const fingerprint = sha256Hex(canonicalJson(config))
  if (entry.fingerprint !== fingerprint) {
    issues.push({
      code: 'fingerprint-mismatch',
      path: `${path}.fingerprint`,
      message: `${path}.fingerprint does not match the balance document.`,
    })
    return
  }
  planned.balances.push({ fingerprint, config })
}

function stageContent(
  planned: PlannedRecords,
  entry: unknown,
  index: number,
  storedAt: string,
  issues: ImportIssue[],
  blockedContent: Set<string>,
): void {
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
    const payload = canonicalPayload(entry, path, issues)
    if (payload === undefined) return
    planned.contentArchives.push(archiveRecord('unsupported-schema', version, payload, storedAt))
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
  const actualId = contentFingerprint(content)
  if (typeof entry.contentId !== 'string' || entry.contentId !== actualId) {
    issues.push({
      code: 'fingerprint-mismatch',
      path: `${path}.contentId`,
      message: `${path}.contentId does not match the city fingerprint.`,
    })
    return
  }
  planned.contents.push({ contentId: actualId, content })
}

function stageOccurrence(
  planned: PlannedRecords,
  entry: unknown,
  index: number,
  storedAt: string,
  issues: ImportIssue[],
  blockedContent: Set<string>,
  blockedOccurrence: Set<string>,
): void {
  const path = `occurrences[${index}]`
  if (!isPlainObject(entry)) {
    issues.push({ code: 'malformed', path, message: `${path} must be an object.` })
    return
  }
  if (typeof entry.contentId === 'string' && blockedContent.has(entry.contentId)) {
    const payload = canonicalPayload(entry, path, issues)
    if (payload === undefined) return
    planned.occurrenceArchives.push(archiveRecord('unsupported-schema', null, payload, storedAt))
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
  planned.occurrences.push(occurrence)
}

function stageBattle(
  planned: PlannedRecords,
  entry: unknown,
  index: number,
  storedAt: string,
  issues: ImportIssue[],
  blockedOccurrence: Set<string>,
): void {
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
    const payload = canonicalPayload(entry, path, issues)
    if (payload === undefined) return
    planned.battleArchives.push(archiveRecord('unsupported-schema', null, payload, storedAt))
    return
  }
  try {
    planned.battles.push(structuredClone(parseBattleRecord(entry)))
  } catch (error) {
    if (error instanceof SnapshotValidationError) {
      issues.push({ code: 'malformed', path, message: error.message })
      return
    }
    throw error
  }
}

function stageArchiveEntry(planned: PlannedRecords, entry: unknown, index: number, issues: ImportIssue[]): void {
  const path = `archive[${index}]`
  if (!isPlainObject(entry)) {
    issues.push({ code: 'malformed', path, message: `${path} must be an object.` })
    return
  }
  for (const key of Object.keys(entry)) {
    if (!ARCHIVE_KEYS.includes(key)) {
      issues.push({ code: 'malformed', path: `${path}.${key}`, message: `${path}.${key} is not part of an archive record.` })
      return
    }
  }
  for (const key of ARCHIVE_KEYS) {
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
    issues.push({
      code: 'malformed',
      path: `${path}.schemaVersion`,
      message: `${path}.schemaVersion must be null or a positive integer.`,
    })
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
  const payload = canonicalPayload(entry.payload, `${path}.payload`, issues)
  if (payload === undefined) return
  const schemaVersion = entry.schemaVersion === null ? null : positiveInteger(entry.schemaVersion)
  const record = archiveRecord(entry.reason, schemaVersion, payload, String(entry.storedAt))
  if (entry.archiveId !== record.archiveId) {
    issues.push({
      code: 'fingerprint-mismatch',
      path: `${path}.archiveId`,
      message: `${path}.archiveId does not match its payload.`,
    })
    return
  }
  planned.archive.push(record)
}

function stageContentWrite(
  view: RecordView,
  batch: WriteBatch,
  item: { contentId: string; content: CitySnapshotContent },
  index: number,
  report: ImportReport,
  issues: ImportIssue[],
): void {
  const existing = batch.contents.get(item.contentId) ?? view.content(item.contentId)
  try {
    const decision = resolveContentWrite({
      existing,
      storedId: existing ? item.contentId : null,
      storedHash: existing ? sha256Hex(canonicalJson(existing)) : null,
      incoming: item.content,
      incomingId: item.contentId,
    })
    if (decision === 'insert') {
      batch.contents.set(item.contentId, item.content)
      report.contentsInserted += 1
    } else {
      report.contentsReused += 1
    }
  } catch (error) {
    remember(error, issues, `contents[${index}]`)
  }
}

function stageBalanceWrite(
  view: RecordView,
  batch: WriteBatch,
  document: BalanceDocument,
  index: number,
  report: ImportReport,
  issues: ImportIssue[],
): void {
  const existing = batch.balances.get(document.fingerprint) ?? view.balance(document.fingerprint)
  try {
    const decision = resolveBalanceWrite({
      existing,
      storedHash: existing ? sha256Hex(canonicalJson(existing.config)) : null,
      incoming: document,
    })
    if (decision === 'insert') {
      batch.balances.set(document.fingerprint, document)
      report.balancesInserted += 1
    } else {
      report.balancesReused += 1
    }
  } catch (error) {
    remember(error, issues, `balances[${index}]`)
  }
}

function stageOccurrenceWrite(
  view: RecordView,
  batch: WriteBatch,
  occurrence: SnapshotOccurrence,
  index: number,
  report: ImportReport,
  issues: ImportIssue[],
): void {
  const path = `occurrences[${index}]`
  if (!(batch.contents.get(occurrence.contentId) ?? view.content(occurrence.contentId))) {
    issues.push({
      code: 'missing-reference',
      path,
      message: `${path} references missing snapshot ${occurrence.contentId}.`,
    })
    return
  }
  try {
    const decision = resolveRecordWrite(
      batch.occurrences.get(occurrence.occurrenceId) ?? view.occurrence(occurrence.occurrenceId),
      occurrence,
      `Occurrence ${occurrence.occurrenceId}`,
    )
    if (decision === 'insert') {
      batch.occurrences.set(occurrence.occurrenceId, occurrence)
      report.occurrencesInserted += 1
    } else {
      report.occurrencesReused += 1
    }
  } catch (error) {
    remember(error, issues, path)
  }
}

function stageBattleWrite(
  view: RecordView,
  batch: WriteBatch,
  battle: BattleRecord,
  index: number,
  report: ImportReport,
  issues: ImportIssue[],
): void {
  const path = `battles[${index}]`
  const player = batch.occurrences.get(battle.playerOccurrenceId) ?? view.occurrence(battle.playerOccurrenceId)
  const enemy = batch.occurrences.get(battle.enemyOccurrenceId) ?? view.occurrence(battle.enemyOccurrenceId)
  if (!player || !enemy) {
    const missing = !player ? battle.playerOccurrenceId : battle.enemyOccurrenceId
    issues.push({ code: 'missing-reference', path, message: `${path} references missing occurrence ${missing}.` })
    return
  }
  const playerCity = batch.contents.get(player.contentId) ?? view.content(player.contentId)
  const enemyCity = batch.contents.get(enemy.contentId) ?? view.content(enemy.contentId)
  if (!playerCity || !enemyCity) {
    issues.push({ code: 'missing-reference', path, message: `${path} references a snapshot that is not in this library.` })
    return
  }
  try {
    assertBattleRules(battle, playerCity, enemyCity)
    const decision = resolveRecordWrite(
      batch.battles.get(battle.battleId) ?? view.battle(battle.battleId),
      battle,
      `Battle ${battle.battleId}`,
    )
    if (decision === 'insert') {
      batch.battles.set(battle.battleId, battle)
      report.battlesInserted += 1
    } else {
      report.battlesReused += 1
    }
  } catch (error) {
    remember(error, issues, path)
  }
}

function putArchive(
  view: RecordView,
  batch: WriteBatch,
  record: ArchivedRecord,
  report: ImportReport,
  issues: ImportIssue[],
  path: string,
): void {
  const existing = batch.archive.get(record.archiveId) ?? view.archive(record.archiveId)
  if (!existing) {
    batch.archive.set(record.archiveId, record)
    report.archived += 1
    return
  }
  if (
    existing.reason === record.reason &&
    existing.schemaVersion === record.schemaVersion &&
    canonicalEqual(existing.payload, record.payload)
  ) {
    report.archiveReused += 1
    return
  }
  issues.push({ code: 'conflict', path, message: `Archive ${record.archiveId} already stores a different payload.` })
}

function archiveRecord(
  reason: ArchiveReason,
  schemaVersion: number | null,
  payload: unknown,
  storedAt: string,
): ArchivedRecord {
  return {
    archiveId: sha256Hex(canonicalJson({ payload, reason, schemaVersion })),
    reason,
    schemaVersion,
    storedAt,
    payload,
  }
}

function canonicalPayload(value: unknown, path: string, issues?: ImportIssue[]): unknown {
  try {
    return JSON.parse(canonicalJson(value)) as unknown
  } catch (error) {
    if (error instanceof SnapshotValidationError && issues) {
      issues.push({ code: 'malformed', path, message: error.message })
      return undefined
    }
    if (error instanceof SnapshotValidationError) {
      throw new ImportRejectedError([{ code: 'malformed', path, message: error.message }])
    }
    throw error
  }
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
  if (error instanceof ImportRejectedError) throw error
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
    balancesInserted: 0,
    balancesReused: 0,
    archived: 0,
    archiveReused: 0,
  }
}
