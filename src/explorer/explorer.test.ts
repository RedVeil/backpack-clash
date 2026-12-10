import { describe, expect, it } from 'vitest'
import { balance, type BuildingKind } from '../balance'
import type { BuildingConfig, GameConfig } from '../config/types'
import { validateConfig } from '../config/validate'
import { createMemoryDatabase, openMemoryLibrary, parseLibraryJson, serializeLibraryFile } from '../persistence/index'
import type { SnapshotLibrary, SnapshotLibraryFile } from '../persistence/types'
import {
  ImportRejectedError,
  RULES_VERSION,
  battleRecordFromFight,
  captureCityContent,
  contentFingerprint,
  createOccurrence,
  fingerprintBalance,
} from '../snapshot/index'
import type { SnapshotOrigin } from '../snapshot/types'
import type { City, FightResult, PlacedBuilding } from '../sim/types'
import { inspectCity, storedOutputCell } from './city'
import { readHistoricalDefinitions } from './definitions'
import {
  DEFAULT_BROWSER_QUERY,
  battleMetrics,
  browse,
  browserQueryFromFields,
  buildCatalog,
  inspectBattle,
  pageForOccurrence,
  pageRuns,
  participantOutcome,
  revealOccurrence,
  type Catalog,
} from './model'
import { renderArchive, renderBrowser, renderBattlePanel, renderCityPanel, renderCitySvg, renderEmptyLibrary, renderOverview, renderRuns } from './render'
import { describeImportError, importLibraryText, summarizeImport } from './transfer'
import { legacySquareTerritory } from '../territory/legacy'

const APP = '0.0.1'
const EXPORTED_AT = '2026-12-08T12:00:00.000Z'
const STORED_AT = '2026-12-08T12:30:00.000Z'

describe('snapshot explorer', () => {
  it('describes an empty library without treating missing data as a populated zero battle', async () => {
    const library = openMemoryLibrary()
    const catalog = await load(library)
    expect(catalog.overview).toEqual({
      contents: 0,
      occurrences: 0,
      battles: 0,
      runs: 0,
      human: 0,
      scripted: 0,
      ai: 0,
      balances: 0,
      archived: 0,
      unbattled: 0,
    })
    expect(catalog.humanRuns).toEqual([])
    const overview = renderOverview(catalog.overview, catalog.scanMs)
    expect(overview).toContain('data-stat="contents">0')
    expect(overview).toContain('data-stat="runs">0')
    expect(overview).toContain('Scripted opponents are not runs')
    expect(renderEmptyLibrary()).toContain('data-empty="library"')
    expect(browse(catalog, DEFAULT_BROWSER_QUERY).total).toBe(0)
  })

  it('separates contents from occurrences and does not count scripted opponents as runs', async () => {
    const { catalog } = await mixedLibrary()
    expect(catalog.overview.contents).toBe(7)
    expect(catalog.overview.occurrences).toBe(8)
    expect(catalog.overview.battles).toBe(2)
    expect(catalog.overview.human).toBe(4)
    expect(catalog.overview.scripted).toBe(3)
    expect(catalog.overview.ai).toBe(1)
    expect(catalog.overview.balances).toBe(2)
    expect(catalog.overview.runs).toBe(3)
    expect(catalog.overview.unbattled).toBe(4)
    expect(catalog.humanRuns.map((run) => run.runId)).toEqual(['run-c', 'run-a'])
    expect(catalog.humanRuns.some((run) => run.runId === 'run-scripted-only')).toBe(false)
    expect(catalog.humanRuns.some((run) => run.runId === 'run-b')).toBe(false)
    const shared = catalog.rows.filter((row) => row.occurrence.occurrenceId === 'h1' || row.occurrence.occurrenceId === 'h1b')
    expect(shared[0]?.occurrence.contentId).toBe(shared[1]?.occurrence.contentId)
    expect(catalog.contentCounts.get(shared[0]!.occurrence.contentId)).toBe(2)
  })

  it('filters and sorts without reading the library again', async () => {
    const { catalog, library } = await mixedLibrary()
    let exports = 0
    const wrapped: SnapshotLibrary = {
      ...library,
      exportLibrary: async (meta) => {
        exports += 1
        return library.exportLibrary(meta)
      },
    }
    const once = buildCatalog(await wrapped.exportLibrary({ appVersion: APP, exportedAt: EXPORTED_AT }), 1)
    const recentHuman = browse(once, DEFAULT_BROWSER_QUERY)
    expect(recentHuman.rows.map((row) => row.occurrence.occurrenceId)).toEqual(['h3', 'h2', 'h1b', 'h1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, origin: 'scripted' }))).toEqual(['s-only', 's2', 's1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, origin: '', round: 2 }))).toEqual(['ai1', 's2', 'h2'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, wins: 1 }))).toEqual(['h2'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, losses: 2 }))).toEqual(['h3'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, runId: 'run-a' }))).toEqual(['h2', 'h1b', 'h1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, rulesVersion: 'prototype-0.1' }))).toEqual(['h3'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, origin: '', balanceFingerprint: catalog.rows.find((row) => row.occurrence.occurrenceId === 'h3')!.content.balanceFingerprint.slice(0, 8) }))).toEqual(['h3'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, origin: '', outcome: 'win' }))).toEqual(['s2', 'h1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, origin: '', outcome: 'loss' }))).toEqual(['h2', 's1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, recording: 'incomplete' }))).toEqual(['h3', 'h1b'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, recording: 'complete' }))).toEqual(['h2', 'h1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, origin: '', search: 'run-b' }))).toEqual(['ai1'])
    expect(ids(browse(once, { ...DEFAULT_BROWSER_QUERY, sort: 'gold', direction: 'asc' }))).toEqual(['h3', 'h1', 'h1b', 'h2'])
    expect(exports).toBe(1)
    expect(browserQueryFromFields({ ...fields(), wins: '0', round: '' }, 3).wins).toBe(0)
    expect(browserQueryFromFields(fields(), 3).round).toBeNull()
    expect(browserQueryFromFields({ ...fields(), origin: 'nope' }, 1).origin).toBe('')
  })

  it('pages a filtered list and can find a row after navigation', async () => {
    const { catalog } = await mixedLibrary()
    const query = { ...DEFAULT_BROWSER_QUERY, pageSize: 2, page: 1 }
    const first = browse(catalog, query)
    const second = browse(catalog, { ...query, page: 2 })
    const past = browse(catalog, { ...query, page: 9 })
    expect(first.rows.map((row) => row.occurrence.occurrenceId)).toEqual(['h3', 'h2'])
    expect(second.rows.map((row) => row.occurrence.occurrenceId)).toEqual(['h1b', 'h1'])
    expect(first.pageCount).toBe(2)
    expect(past.page).toBe(2)
    expect(past.rows).toEqual(second.rows)
    expect(pageForOccurrence(catalog, query, 'h1')).toBe(2)
    const html = renderBrowser(first, query, 'h3')
    expect(html.match(/data-occurrence="/g)).toHaveLength(2)
    expect(html).toContain('data-occurrence="h3"')
    expect(html).not.toContain('data-occurrence="h1"')
    expect(html).toContain('Page 1 of 2')
  })

  it('draws captured cells from a historical balance document and not the live catalogue footprint', async () => {
    const { historical, broken } = configs()
    expect(validateConfig(historical)).toEqual([])
    expect(readHistoricalDefinitions(broken)).toBeNull()
    const cells = [
      { x: 20, y: 20 },
      { x: 21, y: 20 },
      { x: 40, y: 0 },
    ]
    expect(storedOutputCell(cells, 0)).toEqual({ x: 22, y: 20 })
    const readable = captureCityContent({
      city: city(80, [barracks('bar-1', cells, { scarred: true, locked: true, w: 4, h: 6 })]),
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: 'prototype-0.2',
      balanceFingerprint: fingerprintBalance(historical),
    })
    const inspection = inspectCity(readable, readHistoricalDefinitions(historical), 'ready')
    expect(inspection.storedGrid).toBe(historical.grid)
    expect(inspection.cellsOutsideGrid).toBe(1)
    expect(inspection.buildings[0]).toMatchObject({
      label: 'Old Barracks',
      scarred: true,
      locked: true,
      facingName: 'east',
      military: { status: 'direction', facing: 'east', x: 22, y: 20 },
    })
    expect(inspection.buildings[0]?.cells).toEqual(cells)
    const svg = renderCitySvg(inspection)
    expect(svg.match(/data-cell="/g)).toHaveLength(3)
    expect(svg).toContain('data-cell="40,0"')
    expect(svg).toContain('data-output="22,20"')
    expect(svg).toContain('data-scarred="true"')
    expect(svg).toContain('data-locked="true"')
    expect(svg).not.toContain('data-cell="20,21"')

    const unreadable = captureCityContent({
      city: city(10, [barracks('bar-2', [{ x: 1, y: 1 }], { facing: 1 })]),
      round: 3,
      wins: 0,
      losses: 1,
      rulesVersion: 'prototype-0.9',
      balanceFingerprint: fingerprintBalance(broken),
    })
    const hidden = inspectCity(unreadable, null, 'unreadable')
    expect(hidden.definitions).toBe('unreadable')
    expect(hidden.storedGrid).toBeNull()
    expect(hidden.cellsOutsideGrid).toBeNull()
    expect(hidden.buildings[0]?.label).toBeNull()
    expect(hidden.buildings[0]?.military).toEqual({ status: 'unavailable' })
    const panel = renderCityPanel({
      inspection: hidden,
      occurrence: createOccurrence({
        occurrenceId: 'old',
        contentId: contentFingerprint(unreadable),
        runId: 'run-old',
        capturedAt: EXPORTED_AT,
        origin: { type: 'human' },
        appVersion: APP,
      }),
      copies: 1,
      battles: [],
    })
    expect(panel).toContain('data-definitions="unreadable"')
    expect(panel).toContain('data-label="unavailable"')
    expect(panel).toContain('data-recording="incomplete"')
    expect(panel).not.toContain('Barracks')
    expect(panel).toContain('data-cell="1,1"')
  })

  it('labels battle fields the record does not have as unavailable', async () => {
    const { catalog } = await mixedLibrary()
    const view = inspectBattle(catalog, 'b1')
    expect(view?.player?.occurrence.occurrenceId).toBe('h1')
    expect(view?.enemy?.occurrence.occurrenceId).toBe('s1')
    const metrics = Object.fromEntries((view?.metrics ?? []).map((metric) => [metric.id, metric]))
    expect(metrics.seed).toEqual({ id: 'seed', label: 'Simulation seed', text: 'unavailable', available: false })
    expect(metrics['enemy-end-gold']?.available).toBe(false)
    expect(metrics['player-keep']?.text).toBe('unavailable')
    expect(metrics['enemy-keep']?.text).toBe('unavailable')
    expect(metrics['building-destruction-time']?.text).toBe('unavailable')
    expect(metrics['enemy-spawned']).toMatchObject({ text: '0', available: true })
    expect(metrics['player-end-gold']).toMatchObject({ text: '11', available: true })
    expect(metrics.loot).toMatchObject({ text: '4', available: true })
    const loss = inspectBattle(catalog, 'b2')
    expect(loss?.metrics.find((metric) => metric.id === 'seed')).toMatchObject({ text: 'seed-9', available: true })
    expect(loss?.metrics.find((metric) => metric.id === 'player-keep')).toMatchObject({ text: '12.5 s', available: true })
    expect(loss?.metrics.find((metric) => metric.id === 'enemy-keep')?.text).toBe('unavailable')
    expect(loss?.metrics.find((metric) => metric.id === 'player-destroyed')?.text).toBe('keep-1')
    expect(loss?.metrics.find((metric) => metric.id === 'enemy-destroyed')?.text).toBe('none')
    expect(battleMetrics(view!.battle).some((metric) => metric.available === false && metric.text === '0')).toBe(false)
    expect(view?.metrics.find((metric) => metric.id === 'outcome')).toMatchObject({
      label: 'Recorded outcome (player)',
      text: 'win',
      available: true,
    })
    expect(view?.metrics.find((metric) => metric.id === 'enemy-outcome')).toMatchObject({
      label: 'Enemy outcome',
      text: 'loss',
      available: true,
    })
  })

  it('keeps the recorded outcome and classifies both participants, including a draw', async () => {
    const { catalog } = await mixedLibrary()
    expect(catalog.byOccurrence.get('h1')?.battles[0]).toMatchObject({ outcome: 'win', participantOutcome: 'win' })
    expect(catalog.byOccurrence.get('s1')?.battles[0]?.participantOutcome).toBe('loss')
    expect(catalog.byOccurrence.get('h2')?.battles[0]?.participantOutcome).toBe('loss')
    expect(catalog.byOccurrence.get('s2')?.battles[0]).toMatchObject({ outcome: 'loss', participantOutcome: 'win' })
    expect(participantOutcome('enemy', 'win')).toBe('loss')
    expect(participantOutcome('enemy', 'draw')).toBe('draw')
    expect(participantOutcome('player', 'draw')).toBe('draw')

    const library = openMemoryLibrary(createMemoryDatabase())
    const { historical } = configs()
    await save(library, 'draw-player', 'run-draw', '2026-12-08T01:00:00Z', { type: 'human' }, historical, {
      round: 1,
      wins: 0,
      losses: 0,
      gold: 20,
      buildings: [farm('keep-d', [{ x: 1, y: 1 }])],
    })
    await save(library, 'draw-enemy', 'run-draw', '2026-12-08T01:00:01Z', { type: 'scripted', agent: 'rivalForWins' }, historical, {
      round: 1,
      wins: 0,
      losses: 0,
      gold: 20,
      buildings: [farm('keep-e', [{ x: 2, y: 2 }])],
    })
    await library.commitBattle(
      battleRecordFromFight({
        battleId: 'draw-1',
        playerOccurrenceId: 'draw-player',
        enemyOccurrenceId: 'draw-enemy',
        rulesVersion: RULES_VERSION,
        balanceFingerprint: fingerprintBalance(historical),
        seed: null,
        fight: fight({ outcome: 'draw', loot: 0, playerEndGold: 20, playerSpawned: 0 }),
      }),
    )
    const drawn = await load(library)
    expect(drawn.byOccurrence.get('draw-player')?.battles[0]?.participantOutcome).toBe('draw')
    expect(drawn.byOccurrence.get('draw-enemy')?.battles[0]?.participantOutcome).toBe('draw')
    expect(ids(browse(drawn, { ...DEFAULT_BROWSER_QUERY, origin: '', outcome: 'draw' }))).toEqual(['draw-enemy', 'draw-player'])
    expect(ids(browse(drawn, { ...DEFAULT_BROWSER_QUERY, origin: '', outcome: 'win' }))).toEqual([])
    expect(ids(browse(drawn, { ...DEFAULT_BROWSER_QUERY, origin: '', outcome: 'loss' }))).toEqual([])
    const panel = renderBattlePanel(inspectBattle(drawn, 'draw-1')!)
    expect(panel).toContain('Recorded outcome (player)')
    expect(panel).toContain('>draw<')
    expect(panel.match(/This city's outcome: draw/g)).toHaveLength(2)
    const rows = renderBrowser(browse(catalog, { ...DEFAULT_BROWSER_QUERY, origin: '' }), { ...DEFAULT_BROWSER_QUERY, origin: '' }, null)
    expect(rows).toContain('win as player')
    expect(rows).toContain('loss as enemy')
    expect(rows).toContain('win as enemy')
  })

  it('preserves filters for a visible snapshot and clears only the filters that hide another', async () => {
    const { catalog } = await mixedLibrary()
    const visibleQuery = { ...DEFAULT_BROWSER_QUERY, round: 1, sort: 'gold' as const, direction: 'asc' as const, pageSize: 2, page: 1 }
    const visible = revealOccurrence(catalog, visibleQuery, 'h1')
    expect(visible).toMatchObject({ preserved: true, page: 1, query: visibleQuery })
    const hidden = revealOccurrence(catalog, visibleQuery, 's1')
    expect(hidden?.preserved).toBe(false)
    expect(hidden?.query.origin).toBe('')
    expect(hidden?.query.round).toBe(1)
    expect(hidden?.query.sort).toBe('gold')
    expect(hidden?.query.direction).toBe('asc')
    expect(hidden?.query.pageSize).toBe(2)
    expect(browse(catalog, hidden!.query).rows.some((row) => row.occurrence.occurrenceId === 's1')).toBe(true)
    const offPage = revealOccurrence(catalog, { ...DEFAULT_BROWSER_QUERY, pageSize: 2, page: 1 }, 'h1')
    expect(offPage).toMatchObject({ preserved: false, page: 2 })
    expect(offPage?.query.origin).toBe('human')
    expect(offPage?.query.sort).toBe('capturedAt')
  })

  it('pages many distinct runs instead of one city repeated across a few runs', () => {
    const catalog = buildCatalog(distinctRunFile(200), 0)
    expect(catalog.overview.contents).toBe(200)
    expect(catalog.overview.occurrences).toBe(200)
    expect(catalog.overview.runs).toBe(200)
    expect(catalog.humanRuns).toHaveLength(200)
    expect(new Set(catalog.rows.map((row) => row.occurrence.contentId)).size).toBe(200)
    const page = pageRuns(catalog.humanRuns, 2, 50)
    expect(page.pageCount).toBe(4)
    expect(page.runs).toHaveLength(50)
    const html = renderRuns(page, null)
    expect(html.match(/data-run="/g)).toHaveLength(50)
    expect(html).toContain('Page 2 of 4')
    expect(html).not.toContain('run-199')
    expect(html).not.toContain('run-000')
    expect(pageRuns(catalog.humanRuns, 9, 50).page).toBe(4)
  })

  it('groups human cities in capture order and shows composition changes', async () => {
    const { catalog } = await mixedLibrary()
    const run = catalog.humanRuns.find((entry) => entry.runId === 'run-a')
    expect(run?.steps.map((step) => step.occurrenceId)).toEqual(['h1', 'h1b', 'h2'])
    expect(run?.steps[0]?.changes).toEqual([])
    expect(run?.steps[1]?.changes).toEqual([])
    expect(run?.steps[2]?.changes).toEqual([{ kind: 'farm', before: 0, after: 1 }])
    expect(run?.steps[2]).toMatchObject({ round: 2, wins: 1, losses: 0, gold: 92 })
    expect(run?.steps[0]?.battles[0]).toMatchObject({
      battleId: 'b1',
      outcome: 'win',
      participantOutcome: 'win',
      role: 'player',
    })
    expect(run?.steps[1]?.battles).toEqual([])
    const html = renderRuns(pageRuns(catalog.humanRuns, 1, 50), run ?? null)
    expect(html).toContain('First capture in this run.')
    expect(html).toContain('farm 0 → 1')
    expect(html).toContain('No battle recorded.')
    expect(html).not.toContain('run-scripted-only')
    expect(html).not.toContain('>s1<')
  })

  it('imports through the library format and reports dedupe, conflicts, malformed files, and archives', async () => {
    const { library } = await mixedLibrary()
    const text = serializeLibraryFile(await library.exportLibrary({ appVersion: APP, exportedAt: EXPORTED_AT }))
    const copy = openMemoryLibrary()
    const inserted = await importLibraryText(copy, text, STORED_AT)
    expect(inserted.contentsInserted).toBe(7)
    expect(inserted.occurrencesInserted).toBe(8)
    expect(inserted.battlesInserted).toBe(2)
    const again = await importLibraryText(copy, text, '2026-12-08T13:00:00.000Z')
    expect(again.contentsInserted).toBe(0)
    expect(again.occurrencesInserted).toBe(0)
    expect(again.occurrencesReused).toBe(8)
    expect(again.balancesReused).toBe(2)
    expect(summarizeImport(again)).toContain('Occurrences inserted 0, reused 8.')

    const conflict = parseLibraryJson(text) as SnapshotLibraryFile
    conflict.occurrences[0]!.runId = 'run-hijack'
    await expect(importLibraryText(copy, JSON.stringify(conflict), STORED_AT)).rejects.toBeInstanceOf(ImportRejectedError)
    expect((await copy.getOccurrence(conflict.occurrences[0]!.occurrenceId))?.runId).not.toBe('run-hijack')

    try {
      await importLibraryText(copy, '{', STORED_AT)
      expect.unreachable()
    } catch (error) {
      const failure = describeImportError(error)
      expect(failure.title).toContain('Nothing from that file was written')
      expect(failure.issues[0]).toMatchObject({ code: 'malformed' })
    }

    const archived = await importLibraryText(
      copy,
      JSON.stringify({ formatVersion: 2, cities: [{ schemaVersion: 1, gold: 1 }] }),
      STORED_AT,
    )
    expect(archived.archived).toBe(1)
    expect(archived.contentsInserted).toBe(0)
    expect(summarizeImport(archived)).toContain('Archived records inserted 1')
    const after = await load(copy)
    expect(after.overview.archived).toBe(1)
    expect(after.overview.occurrences).toBe(8)
    expect(renderArchive(after.archive)).toContain('unsupported-format')
    expect(await copy.getOccurrence('h1')).not.toBeNull()
  })

  it('browses 10000 occurrences from memory without rendering every row', () => {
    const file = bigFile(10_000)
    const started = performance.now()
    const catalog = buildCatalog(file, 0)
    const builtMs = performance.now() - started
    const browseStarted = performance.now()
    const page = browse(catalog, { ...DEFAULT_BROWSER_QUERY, pageSize: 50, page: 20 })
    const browseMs = performance.now() - browseStarted
    const expected = expectedRuns(10_000)
    expect(catalog.overview.occurrences).toBe(10_000)
    expect(catalog.overview.contents).toBe(100)
    expect(catalog.overview.runs).toBe(expected.progression)
    expect(catalog.humanRuns).toHaveLength(expected.humanRuns)
    expect(catalog.humanRuns.some((run) => run.runId === 'run-scripted-only')).toBe(false)
    expect(catalog.humanRuns.some((run) => run.runId.startsWith('run-ai-'))).toBe(false)
    expect(page.rows).toHaveLength(50)
    expect(page.total).toBeLessThan(10_000)
    const html = renderBrowser(page, DEFAULT_BROWSER_QUERY, null)
    expect(html.match(/data-occurrence="/g)).toHaveLength(50)
    expect(html).not.toContain('data-occurrence="o00000"')
    expect(builtMs).toBeLessThan(1000)
    expect(browseMs).toBeLessThan(250)
    console.info(`explorer view 10000: build ${builtMs.toFixed(1)} ms, browse ${browseMs.toFixed(1)} ms`)
  })

  it('scans 10000 stored occurrences once through the existing export', async () => {
    const library = openMemoryLibrary(createMemoryDatabase())
    const config = { id: 'scale', stipend: 1 }
    const fingerprint = fingerprintBalance(config)
    const content = captureCityContent({
      city: city(10, [barracks('only', [{ x: 0, y: 0 }])]),
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: fingerprint,
    })
    const contentId = contentFingerprint(content)
    const started = performance.now()
    for (let index = 0; index < 10_000; index += 1) {
      const origin: SnapshotOrigin = index % 5 === 0 ? { type: 'scripted', agent: 'rival' } : { type: 'human' }
      await library.commitSnapshot(
        content,
        createOccurrence({
          occurrenceId: `scale-${index}`,
          contentId,
          runId: origin.type === 'human' ? 'run-scale' : 'run-scale',
          capturedAt: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
          origin,
          appVersion: APP,
        }),
        config,
      )
    }
    const committedMs = performance.now() - started
    const scanStarted = performance.now()
    const catalog = await load(library)
    const scanMs = performance.now() - scanStarted
    expect(catalog.overview.contents).toBe(1)
    expect(catalog.overview.occurrences).toBe(10_000)
    expect(catalog.overview.human).toBe(8_000)
    expect(catalog.overview.scripted).toBe(2_000)
    expect(catalog.overview.runs).toBe(1)
    expect(browse(catalog, { ...DEFAULT_BROWSER_QUERY, pageSize: 50, page: 160 }).rows).toHaveLength(50)
    console.info(`explorer store 10000: commit ${committedMs.toFixed(1)} ms, export scan ${scanMs.toFixed(1)} ms, catalog scanMs ${catalog.scanMs.toFixed(1)}`)
    expect(catalog.scanMs).toBeLessThan(5_000)
    expect(scanMs).toBeLessThan(5_000)
  }, 60_000)
})

function ids(page: { rows: { occurrence: { occurrenceId: string } }[] }): string[] {
  return page.rows.map((row) => row.occurrence.occurrenceId)
}

async function load(library: SnapshotLibrary): Promise<Catalog> {
  const started = performance.now()
  const file = await library.exportLibrary({ appVersion: APP, exportedAt: EXPORTED_AT })
  return buildCatalog(file, performance.now() - started)
}

async function mixedLibrary(): Promise<{ catalog: Catalog; library: SnapshotLibrary }> {
  const library = openMemoryLibrary(createMemoryDatabase())
  const { historical, broken } = configs()
  const balanceA = fingerprintBalance(historical)
  const balanceB = fingerprintBalance(broken)
  const barracksCells = [
    { x: 20, y: 20 },
    { x: 21, y: 20 },
    { x: 40, y: 0 },
  ]
  await save(library, 'h1', 'run-a', '2026-12-08T00:00:00Z', { type: 'human' }, historical, {
    round: 1,
    wins: 0,
    losses: 0,
    gold: 80,
    buildings: [barracks('bar-1', barracksCells, { scarred: true, locked: true, w: 4, h: 6 })],
  })
  await save(library, 'h1b', 'run-a', '2026-12-08T00:00:05Z', { type: 'human' }, historical, {
    round: 1,
    wins: 0,
    losses: 0,
    gold: 80,
    buildings: [barracks('bar-1', barracksCells, { scarred: true, locked: true, w: 4, h: 6 })],
  })
  await save(library, 's1', 'run-a', '2026-12-08T00:00:01Z', { type: 'scripted', agent: 'rivalForWins', profile: '0' }, historical, {
    round: 1,
    wins: 0,
    losses: 0,
    gold: 40,
    buildings: [barracks('enemy-1', [{ x: 2, y: 2 }])],
  })
  await save(library, 'h2', 'run-a', '2026-12-08T00:00:10Z', { type: 'human' }, historical, {
    round: 2,
    wins: 1,
    losses: 0,
    gold: 92,
    buildings: [barracks('bar-1', [{ x: 4, y: 4 }]), farm('farm-1', [{ x: 8, y: 8 }])],
  })
  await save(library, 's2', 'run-a', '2026-12-08T00:00:11Z', { type: 'scripted', agent: 'rivalForWins', profile: '1' }, historical, {
    round: 2,
    wins: 0,
    losses: 0,
    gold: 40,
    buildings: [barracks('enemy-2', [{ x: 3, y: 3 }])],
  })
  await save(library, 'ai1', 'run-b', '2026-12-08T00:00:20Z', { type: 'ai', agent: 'heuristic', profile: 'generalist' }, historical, {
    round: 2,
    wins: 1,
    losses: 0,
    gold: 70,
    buildings: [farm('ai-farm', [{ x: 1, y: 1 }])],
  })
  await save(library, 's-only', 'run-scripted-only', '2026-12-08T00:00:30Z', { type: 'scripted', agent: 'rivalForWins' }, historical, {
    round: 9,
    wins: 0,
    losses: 0,
    gold: 5,
    buildings: [farm('solo', [{ x: 1, y: 2 }])],
  })
  // Stored as prototype-0.1 so a version filter still returns this row
  // after the live constant moved to prototype-0.2.
  await save(
    library,
    'h3',
    'run-c',
    '2026-12-08T00:00:40Z',
    { type: 'human' },
    broken,
    {
      round: 4,
      wins: 0,
      losses: 2,
      gold: 10,
      buildings: [barracks('old', [{ x: 1, y: 1 }], { facing: 1 })],
    },
    'prototype-0.1',
    balanceB,
  )
  await library.commitBattle(
    battleRecordFromFight({
      battleId: 'b1',
      playerOccurrenceId: 'h1',
      enemyOccurrenceId: 's1',
      rulesVersion: RULES_VERSION,
      balanceFingerprint: balanceA,
      seed: null,
      fight: fight(),
    }),
  )
  await library.commitBattle(
    battleRecordFromFight({
      battleId: 'b2',
      playerOccurrenceId: 'h2',
      enemyOccurrenceId: 's2',
      rulesVersion: RULES_VERSION,
      balanceFingerprint: balanceA,
      seed: 'seed-9',
      fight: fight({
        outcome: 'loss',
        playerKeepDestroyedAt: 12.5,
        playerDestroyedIds: ['keep-1'],
        enemyDestroyedIds: [],
        playerEndGold: 3,
        loot: 0,
      }),
    }),
  )
  return { catalog: await load(library), library }
}

async function save(
  library: SnapshotLibrary,
  occurrenceId: string,
  runId: string,
  capturedAt: string,
  origin: SnapshotOrigin,
  config: unknown,
  input: { round: number; wins: number; losses: number; gold: number; buildings: PlacedBuilding[] },
  rulesVersion = RULES_VERSION,
  balanceFingerprint = fingerprintBalance(config),
): Promise<void> {
  const content = captureCityContent({
    city: city(input.gold, input.buildings),
    round: input.round,
    wins: input.wins,
    losses: input.losses,
    rulesVersion,
    balanceFingerprint,
  })
  await library.commitSnapshot(
    content,
    createOccurrence({
      occurrenceId,
      contentId: contentFingerprint(content),
      runId,
      capturedAt,
      origin,
      appVersion: APP,
    }),
    config,
  )
}

function configs(): { historical: GameConfig; broken: { id: string } } {
  const historical = structuredClone(balance) as GameConfig
  const buildings = historical.buildings as Record<string, BuildingConfig>
  buildings.barracks = { ...buildings.barracks, label: 'Old Barracks' }
  return { historical, broken: { id: 'legacy' } }
}

function city(gold: number, buildings: PlacedBuilding[]): City {
  return { gold, nextId: buildings.length + 1, buildings, territory: legacySquareTerritory(30) }
}

function barracks(
  id: string,
  cells: { x: number; y: number }[],
  extras: Partial<PlacedBuilding> = {},
): PlacedBuilding {
  return building(id, 'barracks', cells, extras)
}

function farm(id: string, cells: { x: number; y: number }[]): PlacedBuilding {
  return building(id, 'farm', cells, {})
}

function building(
  id: string,
  kind: BuildingKind,
  cells: { x: number; y: number }[],
  extras: Partial<PlacedBuilding>,
): PlacedBuilding {
  const origin = cells[0] ?? { x: 0, y: 0 }
  return {
    id,
    kind,
    x: origin.x,
    y: origin.y,
    w: 2,
    h: 2,
    rot: 0,
    facing: 0,
    cells,
    scarred: false,
    locked: false,
    ...extras,
  }
}

function fight(overrides: Partial<FightResult> = {}): FightResult {
  return {
    outcome: 'win',
    endReason: 'keeps',
    duration: 40,
    playerKeepDestroyedAt: null,
    enemyKeepDestroyedAt: null,
    loot: 4,
    playerEndGold: 11,
    playerSpawned: 3,
    enemySpawned: 0,
    playerDestroyedIds: [],
    enemyDestroyedIds: [],
    frames: [],
    ...overrides,
  }
}

function fields() {
  return {
    search: '',
    origin: 'human',
    round: '',
    wins: '',
    losses: '',
    runId: '',
    rulesVersion: '',
    balanceFingerprint: '',
    outcome: '',
    recording: '',
    sort: 'capturedAt',
    direction: 'desc',
    pageSize: '50',
  }
}

function originAt(index: number): 'human' | 'ai' | 'scripted' {
  if (index % 5 === 0) return 'scripted'
  if (index % 7 === 0) return 'ai'
  return 'human'
}

function runIdAt(index: number): string {
  if (index === 0) return 'run-scripted-only'
  const origin = originAt(index)
  if (origin === 'ai') return `run-ai-${index % 10}`
  return `run-h-${index % 50}`
}

function expectedRuns(count: number): { humanRuns: number; progression: number } {
  const human = new Set<string>()
  const ai = new Set<string>()
  for (let index = 0; index < count; index += 1) {
    const origin = originAt(index)
    const runId = runIdAt(index)
    if (origin === 'human') human.add(runId)
    if (origin === 'ai') ai.add(runId)
  }
  return { humanRuns: human.size, progression: human.size + ai.size }
}

function distinctRunFile(count: number): SnapshotLibraryFile {
  const contents: SnapshotLibraryFile['contents'] = []
  const occurrences: SnapshotLibraryFile['occurrences'] = []
  for (let index = 0; index < count; index += 1) {
    const contentId = `city-${String(index).padStart(3, '0')}`
    contents.push({
      contentId,
      content: {
        schemaVersion: 1,
        rulesVersion: RULES_VERSION,
        balanceFingerprint: 'cd'.repeat(32),
        round: index + 1,
        wins: 0,
        losses: 0,
        gold: index,
        nextId: 2,
        buildings: [
          {
            id: `farm-${index}`,
            kind: 'farm',
            x: index % 20,
            y: 0,
            w: 1,
            h: 1,
            rot: 0,
            facing: 0,
            cells: [{ x: index % 20, y: 0 }],
            scarred: false,
            locked: false,
          },
        ],
      },
    })
    occurrences.push({
      occurrenceId: `occ-${String(index).padStart(3, '0')}`,
      contentId,
      runId: `run-${String(index).padStart(3, '0')}`,
      capturedAt: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
      origin: { type: 'human' },
      appVersion: APP,
    })
  }
  return {
    formatVersion: 1,
    appVersion: APP,
    exportedAt: EXPORTED_AT,
    contents,
    occurrences,
    battles: [],
    balances: [],
    archive: [],
  }
}

function bigFile(count: number): SnapshotLibraryFile {
  const contents: SnapshotLibraryFile['contents'] = []
  for (let index = 0; index < 100; index += 1) {
    contents.push({
      contentId: `c${index}`,
      content: {
        schemaVersion: 1,
        rulesVersion: RULES_VERSION,
        balanceFingerprint: 'ab'.repeat(32),
        round: (index % 9) + 1,
        wins: index % 3,
        losses: index % 2,
        gold: index,
        nextId: 2,
        buildings: [
          {
            id: 'b',
            kind: 'farm',
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            rot: 0,
            facing: 0,
            cells: [{ x: 0, y: 0 }],
            scarred: false,
            locked: true,
          },
        ],
      },
    })
  }
  const occurrences: SnapshotLibraryFile['occurrences'] = []
  for (let index = 0; index < count; index += 1) {
    const originType = originAt(index)
    const origin: SnapshotOrigin =
      originType === 'human' ? { type: 'human' } : { type: originType, agent: originType === 'ai' ? 'heuristic' : 'rival' }
    const runId = runIdAt(index)
    occurrences.push({
      occurrenceId: `o${String(index).padStart(5, '0')}`,
      contentId: `c${index % 100}`,
      runId,
      capturedAt: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
      origin,
      appVersion: APP,
    })
  }
  return {
    formatVersion: 1,
    appVersion: APP,
    exportedAt: EXPORTED_AT,
    contents,
    occurrences,
    battles: [],
    balances: [],
    archive: [],
  }
}
