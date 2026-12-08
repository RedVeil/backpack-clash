import {
  balance,
  engageRangeFor,
  isEcoKind,
  isMilitaryKind,
  isTowerKind,
  isWallKind,
  spawnBatchSize,
  type BuildingKind,
  type Facing,
  type UnitKind,
  type UnitOrder,
  type UnitRole,
} from '../balance'
import {
  ecoPulseGold,
  militaryUpkeep,
  pulseInterval,
  raidLootFor,
  spawnChargeGain,
  towerDamage,
  towerRange,
} from './economy'
import { outputCell } from './facing'
import type {
  Cell,
  City,
  FightEnd,
  FightFrame,
  FightOutcome,
  FightResult,
  PlacedBuilding,
  UnitIntent,
  UnitMark,
} from './types'
import {
  LANE_H,
  LANE_W,
  enemyTowerMinX,
  mirrorFacing,
  playerTowerMaxX,
  worldBuilding,
} from './world'
import { mapGeometry, traversalStepCost, type MapGeometry } from './flowSearch'
import {
  MARKS_PER_SIDE,
  PATH_SAMPLE_TICKS,
  createProbe,
  digestFlow,
  fnv32,
  hashText,
  noteFlow,
  noteFlowHit,
  noteLootFallback,
  type FightObservation,
  type FlowDigest,
  type FlowKind,
  type InvalidationReason,
  type Probe,
  type TickSample,
  type UnitMarkSample,
} from './observe'

type SimBuilding = {
  id: string
  kind: BuildingKind
  side: 0 | 1
  x: number
  y: number
  w: number
  h: number
  cells: Cell[]
  facing: Facing
  scarred: boolean
  range: number
  damage: number
  interval: number
  hp: number
  alive: boolean
  cooldown: number
  spawnCharge: number
  /** Units still owed from completed pulses, waiting on a free output tile. */
  spawnQueue: number
  counted: boolean
}

type Unit = {
  side: 0 | 1
  kind: UnitKind
  role: UnitRole
  order: UnitOrder
  peelToUnits: boolean
  attackBuildings: boolean
  /** Tile center coordinates. */
  x: number
  y: number
  hp: number
  cooldown: number
  speed: number
  damage: number
  interval: number
  /** Accumulator toward the next tile step (seconds of movement budget). */
  moveAcc: number
}

type FlowSet = {
  nextX: [Int16Array, Int16Array]
  nextY: [Int16Array, Int16Array]
  dist: [Int32Array, Int32Array]
  aroundX: [Int16Array, Int16Array]
  aroundY: [Int16Array, Int16Array]
}

type StaticSlot = {
  /** Topology revision this field was built for. -1 until the first build. */
  rev: number
}

type SmashSlot = StaticSlot & {
  /** True when the stored field was built with at least one blocked tile. */
  contactBlocked: boolean
  /** Mask used for the stored field. Zeros when the field is unblocked. */
  mask: Uint8Array
  /** Topology revision of the saved unblocked field. -1 when the live field is that field. */
  cleanRev: number
  cleanDist: Int32Array
  cleanNextX: Int16Array
  cleanNextY: Int16Array
  cleanAroundX: Int16Array
  cleanAroundY: Int16Array
}

type LootSlot = StaticSlot & {
  /** True when this side's loot arrays alias smash, because no loot goals remain. */
  fallback: boolean
  ownedDist: Int32Array
  ownedNextX: Int16Array
  ownedNextY: Int16Array
  ownedAroundX: Int16Array
  ownedAroundY: Int16Array
}

/**
 * Entering a cell costs `step[i]`. -1 is impassable.
 * Rebuilt when the topology revision changes. The contact mask is not in this table.
 */
type CostSlot = {
  rev: number
  step: Int32Array
}

/**
 * Per-battle field cache. Not shared across fights.
 * `topologyRev` advances when occupancy is repainted. Goal sets and traversal
 * costs are derived from that occupancy, so they do not need their own hash.
 * A future terrain or cost edit should bump the same revision.
 */
type FlowCache = {
  topologyRev: number
  maskScratch: [Uint8Array, Uint8Array]
  smash: [SmashSlot, SmashSlot]
  rush: [StaticSlot, StaticSlot]
  siege: [StaticSlot, StaticSlot]
  loot: [LootSlot, LootSlot]
  costs: Record<FlowKind, [CostSlot, CostSlot]>
}

type Grid = {
  buildings: SimBuilding[]
  occ: Uint16Array
  /** 0 = empty, else unit index + 1. */
  unitOcc: Uint16Array
  units: Unit[]
  smash: FlowSet
  rush: FlowSet
  loot: FlowSet
  siege: FlowSet
  cache: FlowCache
  /** Neighbor indices for this battlefield size. Shared with other grids of the same size. */
  geometry: MapGeometry
}

const INF = 1_000_000_000

function makeFlowSet(cells: number): FlowSet {
  return {
    nextX: [new Int16Array(cells).fill(-1), new Int16Array(cells).fill(-1)],
    nextY: [new Int16Array(cells).fill(-1), new Int16Array(cells).fill(-1)],
    dist: [new Int32Array(cells), new Int32Array(cells)],
    aroundX: [new Int16Array(cells).fill(-1), new Int16Array(cells).fill(-1)],
    aroundY: [new Int16Array(cells).fill(-1), new Int16Array(cells).fill(-1)],
  }
}

function makeSmashSlot(cells: number): SmashSlot {
  return {
    rev: -1,
    contactBlocked: false,
    mask: new Uint8Array(cells),
    cleanRev: -1,
    cleanDist: new Int32Array(cells),
    cleanNextX: new Int16Array(cells),
    cleanNextY: new Int16Array(cells),
    cleanAroundX: new Int16Array(cells),
    cleanAroundY: new Int16Array(cells),
  }
}

function makeLootSlot(loot: FlowSet, side: 0 | 1): LootSlot {
  return {
    rev: -1,
    fallback: false,
    ownedDist: loot.dist[side],
    ownedNextX: loot.nextX[side],
    ownedNextY: loot.nextY[side],
    ownedAroundX: loot.aroundX[side],
    ownedAroundY: loot.aroundY[side],
  }
}

function makeCostSlot(cells: number): CostSlot {
  return { rev: -1, step: new Int32Array(cells) }
}

function makeCostRow(cells: number): [CostSlot, CostSlot] {
  return [makeCostSlot(cells), makeCostSlot(cells)]
}

function makeFlowCache(cells: number, loot: FlowSet): FlowCache {
  return {
    topologyRev: 0,
    maskScratch: [new Uint8Array(cells), new Uint8Array(cells)],
    smash: [makeSmashSlot(cells), makeSmashSlot(cells)],
    rush: [{ rev: -1 }, { rev: -1 }],
    siege: [{ rev: -1 }, { rev: -1 }],
    loot: [makeLootSlot(loot, 0), makeLootSlot(loot, 1)],
    costs: {
      smash: makeCostRow(cells),
      rush: makeCostRow(cells),
      loot: makeCostRow(cells),
      siege: makeCostRow(cells),
    },
  }
}

function makeGrid(buildings: SimBuilding[]): Grid {
  const geometry = mapGeometry(MAP_W, MAP_H)
  const cells = geometry.cells
  const loot = makeFlowSet(cells)
  return {
    buildings,
    occ: new Uint16Array(cells),
    unitOcc: new Uint16Array(cells),
    units: [],
    smash: makeFlowSet(cells),
    rush: makeFlowSet(cells),
    loot,
    siege: makeFlowSet(cells),
    cache: makeFlowCache(cells, loot),
    geometry,
  }
}

function isLootTarget(kind: BuildingKind): boolean {
  if (kind === 'keep' || isTowerKind(kind) || isWallKind(kind)) return false
  return isEcoKind(kind) || raidLootFor(kind) > 0
}

export type ResolveOptions = {
  duration?: number
  replay?: boolean
}

type RunOptions = ResolveOptions & {
  /** Set only by observeSiege. Absent on the public resolve path. */
  probe?: Probe | null
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

export const MAP_W = LANE_W
export const MAP_H = LANE_H
export const UNIT_SPACING = balance.fight.unitSize
const MELEE_RANGE = balance.fight.meleeRange
/** Seconds of travel budget needed to step one tile at speed 1. */
const STEP_COST = 1

function mapIndex(x: number, y: number): number {
  return y * MAP_W + x
}

function tileOf(unit: Unit): { x: number; y: number } {
  return { x: Math.floor(unit.x), y: Math.floor(unit.y) }
}

function center(x: number, y: number): { x: number; y: number } {
  return { x: x + 0.5, y: y + 0.5 }
}

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by))
}

function makeSimBuildings(city: City, side: 0 | 1): SimBuilding[] {
  return city.buildings.map((building) => {
    const world = worldBuilding(side, building)
    const facing = side === 0 ? building.facing : mirrorFacing(building.facing)
    const interval = pulseInterval(building)
    return {
      id: building.id,
      kind: building.kind,
      side,
      x: world.x,
      y: world.y,
      w: world.w,
      h: world.h,
      cells: world.cells,
      facing,
      scarred: building.scarred,
      range: isTowerKind(building.kind) ? towerRange(building) : 0,
      damage: isTowerKind(building.kind) ? towerDamage(building) : 0,
      interval,
      hp: balance.buildings[building.kind].hp,
      alive: true,
      cooldown: interval > 0 ? interval : 0,
      spawnCharge: 0,
      spawnQueue: 0,
      counted: false,
    }
  })
}

function worldOutput(building: SimBuilding): Cell | null {
  const local: PlacedBuilding = {
    id: building.id,
    kind: building.kind,
    x: building.x,
    y: building.y,
    w: building.w,
    h: building.h,
    rot: 0,
    facing: building.facing,
    cells: building.cells,
    scarred: building.scarred,
    locked: true,
  }
  return outputCell(local)
}

function paint(grid: Grid) {
  grid.occ.fill(0)
  grid.buildings.forEach((building, index) => {
    if (!building.alive) return
    for (const cell of building.cells) {
      grid.occ[mapIndex(cell.x, cell.y)] = index + 1
    }
  })
  // Occupancy is the topology input: goals and step costs are read from it.
  grid.cache.topologyRev += 1
}

function paintUnits(grid: Grid) {
  grid.unitOcc.fill(0)
  grid.units.forEach((unit, index) => {
    if (unit.hp <= 0) return
    const { x, y } = tileOf(unit)
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return
    grid.unitOcc[mapIndex(x, y)] = index + 1
  })
}

function occupant(grid: Grid, x: number, y: number): SimBuilding | null {
  if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return null
  const mark = grid.occ[mapIndex(x, y)]!
  if (mark === 0) return null
  return grid.buildings[mark - 1]!
}

function unitAt(grid: Grid, x: number, y: number): Unit | null {
  if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return null
  const mark = grid.unitOcc[mapIndex(x, y)]!
  if (mark === 0) return null
  return grid.units[mark - 1] ?? null
}

function tileFreeFor(grid: Grid, x: number, y: number, self?: Unit): boolean {
  if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return false
  if (occupant(grid, x, y)) return false
  const other = unitAt(grid, x, y)
  return !other || other === self
}

function asPlaced(building: SimBuilding): PlacedBuilding {
  return {
    id: building.id,
    kind: building.kind,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    rot: 0,
    facing: 0,
    cells: [],
    scarred: building.scarred,
    locked: true,
  }
}

function freeOutput(grid: Grid, building: SimBuilding): Cell | null {
  const out = worldOutput(building)
  if (!out || !tileFreeFor(grid, out.x, out.y)) return null
  return out
}

function emitUnit(grid: Grid, building: SimBuilding, out: Cell) {
  const spec = balance.buildings[building.kind]
  if (!('spawns' in spec) || !spec.spawns) return
  const unitSpec = balance.units[spec.spawns]
  const pos = center(out.x, out.y)
  grid.units.push({
    side: building.side,
    kind: spec.spawns,
    role: unitSpec.role,
    order: unitSpec.order,
    peelToUnits: unitSpec.peelToUnits,
    attackBuildings: unitSpec.attackBuildings,
    x: pos.x,
    y: pos.y,
    hp: unitSpec.hp,
    cooldown: unitSpec.interval,
    speed: unitSpec.speed,
    damage: unitSpec.damage,
    interval: unitSpec.interval,
    moveAcc: 0,
  })
  paintUnits(grid)
}

/** Completed pulse: pay once, release the first unit, and queue the rest. */
function tryPulse(grid: Grid, building: SimBuilding, gold: [number, number]): boolean {
  if (!isMilitaryKind(building.kind) || !building.alive) return false
  const spec = balance.buildings[building.kind]
  if (!('spawns' in spec) || !spec.spawns) return false
  const out = freeOutput(grid, building)
  if (!out) return false
  const placed = asPlaced(building)
  const upkeep = militaryUpkeep(placed)
  if (gold[building.side] < upkeep) return false
  building.spawnCharge += spawnChargeGain(placed)
  if (building.spawnCharge < 1) return false
  building.spawnCharge -= 1
  gold[building.side] -= upkeep
  emitUnit(grid, building, out)
  const extra = spawnBatchSize(building.kind) - 1
  if (extra > 0) building.spawnQueue += extra
  return true
}

/** One queued unit, already paid for, when the output tile is free. */
function tryDrain(grid: Grid, building: SimBuilding): boolean {
  if (!isMilitaryKind(building.kind) || !building.alive || building.spawnQueue <= 0) return false
  const out = freeOutput(grid, building)
  if (!out) return false
  emitUnit(grid, building, out)
  building.spawnQueue -= 1
  return true
}

function pulseEco(building: SimBuilding, gold: [number, number]) {
  if (!isEcoKind(building.kind) || !building.alive) return
  const amount = ecoPulseGold({
    id: building.id,
    kind: building.kind,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    rot: 0,
    facing: 0,
    cells: [],
    scarred: building.scarred,
    locked: true,
  })
  gold[building.side] += amount
}

function runSiege(player: City, enemy: City, options: RunOptions = {}): FightResult {
  const tick = balance.fight.tick
  const duration = options.duration ?? balance.fight.duration
  const replay = options.replay ?? false
  const probe = options.probe ?? null
  const started = probe ? performance.now() : 0
  const maxTicks = Math.max(0, Math.round(duration / tick))
  const grid = makeGrid([...makeSimBuildings(player, 0), ...makeSimBuildings(enemy, 1)])
  const gold: [number, number] = [player.gold, enemy.gold]
  let playerSpawned = 0
  let enemySpawned = 0

  const frames: FightFrame[] = []
  let ticks = 0
  let endReason: FightEnd = 'armies-gone'
  const keepAt: [number | null, number | null] = [null, null]

  paint(grid)
  paintUnits(grid)
  rebuildFields(grid, false, probe)
  if (probe) sampleOpening(probe, grid)
  if (replay) frames.push(snapshot(0, grid, player, enemy))

  const finished = (): FightEnd | null => {
    if (keepAt[0] !== null || keepAt[1] !== null) return 'keeps'
    const attackingPlayer = grid.units.some((unit) => unit.side === 0 && unit.hp > 0)
    const attackingEnemy = grid.units.some((unit) => unit.side === 1 && unit.hp > 0)
    const canTick = grid.buildings.some(
      (building) =>
        building.alive &&
        building.interval > 0 &&
        (isMilitaryKind(building.kind) || isEcoKind(building.kind) || isTowerKind(building.kind)),
    )
    if (!attackingPlayer && !attackingEnemy && !canTick) return 'armies-gone'
    return null
  }

  const opening = finished()
  if (opening) endReason = opening

  while (!opening && ticks < maxTicks) {
    ticks += 1
    const t = ticks * tick

    for (const building of grid.buildings) {
      if (!building.alive) continue
      let spawnedThisTick = false
      if (building.interval > 0) {
        building.cooldown -= tick
        if (building.cooldown <= 0) {
          building.cooldown += building.interval
          if (isTowerKind(building.kind)) {
            const aimStarted = probe ? performance.now() : 0
            const target = nearestEnemyUnit(building, grid.units)
            if (probe) {
              probe.observation.meter.targetingMs += performance.now() - aimStarted
              probe.observation.meter.targetingCalls += 1
            }
            if (target) target.hp -= building.damage
          } else if (isEcoKind(building.kind)) {
            pulseEco(building, gold)
          } else if (isMilitaryKind(building.kind)) {
            spawnedThisTick = tryPulse(grid, building, gold)
          }
        }
      }
      if (!spawnedThisTick && isMilitaryKind(building.kind) && tryDrain(grid, building)) {
        spawnedThisTick = true
      }
      if (spawnedThisTick) {
        if (building.side === 0) playerSpawned += 1
        else enemySpawned += 1
      }
    }
    grid.units = grid.units.filter((unit) => unit.hp > 0)
    paintUnits(grid)

    let dirty = false
    rebuildFields(grid, true, probe)
    // Digest before movement. Death ticks are hashed even when this tick is not
    // a sample, because a later rebuild would overwrite the fields units used.
    let directed: FlowDigest[] | null = null
    if (probe && WATCH_TICKS.has(ticks)) directed = digestGrid(grid)
    const slotsStarted = probe ? performance.now() : 0
    const slots = assignAttackSlots(grid)
    if (probe) {
      probe.observation.meter.attackSlotsMs += performance.now() - slotsStarted
      probe.observation.meter.attackSlotsCalls += 1
    }
    const ordered = [...grid.units].sort((a, b) => progress(grid, a) - progress(grid, b))
    for (const unit of ordered) {
      if (unit.hp <= 0) continue
      if (shouldSeekUnits(unit) && engageEnemyUnit(grid, unit, probe)) continue
      dirty = stepUnit(grid, unit, slots.get(unit) ?? null) || dirty
    }
    paintUnits(grid)
    const died = killBuildings(grid, t, keepAt, probe, ticks)
    if (died) dirty = true
    if (probe && dirty && !directed) directed = digestGrid(grid)
    if (dirty) {
      paint(grid)
      rebuildFields(grid, false, probe)
    }
    if (replay) frames.push(snapshot(t, grid, player, enemy))
    const reason = finished()
    const isLast = reason !== null || ticks >= maxTicks
    if (probe && (WATCH_TICKS.has(ticks) || isLast)) sampleTick(probe, grid, ticks, directed, dirty)
    if (reason) {
      endReason = reason
      break
    }
  }
  if (!opening && ticks >= maxTicks && endReason === 'armies-gone') endReason = 'timeout'

  let loot = 0
  for (const building of grid.buildings) {
    if (building.side !== 1 || !building.counted) continue
    loot += raidLootFor(building.kind)
  }

  if (probe) {
    probe.observation.endGold = [gold[0], gold[1]]
    probe.observation.meter.ticks = ticks
    probe.observation.meter.totalMs = performance.now() - started
    probe.observation.meter.topologyRevision = grid.cache.topologyRev
  }

  return {
    outcome: judge(keepAt[0], keepAt[1]),
    endReason,
    duration: ticks * tick,
    playerKeepDestroyedAt: keepAt[0],
    enemyKeepDestroyedAt: keepAt[1],
    loot,
    playerEndGold: gold[0],
    playerSpawned,
    enemySpawned,
    playerDestroyedIds: destroyedIds(grid, 0),
    enemyDestroyedIds: destroyedIds(grid, 1),
    frames,
  }
}

export function resolveSiege(player: City, enemy: City, options: ResolveOptions = {}): FightResult {
  return runSiege(player, enemy, options)
}

/** Same battle as resolveSiege, plus timings and compact samples. */
export function observeSiege(
  player: City,
  enemy: City,
  options: ResolveOptions = {},
): { result: FightResult; observation: FightObservation } {
  const probe = createProbe()
  const result = runSiege(player, enemy, { ...options, probe })
  return { result, observation: probe.observation }
}

export type KeepFlowView = {
  nextX: [Int16Array, Int16Array]
  nextY: [Int16Array, Int16Array]
}

/** Smash keep-goal flow for the debug Fields overlay. */
export function computeKeepFlowFields(
  player: City,
  enemy: City,
  playerHp: readonly number[],
  enemyHp: readonly number[],
): KeepFlowView {
  const buildings = [...makeSimBuildings(player, 0), ...makeSimBuildings(enemy, 1)]
  for (let i = 0; i < player.buildings.length; i++) {
    const building = buildings[i]!
    const hp = playerHp[i] ?? building.hp
    building.hp = hp
    building.alive = hp > 0
  }
  const enemyAt = player.buildings.length
  for (let i = 0; i < enemy.buildings.length; i++) {
    const building = buildings[enemyAt + i]!
    const hp = enemyHp[i] ?? building.hp
    building.hp = hp
    building.alive = hp > 0
  }
  const grid = makeGrid(buildings)
  paint(grid)
  computeFlow(grid, 0, 'smash')
  computeFlow(grid, 1, 'smash')
  return { nextX: grid.smash.nextX, nextY: grid.smash.nextY }
}

function rebuildFields(grid: Grid, withContactBlock = false, probe: Probe | null = null) {
  // Smash first. Loot fallback reads the smash field this call just installed.
  ensureSmash(grid, 0, withContactBlock, probe)
  ensureSmash(grid, 1, withContactBlock, probe)
  ensureStatic(grid, 0, 'rush', probe)
  ensureStatic(grid, 1, 'rush', probe)
  ensureLoot(grid, 0, probe)
  ensureLoot(grid, 1, probe)
  ensureStatic(grid, 0, 'siege', probe)
  ensureStatic(grid, 1, 'siege', probe)
}

function chargeCacheCheck(probe: Probe | null, started: number) {
  if (!probe) return
  probe.observation.meter.cacheCheckMs += performance.now() - started
}

function masksEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function maskHasBlock(mask: Uint8Array): boolean {
  for (let i = 0; i < mask.length; i++) if (mask[i] !== 0) return true
  return false
}

function snapshotCleanSmash(grid: Grid, side: 0 | 1) {
  const slot = grid.cache.smash[side]
  const smash = grid.smash
  slot.cleanDist.set(smash.dist[side])
  slot.cleanNextX.set(smash.nextX[side])
  slot.cleanNextY.set(smash.nextY[side])
  slot.cleanAroundX.set(smash.aroundX[side])
  slot.cleanAroundY.set(smash.aroundY[side])
  slot.cleanRev = grid.cache.topologyRev
}

function restoreCleanSmash(grid: Grid, side: 0 | 1) {
  const slot = grid.cache.smash[side]
  const smash = grid.smash
  smash.dist[side].set(slot.cleanDist)
  smash.nextX[side].set(slot.cleanNextX)
  smash.nextY[side].set(slot.cleanNextY)
  smash.aroundX[side].set(slot.cleanAroundX)
  smash.aroundY[side].set(slot.cleanAroundY)
  slot.rev = slot.cleanRev
  slot.contactBlocked = false
  slot.mask.fill(0)
}

function rememberSmash(slot: SmashSlot, rev: number, blocked: boolean, scratch: Uint8Array | null) {
  slot.rev = rev
  slot.contactBlocked = blocked
  if (blocked && scratch) slot.mask.set(scratch)
  else slot.mask.fill(0)
  if (!blocked) slot.cleanRev = -1
}

/**
 * Contact-blocked and unblocked smash are different fields. An empty mask matches
 * the unblocked field, so it can be restored. A non-empty mask cannot.
 * The mask is read from the smash field already stored, which is the previous rebuild.
 */
function ensureSmash(grid: Grid, side: 0 | 1, withContactBlock: boolean, probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const slot = grid.cache.smash[side]
  const rev = grid.cache.topologyRev
  if (!withContactBlock) {
    if (slot.rev === rev && !slot.contactBlocked) {
      chargeCacheCheck(probe, started)
      if (probe) noteFlowHit(probe.observation.meter, 'smash', side)
      return
    }
    if (slot.cleanRev === rev) {
      restoreCleanSmash(grid, side)
      chargeCacheCheck(probe, started)
      if (probe) noteFlowHit(probe.observation.meter, 'smash', side)
      return
    }
    chargeCacheCheck(probe, started)
    const reason: InvalidationReason = slot.rev < 0 ? 'cold' : 'topology'
    computeFlow(grid, side, 'smash', undefined, probe, reason)
    rememberSmash(slot, rev, false, null)
    return
  }

  const scratch = fillContactMask(grid, side)
  const blocked = maskHasBlock(scratch)
  if (slot.rev === rev && masksEqual(slot.mask, scratch)) {
    chargeCacheCheck(probe, started)
    if (probe) noteFlowHit(probe.observation.meter, 'smash', side)
    return
  }
  if (!blocked && slot.cleanRev === rev) {
    restoreCleanSmash(grid, side)
    chargeCacheCheck(probe, started)
    if (probe) {
      noteFlowHit(probe.observation.meter, 'smash', side)
      probe.observation.meter.emptyMaskRestores += 1
    }
    return
  }
  if (blocked && slot.rev === rev && !slot.contactBlocked) snapshotCleanSmash(grid, side)
  chargeCacheCheck(probe, started)
  const reason: InvalidationReason = slot.rev < 0 ? 'cold' : slot.rev !== rev ? 'topology' : 'contact-mask'
  computeFlow(grid, side, 'smash', blocked ? scratch : undefined, probe, reason)
  rememberSmash(slot, rev, blocked, scratch)
}

function ensureStatic(grid: Grid, side: 0 | 1, kind: 'rush' | 'siege', probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const slot = grid.cache[kind][side]
  const rev = grid.cache.topologyRev
  if (slot.rev === rev) {
    chargeCacheCheck(probe, started)
    if (probe) noteFlowHit(probe.observation.meter, kind, side)
    return
  }
  chargeCacheCheck(probe, started)
  const reason: InvalidationReason = slot.rev < 0 ? 'cold' : 'topology'
  computeFlow(grid, side, kind, undefined, probe, reason)
  slot.rev = rev
}

function hasLootTargets(grid: Grid, side: 0 | 1): boolean {
  const goalSide = side === 0 ? 1 : 0
  for (const building of grid.buildings) {
    if (building.alive && building.side === goalSide && isLootTarget(building.kind)) return true
  }
  return false
}

function aliasLootToSmash(grid: Grid, side: 0 | 1) {
  const slot = grid.cache.loot[side]
  if (slot.fallback) return
  const loot = grid.loot
  const smash = grid.smash
  loot.dist[side] = smash.dist[side]
  loot.nextX[side] = smash.nextX[side]
  loot.nextY[side] = smash.nextY[side]
  loot.aroundX[side] = smash.aroundX[side]
  loot.aroundY[side] = smash.aroundY[side]
  slot.fallback = true
}

function unaliasLoot(grid: Grid, side: 0 | 1) {
  const slot = grid.cache.loot[side]
  if (!slot.fallback) return
  const loot = grid.loot
  loot.dist[side] = slot.ownedDist
  loot.nextX[side] = slot.ownedNextX
  loot.nextY[side] = slot.ownedNextY
  loot.aroundX[side] = slot.ownedAroundX
  loot.aroundY[side] = slot.ownedAroundY
  slot.fallback = false
}

function ensureLoot(grid: Grid, side: 0 | 1, probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const slot = grid.cache.loot[side]
  const rev = grid.cache.topologyRev
  if (!hasLootTargets(grid, side)) {
    // Alias, not a copy: later smash writes stay visible on the loot field.
    if (!slot.fallback) {
      const reason: InvalidationReason = slot.rev < 0 ? 'cold' : 'loot-targets'
      aliasLootToSmash(grid, side)
      slot.rev = rev
      chargeCacheCheck(probe, started)
      if (probe) noteLootFallback(probe.observation.meter, side, reason)
      return
    }
    slot.rev = rev
    chargeCacheCheck(probe, started)
    if (probe) noteFlowHit(probe.observation.meter, 'loot', side)
    return
  }
  if (slot.fallback) unaliasLoot(grid, side)
  if (slot.rev === rev) {
    chargeCacheCheck(probe, started)
    if (probe) noteFlowHit(probe.observation.meter, 'loot', side)
    return
  }
  chargeCacheCheck(probe, started)
  const reason: InvalidationReason = slot.rev < 0 ? 'cold' : 'topology'
  computeFlow(grid, side, 'loot', undefined, probe, reason)
  slot.rev = rev
}

function flowOf(grid: Grid, kind: FlowKind): FlowSet {
  if (kind === 'smash') return grid.smash
  if (kind === 'rush') return grid.rush
  if (kind === 'loot') return grid.loot
  return grid.siege
}

type HeapNode = { d: number; i: number }

/** Equal distances do not bubble. The step tie-break is neighbor order, not this queue. */
function pushNode(heap: HeapNode[], d: number, i: number) {
  heap.push({ d, i })
  let n = heap.length - 1
  while (n > 0) {
    const parent = (n - 1) >> 1
    if (heap[parent]!.d <= heap[n]!.d) break
    const swap = heap[parent]!
    heap[parent] = heap[n]!
    heap[n] = swap
    n = parent
  }
}

function popNode(heap: HeapNode[]): HeapNode | undefined {
  const top = heap[0]
  const last = heap.pop()
  if (!top || !last || heap.length === 0) return top
  heap[0] = last
  let n = 0
  for (;;) {
    const left = n * 2 + 1
    const right = left + 1
    let smallest = n
    if (left < heap.length && heap[left]!.d < heap[smallest]!.d) smallest = left
    if (right < heap.length && heap[right]!.d < heap[smallest]!.d) smallest = right
    if (smallest === n) break
    const swap = heap[n]!
    heap[n] = heap[smallest]!
    heap[smallest] = swap
    n = smallest
  }
  return top
}

function seedGoals(grid: Grid, side: 0 | 1, kind: FlowKind, dist: Int32Array, heap: HeapNode[]) {
  const goalSide = (side === 0 ? 1 : 0) as 0 | 1
  let any = false
  for (const building of grid.buildings) {
    if (!building.alive || building.side !== goalSide) continue
    if (kind === 'smash' || kind === 'rush') {
      if (building.kind !== 'keep') continue
    } else if (kind === 'loot') {
      if (!isLootTarget(building.kind)) continue
    }
    // siege: any enemy building
    any = true
    for (const cell of building.cells) {
      const index = mapIndex(cell.x, cell.y)
      dist[index] = 0
      pushNode(heap, 0, index)
    }
  }
  return any
}

function ensureStepCosts(grid: Grid, side: 0 | 1, kind: FlowKind): Int32Array {
  const slot = grid.cache.costs[kind][side]
  if (slot.rev === grid.cache.topologyRev) return slot.step
  const goalSide = (side === 0 ? 1 : 0) as 0 | 1
  const smashBreakCost = balance.fight.smashBreakCost
  const avoidBreakCost = balance.fight.avoidBreakCost
  const step = slot.step
  const occ = grid.occ
  const buildings = grid.buildings
  for (let i = 0; i < step.length; i++) {
    const mark = occ[i]!
    const hit = mark === 0 ? undefined : buildings[mark - 1]
    step[i] = traversalStepCost(
      kind,
      goalSide,
      hit && hit.alive
        ? { side: hit.side, kind: hit.kind, alive: true, lootTarget: kind === 'loot' && isLootTarget(hit.kind) }
        : null,
      smashBreakCost,
      avoidBreakCost,
    )
  }
  slot.rev = grid.cache.topologyRev
  return step
}

function relax(grid: Grid, dist: Int32Array, costs: Int32Array, blocked: Uint8Array | undefined, heap: HeapNode[]) {
  const neighbors = grid.geometry.neighbors
  const mask = blocked ?? null
  for (;;) {
    const current = popNode(heap)
    if (!current) break
    if (current.d !== dist[current.i]) continue
    const base = current.i * 4
    for (let direction = 0; direction < 4; direction++) {
      const next = neighbors[base + direction]!
      if (next < 0) continue
      if (mask !== null && mask[next] !== 0) continue
      const step = costs[next]!
      if (step < 0) continue
      const alt = current.d + step
      if (alt >= dist[next]!) continue
      dist[next] = alt
      pushNode(heap, alt, next)
    }
  }
}

function writeNext(
  geometry: MapGeometry,
  dist: Int32Array,
  nextX: Int16Array,
  nextY: Int16Array,
  blocked: Uint8Array | undefined,
) {
  const neighbors = geometry.neighbors
  const xs = geometry.x
  const ys = geometry.y
  const mask = blocked ?? null
  const cells = geometry.cells
  for (let index = 0; index < cells; index++) {
    const baseDist = dist[index]!
    if (baseDist >= INF || baseDist === 0) continue
    let best = baseDist
    let bestX = -1
    let bestY = -1
    const origin = index * 4
    for (let direction = 0; direction < 4; direction++) {
      const next = neighbors[origin + direction]!
      if (next < 0) continue
      if (mask !== null && mask[next] !== 0) continue
      const nextDist = dist[next]!
      if (nextDist < best) {
        best = nextDist
        bestX = xs[next]!
        bestY = ys[next]!
      }
    }
    nextX[index] = bestX
    nextY[index] = bestY
  }
}

/** Around ignores the contact mask. Only the search and the next step treat masked tiles as blocked. */
function writeAround(
  grid: Grid,
  dist: Int32Array,
  nextX: Int16Array,
  nextY: Int16Array,
  aroundX: Int16Array,
  aroundY: Int16Array,
) {
  const geometry = grid.geometry
  const neighbors = geometry.neighbors
  const xs = geometry.x
  const ys = geometry.y
  const width = geometry.width
  const occ = grid.occ
  const cells = geometry.cells
  for (let index = 0; index < cells; index++) {
    const aheadX = nextX[index]!
    if (aheadX < 0) continue
    if (occ[nextY[index]! * width + aheadX] === 0) continue
    let bestD = dist[index]!
    let bestX = -1
    let bestY = -1
    const origin = index * 4
    for (let direction = 0; direction < 4; direction++) {
      const side = neighbors[origin + direction]!
      if (side < 0) continue
      if (occ[side] !== 0) continue
      const sideDist = dist[side]!
      if (sideDist < bestD) {
        bestD = sideDist
        bestX = xs[side]!
        bestY = ys[side]!
      }
    }
    aroundX[index] = bestX
    aroundY[index] = bestY
  }
}

function computeFlow(
  grid: Grid,
  side: 0 | 1,
  kind: FlowKind,
  blocked?: Uint8Array,
  probe: Probe | null = null,
  reason: InvalidationReason = 'cold',
) {
  const started = probe ? performance.now() : 0
  const finish = () => {
    if (probe) noteFlow(probe.observation.meter, kind, side, performance.now() - started, reason)
  }
  const flow = flowOf(grid, kind)
  const dist = flow.dist[side]
  const nextX = flow.nextX[side]
  const nextY = flow.nextY[side]
  const aroundX = flow.aroundX[side]
  const aroundY = flow.aroundY[side]
  dist.fill(INF)
  nextX.fill(-1)
  nextY.fill(-1)
  aroundX.fill(-1)
  aroundY.fill(-1)

  const heap: HeapNode[] = []
  const any = seedGoals(grid, side, kind, dist, heap)
  if (!any && kind === 'loot') {
    // No loot targets left — fall back to smash keep path.
    const smash = grid.smash
    dist.set(smash.dist[side])
    nextX.set(smash.nextX[side])
    nextY.set(smash.nextY[side])
    aroundX.set(smash.aroundX[side])
    aroundY.set(smash.aroundY[side])
    finish()
    return
  }

  relax(grid, dist, ensureStepCosts(grid, side, kind), blocked, heap)
  writeNext(grid.geometry, dist, nextX, nextY, blocked)
  writeAround(grid, dist, nextX, nextY, aroundX, aroundY)
  finish()
}

function towerMayEngage(tower: SimBuilding, unit: Unit): boolean {
  if (unit.side === tower.side) return false
  if (tower.side === 0) return unit.x <= playerTowerMaxX()
  return unit.x >= enemyTowerMinX()
}

function nearestEnemyUnit(tower: SimBuilding, units: Unit[]): Unit | null {
  const cx = tower.x + tower.w / 2
  const cy = tower.y + tower.h / 2
  const range = tower.range
  let best: Unit | null = null
  let bestDist = range * range
  for (const unit of units) {
    if (unit.hp <= 0 || !towerMayEngage(tower, unit)) continue
    const dx = unit.x - cx
    const dy = unit.y - cy
    const dist = dx * dx + dy * dy
    if (dist <= bestDist) {
      best = unit
      bestDist = dist
    }
  }
  return best
}

function strikeBuilding(unit: Unit, building: SimBuilding): boolean {
  unit.cooldown -= balance.fight.tick
  if (unit.cooldown > 0) return false
  building.hp -= unit.damage
  unit.cooldown += unit.interval
  return building.hp <= 0 && building.alive
}

function strikeUnit(attacker: Unit, defender: Unit) {
  attacker.cooldown -= balance.fight.tick
  if (attacker.cooldown > 0) return
  defender.hp -= attacker.damage
  attacker.cooldown += attacker.interval
}

/** True if no building tiles sit between the two cells (endpoints may touch buildings). */
function hasLineOfSight(grid: Grid, ax: number, ay: number, bx: number, by: number): boolean {
  let x0 = ax
  let y0 = ay
  const x1 = bx
  const y1 = by
  const dx = Math.abs(x1 - x0)
  const dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx - dy
  while (x0 !== x1 || y0 !== y1) {
    const e2 = err * 2
    if (e2 > -dy) {
      err -= dy
      x0 += sx
    }
    if (e2 < dx) {
      err += dx
      y0 += sy
    }
    if (x0 === x1 && y0 === y1) break
    if (occupant(grid, x0, y0)) return false
  }
  return true
}

function nearestFoe(grid: Grid, unit: Unit, range: number, requireLos = true): Unit | null {
  let best: Unit | null = null
  let bestDist = range
  const from = tileOf(unit)
  for (const other of grid.units) {
    if (other.side === unit.side || other.hp <= 0) continue
    const dist = Math.hypot(unit.x - other.x, unit.y - other.y)
    if (dist > bestDist) continue
    if (requireLos) {
      const to = tileOf(other)
      if (!hasLineOfSight(grid, from.x, from.y, to.x, to.y)) continue
    }
    best = other
    bestDist = dist
  }
  return best
}

/** Step one tile toward goal if free; accumulate movement budget. */
function stepTowardTile(grid: Grid, unit: Unit, goalX: number, goalY: number): boolean {
  const from = tileOf(unit)
  if (from.x === goalX && from.y === goalY) return false
  unit.moveAcc += unit.speed * balance.fight.tick
  if (unit.moveAcc < STEP_COST) return false
  unit.moveAcc -= STEP_COST

  const candidates: { x: number; y: number; score: number }[] = []
  for (const [dx, dy] of DIRS) {
    const nx = from.x + dx
    const ny = from.y + dy
    if (!tileFreeFor(grid, nx, ny, unit)) continue
    const score = chebyshev(nx, ny, goalX, goalY)
    candidates.push({ x: nx, y: ny, score })
  }
  if (candidates.length === 0) {
    unit.moveAcc += STEP_COST
    return false
  }
  candidates.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x)
  const best = candidates[0]!
  const pos = center(best.x, best.y)
  // Clear old occupancy, move, paint new
  const old = mapIndex(from.x, from.y)
  if (grid.unitOcc[old] !== 0) grid.unitOcc[old] = 0
  unit.x = pos.x
  unit.y = pos.y
  const idx = grid.units.indexOf(unit)
  if (idx >= 0) grid.unitOcc[mapIndex(best.x, best.y)] = idx + 1
  return true
}

function engageRangeOf(unit: Unit): number {
  return engageRangeFor(unit.role)
}

function shouldSeekUnits(unit: Unit): boolean {
  return unit.order === 'hunt' || unit.peelToUnits
}

function livingEnemyUnits(grid: Grid, side: 0 | 1): boolean {
  return grid.units.some((unit) => unit.side !== side && unit.hp > 0)
}

function canAssaultBuildings(grid: Grid, unit: Unit): boolean {
  if (!unit.attackBuildings) return false
  if (unit.order === 'hunt' && livingEnemyUnits(grid, unit.side)) return false
  return true
}

/** Active flow layer: rush falls back to smash when sealed. */
function activeFlowKind(grid: Grid, unit: Unit): FlowKind | null {
  if (unit.order === 'hunt') {
    if (livingEnemyUnits(grid, unit.side)) return null
    return unit.attackBuildings ? 'siege' : null
  }
  if (unit.order === 'loot') return 'loot'
  if (unit.order === 'siege') return 'siege'
  if (unit.order === 'rush') {
    const { x, y } = tileOf(unit)
    if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) {
      const d = grid.rush.dist[unit.side][mapIndex(x, y)]!
      if (d < INF) return 'rush'
    }
    return 'smash' // sealed → smash bottleneck
  }
  return 'smash'
}

function flowForUnit(grid: Grid, unit: Unit): FlowSet | null {
  const kind = activeFlowKind(grid, unit)
  return kind ? flowOf(grid, kind) : null
}

function engageEnemyUnit(grid: Grid, unit: Unit, probe: Probe | null = null): boolean {
  const range = unit.order === 'hunt' ? MAP_W + MAP_H : engageRangeOf(unit)
  const aimStarted = probe ? performance.now() : 0
  const foe =
    unit.order === 'hunt'
      ? nearestFoe(grid, unit, range, false)
      : nearestFoe(grid, unit, range, true)
  if (probe) {
    probe.observation.meter.targetingMs += performance.now() - aimStarted
    probe.observation.meter.targetingCalls += 1
  }
  if (!foe) return false
  const from = tileOf(unit)
  const to = tileOf(foe)
  const manhattan = Math.abs(from.x - to.x) + Math.abs(from.y - to.y)
  if (manhattan === 1 || Math.hypot(unit.x - foe.x, unit.y - foe.y) <= MELEE_RANGE) {
    strikeUnit(unit, foe)
    return true
  }
  let bestAdj: { x: number; y: number } | null = null
  let bestD = Number.POSITIVE_INFINITY
  for (const [dx, dy] of DIRS) {
    const nx = to.x + dx
    const ny = to.y + dy
    if (!tileFreeFor(grid, nx, ny, unit)) continue
    const d = chebyshev(from.x, from.y, nx, ny)
    if (d < bestD) {
      bestD = d
      bestAdj = { x: nx, y: ny }
    }
  }
  if (bestAdj) {
    stepTowardTile(grid, unit, bestAdj.x, bestAdj.y)
    return true
  }
  stepTowardTile(grid, unit, to.x, to.y)
  return true
}

function progress(grid: Grid, unit: Unit): number {
  const { x, y } = tileOf(unit)
  if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return INF + x
  const flow = flowForUnit(grid, unit) ?? grid.smash
  return flow.dist[unit.side][mapIndex(x, y)]!
}

type AttackSlot = { x: number; y: number; building: SimBuilding }

/** Orthogonal free tiles around the building footprint. */
function perimeterSlots(grid: Grid, building: SimBuilding): { x: number; y: number }[] {
  const owned = new Set(building.cells.map((cell) => `${cell.x},${cell.y}`))
  const slots: { x: number; y: number }[] = []
  const seen = new Set<string>()
  for (const cell of building.cells) {
    for (const [dx, dy] of DIRS) {
      const x = cell.x + dx
      const y = cell.y + dy
      const key = `${x},${y}`
      if (seen.has(key) || owned.has(key)) continue
      seen.add(key)
      if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue
      if (occupant(grid, x, y)) continue
      slots.push({ x, y })
    }
  }
  return slots
}

function contactBuilding(grid: Grid, unit: Unit): SimBuilding | null {
  if (!canAssaultBuildings(grid, unit)) return null
  const { x: tileX, y: tileY } = tileOf(unit)
  const stoodOn = occupant(grid, tileX, tileY)
  if (stoodOn && stoodOn.side !== unit.side) return stoodOn

  for (const [dx, dy] of DIRS) {
    const hit = occupant(grid, tileX + dx, tileY + dy)
    if (hit && hit.alive && hit.side !== unit.side) return hit
  }

  if (tileX < 0 || tileY < 0 || tileX >= MAP_W || tileY >= MAP_H) return null
  const flow = flowForUnit(grid, unit)
  if (!flow) return null
  const index = mapIndex(tileX, tileY)
  const nx = flow.nextX[unit.side][index]!
  const ny = flow.nextY[unit.side][index]!
  if (nx < 0 || ny < 0) return null
  const ahead = occupant(grid, nx, ny)
  if (ahead && ahead.side !== unit.side) return ahead
  return null
}

function assignAttackSlots(grid: Grid): Map<Unit, AttackSlot> {
  const claims = new Map<Unit, AttackSlot>()
  const taken = new Set<string>()
  for (const unit of grid.units) {
    if (unit.hp <= 0) continue
    const { x, y } = tileOf(unit)
    taken.add(`${x},${y}`)
  }
  const cache = new Map<string, { x: number; y: number }[]>()
  const ordered = [...grid.units].sort((a, b) => progress(grid, a) - progress(grid, b))
  for (const unit of ordered) {
    if (unit.hp <= 0) continue
    if (!canAssaultBuildings(grid, unit)) continue
    if (shouldSeekUnits(unit) && nearestFoe(grid, unit, engageRangeOf(unit))) continue
    const building = contactBuilding(grid, unit)
    if (!building) continue
    let slots = cache.get(building.id)
    if (!slots) {
      slots = perimeterSlots(grid, building)
      cache.set(building.id, slots)
    }
    const from = tileOf(unit)
    const selfKey = `${from.x},${from.y}`
    if (slots.some((slot) => slot.x === from.x && slot.y === from.y)) {
      claims.set(unit, { x: from.x, y: from.y, building })
      continue
    }
    let best: { x: number; y: number } | null = null
    let bestD = Number.POSITIVE_INFINITY
    for (const slot of slots) {
      const key = `${slot.x},${slot.y}`
      if (taken.has(key) && key !== selfKey) continue
      const d = chebyshev(from.x, from.y, slot.x, slot.y)
      if (d < bestD) {
        bestD = d
        best = slot
      }
    }
    if (!best) continue
    taken.add(`${best.x},${best.y}`)
    taken.delete(selfKey)
    claims.set(unit, { x: best.x, y: best.y, building })
  }
  return claims
}

function adjacentToBuilding(unit: Unit, building: SimBuilding): boolean {
  const { x, y } = tileOf(unit)
  for (const cell of building.cells) {
    if (Math.abs(cell.x - x) + Math.abs(cell.y - y) === 1) return true
  }
  return false
}

function stepUnit(grid: Grid, unit: Unit, slot: AttackSlot | null): boolean {
  const { x: tileX, y: tileY } = tileOf(unit)
  if (tileX < 0 || tileY < 0 || tileX >= MAP_W || tileY >= MAP_H) return false

  if (slot) {
    if (tileX !== slot.x || tileY !== slot.y) {
      stepTowardTile(grid, unit, slot.x, slot.y)
    }
    if (adjacentToBuilding(unit, slot.building) && slot.building.alive) {
      return strikeBuilding(unit, slot.building)
    }
    return false
  }

  const stoodOn = occupant(grid, tileX, tileY)
  if (stoodOn && stoodOn.side !== unit.side) {
    for (const [dx, dy] of DIRS) {
      if (tileFreeFor(grid, tileX + dx, tileY + dy, unit)) {
        stepTowardTile(grid, unit, tileX + dx, tileY + dy)
        return false
      }
    }
    if (canAssaultBuildings(grid, unit)) return strikeBuilding(unit, stoodOn)
    return false
  }

  const flow = flowForUnit(grid, unit)
  if (!flow) return false
  const index = mapIndex(tileX, tileY)
  const nx = flow.nextX[unit.side][index]!
  const ny = flow.nextY[unit.side][index]!
  if (nx < 0 || ny < 0) return false

  const ahead = occupant(grid, nx, ny)
  if (ahead && ahead.side !== unit.side) {
    if (canAssaultBuildings(grid, unit) && adjacentToBuilding(unit, ahead)) {
      return strikeBuilding(unit, ahead)
    }
    return false
  }

  const ax = flow.aroundX[unit.side][index]!
  const ay = flow.aroundY[unit.side][index]!
  const aroundClear = ax >= 0 && ay >= 0 && tileFreeFor(grid, ax, ay, unit)
  const tx = aroundClear ? ax : nx
  const ty = aroundClear ? ay : ny
  if (!tileFreeFor(grid, tx, ty, unit)) {
    const dist = flow.dist[unit.side]
    let best: { x: number; y: number } | null = null
    let bestD = dist[index]!
    for (const [dx, dy] of DIRS) {
      const sx = tileX + dx
      const sy = tileY + dy
      if (!tileFreeFor(grid, sx, sy, unit)) continue
      const d = dist[mapIndex(sx, sy)]!
      if (d < bestD) {
        bestD = d
        best = { x: sx, y: sy }
      }
    }
    if (best) stepTowardTile(grid, unit, best.x, best.y)
    return false
  }
  stepTowardTile(grid, unit, tx, ty)
  return false
}

/** Writes the contact mask into the reused scratch buffer. Reads the smash field already stored. */
function fillContactMask(grid: Grid, side: 0 | 1): Uint8Array {
  const blocked = grid.cache.maskScratch[side]
  blocked.fill(0)
  for (const unit of grid.units) {
    if (unit.side !== side || unit.hp <= 0) continue
    const { x, y } = tileOf(unit)
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue
    if (occupant(grid, x, y)) {
      blocked[mapIndex(x, y)] = 1
      continue
    }
    const index = mapIndex(x, y)
    const nx = grid.smash.nextX[side][index]!
    const ny = grid.smash.nextY[side][index]!
    if (nx >= 0 && ny >= 0 && occupant(grid, nx, ny)) blocked[index] = 1
  }
  return blocked
}

function killBuildings(
  grid: Grid,
  t: number,
  keepAt: [number | null, number | null],
  probe: Probe | null = null,
  tick = 0,
): boolean {
  let died = false
  for (const building of grid.buildings) {
    if (!building.alive || building.hp > 0) continue
    building.alive = false
    building.hp = 0
    building.counted = true
    died = true
    if (building.kind === 'keep' && keepAt[building.side] === null) keepAt[building.side] = t
    if (probe) {
      probe.observation.deaths.push({
        id: building.id,
        side: building.side,
        kind: building.kind,
        tick,
      })
    }
  }
  return died
}

function destroyedIds(grid: Grid, side: 0 | 1): string[] {
  return grid.buildings.filter((building) => building.side === side && building.counted).map((b) => b.id)
}

function judge(playerKeepAt: number | null, enemyKeepAt: number | null): FightOutcome {
  if (enemyKeepAt !== null && playerKeepAt === null) return 'win'
  if (playerKeepAt !== null && enemyKeepAt === null) return 'loss'
  if (playerKeepAt !== null && enemyKeepAt !== null) {
    if (enemyKeepAt < playerKeepAt) return 'win'
    if (playerKeepAt < enemyKeepAt) return 'loss'
  }
  return 'draw'
}

function cycleProgress(sim: SimBuilding | undefined): number {
  if (!sim || !sim.alive || sim.interval <= 0) return 0
  return Math.max(0, Math.min(1, 1 - sim.cooldown / sim.interval))
}

type Trace = {
  intent: UnitIntent
  target: string
  targetX: number
  targetY: number
  /** Flat integer tile pairs along the route, after the unit's current tile. */
  tiles: number[]
}

function emptyTrace(unit: Unit): Trace {
  return { intent: 'march', target: '', targetX: unit.x, targetY: unit.y, tiles: [] }
}

/** Same priority as the tick: seek units, else attack slot, else flow field. */
function traceUnit(grid: Grid, unit: Unit, slots: Map<Unit, AttackSlot>): Trace {
  if (shouldSeekUnits(unit)) {
    const range = unit.order === 'hunt' ? MAP_W + MAP_H : engageRangeOf(unit)
    const foe =
      unit.order === 'hunt'
        ? nearestFoe(grid, unit, range, false)
        : nearestFoe(grid, unit, range, true)
    if (foe) {
      return {
        intent: 'engage',
        target: balance.units[foe.kind].label,
        targetX: foe.x,
        targetY: foe.y,
        tiles: [],
      }
    }
  }
  const slot = slots.get(unit)
  if (slot) {
    const building = slot.building
    return {
      intent: 'assault',
      target: balance.buildings[building.kind].label,
      targetX: building.x + building.w / 2,
      targetY: building.y + building.h / 2,
      tiles: [slot.x, slot.y],
    }
  }
  return traceMarch(grid, unit)
}

function traceMarch(grid: Grid, unit: Unit): Trace {
  let x = Math.floor(unit.x)
  let y = Math.floor(unit.y)
  if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return emptyTrace(unit)
  const flow = flowForUnit(grid, unit)
  if (!flow) return emptyTrace(unit)
  const nextX = flow.nextX[unit.side]
  const nextY = flow.nextY[unit.side]
  const dist = flow.dist[unit.side]
  const tiles: number[] = []
  const seen = new Set<number>()
  let goalX = -1
  let goalY = -1
  for (let step = 0; step < MAP_W + MAP_H; step++) {
    const index = mapIndex(x, y)
    if (seen.has(index)) break
    seen.add(index)
    if (dist[index] === 0) {
      goalX = x
      goalY = y
      break
    }
    let tx = nextX[index]!
    let ty = nextY[index]!
    if (step === 0) {
      const ax = flow.aroundX[unit.side][index]!
      const ay = flow.aroundY[unit.side][index]!
      if (ax >= 0 && ay >= 0 && tileFreeFor(grid, ax, ay, unit)) {
        tx = ax
        ty = ay
      }
    }
    if (tx < 0 || ty < 0) break
    x = tx
    y = ty
    tiles.push(x, y)
  }
  const hit = goalX >= 0 ? occupant(grid, goalX, goalY) : null
  if (!hit) return { intent: 'march', target: '', targetX: unit.x, targetY: unit.y, tiles }
  return {
    intent: 'march',
    target: balance.buildings[hit.kind].label,
    targetX: hit.x + hit.w / 2,
    targetY: hit.y + hit.h / 2,
    tiles,
  }
}

function packSide(grid: Grid, side: 0 | 1, slots: Map<Unit, AttackSlot>): {
  units: UnitMark[]
  path: Int16Array
} {
  const chunks: number[] = []
  const units: UnitMark[] = []
  for (const unit of grid.units) {
    if (unit.side !== side) continue
    const trace = unit.hp <= 0 ? emptyTrace(unit) : traceUnit(grid, unit, slots)
    const pathAt = chunks.length
    for (const value of trace.tiles) chunks.push(value)
    units.push({
      x: unit.x,
      y: unit.y,
      hp: unit.hp,
      kind: unit.kind,
      intent: trace.intent,
      target: trace.target,
      targetX: trace.targetX,
      targetY: trace.targetY,
      pathAt,
      pathTiles: trace.tiles.length / 2,
    })
  }
  return { units, path: Int16Array.from(chunks) }
}

function snapshot(t: number, grid: Grid, player: City, enemy: City): FightFrame {
  const slots = assignAttackSlots(grid)
  const playerUnits = packSide(grid, 0, slots)
  const enemyUnits = packSide(grid, 1, slots)
  return {
    t,
    player: {
      hp: player.buildings.map((building) => {
        const sim = grid.buildings.find((entry) => entry.id === building.id && entry.side === 0)
        return sim?.hp ?? 0
      }),
      cycle: player.buildings.map((building) => {
        const sim = grid.buildings.find((entry) => entry.id === building.id && entry.side === 0)
        return cycleProgress(sim)
      }),
      units: playerUnits.units,
      path: playerUnits.path,
    },
    enemy: {
      hp: enemy.buildings.map((building) => {
        const sim = grid.buildings.find((entry) => entry.id === building.id && entry.side === 1)
        return sim?.hp ?? 0
      }),
      cycle: enemy.buildings.map((building) => {
        const sim = grid.buildings.find((entry) => entry.id === building.id && entry.side === 1)
        return cycleProgress(sim)
      }),
      units: enemyUnits.units,
      path: enemyUnits.path,
    },
  }
}

const WATCH_TICKS = new Set<number>(PATH_SAMPLE_TICKS)

function digestGrid(grid: Grid): FlowDigest[] {
  const out: FlowDigest[] = []
  for (const kind of ['smash', 'rush', 'loot', 'siege'] as const) {
    const flow = flowOf(grid, kind)
    for (const side of [0, 1] as const) {
      const digested = digestFlow(
        flow.dist[side],
        flow.nextX[side],
        flow.nextY[side],
        flow.aroundX[side],
        flow.aroundY[side],
      )
      out.push({ kind, side, checksum: digested.checksum, reachable: digested.reachable })
    }
  }
  return out
}

function blankSample(
  tick: number,
  directed: FlowDigest[],
  settled: FlowDigest[],
  rebuiltAfterDeaths: boolean,
): TickSample {
  return {
    tick,
    directed,
    settled,
    rebuiltAfterDeaths,
    playerUnits: 0,
    enemyUnits: 0,
    unitChecksum: 0,
    marks: [],
  }
}

function sampleOpening(probe: Probe, grid: Grid) {
  const directed = digestGrid(grid)
  const sample = blankSample(0, directed, directed.map((row) => ({ ...row })), false)
  fillUnits(grid, sample)
  probe.observation.samples.push(sample)
}

function sampleTick(
  probe: Probe,
  grid: Grid,
  tick: number,
  directed: FlowDigest[] | null,
  rebuiltAfterDeaths: boolean,
) {
  const directedDigest = directed ?? digestGrid(grid)
  const settled = rebuiltAfterDeaths ? digestGrid(grid) : directedDigest.map((row) => ({ ...row }))
  const sample = blankSample(tick, directedDigest, settled, rebuiltAfterDeaths)
  fillUnits(grid, sample)
  probe.observation.samples.push(sample)
}

function fillUnits(grid: Grid, sample: TickSample) {
  const slots = assignAttackSlots(grid)
  let checksum = 2166136261
  let playerUnits = 0
  let enemyUnits = 0
  const marks: UnitMarkSample[] = []
  const livingIndex: [number, number] = [0, 0]
  for (const unit of grid.units) {
    const side = unit.side
    const living = unit.hp > 0
    const index = living ? livingIndex[side] : -1
    if (living) {
      livingIndex[side] += 1
      if (side === 0) playerUnits += 1
      else enemyUnits += 1
    }
    const tile = tileOf(unit)
    const flowKind = living ? activeFlowKind(grid, unit) : null
    let nextX = -1
    let nextY = -1
    let dist = -1
    if (flowKind && tile.x >= 0 && tile.y >= 0 && tile.x < MAP_W && tile.y < MAP_H) {
      const flow = flowOf(grid, flowKind)
      const at = mapIndex(tile.x, tile.y)
      nextX = flow.nextX[side][at]!
      nextY = flow.nextY[side][at]!
      const distance = flow.dist[side][at]!
      dist = distance >= INF ? -1 : distance
    }
    const trace = living ? traceUnit(grid, unit, slots) : emptyTrace(unit)
    checksum = hashText(checksum, unit.kind)
    checksum = hashText(checksum, unit.order)
    checksum = hashText(checksum, trace.intent)
    checksum = fnv32(checksum, side)
    checksum = fnv32(checksum, Math.round(unit.x * 1000))
    checksum = fnv32(checksum, Math.round(unit.y * 1000))
    checksum = fnv32(checksum, Math.round(unit.hp * 1000))
    checksum = hashText(checksum, flowKind ?? '')
    checksum = fnv32(checksum, nextX)
    checksum = fnv32(checksum, nextY)
    checksum = fnv32(checksum, dist)
    if (living && index < MARKS_PER_SIDE) {
      marks.push({
        side,
        index,
        kind: unit.kind,
        order: unit.order,
        x: unit.x,
        y: unit.y,
        hp: unit.hp,
        intent: trace.intent,
        flow: flowKind,
        nextX,
        nextY,
        dist,
      })
    }
  }
  sample.playerUnits = playerUnits
  sample.enemyUnits = enemyUnits
  sample.unitChecksum = checksum >>> 0
  sample.marks = marks
}
