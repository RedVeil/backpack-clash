/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { mountSnapshotExplorer } from '../../../explorer/mount'
import { isPurchaseFrontier, mapTiles } from '../../../territory/fullMap'
import { landPrice } from '../../../sim/tileLand'
import { ownedTiles } from '../../../territory'
import { createMemoryDatabase, openMemoryLibrary } from '../../../persistence'
import { createCommitController } from '../../../recording/commit'
import { BattleRecorder } from '../../../recording/recorder'
import { replayBattle } from '../../../recording/replay'
import { evaluateCommand, executeCommand } from '../../../sim/commands'
import { formatSeed } from '../../../sim/rng'
import { RULES_VERSION } from '../../../snapshot'
import { TerritoryCamera } from '../camera'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import buildingsModule from '../buildings/module'
import terrainModule from '../terrain/module'
import { canExecuteBuildEdits, derivePlayUiState } from './lifecycle'
import { proceduralOpponentSelector } from './opponent'
import { createProceduralPlayRun } from './run'

const disposers: Array<() => void> = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
})

function combinedHarness(seed = formatSeed(42)) {
  const state = { run: createProceduralPlayRun({ seed, runKey: `test-${seed}` }) }
  const camera = new TerritoryCamera({ x: 0, y: 72, w: 900, h: 520 })
  const status = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  const hud = new Map<string, Map<'tools' | 'panel', HTMLElement>>()
  const controller = createCommitController()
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
  let terrain!: InteractionContext<'terrain'>
  const modules: TerritoryModule[] = [
    { id: 'buildings', mount(c) { buildings = c as InteractionContext<'buildings'>; return buildingsModule.mount(c as InteractionContext<'buildings'>) } },
    { id: 'terrain', mount(c) { terrain = c as InteractionContext<'terrain'>; return terrainModule.mount(c as InteractionContext<'terrain'>) } },
  ]
  const host = createTerritoryHost({
    run: state.run,
    camera,
    tileSize: 16,
    canEdit: () => canExecuteBuildEdits(state.run, controller.busy),
    renderRun(next) { state.run = next },
    renderCamera: vi.fn(),
    showStatus: status,
    modeChanged: vi.fn(),
    renderOverlays(layers) {
      drawn = [...layers].map((layer) => [...layer]).filter((layer) => layer.length > 0)
    },
    mountHud,
    unmountHud: vi.fn(),
  }, modules)
  disposers.push(() => host.dispose())
  return {
    get run() { return state.run },
    set run(next) { state.run = next; host.replaceRun(next) },
    buildings,
    terrain,
    host,
    controller,
    status,
    ui: () => derivePlayUiState(state.run, controller),
    drawn: () => drawn,
  }
}

function recorderFor(run: ReturnType<typeof createProceduralPlayRun>, library = openMemoryLibrary(createMemoryDatabase())) {
  return {
    library,
    recorder: new BattleRecorder(library, {
      now: () => '2026-12-10T00:00:00.000Z',
      newId: () => { throw new Error('commitment-derived ids') },
    }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config }),
  }
}

describe('procedural play integration', () => {
  it('starts a fresh run without fixture buildings', () => {
    const run = createProceduralPlayRun({ seed: formatSeed(1), runKey: 'fresh' })
    expect(run.phase).toBe('build')
    expect(run.city.buildings).toHaveLength(1)
    expect(run.city.buildings[0]!.kind).toBe('keep')
    expect(run.market.state.offers).toHaveLength(0)
    expect(run.city.territory.map).toMatchObject({ width: 21, height: 21, neutralWidth: 6 })
    expect(run.shop.kinds.length).toBeGreaterThan(1)
  })

  it('switches modules through the interaction host', () => {
    const h = combinedHarness()
    h.buildings.activate('building-placement')
    expect(h.host.mode).toBe('building-placement')
    h.host.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    expect(h.host.mode).toBe('inspect')
    h.terrain.activate('terrain-clearing')
    expect(h.host.mode).toBe('terrain-clearing')
  })

  it('synchronizes gold across modules after a command', () => {
    const h = combinedHarness(formatSeed(11))
    const tile = findLegalWall(h.run)
    const before = h.run.city.gold
    const wall = h.buildings.execute({ type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 })
    expect(wall.ok).toBe(true)
    expect(h.run.city.gold).toBeLessThan(before)
  })

  it('buys land and places a building on acquired tiles', () => {
    const h = combinedHarness(formatSeed(12))
    const tile = purchasableGrass(h.run)
    const bought = h.buildings.execute({ type: 'buyTile', x: tile.x, y: tile.y, expectedPrice: landPrice(h.run).price })
    expect(bought.ok).toBe(true)
    expect(h.run.city.territory.map?.acquired).toBe(1)
    const wall = h.buildings.execute({ type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 })
    expect(wall.ok).toBe(true)
  })

  it('clears terrain then constructs', () => {
    const h = combinedHarness(formatSeed(13))
    const forest = ownedTiles(h.run.city.territory).find((t) => t.terrain === 'forest')
    expect(forest).toBeDefined()
    h.terrain.activate('terrain-clearing')
    const cleared = h.terrain.execute({ type: 'clearTerrain', x: forest!.x, y: forest!.y })
    expect(cleared.ok).toBe(true)
    const tile = findLegalWall(h.run)
    const wall = h.buildings.execute({ type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 })
    expect(wall.ok).toBe(true)
  })

  it('runs ready, records, settles and opens the next build phase', async () => {
    const h = combinedHarness(formatSeed(99))
    const wallTile = findLegalWall(h.run)
    const placed = executeCommand(h.run, { type: 'placeBuilding', kind: 'wall', x: wallTile.x, y: wallTile.y, rot: 0, facing: 0 })
    expect(placed.ok).toBe(true)
    h.run = placed.run
    const { recorder } = recorderFor(h.run)
    h.run = executeCommand(h.run, { type: 'commitCity' }).run
    expect(h.ui().readyEnabled).toBe(false)
    const commit = await h.controller.commit(async () => recorder, {
      run: h.run,
      runId: h.run.runKey,
      origin: { type: 'human' },
      selectOpponent: proceduralOpponentSelector(h.run.city, h.run.rules),
    })
    expect(['recorded', 'recovered']).toContain(commit.status)
    if (commit.status !== 'recorded' && commit.status !== 'recovered') throw new Error('commit failed')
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

  it('advances multiple rounds while retaining buildings and library history', async () => {
    const seed = formatSeed(7)
    let run = createProceduralPlayRun({ seed, runKey: 'multi-round' })
    const purchased = purchasableGrass(run)
    const bought = executeCommand(run, { type: 'buyTile', x: purchased.x, y: purchased.y, expectedPrice: 2 })
    if (!bought.ok) throw new Error(bought.message)
    run = bought.run
    const geometry = run.city.territory.map
    const { library, recorder } = recorderFor(run)
    const controller = createCommitController()
    for (let battle = 0; battle < 2; battle++) {
      const tile = findLegalWallOn(run)
      const wall = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 })
      expect(wall.ok).toBe(true)
      run = wall.run
      run = executeCommand(run, { type: 'commitCity' }).run
      const commit = await controller.commit(async () => recorder, {
        run,
        runId: run.runKey,
        origin: { type: 'human' },
        selectOpponent: proceduralOpponentSelector(run.city, run.rules),
      })
      expect(['recorded', 'recovered']).toContain(commit.status)
      if (commit.status !== 'recorded' && commit.status !== 'recovered') throw new Error('recording failed')
      controller.reset()
      run = executeCommand(commit.run, { type: 'beginBattle', recordId: commit.attempt.battleId }).run
      run = executeCommand(run, {
        type: 'applyBattleResult',
        fight: commit.fight,
        battleId: run.commitment?.id ?? '',
      }).run
      run = executeCommand(run, { type: 'beginBuildPhase' }).run
    }
    expect(run.city.territory.map).toBe(geometry)
    expect(run.round).toBeGreaterThanOrEqual(3)
    expect(run.city.buildings.length).toBeGreaterThan(1)
    expect((await library.queryBattles()).length).toBe(2)

    const root = document.createElement('div')
    document.body.append(root)
    disposers.push(() => root.remove())
    mountSnapshotExplorer({ root, library, appVersion: 'test' })
    const replay = await replayBattle(library, (await library.queryBattles())[0]!.battleId)
    if (!replay.ok) throw new Error(replay.message)
    expect(replay.player.territory.map).toEqual(geometry)
    expect(replay.enemy.territory.map).toBeDefined()
    expect(replay.record.rulesVersion).toBe('procedural-combat:full-map-v2-attack-ranges-v1')
    expect(replay.record.battlefield).toMatchObject({ width: 54, height: 21, separation: 12 })
    const playerOccurrence = await library.getOccurrence(replay.record.playerOccurrenceId)
    expect((await library.getContent(playerOccurrence!.contentId))?.schemaVersion).toBe(3)
  })

  it('ignores stale commit completion after a new run identity', async () => {
    const h = combinedHarness(formatSeed(18))
    const tile = findLegalWall(h.run)
    h.run = executeCommand(h.run, { type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 }).run
    const { recorder } = recorderFor(h.run)
    let resolve!: () => void
    const gate = new Promise<void>((r) => { resolve = r })
    const slow = vi.spyOn(recorder, 'record').mockImplementation(async (request) => {
      await gate
      return BattleRecorder.prototype.record.call(recorder, request)
    })
    h.run = executeCommand(h.run, { type: 'commitCity' }).run
    const firstKey = h.run.runKey
    const pending = h.controller.commit(async () => recorder, {
      run: h.run,
      runId: h.run.runKey,
      origin: { type: 'human' },
      selectOpponent: proceduralOpponentSelector(h.run.city, h.run.rules),
    })
    h.run = createProceduralPlayRun({ seed: formatSeed(19), runKey: 'new-run' })
    resolve()
    const result = await pending
    expect(result.run.runKey).toBe(firstKey)
    expect(h.run.runKey).toBe('new-run')
    slow.mockRestore()
  })
})

function findLegalWall(run: ReturnType<typeof createProceduralPlayRun>) {
  return findLegalWallOn(run)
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

function purchasableGrass(run: ReturnType<typeof createProceduralPlayRun>) {
  const map = run.city.territory.map!
  const tile = mapTiles(map).find(tile => tile.terrain === 'grass' && isPurchaseFrontier(map, tile))
  if (!tile) throw new Error('No purchasable grass.')
  return tile
}
