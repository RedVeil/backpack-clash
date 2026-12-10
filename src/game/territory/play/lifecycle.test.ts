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
import buildingsModule from '../buildings/module'
import marketModule from '../market/module'
import terrainModule from '../terrain/module'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import { canExecuteBuildEdits, derivePlayUiState } from './lifecycle'
import { proceduralOpponentSelector } from './opponent'
import { createProceduralPlayRun } from './run'

describe('procedural play lifecycle UI', () => {
  it('enables Ready during build and Retry save when recording failed', () => {
    let run = createProceduralPlayRun({ seed: formatSeed(3), runKey: 'lifecycle' })
    const controller = createCommitController()
    expect(derivePlayUiState(run, controller).readyEnabled).toBe(true)
    expect(derivePlayUiState(run, controller).readyLabel).toBe('Ready')
    expect(derivePlayUiState(run, controller).newRunEnabled).toBe(true)

    run = executeCommand(run, { type: 'commitCity' }).run
    controller.reset()
    const pending = { busy: true, pending: true }
    expect(derivePlayUiState(run, pending).readyEnabled).toBe(false)
    expect(derivePlayUiState(run, pending).readyLabel).toBe('Saving…')
    expect(derivePlayUiState(run, pending).editingAllowed).toBe(false)

    const failedPending = { busy: false, pending: true }
    expect(derivePlayUiState(run, failedPending).readyEnabled).toBe(true)
    expect(derivePlayUiState(run, failedPending).readyLabel).toBe('Retry save')
    expect(derivePlayUiState(run, failedPending).editingAllowed).toBe(false)
  })

  it('allows New run after run.over while idle', () => {
    const run = { ...createProceduralPlayRun({ seed: formatSeed(5), runKey: 'over' }), over: true, endReason: 'win-cap' as const }
    expect(derivePlayUiState(run, { busy: false, pending: false }).newRunEnabled).toBe(true)
    expect(derivePlayUiState(run, { busy: false, pending: false }).readyEnabled).toBe(false)
  })

  it('retries storage failure without changing prepared matchup', async () => {
    const seed = formatSeed(21)
    let run = createProceduralPlayRun({ seed, runKey: 'retry' })
    const tile = findLegalWall(run)
    run = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 }).run
    const library = openMemoryLibrary(createMemoryDatabase())
    const recorder = new BattleRecorder(library, {
      now: () => '2026-12-10T00:00:00.000Z',
      newId: () => { throw new Error('ids from commitment') },
    }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
  const selector = proceduralOpponentSelector(run.city, run.rules)
    const controller = createCommitController()
    run = executeCommand(run, { type: 'commitCity' }).run
    const write = library.commitBattle.bind(library)
    vi.spyOn(library, 'commitBattle').mockImplementationOnce(async () => {
      throw new Error('disk full')
    })
    const first = await controller.commit(async () => recorder, {
      run,
      runId: run.runKey,
      origin: { type: 'human' },
      selectOpponent: selector,
    })
    expect(first.status).toBe('failed')
    if (first.status !== 'failed') throw new Error('expected storage failure')
    expect(first.run.phase).toBe('committed')
    expect(first.attempt).not.toBeNull()
    const firstAttempt = first.attempt!
    expect(derivePlayUiState(first.run, controller).readyEnabled).toBe(true)

    vi.mocked(library.commitBattle).mockImplementation(write)
    const second = await controller.commit(async () => recorder, {
      run: first.run,
      runId: run.runKey,
      origin: { type: 'human' },
      selectOpponent: selector,
    })
    expect(['recorded', 'recovered']).toContain(second.status)
    if (second.status !== 'recorded' && second.status !== 'recovered') throw new Error('retry failed')
    expect(second.attempt.prepared).toBe(firstAttempt.prepared)
    expect(second.fight).toBe(firstAttempt.fight)
  })

  it('blocks host edits while busy or committed and allows camera escape', () => {
    const controller = createCommitController()
    const h = editHarness(createProceduralPlayRun({ seed: formatSeed(8), runKey: 'guard' }), (run) =>
      canExecuteBuildEdits(run, controller.busy))
    const tile = findLegalWall(h.run)
    h.buildings.activate('building-placement')
    expect(h.buildings.execute({ type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y, rot: 0, facing: 0 }).ok).toBe(true)

    controller.reset()
    let run = executeCommand(h.run, { type: 'commitCity' }).run
    h.host.replaceRun(run)
    expect(h.buildings.execute({ type: 'placeBuilding', kind: 'wall', x: tile.x + 1, y: tile.y, rot: 0, facing: 0 }).ok).toBe(false)

    h.buildings.activate('building-placement')
    expect(h.host.mode).toBe('inspect')

    h.host.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    h.host.camera.pan({ x: 4, y: 0 })
    h.host.dispose()
  })
})

function editHarness(
  initial: ReturnType<typeof createProceduralPlayRun>,
  canEdit: (run: ReturnType<typeof createProceduralPlayRun>) => boolean,
) {
  const state = { run: initial }
  const camera = new TerritoryCamera({ x: 0, y: 72, w: 900, h: 520 })
  let buildings!: InteractionContext<'buildings'>
  const modules: TerritoryModule[] = [
    { id: 'buildings', mount(c) { buildings = c as InteractionContext<'buildings'>; return buildingsModule.mount(c as InteractionContext<'buildings'>) } },
    { id: 'market', mount(c) { return marketModule.mount(c as InteractionContext<'market'>) } },
    { id: 'terrain', mount(c) { return terrainModule.mount(c as InteractionContext<'terrain'>) } },
  ]
  const host = createTerritoryHost({
    run: state.run,
    camera,
    tileSize: 16,
    canEdit: () => canEdit(state.run),
    renderRun(next) { state.run = next },
    renderCamera: vi.fn(),
    showStatus: vi.fn(),
    modeChanged: vi.fn(),
    renderOverlays: () => undefined,
    mountHud: () => document.createElement('div'),
    unmountHud: vi.fn(),
  }, modules)
  return { get run() { return state.run }, buildings, host }
}

function findLegalWall(run: ReturnType<typeof createProceduralPlayRun>) {
  for (let y = -6; y < 10; y++) {
    for (let x = -6; x < 10; x++) {
      const quote = evaluateCommand(run, { type: 'placeBuilding', kind: 'wall', x, y, rot: 0, facing: 0 })
      if (quote.legal) return { x, y }
    }
  }
  throw new Error('No legal wall placement')
}