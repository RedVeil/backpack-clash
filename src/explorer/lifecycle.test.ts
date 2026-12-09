import { describe, expect, it } from 'vitest'
import { createMemoryDatabase, openMemoryLibrary } from '../persistence/index'
import type { SnapshotLibrary, SnapshotLibraryFile } from '../persistence/types'
import {
  RULES_VERSION,
  battleRecordFromFight,
  captureCityContent,
  contentFingerprint,
  createOccurrence,
  fingerprintBalance,
} from '../snapshot/index'
import type { City, FightResult, PlacedBuilding } from '../sim/types'
import { createExplorerOpener } from './gameEntry'
import { createMiniRoot, type MiniEl } from './miniDom'
import { mountSnapshotExplorer } from './mount'
import { legacySquareTerritory } from '../territory/legacy'

const APP = '0.0.1'
const EXPORTED_AT = '2026-12-08T12:00:00.000Z'

describe('snapshot explorer lifecycle', () => {
  it('offers retry and back to game after a failed open, then opens on a later attempt', async () => {
    const root = createMiniRoot()
    let attempts = 0
    let active = true
    let closed = 0
    const opener = createExplorerOpener({
      root: asRoot(root),
      isActive: () => active,
      appVersion: APP,
      onClose: () => {
        closed += 1
        active = false
      },
      openLibrary: async () => {
        attempts += 1
        if (attempts < 3) throw new Error('IndexedDB blocked')
        return openMemoryLibrary()
      },
    })

    await opener.open()
    expect(root.innerHTML).toContain('data-state="error"')
    expect(root.innerHTML).toContain('IndexedDB blocked')
    expect(root.innerHTML).toContain('Retry')
    expect(root.innerHTML).toContain('Back to game')
    root.querySelector('[data-action="close"]')?.click()
    expect(closed).toBe(1)
    expect(root.listenerCount('click')).toBe(0)

    active = true
    await opener.open()
    expect(attempts).toBe(2)
    expect(root.innerHTML).toContain('Retry')

    root.querySelector('[data-action="retry"]')?.click()
    await waitFor(() => root.innerHTML.includes('Snapshot Explorer'))
    expect(attempts).toBe(3)
    expect(root.innerHTML).not.toContain('IndexedDB blocked')
    expect(root.listenerCount('click')).toBe(1)
  })

  it('does not paint an open failure after the explorer has been left', async () => {
    const root = createMiniRoot()
    let active = true
    let rejectOpen: (error: Error) => void = () => {}
    const opener = createExplorerOpener({
      root: asRoot(root),
      isActive: () => active,
      appVersion: APP,
      onClose: () => {
        active = false
      },
      openLibrary: () =>
        new Promise<SnapshotLibrary>((_resolve, reject) => {
          rejectOpen = reject
        }),
    })
    const pending = opener.open()
    active = false
    rejectOpen(new Error('IndexedDB blocked'))
    await pending
    expect(root.innerHTML).not.toContain('Retry')

    active = true
    let opened = false
    const again = createExplorerOpener({
      root: asRoot(root),
      isActive: () => true,
      appVersion: APP,
      onClose: () => {},
      openLibrary: async () => {
        opened = true
        return openMemoryLibrary()
      },
    })
    await again.open()
    await waitFor(() => (root.querySelector('#explorer-list')?.innerHTML ?? '').includes('No snapshots recorded yet.'))
    expect(opened).toBe(true)
  })

  it('keeps filters when the snapshot is on the page and relaxes only the filters that hide a linked city', async () => {
    const library = await pairLibrary()
    const root = createMiniRoot()
    mountSnapshotExplorer({
      root: asRoot(root),
      library,
      appVersion: APP,
      now: () => EXPORTED_AT,
    })
    await waitFor(() => (root.querySelector('#explorer-list')?.innerHTML ?? '').includes('data-occurrence="h1"'))
    const form = required(root, '#explorer-filters')
    required(form, '[name="round"]').value = '1'
    required(form, '[name="wins"]').value = '1'
    form.dispatch('input')
    expect(root.querySelector('#explorer-list')?.innerHTML).toContain('data-occurrence="h1"')
    expect(root.querySelector('#explorer-list')?.innerHTML).not.toContain('data-occurrence="s1"')

    required(root, '[data-occurrence-open="h1"]').click()
    expect(required(form, '[name="origin"]').value).toBe('human')
    expect(required(form, '[name="round"]').value).toBe('1')
    expect(required(form, '[name="wins"]').value).toBe('1')
    expect(required(form, '[name="sort"]').value).toBe('capturedAt')
    expect(root.querySelector('#explorer-detail')?.innerHTML).toContain('win as player')

    required(root, '[data-battle="b1"]').click()
    const battle = root.querySelector('#explorer-detail')?.innerHTML ?? ''
    expect(battle).toContain('Recorded outcome (player)')
    expect(battle).toContain('This city\'s outcome: win')
    expect(battle).toContain('This city\'s outcome: loss')
    required(root, '[data-occurrence-open="s1"]').click()
    expect(required(form, '[name="origin"]').value).toBe('')
    expect(required(form, '[name="round"]').value).toBe('1')
    expect(required(form, '[name="wins"]').value).toBe('')
    expect(required(form, '[name="sort"]').value).toBe('capturedAt')
    expect(root.querySelector('#explorer-detail')?.innerHTML).toContain('loss as enemy')
    expect(root.querySelector('#explorer-runs')?.innerHTML).toBe('')
  })

  it('renders one run page and leaves the hidden tab empty', async () => {
    const root = createMiniRoot()
    mountSnapshotExplorer({
      root: asRoot(root),
      library: libraryReturning(distinctRuns(60)),
      appVersion: APP,
      now: () => EXPORTED_AT,
    })
    await waitFor(() => (root.querySelector('#explorer-list')?.innerHTML.match(/data-occurrence="/g) ?? []).length === 50)
    expect(root.querySelector('#explorer-runs')?.innerHTML).toBe('')
    required(root, '#explorer-tab-runs').click()
    expect(root.querySelector('#explorer-list')?.innerHTML).toBe('')
    expect(root.querySelector('#explorer-detail')?.innerHTML).toBe('')
    const runs = root.querySelector('#explorer-runs')?.innerHTML ?? ''
    expect(runs).toContain('Page 1 of 2')
    expect(runs.match(/data-run="/g)).toHaveLength(50)
    required(root, '[data-run-page="next"]').click()
    const second = root.querySelector('#explorer-runs')?.innerHTML ?? ''
    expect(second).toContain('Page 2 of 2')
    expect(second.match(/data-run="/g)).toHaveLength(10)
    expect(second).not.toContain('run-059')
  })

  it('drops listeners on unmount and does not stack them on a second mount', async () => {
    const empty = await openMemoryLibrary().exportLibrary({ appVersion: APP, exportedAt: EXPORTED_AT })
    let release: (file: SnapshotLibraryFile) => void = () => {}
    const held = {
      exportLibrary: () =>
        new Promise<SnapshotLibraryFile>((resolve) => {
          release = resolve
        }),
    } as unknown as SnapshotLibrary
    const cancelled = createMiniRoot()
    const controller = mountSnapshotExplorer({
      root: asRoot(cancelled),
      library: held,
      appVersion: APP,
      now: () => EXPORTED_AT,
    })
    controller.unmount()
    release(empty)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(cancelled.querySelector('#explorer-list')?.innerHTML).toBe('')
    expect(cancelled.listenerCount('click')).toBe(0)

    let calls = 0
    const library = {
      exportLibrary: async () => {
        calls += 1
        return empty
      },
    } as unknown as SnapshotLibrary
    const root = createMiniRoot()
    mountSnapshotExplorer({ root: asRoot(root), library, appVersion: APP, now: () => EXPORTED_AT })
    await waitFor(() => calls === 1)
    expect(root.listenerCount('click')).toBe(1)
    mountSnapshotExplorer({ root: asRoot(root), library, appVersion: APP, now: () => EXPORTED_AT })
    await waitFor(() => calls === 2)
    expect(root.listenerCount('click')).toBe(1)
    required(root, '[data-action="refresh"]').click()
    await waitFor(() => calls === 3)
    expect(calls).toBe(3)
  })
})

function asRoot(root: MiniEl): HTMLElement {
  return root as unknown as HTMLElement
}

function required(root: MiniEl, selector: string): MiniEl {
  const element = root.querySelector(selector)
  if (!element) throw new Error(`Missing ${selector}`)
  return element
}

function libraryReturning(file: SnapshotLibraryFile | Promise<SnapshotLibraryFile>): SnapshotLibrary {
  return {
    exportLibrary: () => Promise.resolve(file),
  } as unknown as SnapshotLibrary
}

async function waitFor(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (ready()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('Timed out waiting for the explorer.')
}

async function pairLibrary(): Promise<SnapshotLibrary> {
  const library = openMemoryLibrary(createMemoryDatabase())
  const config = { id: 'life', stipend: 1 }
  const fingerprint = fingerprintBalance(config)
  await save(library, 'h1', 'run-h', '2026-12-08T00:00:02Z', fingerprint, config, {
    round: 1,
    wins: 1,
    losses: 0,
    gold: 30,
    origin: { type: 'human' },
  })
  await save(library, 's1', 'run-h', '2026-12-08T00:00:01Z', fingerprint, config, {
    round: 1,
    wins: 0,
    losses: 0,
    gold: 10,
    origin: { type: 'scripted', agent: 'rivalForWins', profile: '1' },
  })
  await library.commitBattle(
    battleRecordFromFight({
      battleId: 'b1',
      playerOccurrenceId: 'h1',
      enemyOccurrenceId: 's1',
      rulesVersion: RULES_VERSION,
      balanceFingerprint: fingerprint,
      seed: null,
      fight: fight(),
    }),
  )
  return library
}

async function save(
  library: SnapshotLibrary,
  occurrenceId: string,
  runId: string,
  capturedAt: string,
  balanceFingerprint: string,
  config: unknown,
  input: {
    round: number
    wins: number
    losses: number
    gold: number
    origin: { type: 'human' } | { type: 'scripted'; agent: string; profile?: string }
  },
): Promise<void> {
  const content = captureCityContent({
    city: city(input.gold),
    round: input.round,
    wins: input.wins,
    losses: input.losses,
    rulesVersion: RULES_VERSION,
    balanceFingerprint,
  })
  await library.commitSnapshot(
    content,
    createOccurrence({
      occurrenceId,
      contentId: contentFingerprint(content),
      runId,
      capturedAt,
      origin: input.origin,
      appVersion: APP,
    }),
    config,
  )
}

function city(gold: number): City {
  const building: PlacedBuilding = {
    id: 'farm-1',
    kind: 'farm',
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    rot: 0,
    facing: 0,
    cells: [{ x: 0, y: 0 }],
    scarred: false,
    locked: false,
  }
  return { gold, nextId: 2, buildings: [building], territory: legacySquareTerritory(30) }
}

function fight(): FightResult {
  return {
    outcome: 'win',
    endReason: 'keeps',
    duration: 10,
    playerKeepDestroyedAt: null,
    enemyKeepDestroyedAt: null,
    loot: 0,
    playerEndGold: 30,
    playerSpawned: 0,
    enemySpawned: 1,
    playerDestroyedIds: [],
    enemyDestroyedIds: [],
    frames: [],
  }
}

function distinctRuns(count: number): SnapshotLibraryFile {
  const contents: SnapshotLibraryFile['contents'] = []
  const occurrences: SnapshotLibraryFile['occurrences'] = []
  for (let index = 0; index < count; index += 1) {
    const contentId = `city-${index}`
    contents.push({
      contentId,
      content: {
        schemaVersion: 1,
        rulesVersion: RULES_VERSION,
        balanceFingerprint: 'ab'.repeat(32),
        round: 1,
        wins: 0,
        losses: 0,
        gold: index,
        nextId: 2,
        buildings: [
          {
            id: 'farm',
            kind: 'farm',
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            rot: 0,
            facing: 0,
            cells: [{ x: 0, y: 0 }],
            scarred: false,
            locked: false,
          },
        ],
      },
    })
    occurrences.push({
      occurrenceId: `occ-${index}`,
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
