import Phaser from 'phaser'
import {
  createCommitController,
  firstOutputIssue,
  type CommitController,
  type CommitResult,
} from '../../../recording'
import { executeCommand } from '../../../sim/commands'
import type { RunState } from '../../../sim/types'
import { TILE } from '../../draw'
import type { FightSceneData } from '../../fightScene'
import { gameRecorder, openGameLibrary } from '../../snapshotLibrary'
import { TerritoryCamera, type CameraOptions } from '../camera'
import landModule from '../land/module'
import { territoryDevModules } from '../devModules'
import { bindTerritoryInput } from '../input'
import { createTerritoryHost, type TerritoryModule } from '../interaction'
import type { TerritoryHost } from '../interaction'
import { TerritoryRenderer } from '../renderer'
import { createPlayHud, type PlayHudSnapshot } from './hud'
import { canExecuteBuildEdits, derivePlayUiState, resolveFailedCommitOutcome } from './lifecycle'
import type { PlayUiBridge } from './playUi'
import { mountTerrainSidebarShell } from './terrainSidebar'
import { mountUnifiedShop } from './unifiedShop'
import { proceduralOpponentSelector } from './opponent'
import { createProceduralPlayRun } from './run'

export class ProceduralPlayScene extends Phaser.Scene {
  private run!: RunState
  private readonly controller: CommitController = createCommitController()
  private readonly modules: readonly TerritoryModule[]
  private failure = ''
  private host: TerritoryHost | undefined
  private refreshHud: (() => void) | undefined
  private playHudHeader: HTMLElement | null = null
  private runEpoch = 0
  /** Build-phase snapshot taken immediately before the first commitCity on Ready. */
  private editableBeforeReady: RunState | null = null

  constructor(private readonly cameraOptions?: CameraOptions) {
    super('procedural-play')
    this.modules = [...territoryDevModules(null).filter(module => module.id !== 'market'), landModule]
  }

  init(data: { run?: RunState; fresh?: boolean }) {
    this.runEpoch++
    if (data.run && !data.fresh) {
      this.run = data.run
      this.failure = ''
      this.controller.reset()
      if (this.run.phase !== 'build') {
        const opened = executeCommand(this.run, { type: 'beginBuildPhase' })
        if (!opened.ok && !this.run.over) throw new Error(opened.message)
        if (opened.ok) this.run = opened.run
      }
    } else {
      this.controller.reset()
      this.failure = ''
      this.run = createProceduralPlayRun()
    }
  }

  private mapViewport(header: HTMLElement) {
    const { width, height } = this.scale.gameSize
    const y = Math.max(0, Math.min(height - 1, Math.ceil(header.getBoundingClientRect().height)))
    let bottom = 0
    const dock = document.querySelector<HTMLElement>('[data-shop-dock]:not([hidden])')
    if (dock) bottom = Math.ceil(dock.getBoundingClientRect().height)
    let right = 0
    const sidebar = document.querySelector<HTMLElement>('[data-terrain-sidebar]:not([data-collapsed="true"])')
    if (sidebar) right = Math.ceil(sidebar.getBoundingClientRect().width)
    return { x: 0, y, w: Math.max(1, width - right), h: Math.max(1, height - y - bottom) }
  }

  create() {
    const lifetime = new AbortController()
    const { signal } = lifetime
    const resizeViewport = () => {
      if (this.playHudHeader) this.host?.resize(this.mapViewport(this.playHudHeader))
    }
    const playBridge: PlayUiBridge = {
      proceduralPlay: true,
      sidebarHost: document.createElement('div'),
      shopDockHost: document.createElement('div'),
      unifiedShop: null,
      market: null,
      buildings: null,
      terrain: null,
      requestViewportResize: resizeViewport,
    }
    const hud = createPlayHud({
      onReady: () => void this.ready(),
      onNewRun: () => this.startNewRun(),
      onExplorer: () => undefined,
    }, signal)
    playBridge.sidebarHost = hud.sidebarHost
    playBridge.shopDockHost = hud.root
    this.playHudHeader = hud.header
    const terrainSidebar = mountTerrainSidebarShell(signal, resizeViewport)
    hud.sidebarHost.append(terrainSidebar.root)
    const camera = this.cameras.main
    const viewport = () => this.mapViewport(hud.header)
    const renderer = new TerritoryRenderer(this)
    let detachInput: (() => void) | undefined
    let observer: ResizeObserver | undefined

    const uiSnapshot = (): PlayHudSnapshot => ({
      ...derivePlayUiState(this.run, this.controller),
      run: this.run,
      recordingDetail: this.recordingDetail(),
    })

    const syncHud = () => {
      hud.update(uiSnapshot())
      const ui = derivePlayUiState(this.run, this.controller)
      playBridge.unifiedShop?.sync(this.run, ui.editingAllowed)
    }

    const canEdit = () => canExecuteBuildEdits(this.run, this.controller.busy)

    this.refreshHud = syncHud

    const resize = () => this.host?.resize(viewport())
    const dispose = () => {
      this.events.off(Phaser.Scenes.Events.SHUTDOWN, dispose)
      this.events.off(Phaser.Scenes.Events.DESTROY, dispose)
      this.scale.off(Phaser.Scale.Events.RESIZE, resize)
      observer?.disconnect()
      lifetime.abort()
      this.runEpoch++
      try {
        detachInput?.()
        this.host?.dispose()
      } finally {
        this.host = undefined
        renderer.dispose()
        hud.dispose()
      }
    }
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, dispose)
    this.events.once(Phaser.Scenes.Events.DESTROY, dispose)

    try {
      syncHud()
      const unifiedShop = mountUnifiedShop(playBridge, signal)
      playBridge.unifiedShop = unifiedShop
      playBridge.shopDockHost.append(unifiedShop.dock)

      this.host = createTerritoryHost({
        run: this.run,
        camera: new TerritoryCamera(viewport(), this.cameraOptions),
        tileSize: TILE,
        canEdit,
        playUi: playBridge,
        renderRun: (run) => {
          this.run = run
          renderer.render(run)
          syncHud()
          const dock = document.querySelector('[data-shop-dock]')
          if (dock instanceof HTMLElement && observer) observer.observe(dock)
          resize()
        },
        renderCamera: ({ viewport, center, zoom }) => {
          camera.setViewport(viewport.x, viewport.y, viewport.w, viewport.h)
          camera.setZoom(zoom).centerOn(center.x, center.y)
        },
        renderOverlays: (layers) => renderer.renderOverlays(layers),
        modeChanged: (mode) => {
          hud.pan.setAttribute('aria-pressed', String(mode === 'camera'))
        },
        showStatus: (message) => {
          if (message) this.failure = ''
          hud.status(message)
          syncHud()
        },
        mountHud: hud.mount,
        unmountHud: hud.unmount,
      }, this.modules)
      resize()
      this.host.camera.fit()
      hud.fit.addEventListener('click', () => this.host?.camera.fit(true), { signal })
      hud.pan.addEventListener('click', () => this.host?.togglePanMode(), { signal })
      detachInput = bindTerritoryInput(this.game.canvas, hud.root, this.host, () => ({
        w: this.scale.gameSize.width,
        h: this.scale.gameSize.height,
      }), { editsEnabled: canEdit })
      this.scale.on(Phaser.Scale.Events.RESIZE, resize)
      observer = new ResizeObserver(resize)
      observer.observe(hud.header)
      observer.observe(hud.root)
      observer.observe(unifiedShop.dock)
      observer.observe(terrainSidebar.root)
      void openGameLibrary().catch(() => undefined)
    } catch (error) {
      hud.status(error instanceof Error ? error.message : String(error))
      hud.fit.disabled = hud.pan.disabled = true
    }
  }

  private cancelInteraction() {
    this.host?.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
  }

  private recordingDetail(): string {
    if (this.failure) return this.failure
    if (this.run.over) {
      return this.run.endReason === 'win-cap' ? 'Run complete — victory cap reached.' : 'Run complete — loss cap reached.'
    }
    if (this.controller.busy) return 'Preparing opponent and recording battle…'
    if (this.controller.pending && this.run.phase === 'committed') {
      return 'Recording failed — use Retry save. City edits stay locked until the battle is stored or you start a new run.'
    }
    return ''
  }

  private async ready() {
    const ui = derivePlayUiState(this.run, this.controller)
    if (!ui.readyEnabled) return
    const epoch = this.runEpoch
    const priorEditable = this.run
    if (!this.controller.pending) {
      const issue = firstOutputIssue(this.run.city, this.run.rules)
      if (issue) {
        this.failure = issue.issue === 'occupied'
          ? 'A military output is blocked — fix it before Ready.'
          : 'A military output is out of bounds — fix it before Ready.'
        this.refreshHud?.()
        return
      }
    }
    this.cancelInteraction()
    this.failure = ''
    if (this.run.phase === 'build' && !this.controller.pending) {
      this.editableBeforeReady = this.run
      const committed = executeCommand(this.run, { type: 'commitCity' })
      if (!committed.ok) {
        hudSetStatus(committed.message)
        this.refreshHud?.()
        return
      }
      this.syncRun(committed.run)
    }
    this.refreshHud?.()
    const rules = this.run.rules
    const pending = this.controller.commit(() => gameRecorder(rules.config), {
      run: this.run,
      runId: this.run.runKey,
      origin: { type: 'human' },
      selectOpponent: proceduralOpponentSelector(this.run.city, rules),
    })
    void pending.then((result) => {
      if (epoch !== this.runEpoch) return
      if (result.status === 'invalid') this.syncRun(priorEditable)
      this.afterCommit(result)
    })
  }

  private afterCommit(result: CommitResult) {
    if (result.status === 'ignored' || result.status === 'duplicate') {
      this.refreshHud?.()
      return
    }
    if (result.status === 'refused') {
      this.failure = result.code === 'run-complete' ? 'The run is over.' : 'That battle cannot be recorded now.'
      this.syncRun(result.run)
      return
    }
    if (result.status === 'rejected') {
      this.failure = ''
      this.cancelInteraction()
      hudSetStatus(result.message)
      this.syncRun(result.run)
      return
    }
    if (result.status === 'invalid') {
      this.failure = 'A military building has an invalid output.'
      this.syncRun(result.run)
      return
    }
    if (result.status === 'failed') {
      const outcome = resolveFailedCommitOutcome({
        error: result.error,
        run: result.run,
        pending: this.controller.pending,
        editableBeforeReady: this.editableBeforeReady,
      })
      if (outcome.clearEditableSnapshot) this.editableBeforeReady = null
      this.syncRun(outcome.run)
      this.failure = outcome.failure
      this.refreshHud?.()
      return
    }
    this.syncRun(result.run)
    this.failure = ''
    this.editableBeforeReady = null
    const battle = executeCommand(result.run, { type: 'beginBattle', recordId: result.attempt.battleId })
    if (!battle.ok) {
      this.failure = battle.message
      this.refreshHud?.()
      return
    }
    const data: FightSceneData = {
      run: battle.run,
      enemy: result.enemy,
      fight: result.fight,
      returnScene: 'procedural-play',
    }
    this.scene.start('fight', data)
  }

  private syncRun(next: RunState) {
    this.run = next
    this.host?.replaceRun(next)
    this.refreshHud?.()
  }

  private startNewRun() {
    if (!derivePlayUiState(this.run, this.controller).newRunEnabled) return
    this.runEpoch++
    this.controller.reset()
    this.scene.start('procedural-play', { fresh: true })
  }
}

function hudSetStatus(message: string) {
  const el = document.querySelector('.territory-play .territory-status')
  if (el) el.textContent = message
}
