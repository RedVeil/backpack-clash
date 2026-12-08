import Phaser from 'phaser'
import type { BuildingKind, Facing, ShopKind } from '../balance'
import { RIVAL_COUNT } from '../content/rivals'
import { asGameConfig, prepareRules } from '../sim/rules'
import { isMilitaryKind, requireBuilding } from '../sim/catalog'
import { freshRunSeed } from './runSeed'
import { facingIssue, facingLabel, nextFacing, originKeepingSpawn, outputCell } from '../sim/facing'
import { resolveSiege } from '../sim/fight'
import {
  buildingAt,
  cellsFor,
  moveBuilding,
  moveFee,
  nextRot,
  orthogonalNeighbors,
  placeBuilding,
  setFacing,
} from '../sim/placement'
import { beginBuildPhase, createRun } from '../sim/run'
import type { Cell, RunState } from '../sim/types'
import {
  createCommitController,
  exportFailureMessage,
  recordingFailureMessage,
  scriptedRivalForWins,
  type CommitController,
  type CommitResult,
} from '../recording/index'
import { downloadSnapshotLibrary, gameRecorder, openGameLibrary } from './snapshotLibrary'
import { upgradeBuilding, upgradeOptions } from '../sim/upgrade'
import { buildingTooltip } from './buildingInfo'
import {
  BuildingLabels,
  TILE,
  drawCity,
  drawConnectionGhosts,
  drawSpawnTriangle,
  labelEntriesForCity,
  linkedNeighborKeys,
  strokeFor,
} from './draw'
import { ensureHud, hideTooltip, renderHud, showTooltip } from './hud'

type Ghost = {
  rot: 0 | 1 | 2 | 3
  /** Footprint origin minus the pointer tile. Rotation shifts this so the spawn tile stays. */
  biasX: number
  biasY: number
} & (
  | { mode: 'place'; kind: ShopKind; facing: 0 | 1 | 2 | 3 }
  | { mode: 'move'; id: string; kind: BuildingKind }
)

export class BuildScene extends Phaser.Scene {
  private run: RunState = createRun()
  private graphics!: Phaser.GameObjects.Graphics
  private labels!: BuildingLabels
  private ghost: Ghost | null = null
  private selectedId: string | null = null
  private pointerTile = { x: 0, y: 0 }
  private panning = false
  private panX = 0
  private panY = 0
  private userMoved = false
  private alert = ''
  private failure = ''
  private runId = ''
  private readonly controller: CommitController = createCommitController()

  constructor() {
    super('build')
  }

  init(data: { run?: RunState; fresh?: boolean }) {
    if (data.fresh || !data.run) {
      this.controller.reset()
      this.failure = ''
      this.runId = crypto.randomUUID()
      this.run = beginBuildPhase(createRun({ seed: freshRunSeed() }))
    } else {
      if (!this.runId) this.runId = crypto.randomUUID()
      this.failure = ''
      this.run = beginBuildPhase(data.run)
    }
    this.ghost = null
    this.selectedId = null
    this.alert = ''
    this.userMoved = false
  }

  create() {
    this.graphics = this.add.graphics()
    this.labels = new BuildingLabels(this)
    this.input.mouse?.disableContextMenu()
    const geometry = this.run.rules.geometry
    const worldW = (geometry.grid + geometry.neutral + 8) * TILE
    this.cameras.main.setBounds(-TILE * 4, -TILE * 4, worldW, (geometry.grid + 8) * TILE)
    this.scale.on('resize', () => {
      if (!this.userMoved) this.frameCity()
    })
    this.time.delayedCall(0, () => {
      if (!this.userMoved) this.frameCity()
    })
    ensureHud({
      onBuy: (kind) => this.armBuy(kind),
      onUpgrade: (into) => this.upgrade(into as BuildingKind),
      onCycleFacing: () => this.cycleFacing(),
      onReady: () => this.ready(),
      onRestart: () => this.restart(),
      onContinue: () => undefined,
      onSkip: () => undefined,
      onTogglePaths: () => undefined,
      onToggleFields: () => undefined,
      onExportSnapshots: () => this.exportSnapshots(),
      onRetrySnapshot: () => this.ready(),
    })
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => this.onDown(pointer))
    this.input.on('pointerup', () => {
      this.panning = false
    })
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.onMove(pointer))
    this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      this.userMoved = true
      const camera = this.cameras.main
      camera.setZoom(Phaser.Math.Clamp(camera.zoom * (dy > 0 ? 0.9 : 1.1), 0.12, 2.5))
    })
    this.input.keyboard?.on('keydown-R', () => this.rotate())
    this.input.keyboard?.on('keydown-F', () => this.cycleFacing())
    this.input.keyboard?.on('keydown-ESC', () => {
      this.ghost = null
      this.selectedId = null
      this.alert = ''
      hideTooltip()
      this.refresh()
    })
    this.events.once('shutdown', () => {
      this.labels.clear()
      hideTooltip()
    })
    void openGameLibrary().catch(() => undefined)
    this.refresh()
  }

  update() {
    this.draw()
  }

  private armBuy(kind: ShopKind) {
    if (this.run.over || this.committed()) return
    if (this.ghost?.mode === 'place' && this.ghost.kind === kind) {
      this.ghost = null
    } else {
      this.ghost = { mode: 'place', kind, rot: 0, facing: 0, biasX: 0, biasY: 0 }
      this.selectedId = null
    }
    this.alert = ''
    hideTooltip()
    this.refresh()
  }

  private upgrade(into: BuildingKind) {
    if (this.run.over || this.committed() || !this.selectedId) return
    const next = upgradeBuilding(this.run.city, this.selectedId, into, this.run.rules)
    if (!next) return
    this.run = { ...this.run, city: next }
    this.alert = ''
    this.refresh()
  }

  private cycleFacing() {
    if (this.run.over || this.committed()) return
    if (this.ghost?.mode === 'place') {
      this.ghost.facing = nextFacing(this.ghost.facing)
      this.refresh()
      return
    }
    if (!this.selectedId) {
      this.alert = 'Select a military building, then press Facing / F.'
      this.refresh()
      return
    }
    const building = this.run.city.buildings.find((entry) => entry.id === this.selectedId)
    if (!building || !isMilitaryKind(this.run.rules, building.kind)) {
      this.alert = 'Only military buildings use an output facing.'
      this.refresh()
      return
    }
    const facing = nextFacing(building.facing)
    const issue = facingIssue(this.run.city, { ...building, facing }, facing, this.run.rules)
    if (issue === 'occupied') {
      this.alert = `Output ${facingLabel(facing)} is blocked by a building.`
      this.refresh()
      return
    }
    if (issue === 'bounds') {
      this.alert = `Output ${facingLabel(facing)} is out of bounds.`
      this.refresh()
      return
    }
    const next = setFacing(this.run.city, building.id, facing)
    if (!next) return
    this.run = { ...this.run, city: next }
    this.alert = `Facing ${facingLabel(facing)}.`
    this.refresh()
  }

  private rotate() {
    if (!this.ghost || this.committed()) return
    const next = nextRot(this.ghost.kind, this.ghost.rot, this.run.rules)
    const facing = this.ghostFacing()
    if (facing !== null && next !== this.ghost.rot) {
      const origin = this.ghostOrigin()
      const spawn = outputCell({
        cells: cellsFor(this.ghost.kind, origin.x, origin.y, this.ghost.rot, this.run.rules),
        facing,
      })
      if (spawn) {
        const kept = originKeepingSpawn(this.ghost.kind, next, facing, spawn, this.run.rules)
        this.ghost.biasX = kept.x - this.pointerTile.x
        this.ghost.biasY = kept.y - this.pointerTile.y
      }
    }
    this.ghost.rot = next
    this.refresh()
  }

  private ghostFacing(): Facing | null {
    const ghost = this.ghost
    if (!ghost || !isMilitaryKind(this.run.rules, ghost.kind)) return null
    if (ghost.mode === 'place') return ghost.facing
    const building = this.run.city.buildings.find((entry) => entry.id === ghost.id)
    return building?.facing ?? null
  }

  private ghostOrigin(): Cell {
    return {
      x: this.pointerTile.x + (this.ghost?.biasX ?? 0),
      y: this.pointerTile.y + (this.ghost?.biasY ?? 0),
    }
  }

  private ready() {
    if (this.run.over || this.ghost) return
    hideTooltip()
    const pending = this.controller.commit(() => gameRecorder(this.run.rules.config), {
      run: this.run,
      runId: this.runId,
      origin: { type: 'human' },
      selectOpponent: (encounter, battle) => scriptedRivalForWins(encounter, prepareRules(asGameConfig(battle.config))),
      resolve: (player, enemy, battle) =>
        resolveSiege(player, enemy, {
          replay: true,
          rules: prepareRules(asGameConfig(battle.config)),
          seed: battle.seed,
        }),
    })
    this.refresh()
    void pending.then((result) => this.afterCommit(result))
  }

  private afterCommit(result: CommitResult) {
    if (result.status === 'ignored') return
    if (result.status === 'invalid') {
      this.failure = ''
      this.selectedId = result.issue.buildingId
      this.alert =
        result.issue.issue === 'occupied'
          ? `${requireBuilding(this.run.rules, result.issue.kind).label} output is blocked — nothing will spawn.`
          : `${requireBuilding(this.run.rules, result.issue.kind).label} output is invalid.`
      this.refresh()
      return
    }
    this.run = result.run
    if (result.status === 'failed') {
      this.failure = recordingFailureMessage(result.error)
      this.alert = ''
      this.ghost = null
      this.refresh()
      return
    }
    this.failure = ''
    this.labels.clear()
    this.scene.start('fight', { run: result.run, enemy: result.enemy, fight: result.fight })
  }

  private exportSnapshots() {
    void downloadSnapshotLibrary().then(
      () => {
        if (this.failure) return
        this.alert = 'Snapshot library exported.'
        this.refresh()
      },
      (error: unknown) => {
        this.alert = exportFailureMessage(error)
        this.refresh()
      },
    )
  }

  private restart() {
    if (this.controller.busy) return
    hideTooltip()
    this.labels.clear()
    this.scene.start('build', { fresh: true })
  }

  private committed(): boolean {
    return this.controller.busy || this.controller.pending
  }

  private onDown(pointer: Phaser.Input.Pointer) {
    if (pointer.button === 2) {
      this.panning = true
      this.userMoved = true
      this.panX = pointer.x
      this.panY = pointer.y
      return
    }
    if (pointer.button !== 0 || this.run.over || this.committed()) return
    const tile = this.tileAt(pointer)
    if (!this.ghost) {
      if (tile.x >= 0 && tile.x < this.run.rules.geometry.grid && tile.y >= 0 && tile.y < this.run.rules.geometry.grid) {
        const hit = buildingAt(this.run.city.buildings, tile.x, tile.y)
        if (!hit || hit.kind === 'keep') {
          this.selectedId = null
          this.refresh()
          return
        }
        this.selectedId = hit.id
        this.ghost = { mode: 'move', id: hit.id, kind: hit.kind, rot: hit.rot, biasX: 0, biasY: 0 }
        this.alert = ''
        this.refresh()
      }
      return
    }

    if (this.ghost.mode === 'place') {
      if (isMilitaryKind(this.run.rules, this.ghost.kind)) {
        const origin = this.ghostOrigin()
        const probeCells = cellsFor(this.ghost.kind, origin.x, origin.y, this.ghost.rot, this.run.rules)
        const probe = {
          id: 'ghost',
          kind: this.ghost.kind,
          x: tile.x,
          y: tile.y,
          w: 1,
          h: 1,
          rot: this.ghost.rot,
          facing: this.ghost.facing,
          cells: probeCells,
          scarred: false,
          locked: false,
        }
        const issue = facingIssue(this.run.city, probe, this.ghost.facing, this.run.rules)
        if (issue === 'occupied') {
          this.alert = 'Output faces a building — pick another facing (F) or spot.'
          this.refresh()
          return
        }
        if (issue === 'bounds') {
          this.alert = 'Output is out of bounds — press F to turn facing.'
          this.refresh()
          return
        }
      }
      const origin = this.ghostOrigin()
      const result = placeBuilding(
        this.run.city,
        this.ghost.kind,
        origin.x,
        origin.y,
        this.ghost.rot,
        this.ghost.facing,
        this.run.rules,
      )
      if (!result.ok) return
      this.run = { ...this.run, city: result.city }
      if (this.ghost.kind !== 'wall') this.ghost = null
      this.alert = ''
      this.refresh()
      return
    }

    const origin = this.ghostOrigin()
    const result = moveBuilding(this.run.city, this.ghost.id, origin.x, origin.y, this.ghost.rot, this.run.rules)
    if (!result.ok) return
    this.run = { ...this.run, city: result.city }
    this.ghost = null
    this.refresh()
  }

  private onMove(pointer: Phaser.Input.Pointer) {
    if (this.panning) {
      const camera = this.cameras.main
      camera.scrollX -= (pointer.x - this.panX) / camera.zoom
      camera.scrollY -= (pointer.y - this.panY) / camera.zoom
      this.panX = pointer.x
      this.panY = pointer.y
      hideTooltip()
      return
    }
    const tile = this.tileAt(pointer)
    if (tile.x !== this.pointerTile.x || tile.y !== this.pointerTile.y) {
      this.pointerTile = tile
      this.refresh()
    }
    this.updateHoverTooltip(pointer, tile)
  }

  private updateHoverTooltip(pointer: Phaser.Input.Pointer, tile: { x: number; y: number }) {
    if (this.ghost?.mode === 'place') {
      hideTooltip()
      return
    }
    const grid = this.run.rules.geometry.grid
    if (tile.x < 0 || tile.y < 0 || tile.x >= grid || tile.y >= grid) {
      hideTooltip()
      return
    }
    const hit = buildingAt(this.run.city.buildings, tile.x, tile.y)
    if (!hit) {
      hideTooltip()
      return
    }
    showTooltip(buildingTooltip(this.run.rules, hit.kind), pointer.x, pointer.y)
  }

  private tileAt(pointer: Phaser.Input.Pointer): { x: number; y: number } {
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
    return { x: Math.floor(world.x / TILE), y: Math.floor(world.y / TILE) }
  }

  private ghostCells(): Cell[] | null {
    if (!this.ghost) return null
    const origin = this.ghostOrigin()
    return cellsFor(this.ghost.kind, origin.x, origin.y, this.ghost.rot, this.run.rules)
  }

  private placeValid(): boolean {
    if (!this.ghost) return false
    const origin = this.ghostOrigin()
    if (this.ghost.mode === 'place') {
      return placeBuilding(
        this.run.city,
        this.ghost.kind,
        origin.x,
        origin.y,
        this.ghost.rot,
        this.ghost.facing,
        this.run.rules,
      ).ok
    }
    return moveBuilding(this.run.city, this.ghost.id, origin.x, origin.y, this.ghost.rot, this.run.rules).ok
  }

  private frameCity() {
    const camera = this.cameras.main
    const width = camera.width || this.scale.width
    const height = camera.height || this.scale.height
    if (width < 32 || height < 32) return
    const geometry = this.run.rules.geometry
    const tilesW = geometry.grid + geometry.neutral + 1
    const fit = Math.min(width / (tilesW * TILE), (height - 120) / ((geometry.grid + 2) * TILE))
    camera.setZoom(fit)
    camera.centerOn(((geometry.grid + geometry.neutral) / 2) * TILE, (geometry.grid / 2) * TILE)
  }

  private selectedBuilding() {
    if (!this.selectedId) return null
    return this.run.city.buildings.find((building) => building.id === this.selectedId) ?? null
  }

  private refresh() {
    const valid = this.ghost ? this.placeValid() : false
    const enemyNumber = Math.min(RIVAL_COUNT, this.run.wins + 1)
    let hint = `Enemy ${enemyNumber} of ${RIVAL_COUNT}. Hover a building for stats. F facing · R rotate.`
    if (this.controller.busy) hint = 'Saving snapshot…'
    else if (this.alert) hint = this.alert
    else if (this.failure) hint = this.failure
    else if (this.run.over) {
      hint =
        this.run.endReason === 'win-cap'
          ? `${this.run.rules.winsToEnd} wins. The run is over.`
          : 'Three losses. The run is over.'
    } else if (this.ghost && !valid) {
      hint = 'That spot does not fit. Esc cancels.'
    } else if (this.ghost?.mode === 'move') {
      const movingGhost = this.ghost
      const moving = this.run.city.buildings.find((b) => b.id === movingGhost.id)
      if (moving?.locked) hint = `Moving costs ${moveFee(moving.kind, this.run.rules)} gold. R rotates. Esc cancels.`
      else hint = 'R rotates. Esc cancels.'
    } else if (this.ghost?.mode === 'place') {
      hint = `Placing ${requireBuilding(this.run.rules, this.ghost.kind).label}. Green cells = buff connections.`
    }

    const selected = this.selectedBuilding()
    const upgrades = selected ? upgradeOptions(selected.kind, this.run.rules) : []

    renderHud({
      mode: 'build',
      gold: this.run.city.gold,
      wins: this.run.wins,
      losses: this.run.losses,
      round: this.run.round,
      tool: this.ghost?.mode === 'place' ? this.ghost.kind : null,
      shop: this.run.shop,
      upgrades,
      selectedBuildingLabel: selected ? requireBuilding(this.run.rules, selected.kind).label : null,
      canReady: !this.run.over && this.ghost === null && !this.controller.busy,
      hint,
      over: this.run.over,
      endReason: this.run.endReason,
      fighting: false,
      showPaths: false,
      showFields: false,
      result: null,
      snapshot: this.controller.busy
        ? { state: 'saving', detail: '' }
        : this.failure
          ? { state: 'failed', detail: this.failure }
          : { state: 'idle', detail: '' },
    }, this.run.rules)
  }

  private draw() {
    const graphics = this.graphics
    graphics.clear()
    const hiddenBuilding = this.ghost?.mode === 'move' ? this.ghost.id : null
    const visible = this.run.city.buildings.filter((building) => building.id !== hiddenBuilding)
    drawCity(graphics, 0, 0, visible, null, null, [], 0x7dce7a, this.run.rules)
    this.labels.sync(labelEntriesForCity(visible, 0, 0, this.run.rules, hiddenBuilding))

    const cells = this.ghostCells()
    if (cells && this.ghost) {
      const neighbors = orthogonalNeighbors(cells)
      const linked = linkedNeighborKeys(this.run.rules, this.ghost.kind, neighbors, this.run.city.buildings)
      drawConnectionGhosts(graphics, 0, 0, neighbors, linked)

      graphics.fillStyle(this.placeValid() ? 0xf4f1e8 : 0x803030, 0.2)
      for (const cell of cells) {
        graphics.fillRect(cell.x * TILE, cell.y * TILE, TILE, TILE)
      }
      const color = strokeFor(this.ghost.kind)
      graphics.lineStyle(2, this.placeValid() ? color : 0xc4554a, 1)
      const box = boundsFromCells(cells)
      graphics.strokeRect(box.x * TILE + 1.5, box.y * TILE + 1.5, box.w * TILE - 3, box.h * TILE - 3)

      const facing = this.ghostFacing()
      if (facing !== null) {
        const out = outputCell({ cells, facing })
        if (out) {
          drawSpawnTriangle(graphics, out.x * TILE, out.y * TILE, facing, color)
        }
      }
    }

    const selected = this.selectedBuilding()
    if (selected && isMilitaryKind(this.run.rules, selected.kind) && this.ghost?.mode !== 'move') {
      const out = outputCell(selected)
      if (out) {
        drawSpawnTriangle(
          graphics,
          out.x * TILE,
          out.y * TILE,
          selected.facing,
          strokeFor(selected.kind),
        )
      }
    }
  }
}

function boundsFromCells(cells: Cell[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const cell of cells) {
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}
