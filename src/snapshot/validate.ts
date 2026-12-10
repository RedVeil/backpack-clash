import { fullMapIssue, type FullMap } from '../territory/fullMap'
import { BATTLEFIELD_LIMITS } from '../battlefield/assembly'
import type { City, FightEnd, FightOutcome, FightResult } from '../sim/types'
import { MAX_COORDINATE, MAX_TERRITORY_DIMENSION } from '../territory/types'
import type { Territory } from '../territory/types'
import { isPlainObject } from './canonical'
import { SnapshotValidationError } from './errors'
import type {
  BattleRecord,
  BuildingSnapshot,
  CitySnapshotContent,
  FullMapSnapshot,
  ParcelSnapshot,
  SnapshotCell,
  SnapshotOccurrence,
  SnapshotOrigin,
  TerritorySnapshot,
} from './types'
import { encodeRuns, terrainOfLetter } from './runs'
import { FULL_MAP_SNAPSHOT_SCHEMA_VERSION, isReadableSnapshotSchema, LEGACY_SNAPSHOT_SCHEMA_VERSION, SNAPSHOT_SCHEMA_VERSION } from './version'

const SHA256_HEX = /^[0-9a-f]{64}$/
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+:@-]{0,63}$/
const RECORD_ID = /^[\x21-\x7E]{1,128}$/
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/
const KIND = /^[A-Za-z][A-Za-z0-9]{0,63}$/

const OUTCOMES = { win: true, loss: true, draw: true } satisfies Record<FightOutcome, true>
const END_REASONS = { keeps: true, 'armies-gone': true, timeout: true } satisfies Record<FightEnd, true>

const CONTENT_KEYS = [
  'balanceFingerprint',
  'buildings',
  'gold',
  'losses',
  'nextId',
  'round',
  'rulesVersion',
  'schemaVersion',
  'wins',
] as const

const CONTENT_KEYS_V2 = [...CONTENT_KEYS, 'territory'].sort()
const TERRITORY_KEYS = ['parcels', 'startingTileCount'] as const
const PARCEL_KEYS = ['id', 'rot', 'runs', 'status', 'x', 'y'] as const
const RUN_KEYS = ['terrain', 'x', 'y'] as const
const MAX_TERRITORY_TILES = MAX_TERRITORY_DIMENSION * MAX_TERRITORY_DIMENSION

const BUILDING_KEYS = [
  'cells',
  'facing',
  'h',
  'id',
  'kind',
  'locked',
  'rot',
  'scarred',
  'w',
  'x',
  'y',
] as const

const OCCURRENCE_KEYS = ['appVersion', 'capturedAt', 'contentId', 'occurrenceId', 'origin', 'runId'] as const

const BATTLE_KEYS = [
  'balanceFingerprint',
  'battleId',
  'duration',
  'endReason',
  'enemyDestroyedIds',
  'enemyKeepDestroyedAt',
  'enemyOccurrenceId',
  'enemySpawned',
  'loot',
  'outcome',
  'playerDestroyedIds',
  'playerEndGold',
  'playerKeepDestroyedAt',
  'playerOccurrenceId',
  'playerSpawned',
  'rulesVersion',
  'seed',
] as const

/**
 * Read a city body of schema 1 (historical, no territory) or schema 2. Only the
 * structure is checked: ids, integers, terrain names and duplicates. Whether the
 * parcels form a legal territory is `validateSnapshotTerritory`, which costs a
 * flood fill and is left to readers that simulate or draw.
 */
export function parseCityContent(value: unknown): CitySnapshotContent {
  const record = plain(value, 'content')
  const version = record.schemaVersion
  if (!isReadableSnapshotSchema(version)) {
    throw new SnapshotValidationError(
      `content.schemaVersion must be 1, 2 or 3. Other versions are archived, not read as current cities.`,
    )
  }
  assertExactKeys(record, version === LEGACY_SNAPSHOT_SCHEMA_VERSION ? CONTENT_KEYS : CONTENT_KEYS_V2, 'content')
  const buildings = parseBuildings(record.buildings)
  const body = {
    rulesVersion: requireRulesVersion(record.rulesVersion, 'content.rulesVersion'),
    balanceFingerprint: requireSha256(record.balanceFingerprint, 'content.balanceFingerprint'),
    round: requireInteger(record.round, 'content.round', 1),
    wins: requireInteger(record.wins, 'content.wins', 0),
    losses: requireInteger(record.losses, 'content.losses', 0),
    gold: requireFinite(record.gold, 'content.gold'),
    nextId: requireInteger(record.nextId, 'content.nextId', 0),
    buildings,
  }
  if (version === FULL_MAP_SNAPSHOT_SCHEMA_VERSION) {
    return freezeDeep({ schemaVersion: version, ...body, territory: parseFullMapTerritory(record.territory) })
  }
  const content: CitySnapshotContent =
    version === SNAPSHOT_SCHEMA_VERSION
      ? { schemaVersion: SNAPSHOT_SCHEMA_VERSION, ...body, territory: parseTerritory(record.territory) }
      : { schemaVersion: LEGACY_SNAPSHOT_SCHEMA_VERSION, ...body }
  return freezeDeep(content)
}

export function parseOccurrence(value: unknown): SnapshotOccurrence {
  const record = plain(value, 'occurrence')
  assertExactKeys(record, OCCURRENCE_KEYS, 'occurrence')
  const occurrence: SnapshotOccurrence = {
    occurrenceId: requireRecordId(record.occurrenceId, 'occurrence.occurrenceId'),
    contentId: requireSha256(record.contentId, 'occurrence.contentId'),
    runId: requireRecordId(record.runId, 'occurrence.runId'),
    capturedAt: requireTimestamp(record.capturedAt, 'occurrence.capturedAt'),
    origin: parseOrigin(record.origin, 'occurrence.origin'),
    appVersion: requireToken(record.appVersion, 'occurrence.appVersion'),
  }
  return freezeDeep(occurrence)
}

export function parseBattleRecord(value: unknown): BattleRecord {
  const record = plain(value, 'battle')
  if ('frames' in record) {
    throw new SnapshotValidationError('battle.frames is not stored. Battle records keep the summary only.')
  }
  const hasBattlefield = Object.hasOwn(record, 'battlefield')
  assertExactKeys(record, hasBattlefield ? [...BATTLE_KEYS, 'battlefield'] : BATTLE_KEYS, 'battle')
  const playerOccurrenceId = requireRecordId(record.playerOccurrenceId, 'battle.playerOccurrenceId')
  const enemyOccurrenceId = requireRecordId(record.enemyOccurrenceId, 'battle.enemyOccurrenceId')
  if (playerOccurrenceId === enemyOccurrenceId) {
    throw new SnapshotValidationError('A battle needs two different snapshot occurrences.')
  }
  const battle: BattleRecord = {
    battleId: requireRecordId(record.battleId, 'battle.battleId'),
    playerOccurrenceId,
    enemyOccurrenceId,
    rulesVersion: requireRulesVersion(record.rulesVersion, 'battle.rulesVersion'),
    balanceFingerprint: requireSha256(record.balanceFingerprint, 'battle.balanceFingerprint'),
    seed: parseSeed(record.seed),
    ...(hasBattlefield ? { battlefield: parseBattlefield(record.battlefield) } : {}),
    outcome: requireOutcome(record.outcome),
    endReason: requireEndReason(record.endReason),
    duration: requireFiniteAtLeast(record.duration, 'battle.duration', 0),
    playerKeepDestroyedAt: parseOptionalTime(record.playerKeepDestroyedAt, 'battle.playerKeepDestroyedAt'),
    enemyKeepDestroyedAt: parseOptionalTime(record.enemyKeepDestroyedAt, 'battle.enemyKeepDestroyedAt'),
    playerSpawned: requireInteger(record.playerSpawned, 'battle.playerSpawned', 0),
    enemySpawned: requireInteger(record.enemySpawned, 'battle.enemySpawned', 0),
    playerDestroyedIds: parseIdList(record.playerDestroyedIds, 'battle.playerDestroyedIds'),
    enemyDestroyedIds: parseIdList(record.enemyDestroyedIds, 'battle.enemyDestroyedIds'),
    loot: requireFiniteAtLeast(record.loot, 'battle.loot', 0),
    playerEndGold: requireFinite(record.playerEndGold, 'battle.playerEndGold'),
  }
  if (battle.battlefield && battle.seed === null) {
    throw new SnapshotValidationError('A recorded battlefield needs a battle seed.')
  }
  return freezeDeep(battle)
}

function parseBattlefield(value: unknown): NonNullable<BattleRecord['battlefield']> {
  const path = 'battle.battlefield'
  const field = plain(value, path)
  assertExactKeys(field, ['width', 'height', 'separation', 'generator', 'neutralGenerator', 'neutralSeed', 'digest'], path)
  const width = requireInteger(field.width, `${path}.width`, 2)
  const height = requireInteger(field.height, `${path}.height`, 1)
  const separation = requireInteger(field.separation, `${path}.separation`, 0)
  if (width > BATTLEFIELD_LIMITS.maxWidth || height > BATTLEFIELD_LIMITS.maxHeight || separation > width - 2) {
    throw new SnapshotValidationError('Recorded battlefield dimensions exceed the supported envelope.')
  }
  const neutralSeed = parseSeed(field.neutralSeed)
  if (neutralSeed === null) throw new SnapshotValidationError('A recorded battlefield needs a neutral seed.')
  return {
    width, height, separation, neutralSeed,
    generator: requireRulesVersion(field.generator, `${path}.generator`),
    neutralGenerator: requireRulesVersion(field.neutralGenerator, `${path}.neutralGenerator`),
    digest: requireSha256(field.digest, `${path}.digest`),
  }
}

/** Capture a city as schema 2. Schema 1 is historical and is never written. */
export function captureCityContent(input: {
  city: City
  round: number
  wins: number
  losses: number
  rulesVersion: string
  balanceFingerprint: string
}): CitySnapshotContent {
  return parseCityContent({
    schemaVersion: input.city.territory.map ? FULL_MAP_SNAPSHOT_SCHEMA_VERSION : SNAPSHOT_SCHEMA_VERSION,
    rulesVersion: input.rulesVersion,
    balanceFingerprint: input.balanceFingerprint,
    round: input.round,
    wins: input.wins,
    losses: input.losses,
    gold: input.city.gold,
    nextId: input.city.nextId,
    territory: input.city.territory.map
      ? { startingTileCount: input.city.territory.startingTileCount, map: { ...input.city.territory.map } }
      : captureTerritory(input.city.territory),
    buildings: input.city.buildings.map((building) => ({
      id: building.id,
      kind: building.kind,
      x: building.x,
      y: building.y,
      w: building.w,
      h: building.h,
      rot: building.rot,
      facing: building.facing,
      cells: building.cells.map((cell) => ({ x: cell.x, y: cell.y })),
      scarred: building.scarred,
      locked: building.locked,
    })),
  })
}

export function createOccurrence(input: {
  occurrenceId: string
  contentId: string
  runId: string
  capturedAt: string
  origin: SnapshotOrigin
  appVersion: string
}): SnapshotOccurrence {
  return parseOccurrence(input)
}

/** Copies the fight summary. The returned record has no frame list. */
export function battleRecordFromFight(input: {
  battleId: string
  playerOccurrenceId: string
  enemyOccurrenceId: string
  rulesVersion: string
  balanceFingerprint: string
  seed: string | null
  battlefield?: BattleRecord['battlefield']
  fight: FightResult
}): BattleRecord {
  const fight = input.fight
  return parseBattleRecord({
    battleId: input.battleId,
    playerOccurrenceId: input.playerOccurrenceId,
    enemyOccurrenceId: input.enemyOccurrenceId,
    rulesVersion: input.rulesVersion,
    balanceFingerprint: input.balanceFingerprint,
    seed: input.seed,
    ...(input.battlefield ? { battlefield: input.battlefield } : {}),
    outcome: fight.outcome,
    endReason: fight.endReason,
    duration: fight.duration,
    playerKeepDestroyedAt: fight.playerKeepDestroyedAt,
    enemyKeepDestroyedAt: fight.enemyKeepDestroyedAt,
    playerSpawned: fight.playerSpawned,
    enemySpawned: fight.enemySpawned,
    playerDestroyedIds: [...fight.playerDestroyedIds],
    enemyDestroyedIds: [...fight.enemyDestroyedIds],
    loot: fight.loot,
    playerEndGold: fight.playerEndGold,
  })
}

function captureTerritory(territory: Territory): TerritorySnapshot {
  return {
    startingTileCount: territory.startingTileCount,
    parcels: territory.parcels.map((parcel) => ({
      id: parcel.id,
      x: parcel.x,
      y: parcel.y,
      rot: parcel.rot,
      status: parcel.status,
      runs: encodeParcel(parcel.id, parcel.tiles),
    })),
  }
}

function encodeParcel(id: string, tiles: Territory['parcels'][number]['tiles']) {
  try {
    return encodeRuns(tiles)
  } catch (error) {
    if (error instanceof RangeError) throw new SnapshotValidationError(`Parcel ${id}: ${error.message}`)
    throw error
  }
}

function parseFullMapTerritory(value: unknown): FullMapSnapshot {
  const record = plain(value, 'content.territory')
  assertExactKeys(record, ['map', 'startingTileCount'], 'content.territory')
  const map = plain(record.map, 'content.territory.map')
  assertExactKeys(map, ['version', 'seed', 'width', 'height', 'neutralWidth', 'terrain', 'ownership', 'acquired'], 'content.territory.map')
  const startingTileCount = requireInteger(record.startingTileCount, 'content.territory.startingTileCount', 1)
  const issue = fullMapIssue(map, startingTileCount)
  if (issue) throw new SnapshotValidationError(issue)
  return { startingTileCount, map: { ...map } as FullMap }
}

function parseTerritory(value: unknown): TerritorySnapshot {
  const record = plain(value, 'content.territory')
  assertExactKeys(record, TERRITORY_KEYS, 'content.territory')
  const listed = record.parcels
  if (!Array.isArray(listed) || listed.length === 0) {
    throw new SnapshotValidationError('content.territory.parcels must list at least one parcel.')
  }
  const seen = new Set<string>()
  let total = 0
  const parcels = listed.map((entry: unknown, index: number) => {
    const parcel = parseParcel(entry, index)
    if (seen.has(parcel.id)) {
      throw new SnapshotValidationError(`content.territory.parcels[${index}].id duplicates ${parcel.id}.`)
    }
    seen.add(parcel.id)
    total += parcel.runs.reduce((sum, run) => sum + run.terrain.length, 0)
    if (total > MAX_TERRITORY_TILES) {
      throw new SnapshotValidationError(`content.territory has more than ${MAX_TERRITORY_TILES} tiles.`)
    }
    return parcel
  })
  const startingTileCount = requireInteger(record.startingTileCount, 'content.territory.startingTileCount', 0)
  if (startingTileCount > total) {
    throw new SnapshotValidationError('content.territory.startingTileCount exceeds the number of stored tiles.')
  }
  return { startingTileCount, parcels }
}

function parseParcel(value: unknown, index: number): ParcelSnapshot {
  const path = `content.territory.parcels[${index}]`
  const record = plain(value, path)
  assertExactKeys(record, PARCEL_KEYS, path)
  if (record.status !== 'new' && record.status !== 'committed') {
    throw new SnapshotValidationError(`${path}.status must be new or committed.`)
  }
  const listed = record.runs
  if (!Array.isArray(listed) || listed.length === 0) {
    throw new SnapshotValidationError(`${path}.runs must list the parcel's tiles.`)
  }
  let previous: { y: number; end: number } | null = null
  const runs = listed.map((entry: unknown, runIndex: number) => {
    const runPath = `${path}.runs[${runIndex}]`
    const run = plain(entry, runPath)
    assertExactKeys(run, RUN_KEYS, runPath)
    const x = requireCoordinate(run.x, `${runPath}.x`)
    const y = requireCoordinate(run.y, `${runPath}.y`)
    const letters = run.terrain
    if (typeof letters !== 'string' || letters.length === 0 || letters.length > MAX_TERRITORY_DIMENSION * 4) {
      throw new SnapshotValidationError(`${runPath}.terrain must be a string of terrain letters.`)
    }
    for (const letter of letters) {
      if (terrainOfLetter(letter) === null) {
        throw new SnapshotValidationError(`${runPath}.terrain has an unknown terrain letter "${letter}".`)
      }
    }
    const end = x + letters.length
    if (previous && (y < previous.y || (y === previous.y && x <= previous.end))) {
      throw new SnapshotValidationError(`${runPath} is out of order, overlaps, or touches the previous run.`)
    }
    previous = { y, end }
    return { x, y, terrain: letters }
  })
  return {
    id: requireRecordId(record.id, `${path}.id`),
    x: requireCoordinate(record.x, `${path}.x`),
    y: requireCoordinate(record.y, `${path}.y`),
    rot: requireQuadrant(record.rot, `${path}.rot`),
    status: record.status,
    runs,
  }
}

function requireCoordinate(value: unknown, path: string): number {
  const number = requireInteger(value, path)
  if (Math.abs(number) > MAX_COORDINATE) throw new SnapshotValidationError(`${path} is out of range.`)
  return number
}

function parseBuildings(value: unknown): BuildingSnapshot[] {
  if (!Array.isArray(value)) throw new SnapshotValidationError('content.buildings must be an array.')
  const seen = new Set<string>()
  const buildings = value.map((entry, index) => {
    const building = parseBuilding(entry, index)
    if (seen.has(building.id)) {
      throw new SnapshotValidationError(`content.buildings[${index}].id duplicates ${building.id}.`)
    }
    seen.add(building.id)
    return building
  })
  return buildings
}

/**
 * Whether a captured building's box is the bounding box of its cells, with no repeated cell.
 * Simulation captures always agree. The parser does not reject a disagreement: stored cells
 * stay the occupied tiles, and a record whose box is stale can still be drawn and imported.
 */
export function buildingFootprintIssue(building: {
  x: number
  y: number
  w: number
  h: number
  cells: readonly { x: number; y: number }[]
}): string | null {
  if (building.cells.length === 0) return 'A building records no occupied cells.'
  const seen = new Set<string>()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const cell of building.cells) {
    const key = `${cell.x},${cell.y}`
    if (seen.has(key)) return `Cell ${key} is repeated.`
    seen.add(key)
    if (cell.x < minX) minX = cell.x
    if (cell.y < minY) minY = cell.y
    if (cell.x > maxX) maxX = cell.x
    if (cell.y > maxY) maxY = cell.y
  }
  if (minX !== building.x || minY !== building.y || maxX - minX + 1 !== building.w || maxY - minY + 1 !== building.h) {
    return `Recorded box ${building.x},${building.y} ${building.w}×${building.h} is not the bounding box of the occupied cells.`
  }
  return null
}

function parseBuilding(value: unknown, index: number): BuildingSnapshot {
  const path = `content.buildings[${index}]`
  const record = plain(value, path)
  assertExactKeys(record, BUILDING_KEYS, path)
  return {
    id: requireRecordId(record.id, `${path}.id`),
    kind: requireKind(record.kind, `${path}.kind`),
    x: requireInteger(record.x, `${path}.x`),
    y: requireInteger(record.y, `${path}.y`),
    w: requireInteger(record.w, `${path}.w`, 1),
    h: requireInteger(record.h, `${path}.h`, 1),
    rot: requireQuadrant(record.rot, `${path}.rot`),
    facing: requireQuadrant(record.facing, `${path}.facing`),
    cells: parseCells(record.cells, `${path}.cells`),
    scarred: requireBoolean(record.scarred, `${path}.scarred`),
    locked: requireBoolean(record.locked, `${path}.locked`),
  }
}

function parseCells(value: unknown, path: string): SnapshotCell[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new SnapshotValidationError(`${path} must list the occupied tiles.`)
  }
  return value.map((entry, index) => {
    const cellPath = `${path}[${index}]`
    const record = plain(entry, cellPath)
    assertExactKeys(record, ['x', 'y'], cellPath)
    return {
      x: requireInteger(record.x, `${cellPath}.x`),
      y: requireInteger(record.y, `${cellPath}.y`),
    }
  })
}

function parseOrigin(value: unknown, path: string): SnapshotOrigin {
  const record = plain(value, path)
  if (record.type === 'human') {
    assertExactKeys(record, ['type'], path)
    return { type: 'human' }
  }
  if (record.type === 'ai' || record.type === 'scripted') {
    assertAllowedKeys(record, ['type', 'agent', 'profile'], path)
    const origin: { type: 'ai' | 'scripted'; agent?: string; profile?: string } = { type: record.type }
    if ('agent' in record) origin.agent = requireToken(record.agent, `${path}.agent`)
    if ('profile' in record) origin.profile = requireToken(record.profile, `${path}.profile`)
    return origin
  }
  throw new SnapshotValidationError(`${path}.type must be human, ai, or scripted.`)
}

function parseSeed(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !RECORD_ID.test(value)) {
    throw new SnapshotValidationError('battle.seed must be null or a non-empty seed string.')
  }
  return value
}

function parseOptionalTime(value: unknown, path: string): number | null {
  if (value === null) return null
  return requireFiniteAtLeast(value, path, 0)
}

function parseIdList(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) throw new SnapshotValidationError(`${path} must be an array.`)
  return value.map((entry, index) => requireRecordId(entry, `${path}[${index}]`))
}

function requireOutcome(value: unknown): FightOutcome {
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(OUTCOMES, value)) {
    return value as FightOutcome
  }
  throw new SnapshotValidationError('battle.outcome must be win, loss, or draw.')
}

function requireEndReason(value: unknown): FightEnd {
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(END_REASONS, value)) {
    return value as FightEnd
  }
  throw new SnapshotValidationError('battle.endReason must be keeps, armies-gone, or timeout.')
}

function requireRulesVersion(value: unknown, path: string): string {
  return requireToken(value, path)
}

function requireToken(value: unknown, path: string): string {
  if (typeof value !== 'string' || !TOKEN.test(value)) {
    throw new SnapshotValidationError(`${path} must be a short token.`)
  }
  return value
}

function requireKind(value: unknown, path: string): string {
  if (typeof value !== 'string' || !KIND.test(value)) {
    throw new SnapshotValidationError(`${path} must be a building type name.`)
  }
  return value
}

function requireRecordId(value: unknown, path: string): string {
  if (typeof value !== 'string' || !RECORD_ID.test(value)) {
    throw new SnapshotValidationError(`${path} must be a non-empty id.`)
  }
  return value
}

function requireSha256(value: unknown, path: string): string {
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
    throw new SnapshotValidationError(`${path} must be a lowercase SHA-256 hex string.`)
  }
  return value
}

export function requireTimestamp(value: unknown, path: string): string {
  if (typeof value !== 'string' || !UTC_TIMESTAMP.test(value) || Number.isNaN(Date.parse(value))) {
    throw new SnapshotValidationError(`${path} must be a UTC timestamp such as 2026-12-07T15:04:05Z.`)
  }
  return value
}

function requireBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new SnapshotValidationError(`${path} must be a boolean.`)
  return value
}

function requireFinite(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SnapshotValidationError(`${path} must be a finite number.`)
  }
  return value === 0 ? 0 : value
}

function requireFiniteAtLeast(value: unknown, path: string, minimum: number): number {
  const number = requireFinite(value, path)
  if (number < minimum) throw new SnapshotValidationError(`${path} must be at least ${minimum}.`)
  return number
}

function requireInteger(value: unknown, path: string, minimum?: number): number {
  const number = requireFinite(value, path)
  if (!Number.isInteger(number)) throw new SnapshotValidationError(`${path} must be an integer.`)
  if (minimum !== undefined && number < minimum) {
    throw new SnapshotValidationError(`${path} must be at least ${minimum}.`)
  }
  return number
}

function requireQuadrant(value: unknown, path: string): 0 | 1 | 2 | 3 {
  const number = requireInteger(value, path, 0)
  if (number > 3) throw new SnapshotValidationError(`${path} must be 0, 1, 2, or 3.`)
  return number as 0 | 1 | 2 | 3
}

function plain(value: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(value)) throw new SnapshotValidationError(`${path} must be an object.`)
  return value
}

function assertExactKeys(value: Record<string, unknown>, keys: readonly string[], path: string): void {
  assertAllowedKeys(value, keys, path)
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      throw new SnapshotValidationError(`${path}.${key} is required.`)
    }
  }
}

function assertAllowedKeys(value: Record<string, unknown>, keys: readonly string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      throw new SnapshotValidationError(`${path}.${key} is not part of this record.`)
    }
  }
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
