import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { proceduralDevelopmentConfig } from '../config'
import { createMemoryDatabase, openMemoryLibrary, parseLibraryJson, serializeLibraryFile } from '../persistence/index'
import type { PersistFault } from '../persistence/types'
import { executeCommand } from '../sim/commands'
import { createRun } from '../sim/run'
import {
  canonicalEqual,
  captureCityContent,
  contentFingerprint,
  createOccurrence,
  fingerprintBalance,
  legacyGridOf,
  parseCityContent,
  readAvailableTerritory,
  RULES_VERSION,
} from '../snapshot/index'
import { ownedTiles, tileCount } from '../territory'
import { legacySquareTerritory } from '../territory/legacy'
import type { Clock } from './clock'
import { createCommitController } from './commit'
import { BattleRecorder } from './recorder'
import { scriptedRivalForWins } from './scriptedRival'

function clock(): Clock {
  let next = 0
  return { newId: () => `id-${++next}`, now: () => '2026-12-09T05:00:00.000Z' }
}

const STORED_AT = '2026-12-09T06:00:00.000Z'

function proceduralRun() {
  return createRun({ config: proceduralDevelopmentConfig({ startGold: 400 }), seed: 'mulberry32-1:3', runKey: 'procedural-test' })
}

describe('recording a city without a battle', () => {
  it('stores a schema 2 city and the config it was played under', async () => {
    const run = proceduralRun()
    const library = openMemoryLibrary(createMemoryDatabase())
    const recorder = new BattleRecorder(library, clock(), { appVersion: '0.0.1', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
    const result = await recorder.recordCity({
      capture: null,
      player: { city: run.city, round: 1, wins: 0, losses: 0, origin: { type: 'human' }, runId: run.runKey },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const stored = await library.getContent(result.capture.occurrence.contentId)
    expect(stored?.schemaVersion).toBe(2)
    const document = await library.getBalance(result.capture.balanceFingerprint)
    expect((document?.config as { territory?: { mode: string } }).territory?.mode).toBe('procedural')
    expect(result.capture.balanceFingerprint).not.toBe(fingerprintBalance(balance))
    expect(await library.queryBattles()).toEqual([])
    expect(canonicalEqual(readAvailableTerritory(stored!, null).territory, run.city.territory)).toBe(true)
  })

  it('keeps its ids, time, content and config across a failed write and a retry', async () => {
    const run = proceduralRun()
    const database = createMemoryDatabase()
    const fault: PersistFault = { failNext: true }
    const library = openMemoryLibrary(database, { persistFault: fault })
    const ids = clock()
    const recorder = new BattleRecorder(library, ids, { appVersion: '0.0.1', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
    const player = { city: run.city, round: 1, wins: 0, losses: 0, origin: { type: 'human' } as const, runId: run.runKey }
    const failed = await recorder.recordCity({ capture: null, player })
    expect(failed.ok).toBe(false)
    expect(failed.capture).not.toBeNull()
    expect(database.occurrences.size).toBe(0)
    const retried = await recorder.recordCity({ capture: failed.capture, player: { ...player, city: { ...run.city, gold: 1 } } })
    expect(retried.ok).toBe(true)
    if (!retried.ok) return
    expect(retried.capture.occurrence).toEqual(failed.capture!.occurrence)
    expect(retried.capture.content).toBe(failed.capture!.content)
    expect(database.occurrences.size).toBe(1)
    expect(database.balances.size).toBe(1)
    expect(database.battles.size).toBe(0)
    const again = await recorder.recordCity({ capture: retried.capture, player })
    expect(again.ok).toBe(true)
    expect(database.occurrences.size).toBe(1)
    expect(ids.newId()).toBe('id-2')
  })

  it('records no battle and no city when a procedural run is asked to fight', async () => {
    const run = proceduralRun()
    const committed = executeCommand(run, { type: 'commitCity' })
    if (!committed.ok) throw new Error(committed.message)
    const database = createMemoryDatabase()
    const library = openMemoryLibrary(database)
    const recorder = new BattleRecorder(library, clock(), { appVersion: '0.0.1', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
    const result = await createCommitController().commit(async () => recorder, {
      run: committed.run,
      runId: 'r',
      origin: { type: 'human' },
      selectOpponent: (encounter) => scriptedRivalForWins(encounter),
      resolve: () => {
        throw new Error('no battle may be resolved')
      },
    })
    expect(result.status).toBe('refused')
    if (result.status === 'refused') expect(result.code).toBe('unsupported-mode')
    expect(database.contents.size + database.occurrences.size + database.battles.size + database.balances.size).toBe(0)
  })
})

describe('historical records beside new ones', () => {
  const gridTwenty = { ...structuredClone(balance), grid: 20 }
  const historicalBody = (config: unknown) => ({
    schemaVersion: 1,
    rulesVersion: 'prototype-0.2',
    balanceFingerprint: fingerprintBalance(config),
    round: 3,
    wins: 1,
    losses: 1,
    gold: 55,
    nextId: 4,
    buildings: [
      { id: 'keep-1', kind: 'keep', x: 6, y: 6, w: 2, h: 2, rot: 0, facing: 0, cells: [{ x: 6, y: 6 }, { x: 7, y: 6 }, { x: 6, y: 7 }, { x: 7, y: 7 }], scarred: false, locked: true },
    ],
  })

  async function seeded() {
    const library = openMemoryLibrary(createMemoryDatabase())
    const old = parseCityContent(historicalBody(gridTwenty))
    const oldId = contentFingerprint(old)
    await library.commitSnapshot(
      old,
      createOccurrence({ occurrenceId: 'old-1', contentId: oldId, runId: 'old-run', capturedAt: '2026-01-01T00:00:00.000Z', origin: { type: 'human' }, appVersion: '0.0.0' }),
      gridTwenty,
    )
    const run = proceduralRun()
    const fresh = captureCityContent({
      city: run.city,
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: fingerprintBalance(run.rules.config),
    })
    await library.commitSnapshot(
      fresh,
      createOccurrence({ occurrenceId: 'new-1', contentId: contentFingerprint(fresh), runId: 'new-run', capturedAt: '2026-12-09T00:00:00.000Z', origin: { type: 'human' }, appVersion: '0.0.1' }),
      run.rules.config,
    )
    return { library, oldId, freshId: contentFingerprint(fresh), run }
  }

  it('exports and imports schema 1 and schema 2 together, byte for byte, and dedupes', async () => {
    const { library, oldId, freshId } = await seeded()
    const file = await library.exportLibrary({ appVersion: '0.0.1', exportedAt: STORED_AT })
    expect(file.contents.map((entry) => entry.content.schemaVersion).sort()).toEqual([1, 2])
    const text = serializeLibraryFile(file)
    const copy = openMemoryLibrary(createMemoryDatabase())
    const first = await copy.importLibrary(parseLibraryJson(text), { storedAt: STORED_AT })
    expect(first.contentsInserted).toBe(2)
    expect(first.archived).toBe(0)
    const second = await copy.importLibrary(parseLibraryJson(text), { storedAt: STORED_AT })
    expect(second.contentsInserted).toBe(0)
    expect(second.contentsReused).toBe(2)
    expect(second.occurrencesInserted).toBe(0)
    expect(serializeLibraryFile(await copy.exportLibrary({ appVersion: '0.0.1', exportedAt: STORED_AT }))).toBe(text)
    expect((await copy.getContent(oldId))?.schemaVersion).toBe(1)
    expect((await copy.getContent(freshId))?.schemaVersion).toBe(2)
    expect(await copy.query({ schemaVersion: 1 })).toHaveLength(1)
    expect(await copy.query({ schemaVersion: 2 })).toHaveLength(1)
  })

  it('does not rewrite a historical record when it is imported', async () => {
    const { library, oldId } = await seeded()
    const before = await library.getContent(oldId)
    const copy = openMemoryLibrary(createMemoryDatabase())
    await copy.importLibrary(parseLibraryJson(serializeLibraryFile(await library.exportLibrary({ appVersion: '0.0.1', exportedAt: STORED_AT }))), { storedAt: STORED_AT })
    const after = await copy.getContent(oldId)
    expect(after).toEqual(before)
    expect(contentFingerprint(after!)).toBe(oldId)
  })

  it('reads a historical city on the grid of its own stored config, not 30', async () => {
    const { library, oldId } = await seeded()
    const content = (await library.getContent(oldId))!
    const document = await library.getBalance(content.balanceFingerprint)
    const read = readAvailableTerritory(content, legacyGridOf(document?.config))
    expect(read.source).toBe('legacy-config')
    expect(tileCount(read.territory)).toBe(400)
    expect(ownedTiles(read.territory).at(-1)).toMatchObject({ x: 19, y: 19 })
    expect(canonicalEqual(read.territory, legacySquareTerritory(20))).toBe(true)
  })

  it('marks the land approximate when the stored config is missing', async () => {
    const { library, oldId } = await seeded()
    const content = (await library.getContent(oldId))!
    const read = readAvailableTerritory(content, legacyGridOf(await library.getBalance('0'.repeat(64)).then((document) => document?.config)))
    expect(read.approximate).toBe(true)
    expect(read.source).toBe('legacy-estimate')
  })
})
