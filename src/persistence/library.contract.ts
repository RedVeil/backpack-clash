import { describe, expect, it } from 'vitest'
import type { FightResult, PlacedBuilding } from '../sim/types'
import {
  ImportRejectedError,
  battleRecordFromFight,
  captureCityContent,
  contentFingerprint,
  createOccurrence,
  RULES_VERSION,
} from '../snapshot/index'
import type { CitySnapshotContent, SnapshotOrigin } from '../snapshot/types'
import { parseLibraryJson, serializeLibraryFile, type SnapshotLibrary } from './index'

const BALANCE_A = 'a'.repeat(64)
const BALANCE_B = 'b'.repeat(64)
const APP = '0.0.1'
const EXPORTED_AT = '2026-12-07T12:00:00Z'
const STORED_AT = '2026-12-07T13:00:00Z'
const META = { appVersion: APP, exportedAt: EXPORTED_AT }

export type LibraryHarness = {
  open: () => Promise<SnapshotLibrary>
  failNextPersist: () => void
}

export function bindSnapshotLibraryContract(title: string, createHarness: () => LibraryHarness): void {
  describe(title, () => {
    it('dedupes identical content and keeps every occurrence and origin', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        const content = city({ gold: 10 })
        const human = await save(library, content, 'occ-human', { type: 'human' }, 'run-1')
        const scripted = await save(library, content, 'occ-scripted', { type: 'scripted', agent: 'rival-0' }, 'run-1')
        const repeat = await library.commitSnapshot(content, human.occurrence)
        expect(human.result.contentInserted).toBe(true)
        expect(scripted.result.contentInserted).toBe(false)
        expect(scripted.result.occurrenceInserted).toBe(true)
        expect(scripted.result.contentId).toBe(human.result.contentId)
        expect(repeat.occurrenceInserted).toBe(false)
        const exported = await library.exportLibrary(META)
        expect(exported.contents).toHaveLength(1)
        expect(exported.occurrences.map((occurrence) => occurrence.origin.type).sort()).toEqual(['human', 'scripted'])
        const loaded = await library.getOccurrence('occ-scripted')
        expect(loaded?.origin).toEqual({ type: 'scripted', agent: 'rival-0' })
        expect(() => {
          loaded!.appVersion = '9'
        }).toThrow()
      } finally {
        await library.close()
      }
    })

    it('filters by round, record, origin, and version', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        const seeded = await seed(library)
        expect(ids(await library.query({ round: 2 }))).toEqual(['occ-ai', 'occ-late'])
        expect(ids(await library.query({ wins: 1, losses: 0 }))).toEqual(['occ-ai'])
        expect(ids(await library.query({ losses: 1 }))).toEqual(['occ-late'])
        expect(ids(await library.query({ origin: 'scripted' }))).toEqual(['occ-scripted'])
        expect(ids(await library.query({ origin: 'ai' }))).toEqual(['occ-ai'])
        expect(ids(await library.query({ rulesVersion: 'prototype-0.2' }))).toEqual(['occ-late'])
        expect(ids(await library.query({ balanceFingerprint: BALANCE_B }))).toEqual(['occ-late'])
        expect(ids(await library.query({ schemaVersion: 1 }))).toEqual(['occ-ai', 'occ-human', 'occ-late', 'occ-scripted'])
        expect(await library.query({ schemaVersion: 2 })).toEqual([])
        expect(ids(await library.query({ contentId: seeded.idA }))).toEqual(['occ-human', 'occ-scripted'])
        expect(ids(await library.query({ runId: 'run-2' }))).toEqual(['occ-ai'])
      } finally {
        await library.close()
      }
    })

    it('stores battle summaries that point at two saved occurrences', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        await seed(library)
        const draw = await library.getBattle('battle-draw')
        const loss = await library.getBattle('battle-loss')
        expect(draw).toMatchObject({
          outcome: 'draw',
          endReason: 'timeout',
          duration: 75,
          seed: null,
          playerEndGold: 12,
          playerSpawned: 3,
          enemySpawned: 4,
          enemyDestroyedIds: ['tower-1'],
        })
        expect(loss).toMatchObject({
          outcome: 'loss',
          playerKeepDestroyedAt: 10.15,
          seed: 'seed-7',
          playerDestroyedIds: ['keep-1'],
        })
        expect(JSON.stringify(draw)).not.toContain('frames')
        expect(JSON.stringify(draw)).not.toContain('123456')
        expect((await library.queryBattles({ outcome: 'loss' })).map((battle) => battle.battleId)).toEqual(['battle-loss'])
        expect((await library.queryBattles({ occurrenceId: 'occ-human' })).map((battle) => battle.battleId)).toEqual(['battle-draw'])
        await expect(
          library.commitBattle(
            battle('missing-side', 'occ-human', 'occ-missing', RULES_VERSION, BALANCE_A, null, fight()),
          ),
        ).rejects.toMatchObject({ code: 'validation' })
        await expect(
          library.commitBattle(battle('bad-rules', 'occ-human', 'occ-late', RULES_VERSION, BALANCE_A, null, fight())),
        ).rejects.toMatchObject({ code: 'validation' })
        expect(await library.getBattle('missing-side')).toBeNull()
        expect(await library.getBattle('bad-rules')).toBeNull()
      } finally {
        await library.close()
      }
    })

    it('round-trips a library and treats a second import as a no-op', async () => {
      const harness = createHarness()
      const library = await harness.open()
      const other = await createHarness().open()
      try {
        await seed(library)
        const text = serializeLibraryFile(await library.exportLibrary(META))
        const report = await other.importLibrary(parseLibraryJson(text), { storedAt: STORED_AT })
        expect(report.contentsInserted).toBe(3)
        expect(report.occurrencesInserted).toBe(4)
        expect(report.battlesInserted).toBe(2)
        expect(serializeLibraryFile(await other.exportLibrary(META))).toBe(text)
        const again = await other.importLibrary(parseLibraryJson(text), { storedAt: '2026-12-08T00:00:00Z' })
        expect(again.contentsInserted).toBe(0)
        expect(again.occurrencesInserted).toBe(0)
        expect(again.battlesInserted).toBe(0)
        expect(again.contentsReused).toBe(3)
        expect(serializeLibraryFile(await other.exportLibrary(META))).toBe(text)
        const exported = await library.exportLibrary(META)
        const row = exported.contents.find((item) => item.content.gold === 10)
        expect(row).toBeDefined()
        row!.content.gold = 0
        expect((await library.getContent(row!.contentId))!.gold).toBe(10)
      } finally {
        await library.close()
        await other.close()
      }
    })

    it('rejects malformed and conflicting files without writing them', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        const saved = await save(library, city({ gold: 10 }), 'occ-human', { type: 'human' }, 'run-1')
        const file = await library.exportLibrary(META)
        await expect(library.importLibrary({ formatVersion: 1, note: true }, { storedAt: STORED_AT })).rejects.toBeInstanceOf(
          ImportRejectedError,
        )
        const framed = structuredClone(file)
        framed.battles.push({
          battleId: 'framed',
          playerOccurrenceId: 'occ-human',
          enemyOccurrenceId: 'occ-other',
          rulesVersion: RULES_VERSION,
          balanceFingerprint: BALANCE_A,
          seed: null,
          outcome: 'draw',
          endReason: 'timeout',
          duration: 1,
          playerKeepDestroyedAt: null,
          enemyKeepDestroyedAt: null,
          playerSpawned: 0,
          enemySpawned: 0,
          playerDestroyedIds: [],
          enemyDestroyedIds: [],
          loot: 0,
          playerEndGold: 0,
          frames: [],
        } as never)
        await expect(library.importLibrary(framed, { storedAt: STORED_AT })).rejects.toThrow(/frames/)
        const conflict = structuredClone(file)
        conflict.occurrences[0]!.runId = 'run-other'
        const extra = city({ gold: 99, round: 4 })
        const extraId = await contentFingerprint(extra)
        conflict.contents.push({ contentId: extraId, content: structuredClone(extra) })
        conflict.occurrences.push(
          structuredClone(
            createOccurrence({
              occurrenceId: 'occ-extra',
              contentId: extraId,
              runId: 'run-extra',
              capturedAt: EXPORTED_AT,
              origin: { type: 'human' },
              appVersion: APP,
            }),
          ),
        )
        const rejected = library.importLibrary(conflict, { storedAt: STORED_AT })
        await expect(rejected).rejects.toMatchObject({ code: 'import-rejected' })
        expect((await library.getOccurrence('occ-human'))?.runId).toBe('run-1')
        expect(await library.getOccurrence('occ-extra')).toBeNull()
        expect(await library.getContent(saved.contentId)).not.toBeNull()
        expect(() => parseLibraryJson('{')).toThrow(ImportRejectedError)
        await expect(library.importLibrary(file, { storedAt: 'yesterday' })).rejects.toMatchObject({ code: 'validation' })
      } finally {
        await library.close()
      }
    })

    it('archives unsupported schemas and file formats instead of loading them', async () => {
      const harness = createHarness()
      const library = await harness.open()
      const copy = await createHarness().open()
      try {
        const future = {
          formatVersion: 1,
          appVersion: APP,
          exportedAt: EXPORTED_AT,
          contents: [{ contentId: 'future-city', content: { schemaVersion: 2, parcels: [{ id: 'p1' }] } }],
          occurrences: [{ occurrenceId: 'future-occ', contentId: 'future-city', note: 'keep me' }],
          battles: [{ battleId: 'future-battle', playerOccurrenceId: 'future-occ', enemyOccurrenceId: 'future-occ' }],
          archive: [],
        }
        const report = await library.importLibrary(future, { storedAt: STORED_AT })
        expect(report.archived).toBe(3)
        expect(report.contentsInserted).toBe(0)
        expect(await library.query()).toEqual([])
        expect(await library.getContent('future-city')).toBeNull()
        const archived = await library.listArchive()
        expect(archived.map((record) => record.reason)).toEqual([
          'unsupported-schema',
          'unsupported-schema',
          'unsupported-schema',
        ])
        expect(JSON.stringify(archived)).toContain('keep me')
        expect(JSON.stringify(archived)).toContain('parcels')
        const again = await library.importLibrary(future, { storedAt: '2026-12-08T00:00:00Z' })
        expect(again.archived).toBe(0)
        expect(again.archiveReused).toBe(3)
        const text = serializeLibraryFile(await library.exportLibrary(META))
        await copy.importLibrary(parseLibraryJson(text), { storedAt: STORED_AT })
        expect(serializeLibraryFile(await copy.exportLibrary(META))).toBe(text)
        expect(await copy.query()).toEqual([])

        const whole = await library.importLibrary({ formatVersion: 2, cities: [{ schemaVersion: 1, gold: 1 }] }, { storedAt: STORED_AT })
        expect(whole.archived).toBe(1)
        expect((await library.listArchive()).some((record) => record.reason === 'unsupported-format')).toBe(true)
        expect(await library.getContent('future-city')).toBeNull()
      } finally {
        await library.close()
        await copy.close()
      }
    })

    it('leaves previous rows in place when a write fails', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        const first = await save(library, city({ gold: 10 }), 'occ-human', { type: 'human' }, 'run-1')
        harness.failNextPersist()
        await expect(save(library, city({ gold: 20, round: 2 }), 'occ-next', { type: 'human' }, 'run-1')).rejects.toMatchObject({
          code: 'storage',
        })
        expect(await library.getContent(first.contentId)).not.toBeNull()
        expect(await library.getOccurrence('occ-next')).toBeNull()
        const stored = await save(library, city({ gold: 20, round: 2 }), 'occ-next', { type: 'human' }, 'run-1')
        expect(await library.getContent(stored.contentId)).not.toBeNull()
      } finally {
        await library.close()
      }
    })

    it('reads committed rows from a new adapter on the same database', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        await save(library, city({ gold: 10 }), 'occ-human', { type: 'human' }, 'run-1')
        await library.close()
        const reopened = await harness.open()
        try {
          expect((await reopened.getOccurrence('occ-human'))?.origin).toEqual({ type: 'human' })
          expect((await reopened.exportLibrary(META)).occurrences).toHaveLength(1)
        } finally {
          await reopened.close()
        }
      } finally {
        await library.close()
      }
    })

    it('rejects operations after close', async () => {
      const harness = createHarness()
      const library = await harness.open()
      await library.close()
      await expect(library.query()).rejects.toMatchObject({ code: 'storage' })
    })

    it('keeps a later queued write when an earlier one conflicts', async () => {
      const harness = createHarness()
      const library = await harness.open()
      try {
        const content = city({ gold: 10 })
        const human = await save(library, content, 'occ-human', { type: 'human' }, 'run-1')
        const changed = createOccurrence({
          occurrenceId: 'occ-human',
          contentId: human.contentId,
          runId: 'run-other',
          capturedAt: EXPORTED_AT,
          origin: { type: 'human' },
          appVersion: APP,
        })
        const extra = city({ gold: 15, round: 3 })
        const [conflicted, added] = await Promise.allSettled([
          library.commitSnapshot(content, changed),
          save(library, extra, 'occ-extra', { type: 'ai', profile: 'generalist' }, 'run-9'),
        ])
        expect(conflicted.status).toBe('rejected')
        expect(added.status).toBe('fulfilled')
        expect((await library.getOccurrence('occ-human'))?.runId).toBe('run-1')
        expect(await library.getOccurrence('occ-extra')).not.toBeNull()
      } finally {
        await library.close()
      }
    })
  })
}

async function seed(library: SnapshotLibrary): Promise<{ idA: string }> {
  const early = city({ gold: 10 })
  const saved = await save(library, early, 'occ-human', { type: 'human' }, 'run-1')
  await save(library, early, 'occ-scripted', { type: 'scripted', agent: 'rival-0' }, 'run-1')
  await save(library, city({ gold: 20, round: 2, wins: 1 }), 'occ-ai', { type: 'ai', agent: 'heuristic-v1', profile: 'generalist' }, 'run-2')
  await save(
    library,
    city({ gold: 30, round: 2, wins: 1, losses: 1, rulesVersion: 'prototype-0.2', balanceFingerprint: BALANCE_B }),
    'occ-late',
    { type: 'human' },
    'run-3',
  )
  await library.commitBattle(battle('battle-draw', 'occ-human', 'occ-ai', RULES_VERSION, BALANCE_A, null, fight()))
  await library.commitBattle(
    battle('battle-loss', 'occ-scripted', 'occ-ai', RULES_VERSION, BALANCE_A, 'seed-7', fight({
      outcome: 'loss',
      endReason: 'keeps',
      playerKeepDestroyedAt: 10.15,
      playerDestroyedIds: ['keep-1'],
      enemyDestroyedIds: [],
    })),
  )
  return { idA: saved.contentId }
}

async function save(
  library: SnapshotLibrary,
  content: CitySnapshotContent,
  occurrenceId: string,
  origin: SnapshotOrigin,
  runId: string,
) {
  const contentId = await contentFingerprint(content)
  const occurrence = createOccurrence({
    occurrenceId,
    contentId,
    runId,
    capturedAt: EXPORTED_AT,
    origin,
    appVersion: APP,
  })
  const result = await library.commitSnapshot(content, occurrence)
  return { contentId, occurrence, result }
}

function city(options: {
  gold?: number
  round?: number
  wins?: number
  losses?: number
  rulesVersion?: string
  balanceFingerprint?: string
}): CitySnapshotContent {
  const x = options.round ?? 1
  return captureCityContent({
    city: {
      gold: options.gold ?? 10,
      nextId: 4,
      buildings: [placed('keep-1', x)],
    },
    round: options.round ?? 1,
    wins: options.wins ?? 0,
    losses: options.losses ?? 0,
    rulesVersion: options.rulesVersion ?? RULES_VERSION,
    balanceFingerprint: options.balanceFingerprint ?? BALANCE_A,
  })
}

function placed(id: string, x: number): PlacedBuilding {
  return {
    id,
    kind: 'farm',
    x,
    y: 1,
    w: 2,
    h: 2,
    rot: 0,
    facing: 1,
    cells: [
      { x, y: 1 },
      { x: x + 1, y: 1 },
    ],
    scarred: false,
    locked: true,
  }
}

function fight(overrides: Partial<FightResult> = {}): FightResult {
  return {
    outcome: 'draw',
    endReason: 'timeout',
    duration: 75,
    playerKeepDestroyedAt: null,
    enemyKeepDestroyedAt: null,
    loot: 0,
    playerEndGold: 12,
    playerSpawned: 3,
    enemySpawned: 4,
    playerDestroyedIds: [],
    enemyDestroyedIds: ['tower-1'],
    frames: [{ marker: 123456 } as never],
    ...overrides,
  }
}

function battle(
  battleId: string,
  playerOccurrenceId: string,
  enemyOccurrenceId: string,
  rulesVersion: string,
  balanceFingerprint: string,
  seed: string | null,
  fightResult: FightResult,
) {
  return battleRecordFromFight({
    battleId,
    playerOccurrenceId,
    enemyOccurrenceId,
    rulesVersion,
    balanceFingerprint,
    seed,
    fight: fightResult,
  })
}

function ids(entries: { occurrence: { occurrenceId: string } }[]): string[] {
  return entries.map((entry) => entry.occurrence.occurrenceId)
}
