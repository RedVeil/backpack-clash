/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import { createMemoryDatabase, openMemoryLibrary } from '../../../persistence'
import { createCommitController } from '../../../recording/commit'
import { BattleRecorder } from '../../../recording/recorder'
import { evaluateCommand, executeCommand } from '../../../sim/commands'
import { formatSeed } from '../../../sim/rng'
import { RULES_VERSION } from '../../../snapshot'
import { TerritoryCamera } from '../camera'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import buildingsModule from '../buildings/module'
import marketModule from '../market/module'
import terrainModule from '../terrain/module'
import { proceduralOpponentSelector } from './opponent'
import { createProceduralPlayRun } from './run'

function combinedHarness(seed = formatSeed(42)) {
  let run = createProceduralPlayRun()
  run = { ...run, seed, runKey: `test-${seed}` }
  const camera = new TerritoryCamera({ x: 0, y: 72, w: 900, h: 520 })
  const status = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  const hud = new Map<string, Map<'tools' | 'panel', HTMLElement>>()
  const mountHud = (owner: string, slot: 'tools' | 'panel') => {
    const owned = hud.get(owner) ?? new Map()
    let node = owned.get(slot)
    if (!node) {
      node = document.createElement('div')
      node.dataset.territoryModule = owner
      owned.set(slot, node)
    }
    hud.set(owner, owned)
    return node
  }
  let buildings!: InteractionContext<'buildings'>
  const modules: TerritoryModule[] = [
    { id: 'buildings', mount(c) { buildings = c as InteractionContext<'buildings'>; return buildingsModule.mount(c as InteractionContext<'buildings'>) } },
    { id: 'market', mount(c) { return marketModule.mount(c as InteractionContext<'market'>) } },
    { id: 'terrain', mount(c) { return terrainModule.mount(c as InteractionContext<'terrain'>) } },
  ]
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun(next) { run = next },
    renderCamera: vi.fn(),
    showStatus: status,
    modeChanged: vi.fn(),
    renderOverlays(layers) {
      drawn = [...layers].map((layer) => [...layer]).filter((layer) => layer.length > 0)
    },
    mountHud,
    unmountHud: vi.fn(),
  }, modules)
  return {
    get run() { return run },
    buildings,
    host,
    status,
    drawn: () => drawn,
  }
}

function recorderFor(run: ReturnType<typeof createProceduralPlayRun>) {
  const library = openMemoryLibrary(createMemoryDatabase())
  return new BattleRecorder(library, {
    now: () => '2026-12-10T00:00:00.000Z',
    newId: () => { throw new Error('commitment-derived ids') },
  }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
}

describe('procedural play integration', () => {
  it('starts a fresh run without fixture buildings', () => {
    const run = createProceduralPlayRun()
    expect(run.phase).toBe('build')
    expect(run.city.buildings).toHaveLength(1)
    expect(run.city.buildings[0]!.kind).toBe('keep')
    expect(run.market.state.offers.length).toBeGreaterThan(0)
    expect(run.shop.kinds.length).toBeGreaterThan(1)
  })

  it('switches modules through the interaction host', () => {
    const h = combinedHarness()
    h.buildings.activate('building-placement')
    expect(h.host.mode).toBe('building-placement')
    h.host.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    expect(h.host.mode).toBe('inspect')
  })

  it('synchronizes gold across modules after a command', () => {
    const h = combinedHarness(formatSeed(11))
    const tile = findLegalWall(h)
    const before = h.run.city.gold
    const wall = h.buildings.execute({ type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 })
    expect(wall.ok).toBe(true)
    expect(h.run.city.gold).toBeLessThan(before)
  })

  it('runs ready, records, settles and opens the next build phase', async () => {
    const h = combinedHarness(formatSeed(99))
    const wallTile = findLegalWall(h)
    executeCommand(h.run, { type: 'placeBuilding', kind: 'wall', x: wallTile.x, y: wallTile.y, rot: 0, facing: 0 })
    const controller = createCommitController()
    const commit = await controller.commit(async () => recorderFor(h.run), {
      run: h.run,
      runId: h.run.runKey,
      origin: { type: 'human' },
      selectOpponent: proceduralOpponentSelector(h.run.rules),
    })
    expect(['recorded', 'recovered']).toContain(commit.status)
    if (commit.status !== 'recorded' && commit.status !== 'recovered') return
    const battle = executeCommand(commit.run, { type: 'beginBattle', recordId: commit.attempt.battleId })
    expect(battle.ok).toBe(true)
    const settled = executeCommand(battle.run, {
      type: 'applyBattleResult',
      fight: commit.fight,
      battleId: battle.run.commitment?.id ?? '',
    })
    expect(settled.ok).toBe(true)
    const next = executeCommand(settled.run, { type: 'beginBuildPhase' })
    expect(next.ok).toBe(true)
    expect(next.run.round).toBe(2)
    expect(next.run.phase).toBe('build')
  })

  it('advances multiple rounds while retaining buildings', async () => {
    let run = createProceduralPlayRun()
    run = { ...run, seed: formatSeed(7), runKey: 'multi-round' }
    const controller = createCommitController()
    for (let battle = 0; battle < 2; battle++) {
      const tile = findLegalWallOn(run)
      const wall = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 })
      if (wall.ok) run = wall.run
      const commit = await controller.commit(async () => recorderFor(run), {
        run,
        runId: run.runKey,
        origin: { type: 'human' },
        selectOpponent: proceduralOpponentSelector(run.rules),
      })
      expect(['recorded', 'recovered']).toContain(commit.status)
      if (commit.status !== 'recorded' && commit.status !== 'recovered') break
      controller.reset()
      run = executeCommand(commit.run, { type: 'beginBattle', recordId: commit.attempt.battleId }).run
      run = executeCommand(run, {
        type: 'applyBattleResult',
        fight: commit.fight,
        battleId: run.commitment?.id ?? '',
      }).run
      run = executeCommand(run, { type: 'beginBuildPhase' }).run
    }
    expect(run.round).toBeGreaterThanOrEqual(3)
    expect(run.city.buildings.length).toBeGreaterThan(1)
  })
})

function findLegalWall(h: ReturnType<typeof combinedHarness>) {
  return findLegalWallOn(h.run)
}

function findLegalWallOn(run: ReturnType<typeof createProceduralPlayRun>) {
  for (let y = -6; y < 10; y++) {
    for (let x = -6; x < 10; x++) {
      const quote = evaluateCommand(run, { type: 'placeBuilding', kind: 'wall', x, y, rot: 0, facing: 0 })
      if (quote.legal) return { x, y }
    }
  }
  throw new Error('No legal wall placement')
}