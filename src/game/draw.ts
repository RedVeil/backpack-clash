import type { Battlefield } from '../battlefield'
import type { TerrainKind } from '../territory'
import type { ProceduralBattle } from '../sim/battlePreparation'
import Phaser from 'phaser'
import { FACE_DELTA, type BuildingKind, type Facing, type UnitKind } from '../balance'
import { isEcoKind, isMilitaryKind, isTowerKind, requireBuilding, requireUnit } from '../sim/catalog'
import { authoredOutput, buildingOutput } from '../sim/facing'
import type { SimRules } from '../sim/rules'
import type { LaneGeometry } from '../sim/rules'
import type { Cell, GridFrame, SandFrameUnit, UnitAttackVisual } from '../sim/types'
import { LANE_W, NEUTRAL, mirrorCityX, worldBuilding } from '../sim/world'
import { linkFamily, shortLabel } from './buildingInfo'
import { bottomRun, labelAnchor, outlineSegments, topRun } from './footprintDraw'

export const TILE = 16
/** Shipped neutral width. A scene draws `run.rules.geometry` instead. */
export const APPROACH = NEUTRAL
export const LANE_TILES_W = LANE_W

const STROKE: Partial<Record<BuildingKind, number>> = {
  keep: 0xfff3c4,
  wall: 0x9aa094,
  farm: 0x5fae4a,
  plantation: 0x3d8c2f,
  ranch: 0x8bc34a,
  supplyDepot: 0x2e7d32,
  market: 0xf0c419,
  tradingPost: 0xff9800,
  treasury: 0xd4a017,
  merchantGuild: 0xffc107,
  smithy: 0xa0522d,
  armoury: 0x8b4513,
  weaponsmith: 0xcd853f,
  engineeringWorkshop: 0x6b3a1f,
  barracks: 0x2f6fed,
  guardhouse: 0x1e4fc7,
  raiderCamp: 0x1565c0,
  pikemenCamp: 0x5c8aff,
  archery: 0x00897b,
  crossbowmen: 0x00695c,
  longbowmen: 0x26a69a,
  skirmishers: 0x4db6ac,
  stables: 0xb56b2a,
  heavyCavalry: 0x8d4e1a,
  lightCavalry: 0xd4893a,
  mountedArchers: 0xe0a15c,
  workshop: 0x607d8b,
  catapultWorks: 0x455a64,
  batteringRam: 0x78909c,
  siegeBallista: 0x37474f,
  tower: 0xe53935,
  archerTower: 0xc62828,
  cannon: 0xef5350,
  mortar: 0xff7043,
  magicTower: 0x8e24aa,
  frostTower: 0x42a5f5,
  flameTower: 0xff5722,
  lightningTower: 0xce93d8,
  temple: 0xf8bbd0,
  hospital: 0xf48fb1,
  warShrine: 0xec407a,
  sanctuary: 0xfce4ec,
  academy: 0x5c6bc0,
}

export function strokeFor(kind: BuildingKind): number {
  return STROKE[kind] ?? 0x888888
}

/** Kind hue. The side color is only the rim, so two kinds stay distinct at lane zoom. */
const KIND_COLOR: Record<UnitKind, number> = {
  guard: 0x4c6ef5,
  raider: 0xe03131,
  pikeman: 0xfab005,
  archer: 0x37b24d,
  crossbow: 0xae3ec9,
  longbow: 0x0ca678,
  skirmisher: 0xf76707,
  lightCav: 0x15aabf,
  heavyCav: 0x7048e8,
  horseArcher: 0xd9480f,
  ram: 0x868e96,
  catapult: 0xa61e4d,
  ballista: 0x1c7ed6,
}

function paintMark(
  graphics: Phaser.GameObjects.Graphics,
  kind: UnitKind,
  cx: number,
  cy: number,
  radius: number,
  fill: number,
) {
  graphics.fillStyle(fill, 1)
  switch (kind) {
    case 'guard':
      graphics.fillRect(cx - radius, cy - radius, radius * 2, radius * 2)
      return
    case 'raider':
      graphics.fillTriangle(cx + radius, cy, cx - radius, cy - radius * 0.85, cx - radius, cy + radius * 0.85)
      return
    case 'pikeman':
      graphics.fillRect(cx - radius * 0.32, cy - radius, radius * 0.64, radius * 2)
      return
    case 'archer':
      graphics.fillCircle(cx, cy, radius)
      return
    case 'crossbow':
      graphics.fillRect(cx - radius, cy - radius * 0.26, radius * 2, radius * 0.52)
      graphics.fillRect(cx - radius * 0.26, cy - radius, radius * 0.52, radius * 2)
      return
    case 'longbow':
      graphics.fillTriangle(cx, cy - radius, cx + radius, cy, cx, cy + radius)
      graphics.fillTriangle(cx, cy - radius, cx - radius, cy, cx, cy + radius)
      return
    case 'skirmisher':
      graphics.fillTriangle(cx, cy - radius, cx + radius * 0.9, cy + radius, cx - radius * 0.9, cy + radius)
      return
    case 'lightCav':
      graphics.fillCircle(cx - radius * 0.42, cy, radius * 0.58)
      graphics.fillCircle(cx + radius * 0.42, cy, radius * 0.58)
      return
    case 'heavyCav':
      graphics.fillRect(cx - radius, cy - radius * 0.5, radius * 2, radius)
      graphics.fillTriangle(cx - radius, cy - radius * 0.5, cx, cy - radius, cx + radius, cy - radius * 0.5)
      graphics.fillTriangle(cx - radius, cy + radius * 0.5, cx, cy + radius, cx + radius, cy + radius * 0.5)
      return
    case 'horseArcher':
      graphics.fillCircle(cx, cy + radius * 0.15, radius * 0.7)
      graphics.fillTriangle(cx, cy - radius, cx + radius * 0.75, cy + radius * 0.05, cx - radius * 0.75, cy + radius * 0.05)
      return
    case 'ram':
      graphics.fillRect(cx - radius, cy - radius * 0.38, radius * 2, radius * 0.76)
      return
    case 'catapult':
      graphics.fillRect(cx - radius, cy + radius * 0.2, radius * 2, radius * 0.55)
      graphics.fillTriangle(cx - radius * 0.65, cy + radius * 0.2, cx + radius * 0.65, cy + radius * 0.2, cx, cy - radius)
      return
    case 'ballista':
      graphics.fillRect(cx - radius, cy - radius * 0.2, radius * 1.15, radius * 0.4)
      graphics.fillTriangle(cx + radius * 0.05, cy - radius * 0.72, cx + radius * 0.05, cy + radius * 0.72, cx + radius, cy)
      return
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

export function drawUnitIcon(
  graphics: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  kind: UnitKind,
  sideColor: number,
) {
  paintMark(graphics, kind, cx, cy, 7.5, sideColor)
  paintMark(graphics, kind, cx, cy, 5, KIND_COLOR[kind])
}

function drawUnitList(
  graphics: Phaser.GameObjects.Graphics,
  units: GridFrame['units'],
  color: number,
  originX: number,
  originY: number,
  rules: SimRules,
) {
  for (const unit of units) {
    if (unit.hp <= 0) continue
    const cx = originX + unit.x * TILE
    const cy = originY + unit.y * TILE
    drawUnitIcon(graphics, cx, cy, unit.kind, color)
    drawUnitHp(graphics, cx, cy, unit.hp / requireUnit(rules, unit.kind).hp)
  }
}

/** Same green/red split as building bars. Sits under the mark. */
function drawUnitHp(
  graphics: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  ratio: number,
) {
  const width = 12
  const height = 3
  const x = cx - width / 2
  const y = cy + 8
  const clamped = Math.max(0, Math.min(1, ratio))
  graphics.fillStyle(0x12140f, 0.9)
  graphics.fillRect(x, y, width, height)
  graphics.fillStyle(clamped > 0.35 ? 0x7dce7a : 0xc4554a, 1)
  graphics.fillRect(x, y, width * clamped, height)
}

export type DrawBuilding = {
  id?: string
  kind: BuildingKind
  x: number
  y: number
  w: number
  h: number
  cells: readonly Cell[]
  rot?: 0 | 1 | 2 | 3
  facing?: Facing
  /** Output tile to draw. Left out, it is the authored output of the kind, or the calculated one. */
  output?: Cell | null
  scarred?: boolean
}

export type LabelEntry = {
  id: string
  text: string
  x: number
  y: number
  color: string
  maxWidth?: number
}

/** Manage Phaser text labels for building names. */
export class BuildingLabels {
  private texts = new Map<string, Phaser.GameObjects.Text>()

  constructor(private readonly scene: Phaser.Scene, private readonly resolution = 1) {}

  sync(entries: readonly LabelEntry[]) {
    const seen = new Set<string>()
    for (const entry of entries) {
      seen.add(entry.id)
      let text = this.texts.get(entry.id)
      if (!text) {
        text = this.scene.add
          .text(entry.x, entry.y, entry.text, {
            fontFamily: 'Segoe UI, sans-serif',
            fontSize: '9px',
            color: entry.color,
            align: 'center',
            stroke: '#12140f',
            strokeThickness: 3,
            resolution: this.resolution,
          })
          .setOrigin(0.5)
          .setDepth(5)
        this.texts.set(entry.id, text)
      } else {
        text.setText(entry.text)
        text.setColor(entry.color)
        text.setPosition(entry.x, entry.y)
        text.setVisible(true)
      }
      if (entry.maxWidth !== undefined) text.setScale(Math.min(1, entry.maxWidth / text.width))
    }
    for (const [id, text] of this.texts) {
      if (!seen.has(id)) {
        text.destroy()
        this.texts.delete(id)
      }
    }
  }

  clear() {
    for (const text of this.texts.values()) text.destroy()
    this.texts.clear()
  }
}

export function drawCityGrid(
  graphics: Phaser.GameObjects.Graphics,
  originX: number,
  originY: number,
  geometry: LaneGeometry,
) {
  const grid = geometry.grid
  graphics.lineStyle(1, 0x30362b, 1)
  for (let i = 0; i <= grid; i++) {
    graphics.lineBetween(originX + i * TILE, originY, originX + i * TILE, originY + grid * TILE)
    graphics.lineBetween(originX, originY + i * TILE, originX + grid * TILE, originY + i * TILE)
  }
  graphics.lineStyle(2, 0xc4554a, 0.9)
  graphics.strokeRect(originX + (grid - 1) * TILE, originY, TILE, grid * TILE)

  const bufferX = originX + grid * TILE
  graphics.fillStyle(0x1a1e16, 0.35)
  graphics.fillRect(bufferX, originY, geometry.neutral * TILE, grid * TILE)
  graphics.lineStyle(1, 0x30362b, 0.45)
  for (let i = 0; i <= geometry.neutral; i++) {
    graphics.lineBetween(bufferX + i * TILE, originY, bufferX + i * TILE, originY + grid * TILE)
  }
}

export function drawBuildingShell(
  graphics: Phaser.GameObjects.Graphics,
  originX: number,
  originY: number,
  building: DrawBuilding,
  rules: SimRules,
  options: { hpRatio?: number | null; cycle?: number | null } = {},
) {
  const color = strokeFor(building.kind)
  const { cells } = building

  graphics.fillStyle(color, building.scarred ? 0.08 : 0.05)
  for (const cell of cells) graphics.fillRect(originX + cell.x * TILE, originY + cell.y * TILE, TILE, TILE)
  graphics.lineStyle(building.scarred ? 3 : 2, building.scarred ? 0xe07a5f : color, 1)
  for (const segment of outlineSegments(cells, TILE, 1.5)) {
    graphics.lineBetween(originX + segment.x1, originY + segment.y1, originX + segment.x2, originY + segment.y2)
  }

  if (options.hpRatio !== undefined && options.hpRatio !== null) {
    const ratio = Math.max(0, Math.min(1, options.hpRatio))
    const run = topRun(cells)
    const bx = originX + run.x * TILE + 2
    const by = originY + run.y * TILE + 2
    const bw = run.length * TILE - 4
    graphics.fillStyle(0x12140f, 0.85)
    graphics.fillRect(bx, by, bw, 3)
    graphics.fillStyle(ratio > 0.35 ? 0x7dce7a : 0xc4554a, 1)
    graphics.fillRect(bx, by, bw * ratio, 3)
  }

  if (options.cycle !== undefined && options.cycle !== null) {
    const ratio = Math.max(0, Math.min(1, options.cycle))
    const run = bottomRun(cells)
    const bx = originX + run.x * TILE + 3
    const barY = originY + (run.y + 1) * TILE - 6
    const bw = run.length * TILE - 6
    graphics.fillStyle(0x12140f, 0.9)
    graphics.fillRect(bx, barY, bw, 4)
    graphics.fillStyle(0xf0c419, 1)
    graphics.fillRect(bx, barY, bw * ratio, 4)
  }

  if (building.facing !== undefined && isMilitaryKind(rules, building.kind)) {
    const local =
      building.output !== undefined
        ? building.output
        : buildingOutput({ kind: building.kind, rot: building.rot ?? 0, cells, facing: building.facing }, rules)
    if (local) {
      drawSpawnTriangle(
        graphics,
        originX + local.x * TILE,
        originY + local.y * TILE,
        building.facing,
        color,
      )
    }
  }
}

export function drawSpawnTriangle(
  graphics: Phaser.GameObjects.Graphics,
  tilePx: number,
  tilePy: number,
  facing: Facing,
  color: number,
) {
  const cx = tilePx + TILE / 2
  const cy = tilePy + TILE / 2
  const { dx, dy } = FACE_DELTA[facing]
  const tip = TILE * 0.55
  const base = TILE * 0.35
  const tipX = cx + dx * tip
  const tipY = cy + dy * tip
  const bx = -dy
  const by = dx
  graphics.fillStyle(color, 1)
  graphics.fillTriangle(tipX, tipY, cx + bx * base, cy + by * base, cx - bx * base, cy - by * base)
  graphics.lineStyle(1, 0x12140f, 0.9)
  graphics.strokeTriangle(tipX, tipY, cx + bx * base, cy + by * base, cx - bx * base, cy - by * base)
}

export function drawConnectionGhosts(
  graphics: Phaser.GameObjects.Graphics,
  originX: number,
  originY: number,
  neighbors: readonly Cell[],
  linkedKeys: ReadonlySet<string>,
) {
  for (const cell of neighbors) {
    const px = originX + cell.x * TILE
    const py = originY + cell.y * TILE
    const linked = linkedKeys.has(`${cell.x},${cell.y}`)
    graphics.fillStyle(linked ? 0x7dce7a : 0xf4f1e8, linked ? 0.35 : 0.12)
    graphics.fillRect(px + 2, py + 2, TILE - 4, TILE - 4)
    graphics.lineStyle(1, linked ? 0x7dce7a : 0x8d927f, linked ? 0.9 : 0.45)
    graphics.strokeRect(px + 2, py + 2, TILE - 4, TILE - 4)
  }
}

export function labelEntriesForCity(
  buildings: readonly DrawBuilding[],
  originX: number,
  originY: number,
  rules: SimRules,
  hiddenId?: string | null,
): LabelEntry[] {
  const entries: LabelEntry[] = []
  for (const building of buildings) {
    if (building.id && building.id === hiddenId) continue
    const color = `#${strokeFor(building.kind).toString(16).padStart(6, '0')}`
    const anchor = labelAnchor(building.cells)
    entries.push({
      id: building.id ?? `${building.kind}-${building.x}-${building.y}`,
      text: shortLabel(rules, building.kind),
      x: originX + anchor.x * TILE,
      y: originY + anchor.y * TILE,
      color,
    })
  }
  return entries
}

export function drawCity(
  graphics: Phaser.GameObjects.Graphics,
  originX: number,
  originY: number,
  buildings: readonly DrawBuilding[],
  hp: number[] | null,
  cycles: number[] | null,
  units: GridFrame['units'],
  unitColor: number,
  rules: SimRules,
) {
  drawCityGrid(graphics, originX, originY, rules.geometry)
  buildings.forEach((building, index) => {
    if (hp && hp[index]! <= 0) return
    const max = requireBuilding(rules, building.kind).hp
    drawBuildingShell(graphics, originX, originY, building, rules, {
      hpRatio: hp ? hp[index]! / max : null,
      cycle: hasClock(rules, building.kind) ? (cycles ? cycles[index]! : 0) : null,
    })
  })

  drawUnitList(graphics, units, unitColor, originX, originY, rules)
}

/** Cycle bar is the produce or shoot timer. Passive buildings have no clock. */
function hasClock(rules: SimRules, kind: BuildingKind): boolean {
  return isEcoKind(rules, kind) || isMilitaryKind(rules, kind) || isTowerKind(rules, kind)
}

export function focusCamera(
  camera: Phaser.Cameras.Scene2D.Camera,
  originX: number,
  originY: number,
  geometry: LaneGeometry,
) {
  const tilesW = geometry.grid + geometry.neutral
  const tilesH = geometry.grid
  const zoom = Math.min(camera.width / (tilesW * TILE), camera.height / (tilesH * TILE))
  camera.setZoom(Math.max(0.2, zoom))
  camera.centerOn(originX + (tilesW / 2) * TILE, originY + (tilesH / 2) * TILE)
}

export function focusLaneCamera(camera: Phaser.Cameras.Scene2D.Camera, geometry: Pick<LaneGeometry, 'laneW' | 'grid'>) {
  const zoom = Math.min(camera.width / (geometry.laneW * TILE), (camera.height - 40) / ((geometry.grid + 2) * TILE))
  camera.setZoom(Math.max(0.12, zoom))
  camera.centerOn((geometry.laneW / 2) * TILE, (geometry.grid / 2) * TILE)
}

function strokeGrid(
  graphics: Phaser.GameObjects.Graphics,
  originX: number,
  originY: number,
  tilesW: number,
  tilesH: number,
  color: number,
  alpha = 1,
) {
  graphics.lineStyle(1, color, alpha)
  for (let i = 0; i <= tilesW; i++) {
    graphics.lineBetween(originX + i * TILE, originY, originX + i * TILE, originY + tilesH * TILE)
  }
  for (let i = 0; i <= tilesH; i++) {
    graphics.lineBetween(originX, originY + i * TILE, originX + tilesW * TILE, originY + i * TILE)
  }
}

/** Full lane: player city | neutral | enemy city. */
export function drawLane(
  graphics: Phaser.GameObjects.Graphics,
  playerBuildings: readonly DrawBuilding[],
  enemyBuildings: readonly DrawBuilding[],
  playerHp: number[] | null,
  enemyHp: number[] | null,
  playerCycles: number[] | null,
  enemyCycles: number[] | null,
  playerUnits: GridFrame['units'],
  enemyUnits: GridFrame['units'],
  rules: SimRules,
  prepared?: ProceduralBattle | null,
): LabelEntry[] {
  const geometry = rules.geometry
  const originY = 0
  if (!prepared) {
    strokeGrid(graphics, 0, originY, geometry.grid, geometry.grid, 0x30362b)
    graphics.fillStyle(0x1a1e16, 0.35)
    graphics.fillRect(geometry.grid * TILE, originY, geometry.neutral * TILE, geometry.grid * TILE)
    strokeGrid(graphics, geometry.grid * TILE, originY, geometry.neutral, geometry.grid, 0x30362b, 0.45)
    strokeGrid(graphics, geometry.enemyCityOrigin * TILE, originY, geometry.grid, geometry.grid, 0x30362b)

    graphics.lineStyle(2, 0xc4554a, 0.9)
    graphics.strokeRect((geometry.grid - 1) * TILE, originY, TILE, geometry.grid * TILE)
    graphics.strokeRect(geometry.enemyCityOrigin * TILE, originY, TILE, geometry.grid * TILE)
  }
  const labels: LabelEntry[] = []

  const drawSide = (
    buildings: readonly DrawBuilding[],
    side: 0 | 1,
    hp: number[] | null,
    cycles: number[] | null,
    idPrefix: string,
  ) => {
    buildings.forEach((building, index) => {
      if (hp && hp[index]! <= 0) return
      const projected = prepared?.buildings[side][index]
      const world = projected ? { ...projected.bounds, cells: projected.cells } : worldBuilding(side, building, geometry)
      const authored = building.rot === undefined ? null : authoredOutput({ kind: building.kind, rot: building.rot, cells: building.cells }, rules)
      const output = authored ? (side === 0 ? authored.cell : { x: mirrorCityX(authored.cell.x, geometry), y: authored.cell.y }) : undefined
      const mirroredFacing =
        building.facing === undefined
          ? undefined
          : side === 0
            ? building.facing
            : building.facing === 0
              ? 2
              : building.facing === 2
                ? 0
                : building.facing
      const max = requireBuilding(rules, building.kind).hp
      drawBuildingShell(graphics, 0, originY, {
        ...building,
        x: world.x,
        y: world.y,
        w: world.w,
        h: world.h,
        cells: world.cells,
        output: projected ? projected.output?.cell ?? null : output,
        facing: projected ? projected.output?.facing : mirroredFacing,
      }, rules, {
        hpRatio: hp ? hp[index]! / max : null,
        cycle: hasClock(rules, building.kind) && cycles ? cycles[index]! : null,
      })
      const color = `#${strokeFor(building.kind).toString(16).padStart(6, '0')}`
      const anchor = labelAnchor(world.cells)
      labels.push({
        id: `${idPrefix}-${building.id ?? index}`,
        text: shortLabel(rules, building.kind),
        x: anchor.x * TILE,
        y: originY + anchor.y * TILE,
        color,
      })
    })
  }

  drawSide(playerBuildings, 0, playerHp, playerCycles, 'p')
  drawSide(enemyBuildings, 1, enemyHp, enemyCycles, 'e')

  drawUnitList(graphics, playerUnits, 0xe07a5f, 0, originY, rules)
  drawUnitList(graphics, enemyUnits, 0x7dce7a, 0, originY, rules)
  return labels
}

export const TERRAIN_FILL: Readonly<Record<TerrainKind, number>> = {
  grass: 0x48533a, forest: 0x24523e, rock: 0x71746a, water: 0x315775,
  fertile: 0x788043, mineral: 0x795c49,
}

/** The same cells the resolver uses, including neutral terrain and unowned city gaps. */
export function drawPreparedTerrain(graphics: Phaser.GameObjects.Graphics, field: Battlefield) {
  for (let y = 0; y < field.height; y++) {
    for (let x = 0; x < field.width; x++) {
      const cell = field.cellAt({ x, y })!
      graphics.fillStyle(TERRAIN_FILL[cell.terrain], cell.owner === null ? 0.75 : 1)
      graphics.fillRect(x * TILE, y * TILE, TILE, TILE)
    }
  }
  strokeGrid(graphics, 0, 0, field.width, field.height, 0x263125, 0.45)
}

/** Circle matching the engage check: euclidean distance in tiles. */
export function drawAggroRing(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  color: number,
  range: number,
) {
  const radius = range * TILE
  graphics.fillStyle(color, 0.08)
  graphics.fillCircle(x * TILE, y * TILE, radius)
  graphics.lineStyle(1, color, 0.95)
  graphics.strokeCircle(x * TILE, y * TILE, radius)
}

/** Keep-goal flow next step on every tile that has a pointer. */
export function drawFlowFieldOverlay(
  graphics: Phaser.GameObjects.Graphics,
  nextX: readonly [Int16Array, Int16Array],
  nextY: readonly [Int16Array, Int16Array],
  geometry: Pick<LaneGeometry, 'laneW' | 'laneH'>,
) {
  const mapW = geometry.laneW
  const mapH = geometry.laneH
  const half = TILE * 0.5
  const tip = TILE * 0.28
  for (const side of [0, 1] as const) {
    const color = side === 0 ? 0xe07a5f : 0x7dce7a
    const bias = side === 0 ? -1.5 : 1.5
    graphics.lineStyle(1, color, 0.55)
    for (let y = 0; y < mapH; y++) {
      for (let x = 0; x < mapW; x++) {
        const i = y * mapW + x
        const nx = nextX[side][i]!
        const ny = nextY[side][i]!
        if (nx < 0 || ny < 0) continue
        const cx = x * TILE + half + bias
        const cy = y * TILE + half + bias
        const tx = nx * TILE + half + bias
        const ty = ny * TILE + half + bias
        const dx = tx - cx
        const dy = ty - cy
        const len = Math.hypot(dx, dy) || 1
        const ex = cx + (dx / len) * tip
        const ey = cy + (dy / len) * tip
        graphics.beginPath()
        graphics.moveTo(cx, cy)
        graphics.lineTo(ex, ey)
        graphics.strokePath()
      }
    }
  }
}

/** Route polylines plus one label per distinct target. */
export function drawIntentOverlay(
  graphics: Phaser.GameObjects.Graphics,
  player: GridFrame,
  enemy: GridFrame,
): LabelEntry[] {
  const labels = new Map<string, LabelEntry>()
  strokeIntents(graphics, player, 0xe07a5f, labels)
  strokeIntents(graphics, enemy, 0x7dce7a, labels)
  return [...labels.values()]
}

function strokeIntents(
  graphics: Phaser.GameObjects.Graphics,
  frame: GridFrame,
  color: number,
  labels: Map<string, LabelEntry>,
) {
  for (const unit of frame.units) {
    if (unit.hp <= 0) continue
    if (!unit.target && unit.pathTiles === 0) continue
    const points: number[] = [unit.x, unit.y]
    for (let i = 0; i < unit.pathTiles; i++) {
      const at = unit.pathAt + i * 2
      points.push(frame.path[at]! + 0.5, frame.path[at + 1]! + 0.5)
    }
    if (unit.target) points.push(unit.targetX, unit.targetY)
    graphics.lineStyle(2, color, 0.8)
    graphics.beginPath()
    let px = points[0]!
    let py = points[1]!
    graphics.moveTo(px * TILE, py * TILE)
    for (let i = 2; i < points.length; i += 2) {
      const nx = points[i]!
      const ny = points[i + 1]!
      if (Math.abs(nx - px) < 0.01 && Math.abs(ny - py) < 0.01) continue
      graphics.lineTo(nx * TILE, ny * TILE)
      px = nx
      py = ny
    }
    graphics.strokePath()
    if (!unit.target) continue
    graphics.lineStyle(1, color, 1)
    graphics.strokeCircle(unit.targetX * TILE, unit.targetY * TILE, 8)
    const key = `${unit.target}:${Math.round(unit.targetX)}:${Math.round(unit.targetY)}`
    if (labels.has(key)) continue
    labels.set(key, {
      id: `intent-${key}`,
      text: unit.target,
      x: unit.targetX * TILE,
      y: unit.targetY * TILE - 12,
      color: '#f4f1e8',
    })
  }
}

const MELEE_ATTACK_COLOR = 0xffc107
const RANGED_ATTACK_COLOR = 0x4dd0e1

export function drawUnitAttackFlashes(
  graphics: Phaser.GameObjects.Graphics,
  attacks: readonly UnitAttackVisual[] | undefined,
) {
  if (!attacks || attacks.length === 0) return
  for (const attack of attacks) {
    const stroke = attack.kind === 'ranged' ? RANGED_ATTACK_COLOR : MELEE_ATTACK_COLOR
    const width = attack.kind === 'ranged' ? 2 : 3
    graphics.lineStyle(width, stroke, 0.85)
    graphics.beginPath()
    graphics.moveTo(attack.fromX * TILE, attack.fromY * TILE)
    graphics.lineTo(attack.toX * TILE, attack.toY * TILE)
    graphics.strokePath()
    if (attack.kind === 'ranged') {
      graphics.fillStyle(stroke, 0.9)
      graphics.fillCircle(attack.toX * TILE, attack.toY * TILE, 3)
    }
  }
}

export function linkedNeighborKeys(
  rules: SimRules,
  kind: BuildingKind,
  neighbors: readonly Cell[],
  buildings: readonly { cells: Cell[]; kind: BuildingKind }[],
): Set<string> {
  const family = linkFamily(rules, kind)
  const keys = new Set<string>()
  if (!family) return keys
  for (const cell of neighbors) {
    for (const other of buildings) {
      if (linkFamily(rules, other.kind) !== family) continue
      if (other.cells.some((owned) => owned.x === cell.x && owned.y === cell.y)) {
        keys.add(`${cell.x},${cell.y}`)
      }
    }
  }
  return keys
}

/** Sand-movement debug. Drawn only when a frame recorded it and the paths toggle is on. */
export function drawSandDebug(graphics: Phaser.GameObjects.Graphics, units: readonly SandFrameUnit[]) {
  const bands = new Set<string>()
  for (const unit of units) {
    if (unit.bandMin < 0 || unit.bandMax < unit.bandMin) continue
    const key = `${unit.side}:${unit.bandMin}:${unit.bandMax}`
    if (bands.has(key)) continue
    bands.add(key)
    const color = unit.side === 0 ? 0xe07a5f : 0x7dce7a
    graphics.fillStyle(color, 0.12)
    graphics.fillRect(0, unit.bandMin * TILE, 80 * TILE, (unit.bandMax - unit.bandMin + 1) * TILE)
  }
  for (const unit of units) {
    const color = unit.side === 0 ? 0xe07a5f : 0x7dce7a
    const cx = unit.x * TILE + TILE * 0.5
    const cy = unit.y * TILE + TILE * 0.5
    if (unit.hasAggro) {
      graphics.lineStyle(1, color, 0.35)
      graphics.strokeCircle(cx, cy, unit.acquisitionRange * TILE)
      graphics.lineStyle(1, 0xffc107, 0.8)
      graphics.strokeCircle(cx, cy, Math.max(TILE * 0.2, unit.attackRange * TILE))
      graphics.lineStyle(1, unit.buildingFallback ? 0xffab00 : color, 0.9)
      graphics.beginPath()
      graphics.moveTo(cx, cy)
      graphics.lineTo(unit.aggroX * TILE + TILE * 0.5, unit.aggroY * TILE + TILE * 0.5)
      graphics.strokePath()
      if (unit.buildingFallback) {
        graphics.lineStyle(2, 0xffab00, 1)
        graphics.strokeRect(unit.aggroX * TILE + 2, unit.aggroY * TILE + 2, TILE - 4, TILE - 4)
      }
    }
    if (unit.battlefieldRegion) {
      const regionColor =
        unit.battlefieldRegion === 'enemy-town' ? 0xce93d8
          : unit.battlefieldRegion === 'own-town' ? 0x90caf9
            : 0xbdbdbd
      graphics.fillStyle(regionColor, 0.18)
      graphics.fillCircle(cx, cy, TILE * 0.35)
    }
    if (unit.hqAttractionEligible) {
      graphics.lineStyle(1, 0x42a5f5, 0.55)
      graphics.strokeCircle(cx, cy, TILE * 0.42)
    }
    if (unit.laneObjectiveSuppresses) {
      graphics.lineStyle(2, 0xff7043, 0.85)
      graphics.strokeRect(unit.x * TILE + 1, unit.y * TILE + 1, TILE - 2, TILE - 2)
    }
    if (unit.laneMin !== undefined && unit.laneMax !== undefined && unit.laneMax >= unit.laneMin) {
      graphics.lineStyle(1, color, 0.2)
      graphics.strokeRect(0, unit.laneMin * TILE, 80 * TILE, (unit.laneMax - unit.laneMin + 1) * TILE)
    }
    if (unit.centerward) {
      graphics.lineStyle(2, 0x42a5f5, 1)
      graphics.lineBetween(cx, cy - 6, cx, cy + 6)
    }
    if (unit.bypass === 'up' || unit.bypass === 'down') {
      graphics.fillStyle(0xffffff, 0.9)
      graphics.fillCircle(cx, cy + (unit.bypass === 'down' ? 5 : -5), 2)
    }
    graphics.lineStyle(1, unit.moved ? 0xffffff : 0x888888, 0.9)
    for (const candidate of unit.candidates) {
      if (candidate.x === unit.x && candidate.y === unit.y) continue
      graphics.strokeRect(candidate.x * TILE + 4, candidate.y * TILE + 4, TILE - 8, TILE - 8)
    }
    if (unit.repeatedFailures || unit.excluded) {
      graphics.lineStyle(2, unit.excluded ? 0xff5252 : 0xffab00, 1)
      graphics.strokeRect(unit.x * TILE + 1, unit.y * TILE + 1, TILE - 2, TILE - 2)
    }
  }
}
