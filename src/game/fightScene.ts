import type { ProceduralBattle } from '../sim/battlePreparation'
import Phaser from 'phaser'
import type { UnitKind } from '../balance'
import { requireBuilding, requireUnit, scarCutPercent } from '../sim/catalog'
import { resolveUnitAttackFields } from '../sim/unitAttackFields'
import { pressContinue, type FightSession } from './fightContinue'
import { exportFailureMessage } from '../recording/messages'
import { downloadSnapshotLibrary } from './snapshotLibrary'
import type { City, FightFrame, FightResult, RunState, UnitMark } from '../sim/types'
import { worldBuilding } from '../sim/world'
import { buildingTooltip, unitTooltip } from './buildingInfo'
import { computeKeepFlowFields, computePreparedKeepFlowFields, type KeepFlowView } from '../sim/fight'
import {
  BuildingLabels,
  TILE,
  drawAggroRing,
  drawFlowFieldOverlay,
  drawIntentOverlay,
  drawSandDebug,
  drawUnitAttackFlashes,
  drawLane,
  drawPreparedTerrain,
  focusLaneCamera,
} from './draw'
import { dismissFightOverlay, ensureHud, hideTooltip, placeFightLabels, renderHud, showTooltip } from './hud'

const SPEED = 1.25
type FightCityView = Pick<RunState, 'city' | 'rules' | 'shop' | 'round' | 'wins' | 'losses'>
export type FightSceneData = {
  enemy: City
  fight: FightResult
  returnScene?: 'procedural-play'
} & (
  | { run: RunState; fixture?: boolean }
  | { replay: FightCityView; prepared: ProceduralBattle | null }
)

export class FightScene extends Phaser.Scene {
  private run!: FightCityView
  private session: FightSession | null = null
  private fixture?: boolean
  private returnScene?: 'procedural-play'
  private prepared: ProceduralBattle | null = null
  private enemy!: City
  private fight!: FightResult
  private graphics!: Phaser.GameObjects.Graphics
  private labels!: BuildingLabels
  private elapsed = 0
  private done = false
  private showPaths = false
  private showFields = false
  private flowCache: { frame: number; view: KeepFlowView } | null = null
  private pointer: { x: number; y: number } | null = null
  private hover: { x: number; y: number; side: 0 | 1; kind: UnitKind } | null = null
  private panning = false
  private panX = 0
  private panY = 0
  private exportNote = ''

  constructor() {
    super('fight')
  }

  init(data: FightSceneData) {
    if ('run' in data) {
      this.run = data.run
      this.session = { run: data.run, settling: false }
      this.prepared = data.run.commitment?.procedural?.prepared ?? null
      this.fixture = data.fixture
    } else {
      this.run = data.replay
      this.session = null
      this.prepared = data.prepared
      this.fixture = undefined
    }
    this.enemy = data.enemy
    this.fight = data.fight
    this.returnScene = data.returnScene
    this.elapsed = 0
    this.done = data.fight.duration === 0
    this.showPaths = false
    this.showFields = false
    this.flowCache = null
    this.pointer = null
    this.hover = null
    this.exportNote = ''
  }

  create() {
    if (this.prepared) drawPreparedTerrain(this.add.graphics(), this.prepared.battlefield)
    this.graphics = this.add.graphics()
    this.labels = new BuildingLabels(this)
    const width = this.scale.width
    const height = this.scale.height
    ensureHud({
      onBuy: () => undefined,
      onUpgrade: () => undefined,
      onCycleFacing: () => undefined,
      onReady: () => undefined,
      onRestart: () => {
        hideTooltip()
        this.labels.clear()
        if (this.fixture) window.location.reload()
        else if (!this.session) window.location.assign(location.pathname)
        else this.scene.start('build', { fresh: true })
      },
      onContinue: () => this.continue(),
      onSkip: () => this.finish(),
      onTogglePaths: () => {
        this.showPaths = !this.showPaths
        this.refresh()
      },
      onToggleFields: () => {
        this.showFields = !this.showFields
        this.refresh()
      },
      onExportSnapshots: () => {
        void downloadSnapshotLibrary().then(
          () => {
            this.exportNote = 'Snapshot library exported.'
            this.refresh()
          },
          (error: unknown) => {
            this.exportNote = exportFailureMessage(error)
            this.refresh()
          },
        )
      },
      onRetrySnapshot: () => undefined,
    })
    this.layout(width, height)
    const resize = (size: Phaser.Structs.Size) => this.layout(size.width, size.height)
    this.scale.on('resize', resize)
    this.input.mouse?.disableContextMenu()
    const onSpace = () => this.finish()
    this.input.keyboard?.on('keydown-SPACE', onSpace)
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.button !== 2) return
      this.panning = true
      this.panX = pointer.x
      this.panY = pointer.y
    })
    this.input.on('pointerup', () => {
      this.panning = false
    })
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      this.pointer = { x: pointer.x, y: pointer.y }
      if (!this.panning) return
      const camera = this.cameras.main
      camera.scrollX -= (pointer.x - this.panX) / camera.zoom
      camera.scrollY -= (pointer.y - this.panY) / camera.zoom
      this.panX = pointer.x
      this.panY = pointer.y
    })
    this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      const camera = this.cameras.main
      camera.setZoom(Phaser.Math.Clamp(camera.zoom * (dy > 0 ? 0.9 : 1.1), 0.12, 2.5))
    })
    this.events.once('shutdown', () => {
      this.scale.off('resize', resize)
      this.input.keyboard?.off('keydown-SPACE', onSpace)
      this.labels.clear()
      dismissFightOverlay()
    })
    this.refresh()
    if (this.done) this.drawFrame()
  }

  update(_time: number, delta: number) {
    if (!this.done) {
      this.elapsed += (delta / 1000) * SPEED
      if (this.elapsed >= this.fight.duration) this.finish()
    }
    this.drawFrame()
  }

  private layout(width: number, height: number) {
    const top = 80
    const label = 24
    this.cameras.main.setViewport(0, top + label, width, Math.max(1, height - top - label - 8))
    const geometry = this.prepared
      ? { laneW: this.prepared.width, grid: this.prepared.height }
      : this.run.rules.geometry
    this.cameras.main.setBounds(-TILE, -TILE, (geometry.laneW + 2) * TILE, (geometry.grid + 2) * TILE)
    focusLaneCamera(this.cameras.main, geometry)
    placeFightLabels(top, top)
  }

  private finish() {
    if (this.done) return
    this.elapsed = this.fight.duration
    this.done = true
    this.refresh()
  }

  private continue() {
    if (!this.done) return
    if (!this.session) {
      window.location.assign(`${location.pathname}#explorer`)
      return
    }
    const next = pressContinue(this.session, this.fight)
    this.run = this.session.run
    if (!next.ok) return
    dismissFightOverlay()
    this.labels.clear()
    if (this.fixture) {
      this.exportNote = `Battle settled. Round ${next.run.round} · ${next.run.city.gold} gold.`
      this.refresh()
    } else if (this.returnScene === 'procedural-play') {
      this.scene.start('procedural-play', { run: next.run })
    } else this.scene.start('build', { run: next.run })
  }

  private frameIndex(): number {
    if (this.fight.frames.length === 0) return 0
    const index = Math.round(this.elapsed / this.run.rules.tick)
    return Math.max(0, Math.min(this.fight.frames.length - 1, index))
  }

  private drawFrame() {
    const frame = this.fight.frames[this.frameIndex()]
    this.graphics.clear()
    if (!frame) {
      this.labels.sync([])
      return
    }
    const labels = drawLane(
      this.graphics,
      this.run.city.buildings,
      this.enemy.buildings,
      frame.player.hp,
      frame.enemy.hp,
      frame.player.cycle,
      frame.enemy.cycle,
      frame.player.units,
      frame.enemy.units,
      this.run.rules,
      this.prepared,
    )
    if (this.showFields) {
      const view = this.flowForFrame(this.frameIndex(), frame)
      const geometry = this.prepared
        ? { laneW: this.prepared.width, laneH: this.prepared.height }
        : this.run.rules.geometry
      drawFlowFieldOverlay(this.graphics, view.nextX, view.nextY, geometry)
    }
    drawUnitAttackFlashes(this.graphics, frame.player.attacks)
    drawUnitAttackFlashes(this.graphics, frame.enemy.attacks)
    if (this.showPaths) {
      labels.push(...drawIntentOverlay(this.graphics, frame.player, frame.enemy))
      if (frame.sand) drawSandDebug(this.graphics, frame.sand)
    }
    this.syncHover(frame)
    if (this.hover) {
      const spec = requireUnit(this.run.rules, this.hover.kind)
      const combat = resolveUnitAttackFields(this.run.rules, spec, spec.role)
      drawAggroRing(
        this.graphics,
        this.hover.x,
        this.hover.y,
        this.hover.side === 0 ? 0xe07a5f : 0x7dce7a,
        combat.acquisitionRange,
      )
    }
    this.labels.sync(labels)
  }

  private syncHover(frame: FightFrame) {
    if (!this.pointer) {
      this.hover = null
      return
    }
    const world = this.cameras.main.getWorldPoint(this.pointer.x, this.pointer.y)
    const tileX = world.x / TILE
    const tileY = world.y / TILE
    const unit = this.unitUnder(frame, tileX, tileY)
    if (unit) {
      this.hover = { x: unit.mark.x, y: unit.mark.y, side: unit.side, kind: unit.mark.kind }
      showTooltip(
        unitTooltip(this.run.rules, unit.mark.kind, unit.mark.hp, unit.mark.intent, unit.mark.target),
        this.pointer.x,
        this.pointer.y,
      )
      return
    }
    this.hover = null
    const hit = this.buildingAtWorld(
      Math.floor(tileX),
      Math.floor(tileY),
      frame.player.hp,
      frame.enemy.hp,
    )
    if (!hit) {
      hideTooltip()
      return
    }
    showTooltip(buildingTooltip(this.run.rules, hit.kind, hit.hp), this.pointer.x, this.pointer.y)
  }

  private unitUnder(
    frame: FightFrame,
    x: number,
    y: number,
  ): { mark: UnitMark; side: 0 | 1 } | null {
    let best: { mark: UnitMark; side: 0 | 1; d: number } | null = null
    const consider = (units: readonly UnitMark[], side: 0 | 1) => {
      for (const mark of units) {
        if (mark.hp <= 0) continue
        const d = Math.hypot(mark.x - x, mark.y - y)
        if (d > 0.7) continue
        if (!best || d < best.d) best = { mark, side, d }
      }
    }
    consider(frame.player.units, 0)
    consider(frame.enemy.units, 1)
    return best
  }

  private buildingAtWorld(
    tileX: number,
    tileY: number,
    playerHp: number[] | null,
    enemyHp: number[] | null,
  ): { kind: City['buildings'][number]['kind']; hp: number } | null {
    for (let i = 0; i < this.run.city.buildings.length; i++) {
      const building = this.run.city.buildings[i]!
      if (playerHp && playerHp[i]! <= 0) continue
      const world = this.prepared?.buildings[0][i] ?? worldBuilding(0, building, this.run.rules.geometry)
      if (world.cells.some((cell) => cell.x === tileX && cell.y === tileY)) {
        return {
          kind: building.kind,
          hp: playerHp ? playerHp[i]! : requireBuilding(this.run.rules, building.kind).hp,
        }
      }
    }
    for (let i = 0; i < this.enemy.buildings.length; i++) {
      const building = this.enemy.buildings[i]!
      if (enemyHp && enemyHp[i]! <= 0) continue
      const world = this.prepared?.buildings[1][i] ?? worldBuilding(1, building, this.run.rules.geometry)
      if (world.cells.some((cell) => cell.x === tileX && cell.y === tileY)) {
        return {
          kind: building.kind,
          hp: enemyHp ? enemyHp[i]! : requireBuilding(this.run.rules, building.kind).hp,
        }
      }
    }
    return null
  }

  private flowForFrame(frameIndex: number, frame: FightFrame): KeepFlowView {
    if (this.flowCache?.frame === frameIndex) return this.flowCache.view
    const view = this.prepared
      ? computePreparedKeepFlowFields(this.prepared, frame.player.hp, frame.enemy.hp)
      : computeKeepFlowFields(this.run.city, this.enemy, frame.player.hp, frame.enemy.hp, this.run.rules)
    this.flowCache = { frame: frameIndex, view }
    return view
  }

  private refresh() {
    const rules = this.run.rules
    const scars = this.run.city.buildings
      .filter(
        (building) =>
          this.fight.playerDestroyedIds.includes(building.id) &&
          requireBuilding(rules, building.kind).scars,
      )
      .map((building) => requireBuilding(rules, building.kind).label)
    const scarText =
      scars.length > 0 ? `Scarred next round (−${scarCutPercent(rules)}% output): ${scars.join(', ')}.` : 'No scars.'
    const income = rules.stipend + this.fight.loot
    const endGold = this.fight.playerEndGold + income
    renderHud({
      mode: 'fight',
      gold: this.run.city.gold,
      wins: this.run.wins,
      losses: this.run.losses,
      round: this.run.round,
      tool: null,
      shop: this.run.shop,
      unaffordable: [],
      upgrades: [],
      selectedBuildingLabel: null,
      canReady: false,
      hint: this.exportNote || [
        this.prepared ? `Battlefield ${this.prepared.width} × ${this.prepared.height} · Grass, forest, rock and water` : '',
        'Paths show routes. Fields show keep flow. Scroll to zoom. Space skips.',
      ].filter(Boolean).join(' · '),
      over: false,
      endReason: null,
      fighting: !this.done,
      showPaths: this.showPaths,
      showFields: this.showFields,
      result: this.done
        ? {
            outcome: this.fight.outcome,
            loot: this.fight.loot,
            scars: `Carry ${this.fight.playerEndGold} + stipend ${rules.stipend} + raid ${this.fight.loot} = ${endGold}. ${scarText}`,
          }
          : null,
      snapshot: { state: 'saved', detail: 'Snapshot saved' },
    }, rules)
    const button = document.getElementById('continue')
    if (button instanceof HTMLButtonElement) {
      button.textContent = this.session ? 'Continue' : 'Back to snapshots'
      button.disabled = this.session?.settling ?? false
    }
    if (this.fixture && this.session?.settling) {
      const restart = document.getElementById('restart')
      if (restart) restart.hidden = false
    }
  }
}
