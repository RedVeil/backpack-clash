import type { ArchivedRecord, BattleRecord, CitySnapshotContent, SnapshotOccurrence } from '../snapshot/types'
import type { SnapshotLibraryFile } from '../persistence/types'
import type { HistoricalDefinitions } from './definitions'
import { readHistoricalDefinitions } from './definitions'
import { inspectCity, type CityInspection } from './city'

export type OriginFilter = '' | 'human' | 'ai' | 'scripted'
export type OutcomeFilter = '' | 'win' | 'loss' | 'draw'
export type RecordingFilter = '' | 'complete' | 'incomplete'
export type SortKey = 'capturedAt' | 'round' | 'wins' | 'losses' | 'gold' | 'buildings' | 'origin'
export type SortDirection = 'asc' | 'desc'

export type BrowserQuery = {
  search: string
  origin: OriginFilter
  round: number | null
  wins: number | null
  losses: number | null
  runId: string
  rulesVersion: string
  balanceFingerprint: string
  outcome: OutcomeFilter
  recording: RecordingFilter
  sort: SortKey
  direction: SortDirection
  page: number
  pageSize: number
}

/** Recent human captures. Scripted opponents stay out of this default. */
export const DEFAULT_BROWSER_QUERY: BrowserQuery = {
  search: '',
  origin: 'human',
  round: null,
  wins: null,
  losses: null,
  runId: '',
  rulesVersion: '',
  balanceFingerprint: '',
  outcome: '',
  recording: '',
  sort: 'capturedAt',
  direction: 'desc',
  page: 1,
  pageSize: 50,
}

export const PAGE_SIZES = [25, 50, 100] as const

/** Run list page size. The snapshot page size stays independent. */
export const RUN_PAGE_SIZE = 50

export type BattleLink = {
  battleId: string
  /** Outcome stored on the battle. Win and loss are the player's result. */
  outcome: BattleRecord['outcome']
  /** Outcome for the occurrence this link belongs to. */
  participantOutcome: BattleRecord['outcome']
  endReason: BattleRecord['endReason']
  role: 'player' | 'enemy'
  otherOccurrenceId: string
}

export type BrowserRow = {
  occurrence: SnapshotOccurrence
  content: CitySnapshotContent
  originLabel: string
  buildingCount: number
  battles: BattleLink[]
  recording: 'complete' | 'incomplete'
  search: string
}

export type Overview = {
  contents: number
  occurrences: number
  battles: number
  /** Human and AI run ids. A scripted opponent does not add a run. */
  runs: number
  human: number
  scripted: number
  ai: number
  balances: number
  archived: number
  unbattled: number
}

export type CompositionCount = {
  kind: string
  count: number
}

export type CompositionChange = {
  kind: string
  before: number
  after: number
}

export type RunStep = {
  occurrenceId: string
  capturedAt: string
  round: number
  wins: number
  losses: number
  gold: number
  composition: CompositionCount[]
  /** Empty on the first capture. Later steps are the difference from the previous human city. */
  changes: CompositionChange[]
  battles: BattleLink[]
}

export type HumanRun = {
  runId: string
  steps: RunStep[]
}

export type Catalog = {
  scanMs: number
  overview: Overview
  rows: BrowserRow[]
  byOccurrence: Map<string, BrowserRow>
  battles: Map<string, BattleRecord>
  definitions: Map<string, HistoricalDefinitions | null>
  contentCounts: Map<string, number>
  humanRuns: HumanRun[]
  archive: readonly ArchivedRecord[]
}

export type BrowserPage = {
  rows: BrowserRow[]
  total: number
  page: number
  pageCount: number
  pageSize: number
}

export class CatalogError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CatalogError'
  }
}

/**
 * Build the in-memory catalog from one library export.
 * Filtering this catalog does not read the database or hash the rows again.
 */
export function buildCatalog(file: SnapshotLibraryFile, scanMs: number): Catalog {
  const contents = new Map(file.contents.map((entry) => [entry.contentId, entry.content]))
  const definitions = new Map<string, HistoricalDefinitions | null>()
  for (const document of file.balances) {
    if (!definitions.has(document.fingerprint)) {
      definitions.set(document.fingerprint, readHistoricalDefinitions(document.config))
    }
  }
  const battles = new Map(file.battles.map((battle) => [battle.battleId, battle]))
  const battlesByOccurrence = indexBattles(file.battles)
  const contentCounts = new Map<string, number>()
  const rows: BrowserRow[] = []
  for (const occurrence of file.occurrences) {
    const content = contents.get(occurrence.contentId)
    if (!content) {
      throw new CatalogError(`Occurrence ${occurrence.occurrenceId} points at missing city ${occurrence.contentId}.`)
    }
    contentCounts.set(occurrence.contentId, (contentCounts.get(occurrence.contentId) ?? 0) + 1)
    const links = battlesByOccurrence.get(occurrence.occurrenceId) ?? []
    const originLabel = originText(occurrence)
    rows.push({
      occurrence,
      content,
      originLabel,
      buildingCount: content.buildings.length,
      battles: links,
      recording: links.length > 0 ? 'complete' : 'incomplete',
      search: searchText(occurrence, content, originLabel, links),
    })
  }
  const byOccurrence = new Map(rows.map((row) => [row.occurrence.occurrenceId, row]))
  return {
    scanMs,
    overview: summarize(file, rows),
    rows,
    byOccurrence,
    battles,
    definitions,
    contentCounts,
    humanRuns: humanRuns(rows),
    archive: file.archive,
  }
}

export function browse(catalog: Catalog, query: BrowserQuery): BrowserPage {
  const pageSize = normalizePageSize(query.pageSize)
  const filtered = catalog.rows.filter((row) => matches(row, query))
  const direction = query.direction === 'asc' ? 1 : -1
  const sorted = filtered.slice().sort((left, right) => {
    const primary = direction * compareKey(left, right, query.sort)
    if (primary !== 0) return primary
    return left.occurrence.occurrenceId.localeCompare(right.occurrence.occurrenceId)
  })
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize))
  const page = Math.min(pageCount, Math.max(1, Math.floor(query.page) || 1))
  const start = (page - 1) * pageSize
  return {
    rows: sorted.slice(start, start + pageSize),
    total: sorted.length,
    page,
    pageCount,
    pageSize,
  }
}

/**
 * Outcome of one participant. The stored battle outcome is the player's result.
 * A draw stays a draw for both cities. An enemy in a player win has lost.
 */
export function participantOutcome(
  role: 'player' | 'enemy',
  recorded: BattleRecord['outcome'],
): BattleRecord['outcome'] {
  if (role === 'player' || recorded === 'draw') return recorded
  return recorded === 'win' ? 'loss' : 'win'
}

export type RunPage = {
  runs: HumanRun[]
  total: number
  page: number
  pageCount: number
  pageSize: number
}

export function pageRuns(runs: readonly HumanRun[], page: number, pageSize = RUN_PAGE_SIZE): RunPage {
  const size = normalizePageSize(pageSize)
  const pageCount = Math.max(1, Math.ceil(runs.length / size))
  const current = Math.min(pageCount, Math.max(1, Math.floor(page) || 1))
  const start = (current - 1) * size
  return {
    runs: runs.slice(start, start + size),
    total: runs.length,
    page: current,
    pageCount,
    pageSize: size,
  }
}

export function pageForRun(runs: readonly HumanRun[], runId: string, pageSize = RUN_PAGE_SIZE): number {
  const size = normalizePageSize(pageSize)
  const index = runs.findIndex((run) => run.runId === runId)
  if (index < 0) return 1
  return Math.floor(index / size) + 1
}

/**
 * Filters that already include this snapshot stay as they are.
 * A filter that excludes it is cleared. Sort and page size stay.
 */
export function queryRevealing(query: BrowserQuery, row: BrowserRow): BrowserQuery {
  const next: BrowserQuery = { ...query }
  if (next.origin && row.occurrence.origin.type !== next.origin) next.origin = ''
  if (next.round !== null && row.content.round !== next.round) next.round = null
  if (next.wins !== null && row.content.wins !== next.wins) next.wins = null
  if (next.losses !== null && row.content.losses !== next.losses) next.losses = null
  if (next.runId && !row.occurrence.runId.toLowerCase().includes(next.runId.toLowerCase())) next.runId = ''
  if (next.rulesVersion && !row.content.rulesVersion.toLowerCase().includes(next.rulesVersion.toLowerCase())) {
    next.rulesVersion = ''
  }
  if (
    next.balanceFingerprint &&
    !row.content.balanceFingerprint.toLowerCase().includes(next.balanceFingerprint.toLowerCase())
  ) {
    next.balanceFingerprint = ''
  }
  if (next.outcome && !row.battles.some((battle) => battle.participantOutcome === next.outcome)) next.outcome = ''
  if (next.recording && row.recording !== next.recording) next.recording = ''
  if (next.search && !row.search.includes(next.search.toLowerCase())) next.search = ''
  return next
}

export type RevealResult = {
  query: BrowserQuery
  page: number
  /** The snapshot is already on the current page, so the query is unchanged. */
  preserved: boolean
}

export function revealOccurrence(catalog: Catalog, query: BrowserQuery, occurrenceId: string): RevealResult | null {
  const row = catalog.byOccurrence.get(occurrenceId)
  if (!row) return null
  const current = browse(catalog, query)
  if (current.rows.some((entry) => entry.occurrence.occurrenceId === occurrenceId)) {
    return { query, page: current.page, preserved: true }
  }
  const relaxed = queryRevealing(query, row)
  const page = pageForOccurrence(catalog, relaxed, occurrenceId)
  return { query: { ...relaxed, page }, page, preserved: false }
}

export function pageForOccurrence(catalog: Catalog, query: BrowserQuery, occurrenceId: string): number {
  const pageSize = normalizePageSize(query.pageSize)
  const filtered = catalog.rows.filter((row) => matches(row, query))
  const direction = query.direction === 'asc' ? 1 : -1
  const sorted = filtered.slice().sort((left, right) => {
    const primary = direction * compareKey(left, right, query.sort)
    if (primary !== 0) return primary
    return left.occurrence.occurrenceId.localeCompare(right.occurrence.occurrenceId)
  })
  const index = sorted.findIndex((row) => row.occurrence.occurrenceId === occurrenceId)
  if (index < 0) return 1
  return Math.floor(index / pageSize) + 1
}

export type Metric = {
  id: string
  label: string
  text: string
  available: boolean
}

export function battleMetrics(battle: BattleRecord): Metric[] {
  return [
    ...(battle.battlefield ? [
      ready('battlefield', 'Battlefield', `${battle.battlefield.width} × ${battle.battlefield.height}`),
      ready('battlefield-digest', 'Battlefield digest', battle.battlefield.digest),
    ] : []),
    ready('outcome', 'Recorded outcome (player)', battle.outcome),
    ready('enemy-outcome', 'Enemy outcome', participantOutcome('enemy', battle.outcome)),
    ready('end-reason', 'End reason', battle.endReason),
    ready('duration', 'Duration', `${formatNumber(battle.duration)} s`),
    battle.seed === null ? missing('seed', 'Simulation seed') : ready('seed', 'Simulation seed', battle.seed),
    ready('player-spawned', 'Player spawn count', String(battle.playerSpawned)),
    ready('enemy-spawned', 'Enemy spawn count', String(battle.enemySpawned)),
    ready('player-destroyed', 'Player buildings destroyed', listOrNone(battle.playerDestroyedIds)),
    ready('enemy-destroyed', 'Enemy buildings destroyed', listOrNone(battle.enemyDestroyedIds)),
    timeMetric('player-keep', 'Player keep destroyed', battle.playerKeepDestroyedAt),
    timeMetric('enemy-keep', 'Enemy keep destroyed', battle.enemyKeepDestroyedAt),
    ready('loot', 'Loot', String(battle.loot)),
    ready('player-end-gold', 'Player end gold', String(battle.playerEndGold)),
    missing('enemy-end-gold', 'Enemy end gold'),
    missing('building-destruction-time', 'Per-building destruction time'),
    ready('rules', 'Rules version', battle.rulesVersion),
    ready('balance', 'Balance fingerprint', battle.balanceFingerprint),
  ]
}

export type BattleSide = {
  occurrence: SnapshotOccurrence
  inspection: CityInspection
}

export type BattleView = {
  battle: BattleRecord
  metrics: Metric[]
  player: BattleSide | null
  enemy: BattleSide | null
}

export function inspectBattle(catalog: Catalog, battleId: string): BattleView | null {
  const battle = catalog.battles.get(battleId)
  if (!battle) return null
  return {
    battle,
    metrics: battleMetrics(battle),
    player: side(catalog, battle.playerOccurrenceId),
    enemy: side(catalog, battle.enemyOccurrenceId),
  }
}

export function documentFor(catalog: Catalog, fingerprint: string): {
  state: 'ready' | 'unreadable' | 'missing'
  definitions: HistoricalDefinitions | null
} {
  if (!catalog.definitions.has(fingerprint)) return { state: 'missing', definitions: null }
  const definitions = catalog.definitions.get(fingerprint) ?? null
  if (!definitions) return { state: 'unreadable', definitions: null }
  return { state: 'ready', definitions }
}

export type BrowserFields = {
  search: string
  origin: string
  round: string
  wins: string
  losses: string
  runId: string
  rulesVersion: string
  balanceFingerprint: string
  outcome: string
  recording: string
  sort: string
  direction: string
  pageSize: string
}

export function browserQueryFromFields(fields: BrowserFields, page: number): BrowserQuery {
  return {
    search: fields.search.trim(),
    origin: oneOf(fields.origin, ['', 'human', 'ai', 'scripted'] as const, ''),
    round: optionalInt(fields.round),
    wins: optionalInt(fields.wins),
    losses: optionalInt(fields.losses),
    runId: fields.runId.trim(),
    rulesVersion: fields.rulesVersion.trim(),
    balanceFingerprint: fields.balanceFingerprint.trim(),
    outcome: oneOf(fields.outcome, ['', 'win', 'loss', 'draw'] as const, ''),
    recording: oneOf(fields.recording, ['', 'complete', 'incomplete'] as const, ''),
    sort: oneOf(
      fields.sort,
      ['capturedAt', 'round', 'wins', 'losses', 'gold', 'buildings', 'origin'] as const,
      'capturedAt',
    ),
    direction: oneOf(fields.direction, ['asc', 'desc'] as const, 'desc'),
    page,
    pageSize: normalizePageSize(Number(fields.pageSize)),
  }
}

function summarize(file: SnapshotLibraryFile, rows: readonly BrowserRow[]): Overview {
  const runs = new Set<string>()
  let human = 0
  let scripted = 0
  let ai = 0
  let unbattled = 0
  for (const row of rows) {
    const origin = row.occurrence.origin.type
    if (origin === 'human') {
      human += 1
      runs.add(row.occurrence.runId)
    } else if (origin === 'ai') {
      ai += 1
      runs.add(row.occurrence.runId)
    } else {
      scripted += 1
    }
    if (row.recording === 'incomplete') unbattled += 1
  }
  return {
    contents: file.contents.length,
    occurrences: file.occurrences.length,
    battles: file.battles.length,
    runs: runs.size,
    human,
    scripted,
    ai,
    balances: file.balances.length,
    archived: file.archive.length,
    unbattled,
  }
}

function humanRuns(rows: readonly BrowserRow[]): HumanRun[] {
  const grouped = new Map<string, BrowserRow[]>()
  for (const row of rows) {
    if (row.occurrence.origin.type !== 'human') continue
    const list = grouped.get(row.occurrence.runId) ?? []
    list.push(row)
    grouped.set(row.occurrence.runId, list)
  }
  const runs: HumanRun[] = []
  for (const [runId, members] of grouped) {
    const ordered = members.slice().sort((left, right) => {
      const time = left.occurrence.capturedAt.localeCompare(right.occurrence.capturedAt)
      if (time !== 0) return time
      return left.occurrence.occurrenceId.localeCompare(right.occurrence.occurrenceId)
    })
    let previous: CompositionCount[] | null = null
    const steps: RunStep[] = ordered.map((row) => {
      const composition = countKinds(row.content)
      const changes = previous ? diffComposition(previous, composition) : []
      previous = composition
      return {
        occurrenceId: row.occurrence.occurrenceId,
        capturedAt: row.occurrence.capturedAt,
        round: row.content.round,
        wins: row.content.wins,
        losses: row.content.losses,
        gold: row.content.gold,
        composition,
        changes,
        battles: row.battles,
      }
    })
    runs.push({ runId, steps })
  }
  runs.sort((left, right) => {
    const leftTime = left.steps[left.steps.length - 1]?.capturedAt ?? ''
    const rightTime = right.steps[right.steps.length - 1]?.capturedAt ?? ''
    const time = rightTime.localeCompare(leftTime)
    if (time !== 0) return time
    return left.runId.localeCompare(right.runId)
  })
  return runs
}

function countKinds(content: CitySnapshotContent): CompositionCount[] {
  const counts = new Map<string, number>()
  for (const building of content.buildings) {
    counts.set(building.kind, (counts.get(building.kind) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([kind, count]) => ({ kind, count }))
}

function diffComposition(before: readonly CompositionCount[], after: readonly CompositionCount[]): CompositionChange[] {
  const previous = new Map(before.map((entry) => [entry.kind, entry.count]))
  const next = new Map(after.map((entry) => [entry.kind, entry.count]))
  const kinds = new Set([...previous.keys(), ...next.keys()])
  const changes: CompositionChange[] = []
  for (const kind of [...kinds].sort()) {
    const from = previous.get(kind) ?? 0
    const to = next.get(kind) ?? 0
    if (from !== to) changes.push({ kind, before: from, after: to })
  }
  return changes
}

function indexBattles(battles: readonly BattleRecord[]): Map<string, BattleLink[]> {
  const index = new Map<string, BattleLink[]>()
  const add = (occurrenceId: string, link: BattleLink) => {
    const list = index.get(occurrenceId) ?? []
    list.push(link)
    index.set(occurrenceId, list)
  }
  for (const battle of battles) {
    add(battle.playerOccurrenceId, {
      battleId: battle.battleId,
      outcome: battle.outcome,
      participantOutcome: participantOutcome('player', battle.outcome),
      endReason: battle.endReason,
      role: 'player',
      otherOccurrenceId: battle.enemyOccurrenceId,
    })
    add(battle.enemyOccurrenceId, {
      battleId: battle.battleId,
      outcome: battle.outcome,
      participantOutcome: participantOutcome('enemy', battle.outcome),
      endReason: battle.endReason,
      role: 'enemy',
      otherOccurrenceId: battle.playerOccurrenceId,
    })
  }
  for (const links of index.values()) {
    links.sort((left, right) => left.battleId.localeCompare(right.battleId))
  }
  return index
}

function side(catalog: Catalog, occurrenceId: string): BattleSide | null {
  const row = catalog.byOccurrence.get(occurrenceId)
  if (!row) return null
  const document = documentFor(catalog, row.content.balanceFingerprint)
  return {
    occurrence: row.occurrence,
    inspection: inspectCity(row.content, document.definitions, document.state),
  }
}

function matches(row: BrowserRow, query: BrowserQuery): boolean {
  const occurrence = row.occurrence
  const content = row.content
  if (query.origin && occurrence.origin.type !== query.origin) return false
  if (query.round !== null && content.round !== query.round) return false
  if (query.wins !== null && content.wins !== query.wins) return false
  if (query.losses !== null && content.losses !== query.losses) return false
  if (query.runId && !occurrence.runId.toLowerCase().includes(query.runId.toLowerCase())) return false
  if (query.rulesVersion && !content.rulesVersion.toLowerCase().includes(query.rulesVersion.toLowerCase())) return false
  if (
    query.balanceFingerprint &&
    !content.balanceFingerprint.toLowerCase().includes(query.balanceFingerprint.toLowerCase())
  ) {
    return false
  }
  if (query.outcome && !row.battles.some((battle) => battle.participantOutcome === query.outcome)) return false
  if (query.recording && row.recording !== query.recording) return false
  if (query.search && !row.search.includes(query.search.toLowerCase())) return false
  return true
}

function compareKey(left: BrowserRow, right: BrowserRow, sort: SortKey): number {
  switch (sort) {
    case 'capturedAt':
      return left.occurrence.capturedAt.localeCompare(right.occurrence.capturedAt)
    case 'round':
      return left.content.round - right.content.round
    case 'wins':
      return left.content.wins - right.content.wins
    case 'losses':
      return left.content.losses - right.content.losses
    case 'gold':
      return left.content.gold - right.content.gold
    case 'buildings':
      return left.buildingCount - right.buildingCount
    case 'origin':
      return left.originLabel.localeCompare(right.originLabel)
  }
}

function originText(occurrence: SnapshotOccurrence): string {
  const origin = occurrence.origin
  if (origin.type === 'human') return 'human'
  const agent = origin.agent ? ` · ${origin.agent}` : ''
  const profile = origin.profile ? ` · ${origin.profile}` : ''
  return `${origin.type}${agent}${profile}`
}

function searchText(
  occurrence: SnapshotOccurrence,
  content: CitySnapshotContent,
  originLabel: string,
  battles: readonly BattleLink[],
): string {
  const origin = occurrence.origin
  const agent = origin.type === 'human' ? '' : (origin.agent ?? '')
  const profile = origin.type === 'human' ? '' : (origin.profile ?? '')
  return [
    occurrence.occurrenceId,
    occurrence.contentId,
    occurrence.runId,
    occurrence.capturedAt,
    originLabel,
    agent,
    profile,
    content.rulesVersion,
    content.balanceFingerprint,
    ...battles.map((battle) => `${battle.participantOutcome} ${battle.endReason} ${battle.role}`),
  ]
    .join(' ')
    .toLowerCase()
}

function normalizePageSize(value: number): number {
  if (!Number.isInteger(value) || value < 1) return 50
  return Math.min(value, 100)
}

function optionalInt(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  return Number(trimmed)
}

function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  for (const option of allowed) {
    if (option === value) return option
  }
  return fallback
}

function ready(id: string, label: string, text: string): Metric {
  return { id, label, text, available: true }
}

function missing(id: string, label: string): Metric {
  return { id, label, text: 'unavailable', available: false }
}

function timeMetric(id: string, label: string, value: number | null): Metric {
  if (value === null) return missing(id, label)
  return ready(id, label, `${formatNumber(value)} s`)
}

function listOrNone(ids: readonly string[]): string {
  if (ids.length === 0) return 'none'
  return ids.join(', ')
}

function formatNumber(value: number): string {
  return String(value)
}
