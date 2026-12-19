import type { BuildingKind, Facing, UnitAttackKind, UnitKind, UnitOrder, UnitRole } from '../balance'
import {
  engageRangeFor,
  isEcoKind,
  isHeadquartersKind,
  isMilitaryKind,
  isTowerKind,
  isWallKind,
  requireBuilding,
  requireUnit,
  spawnBatchSize,
} from './catalog'
import {
  ecoPulseGold,
  militaryUpkeep,
  pulseInterval,
  raidLootFor,
  spawnChargeGain,
  towerDamage,
  towerRange,
} from './economy'
import { createTerrainMovement, FLOW_UNREACHABLE as INF, type FlowField } from '../battlefield/movement'
import type { Battlefield } from '../battlefield'
import {
  checkRangedEligibility,
  compareRangedPosition,
  findRangedBuildingTargetInRange,
  PROVISIONAL_FOREST_POLICY,
  rangedCentroid,
  rangedCentroidDistanceSquared,
  rangedFootprintEndpoints,
  type RangedBuildingOccupancy,
  type RangedEndpoint,
  type RangedTerrainRules,
} from '../battlefield/ranged'
import { prepareBattle, type BattleCity, type BattlePreparationFailure, type PreparedBattle, type PreparedBuilding, type ProceduralBattle } from './battlePreparation'
import type { LogicalCell } from '../battlefield/attack'
import { assertBattleSupported, sandMovementCombatEnabled, unitAttackRangesCombatEnabled, UnsupportedBattleModeError } from './battleMode'
import { createNavigationMaskManager, type NavigationBuilding } from '../battlefield/navigation'
import { sandMovementRevision } from '../config/battlefieldRules'
import { blankMemory, opposingHqBands, stepSandCombat, type SandCombatBuilding, type SandCombatUnit, type SandDebugUnit, type SandHqBand, type SandMemory } from './sandCombat'
import type { SandCombatReport } from './observe'
import {
  canMeleeStrikeFootprints,
  minSquaredCellDistance,
  squaredAttackRangeLimit,
  withinRangedAttackDistance,
} from '../battlefield/attack'
import { canUnitDamageUnit, canUnitDamageUnitWithSight, unitCombatStats, type UnitOccupancyView } from './unitCombat'
import { resolveUnitAttackFields } from './unitAttackFields'
import { shippedRules, type SimRules } from './rules'
import { authoredOutput, outputCell } from './facing'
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
import { LANE_H, LANE_W, mirrorCityX, mirrorFacing, worldBuilding } from './world'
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
  type RangedTiming,
  type TickSample,
  type UnitMarkSample,
} from './observe'

type SimBuilding = {
  id: string
  kind: BuildingKind
  side: 0 | 1
  cells: readonly Readonly<Cell>[]
  /** Centre of the occupied cells. For a rectangle this is the centre of its bounding box. */
  centerX: number
  centerY: number
  towerSight: {
    origin: RangedEndpoint
    centroid: ReturnType<typeof rangedCentroid>
    rangeSquared: number
  } | null
  isWall: boolean
  /** Prepared or authored output, in world coordinates. */
  output: Cell | null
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
  attackRange: number
  acquisitionRange: number
  attackKind: UnitAttackKind
  /** The occupied tile, set at spawn or when a move is committed. Also anchors LOS. */
  cell: Readonly<Cell>
  /** Continuous world coordinates, currently the centre of the occupied tile. */
  x: number
  y: number
  hp: number
  cooldown: number
  speed: number
  damage: number
  interval: number
  /** Accumulated movement budget in normal-speed tile units. */
  moveAcc: number
  /** Stable id for sand-inspired movement. Absent on the flow-field path. */
  sandId?: number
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
 * Goal sets and traversal costs are derived from the grid's topology revision.
 */
type FlowCache = {
  smash: [SmashSlot, SmashSlot]
  rush: [StaticSlot, StaticSlot]
  siege: [StaticSlot, StaticSlot]
  loot: [LootSlot, LootSlot]
  costs: Record<FlowKind, [CostSlot, CostSlot]>
}

export type UnitAttackFlash = Readonly<{
  side: 0 | 1
  fromX: number
  fromY: number
  toX: number
  toY: number
  kind: UnitAttackKind
}>

type BattleGrid = {
  buildings: SimBuilding[]
  occ: Uint16Array | Uint32Array
  /** 0 = empty, else unit index + 1. */
  unitOcc: Uint16Array | Uint32Array
  units: Unit[]
  /** Populated during the tick when unit attack-range combat is active. */
  attackFlashes: UnitAttackFlash[]
  /** Reused occupancy queries for melee reach and peel checks. */
  combatOccupancy: UnitOccupancyView | null
  smash: FlowSet
  rush: FlowSet
  loot: FlowSet
  siege: FlowSet
  topologyRev: number
  maskScratch: [Uint8Array, Uint8Array]
  geometry: Pick<MapGeometry, 'width' | 'height' | 'cells'>
  /** Rules for this battle. The fight does not write to `rules.config`. */
  rules: SimRules
}

type LegacyGrid = BattleGrid & { mode: 'legacy'; cache: FlowCache; geometry: MapGeometry }
type TerrainGrid = BattleGrid & {
  mode: 'procedural'
  battlefield: Battlefield
  rangedTerrain: RangedTerrainRules
  buildingAt: RangedBuildingOccupancy
  movement: ReturnType<typeof createTerrainMovement>
  footprintIndices: number[][]
  maskedSmash: [boolean, boolean]
  towerLimits: readonly [number, number]
  probe?: Probe | null
  /** Cleared at the start of each movement distance group during combat. */
  targetingCache: Map<number, Unit | null> | null
  replay: boolean
  /** Sand-inspired movement state. Null on every historical combat version. */
  sand: SandRuntime | null
}
type Grid = LegacyGrid | TerrainGrid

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

function makeGrid(buildings: SimBuilding[], rules: SimRules): LegacyGrid {
  const geometry = mapGeometry(rules.geometry.laneW, rules.geometry.laneH)
  const cells = geometry.cells
  const loot = makeFlowSet(cells)
  return {
    mode: 'legacy',
    buildings,
    occ: new Uint16Array(cells),
    unitOcc: new Uint16Array(cells),
    units: [],
    smash: makeFlowSet(cells),
    rush: makeFlowSet(cells),
    loot,
    siege: makeFlowSet(cells),
    cache: makeFlowCache(cells, loot),
    topologyRev: 0,
    maskScratch: [new Uint8Array(cells), new Uint8Array(cells)],
    geometry,
    rules,
    attackFlashes: [],
    combatOccupancy: null,
  }
}

function makeTerrainGrid(battle: ProceduralBattle, probe: Probe | null): TerrainGrid {
  const { battlefield, width, height, rules } = battle
  const cells = width * height
  const { towerNeutralReach } = rules.config.fight
  const buildings = [
    ...makeSimBuildings(rules, battle.cities[0], 0, battle.buildings[0]),
    ...makeSimBuildings(rules, battle.cities[1], 1, battle.buildings[1]),
  ]
  const occ = new Uint32Array(cells)
  return {
    mode: 'procedural',
    battlefield,
    rangedTerrain: { table: rules.territory.terrain, forestPolicy: PROVISIONAL_FOREST_POLICY },
    buildingAt: index => buildings[occ[index]! - 1],
    buildings,
    occ,
    unitOcc: new Uint32Array(cells),
    units: [],
    // The movement instance owns the buffers. Each slot is installed on the opening rebuild.
    smash: makeFlowSet(0),
    rush: makeFlowSet(0),
    loot: makeFlowSet(0),
    siege: makeFlowSet(0),
    topologyRev: 0,
    maskScratch: [new Uint8Array(cells), new Uint8Array(cells)],
    geometry: { width, height, cells },
    rules,
    movement: createTerrainMovement(battlefield, rules.territory.terrain, rules, probe
      ? (kind, side, ms, reason) => noteFlow(probe.observation.meter, kind, side, ms, reason)
      : undefined),
    footprintIndices: buildings.map((building) => building.cells.map(({ x, y }) => y * width + x)),
    maskedSmash: [false, false],
    // These continuous-coordinate limits reflect into each other on a side swap.
    towerLimits: [
      battlefield.neutral.x + towerNeutralReach,
      battlefield.neutral.x + battlefield.neutral.w - towerNeutralReach,
    ],
    attackFlashes: [],
    combatOccupancy: null,
    probe,
    targetingCache: null,
    replay: false,
    sand: null,
  }
}

type SandTrace = {
  intent: UnitIntent
  target: string
  targetX: number
  targetY: number
  tiles: number[]
}

type SandRuntime = {
  manager: ReturnType<typeof createNavigationMaskManager>
  memory: SandMemory
  nextId: number
  debug: boolean
  traces: Map<number, SandTrace>
  counters: SandCombatReport
  debugFrames: readonly SandDebugUnit[] | null
  revision: 1 | 2 | 3
  hqBands: readonly [SandHqBand | null, SandHqBand | null]
}

function isLootTarget(rules: SimRules, kind: string): boolean {
  if (isHeadquartersKind(kind) || isTowerKind(rules, kind) || isWallKind(kind)) return false
  return isEcoKind(rules, kind) || raidLootFor(kind, rules) > 0
}

export type ResolveOptions = {
  duration?: number
  replay?: boolean
  /**
   * Check movement invariants after spawns and after movement.
   * Off unless a test asks. Bench and replay leave it unset.
   */
  audit?: boolean
  /**
   * Rules for this battle. Omitted means the live shipped table, read when
   * the call starts. The battle does not draw `seed`; combat stays deterministic.
   */
  rules?: SimRules
  /** Required when resolving an unprepared procedural matchup. */
  seed?: string
  /**
   * Development-only sand movement overlay.
   * Historical combat versions ignore it. `/?sand-debug=1` turns it on for procedural play.
   */
  sandDebug?: boolean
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

/**
 * Neighbor index order, east/west/south/north.
 * The player keeps that order. The enemy swaps east and west so an equal-cost
 * step is the mirror of the player's step. South stays ahead of north on both
 * sides, which is unchanged by a horizontal mirror.
 */
const SIDE_NEIGHBOR_INDEX = [
  [0, 1, 2, 3],
  [1, 0, 2, 3],
] as const

/** Shipped lane size. A fight uses `rules.geometry` instead of these. */
export const MAP_W = LANE_W
export const MAP_H = LANE_H
/**
 * Shipped `fight.unitSize`. The simulation still does not read it.
 * A config that changes `unitSize` does not change movement.
 */
export const UNIT_SPACING = shippedRules().unitSize
/** Seconds of travel budget needed to step one tile at speed 1. Not a config field. */
const STEP_COST = 1

function mapIndex(grid: Grid, x: number, y: number): number {
  return y * grid.geometry.width + x
}

function tileOf(unit: Unit): Readonly<Cell> {
  return unit.cell
}

function center(x: number, y: number): { x: number; y: number } {
  return { x: x + 0.5, y: y + 0.5 }
}

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by))
}

function makeSimBuildings(
  rules: SimRules, city: BattleCity, side: 0 | 1, projected?: readonly PreparedBuilding[],
): SimBuilding[] {
  return city.buildings.map((building, index) => {
    const prepared = projected?.[index]
    const cells = prepared?.cells ?? worldBuilding(side, building, rules.geometry).cells
    const facing = side === 0 ? building.facing : mirrorFacing(building.facing)
    const interval = pulseInterval(building, rules)
    const authored = prepared ? null : authoredOutput(building, rules)
    const isTower = isTowerKind(rules, building.kind)
    const range = isTower ? towerRange(building, rules) : 0
    const centroid = prepared && isTower ? rangedCentroid(cells) : null
    return {
      id: building.id,
      kind: building.kind,
      side,
      cells,
      centerX: prepared?.centroid.x ?? centerOf(cells, 'x'),
      centerY: prepared?.centroid.y ?? centerOf(cells, 'y'),
      towerSight: centroid && {
        centroid,
        origin: rangedFootprintEndpoints(cells, side)[0]!,
        rangeSquared: (range * centroid.scale) ** 2,
      },
      isWall: isWallKind(building.kind),
      output: prepared
        ? prepared.output?.cell ?? null
        : authored && (side === 0 ? authored.cell : { x: mirrorCityX(authored.cell.x, rules.geometry), y: authored.cell.y }),
      facing,
      scarred: building.scarred,
      range,
      damage: isTower ? towerDamage(building, rules) : 0,
      interval,
      hp: requireBuilding(rules, building.kind).hp,
      alive: true,
      cooldown: interval > 0 ? interval : 0,
      spawnCharge: 0,
      spawnQueue: 0,
      counted: false,
    }
  })
}

/** Mean of the cell centres along one axis. Exact for a rectangle, where it equals `origin + size / 2`. */
function centerOf(cells: readonly Readonly<Cell>[], axis: 'x' | 'y'): number {
  let sum = 0
  for (const cell of cells) sum += cell[axis] + 0.5
  return sum / cells.length
}

function worldOutput(rules: SimRules, building: SimBuilding): Cell | null {
  if (building.output) return building.output
  // outputCell picks the upper-middle of an even front after sorting by
  // ascending x. Doing that in world space walks the enemy front the other
  // way, so a north or south door on an even width is not the mirror of the
  // player's door. Resolve the door in city space, then mirror the tile.
  const laneW = rules.geometry.laneW
  const cells =
    building.side === 0
      ? building.cells
      : building.cells.map((cell) => ({ x: laneW - 1 - cell.x, y: cell.y }))
  const facing = building.side === 0 ? building.facing : mirrorFacing(building.facing)
  const local = outputCell({ cells, facing })
  if (!local) return null
  if (building.side === 0) return local
  return { x: mirrorCityX(local.x, rules.geometry), y: local.y }
}

function paint(grid: Grid) {
  grid.occ.fill(0)
  grid.buildings.forEach((building, index) => {
    if (!building.alive) return
    for (const cell of building.cells) {
      grid.occ[mapIndex(grid, cell.x, cell.y)] = index + 1
    }
  })
  // Occupancy is the topology input: goals and step costs are read from it.
  grid.topologyRev += 1
  if (grid.mode === 'procedural') {
    grid.movement.updateTopology(grid.topologyRev, grid.buildings.map((building, index) => ({
      side: building.side,
      kind: building.kind,
      alive: building.alive,
      lootTarget: isLootTarget(grid.rules, building.kind),
      cells: grid.footprintIndices[index]!,
    })))
  }
}

function paintUnits(grid: Grid) {
  grid.unitOcc.fill(0)
  grid.units.forEach((unit, index) => {
    if (unit.hp <= 0) return
    const { x, y } = tileOf(unit)
    if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return
    grid.unitOcc[mapIndex(grid, x, y)] = index + 1
  })
}

function occupant(grid: Grid, x: number, y: number): SimBuilding | null {
  if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return null
  const mark = grid.occ[mapIndex(grid, x, y)]!
  if (mark === 0) return null
  return grid.buildings[mark - 1]!
}

const MOVE_BUDGET_TOLERANCE = 1e-9

/** Living units stand on distinct free tiles, and a step never spends more budget than it had. */
function assertMovementInvariants(grid: Grid, tick: number, phase: string) {
  const seen = new Set<string>()
  for (const unit of grid.units) {
    if (!(unit.hp > 0)) continue
    if (unit.moveAcc < -MOVE_BUDGET_TOLERANCE) {
      throw new Error(`tick ${tick} ${phase}: ${unit.kind} move budget ${unit.moveAcc}`)
    }
    const { x, y } = tileOf(unit)
    if (!canStandAt(grid, x, y)) {
      throw new Error(`tick ${tick} ${phase}: ${unit.kind} on a blocked tile at ${x},${y}`)
    }
    const key = `${x},${y}`
    if (seen.has(key)) throw new Error(`tick ${tick} ${phase}: two living units on ${key}`)
    seen.add(key)
  }
}

function unitAt(grid: Grid, x: number, y: number): Unit | null {
  if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return null
  const mark = grid.unitOcc[mapIndex(grid, x, y)]!
  if (mark === 0) return null
  return grid.units[mark - 1] ?? null
}

function canStandAtIndex(grid: Grid, index: number): boolean {
  if (grid.mode === 'procedural') return grid.movement.canStandAt(index)
  return grid.occ[index] === 0
}

function canStandAt(grid: Grid, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return false
  return canStandAtIndex(grid, mapIndex(grid, x, y))
}

function tileFreeFor(grid: Grid, x: number, y: number, self?: Unit): boolean {
  if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return false
  const index = mapIndex(grid, x, y)
  if (!canStandAtIndex(grid, index)) return false
  const other = grid.units[grid.unitOcc[index]! - 1]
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
  const out = grid.mode === 'procedural' ? building.output : worldOutput(grid.rules, building)
  if (!out || !tileFreeFor(grid, out.x, out.y)) return null
  return out
}

function emitUnit(grid: Grid, building: SimBuilding, out: Cell) {
  const spec = requireBuilding(grid.rules, building.kind)
  if (!spec.spawns) return
  const unitSpec = requireUnit(grid.rules, spec.spawns)
  const combat = resolveUnitAttackFields(grid.rules, unitSpec, unitSpec.role)
  const pos = center(out.x, out.y)
  const unit: Unit = {
    side: building.side,
    kind: spec.spawns as UnitKind,
    role: unitSpec.role,
    order: unitSpec.order,
    peelToUnits: unitSpec.peelToUnits,
    attackBuildings: unitSpec.attackBuildings,
    attackRange: combat.attackRange,
    acquisitionRange: combat.acquisitionRange,
    attackKind: combat.attackKind,
    cell: out,
    x: pos.x,
    y: pos.y,
    hp: unitSpec.hp,
    cooldown: unitSpec.interval,
    speed: unitSpec.speed,
    damage: unitSpec.damage,
    interval: unitSpec.interval,
    moveAcc: 0,
  }
  if (grid.mode === 'procedural' && grid.sand) noteSandSpawn(grid, unit, out)
  grid.units.push(unit)
  paintUnits(grid)
}

/** Completed pulse: pay once, release the first unit, and queue the rest. */
function tryPulse(grid: Grid, building: SimBuilding, gold: [number, number]): boolean {
  if (!isMilitaryKind(grid.rules, building.kind) || !building.alive) return false
  const spec = requireBuilding(grid.rules, building.kind)
  if (!spec.spawns) return false
  const out = freeOutput(grid, building)
  if (!out) return false
  const placed = asPlaced(building)
  const upkeep = militaryUpkeep(placed, grid.rules)
  if (gold[building.side] < upkeep) return false
  building.spawnCharge += spawnChargeGain(placed, grid.rules)
  if (building.spawnCharge < 1) return false
  building.spawnCharge -= 1
  gold[building.side] -= upkeep
  emitUnit(grid, building, out)
  const extra = spawnBatchSize(grid.rules, building.kind) - 1
  if (extra > 0) building.spawnQueue += extra
  return true
}

/** One queued unit, already paid for, when the output tile is free. */
function tryDrain(grid: Grid, building: SimBuilding): boolean {
  if (!isMilitaryKind(grid.rules, building.kind) || !building.alive || building.spawnQueue <= 0) return false
  const out = freeOutput(grid, building)
  if (!out) return false
  emitUnit(grid, building, out)
  building.spawnQueue -= 1
  return true
}

function pulseEco(rules: SimRules, building: SimBuilding, gold: [number, number]) {
  if (!isEcoKind(rules, building.kind) || !building.alive) return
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
  }, rules)
  gold[building.side] += amount
}

function noteSandRangedShot(grid: TerrainGrid, kind: Unit['attackKind']): void {
  if (kind !== 'ranged' || !grid.probe) return
  const meter = grid.probe.observation.meter.ranged
  if (meter) meter.shots += 1
}

function emptySandReport(): SandCombatReport {
  return {
    successfulSteps: 0,
    rejectedIntentions: 0,
    stationaryBlockers: 0,
    contestedDestinations: 0,
    alternativeMovements: 0,
    dependencyLinks: 0,
    resolverPasses: 0,
    occupancySafeguardActivations: 0,
    atomicExecutionFailures: 0,
    targetDeprioritizations: 0,
    trappedExcluded: 0,
    excludedSpawns: 0,
    missingForwardRoutes: 0,
    maskRegenerations: 0,
    aggroMs: 0,
    movementMs: 0,
    maskMs: 0,
  }
}

function sandNavigationBuildings(grid: TerrainGrid): NavigationBuilding[] {
  return grid.buildings.map((building, index) => ({
    side: building.side,
    cells: grid.footprintIndices[index] ?? [],
    alive: building.alive,
  }))
}

function sandSpawnIndices(grid: TerrainGrid): number[] {
  const indices: number[] = []
  for (const building of grid.buildings) {
    if (!building.alive || !isMilitaryKind(grid.rules, building.kind)) continue
    const out = worldOutput(grid.rules, building)
    if (!out) continue
    if (out.x < 0 || out.y < 0 || out.x >= grid.geometry.width || out.y >= grid.geometry.height) continue
    indices.push(mapIndex(grid, out.x, out.y))
  }
  return indices
}

function noteMissingRoutes(grid: TerrainGrid): void {
  const masks = grid.sand?.manager.masks
  if (!grid.sand || !masks) return
  if (!masks.diagnostics.bySide[0].forwardRouteExists || !masks.diagnostics.bySide[1].forwardRouteExists) {
    grid.sand.counters.missingForwardRoutes += 1
  }
}

function initSandRuntime(grid: TerrainGrid, debug: boolean): void {
  const started = performance.now()
  const manager = createNavigationMaskManager(grid.battlefield, grid.rules.territory.terrain)
  manager.initialize(sandNavigationBuildings(grid), sandSpawnIndices(grid))
  grid.sand = {
    manager,
    memory: new Map(),
    nextId: 1,
    debug,
    traces: new Map(),
    counters: emptySandReport(),
    debugFrames: null,
    revision: sandMovementRevision(grid.rules.territory.procedural?.battlefield.combatRules) ?? 1,
    hqBands: opposingHqBands(sandBuildings(grid)),
  }
  noteMissingRoutes(grid)
  grid.sand.counters.maskMs += performance.now() - started
}

function regenerateSandMasks(grid: TerrainGrid): void {
  if (!grid.sand) return
  const started = performance.now()
  grid.sand.manager.regenerate(sandNavigationBuildings(grid), grid.topologyRev, sandSpawnIndices(grid))
  grid.sand.counters.maskRegenerations += 1
  grid.sand.counters.maskMs += performance.now() - started
  noteMissingRoutes(grid)
}

function noteSandSpawn(grid: TerrainGrid, unit: Unit, out: Cell): void {
  if (!grid.sand) return
  unit.sandId = grid.sand.nextId++
  const masks = grid.sand.manager.masks
  const index = mapIndex(grid, out.x, out.y)
  const excluded = masks !== null && masks.sides[unit.side].advancePermitted[index] !== 1
  if (excluded) grid.sand.counters.excludedSpawns += 1
  const row = grid.sand.memory.get(unit.sandId) ?? blankMemory()
  row.prevX = out.x
  row.prevY = out.y
  row.excluded = excluded
  row.behavior = excluded ? 'escape' : 'advance'
  grid.sand.memory.set(unit.sandId, row)
}

function sandBuildings(grid: TerrainGrid): SandCombatBuilding[] {
  return grid.buildings.map((building) => ({
    id: building.id,
    side: building.side,
    kind: building.kind,
    alive: building.alive,
    cells: building.cells,
    lootTarget: isLootTarget(grid.rules, building.kind),
    isWall: isWallKind(building.kind),
  }))
}

function sandUnits(grid: TerrainGrid): SandCombatUnit[] {
  const units: SandCombatUnit[] = []
  for (const unit of grid.units) {
    if (unit.hp <= 0) continue
    if (unit.sandId === undefined) noteSandSpawn(grid, unit, unit.cell)
    units.push({
      id: unit.sandId!,
      side: unit.side,
      order: unit.order,
      kind: unit.kind,
      peelToUnits: unit.peelToUnits,
      attackBuildings: unit.attackBuildings,
      attackRange: unit.attackRange,
      acquisitionRange: unit.acquisitionRange,
      attackKind: unit.attackKind,
      cell: unit.cell,
      hp: unit.hp,
      cooldown: unit.cooldown,
      speed: unit.speed,
      damage: unit.damage,
      interval: unit.interval,
      moveAcc: unit.moveAcc,
    })
  }
  return units
}

function runSandPhase(grid: TerrainGrid, tick: number, audit: boolean): boolean {
  const runtime = grid.sand
  const masks = runtime?.manager.masks
  if (!runtime || !masks) return false
  const missing: [boolean, boolean] = [
    !masks.diagnostics.bySide[0].forwardRouteExists,
    !masks.diagnostics.bySide[1].forwardRouteExists,
  ]
  const result = stepSandCombat(runtime.memory, {
    width: grid.geometry.width,
    height: grid.geometry.height,
    tick,
    tickDt: grid.rules.tick,
    masks,
    battlefield: grid.battlefield,
    table: grid.rules.territory.terrain,
    rangedTerrain: grid.rangedTerrain,
    terrainAt: (index) => grid.battlefield.terrainAtIndex(index),
    departureCost: (index) => grid.movement.stepBudgetCost(index) ?? Number.POSITIVE_INFINITY,
    forwardRouteMissing: missing,
    debug: runtime.debug,
    recordTraces: runtime.debug || Boolean(grid.replay) || Boolean(grid.probe),
    revision: runtime.revision,
    hqBands: runtime.hqBands,
  }, sandUnits(grid), sandBuildings(grid))
  if (result.executionFailed) {
    runtime.counters.atomicExecutionFailures += 1
    if (audit) throw new Error(`Sand movement batch rejected: ${result.executionFailure ?? 'unknown'}`)
  }
  const byId = new Map<number, Unit>()
  for (const unit of grid.units) {
    if (unit.sandId !== undefined) byId.set(unit.sandId, unit)
  }
  for (const unit of grid.units) {
    if (unit.hp <= 0 || unit.sandId === undefined) continue
    const nextAcc = result.moveAcc.get(unit.sandId)
    if (nextAcc !== undefined) unit.moveAcc = nextAcc
    const pos = result.positions.get(unit.sandId)
    if (pos) {
      const at = center(pos.x, pos.y)
      unit.cell = { x: pos.x, y: pos.y }
      unit.x = at.x
      unit.y = at.y
    }
    const cooldown = result.cooldowns.get(unit.sandId)
    if (cooldown !== undefined) unit.cooldown = cooldown
    if (result.traces.size > 0) {
      const trace = result.traces.get(unit.sandId)
      if (trace) runtime.traces.set(unit.sandId, trace)
    }
  }
  const unitDamage: { target: Unit; damage: number; flash: (typeof result.strikes)[number] }[] = []
  const buildingDamage: { target: SimBuilding; damage: number; flash: (typeof result.strikes)[number]; attacker: Unit }[] = []
  for (const strike of result.strikes) {
    const attacker = byId.get(strike.attackerId)
    if (!attacker || attacker.hp <= 0) continue
    if (strike.unitId !== undefined) {
      const target = byId.get(strike.unitId)
      if (target && target.hp > 0) unitDamage.push({ target, damage: strike.damage, flash: strike })
    }
    if (strike.buildingId) {
      const target = grid.buildings.find((building) => building.alive && building.id === strike.buildingId && building.side !== attacker.side)
      if (target) buildingDamage.push({ target, damage: strike.damage, flash: strike, attacker })
    }
  }
  for (const hit of unitDamage) {
    hit.target.hp -= hit.damage
    recordAttackFlash(grid, byId.get(hit.flash.attackerId)!, hit.target.x, hit.target.y, hit.flash.kind)
    noteSandRangedShot(grid, hit.flash.kind)
  }
  let dirty = false
  for (const hit of buildingDamage) {
    hit.target.hp -= hit.damage
    recordAttackFlash(grid, hit.attacker, hit.flash.toX, hit.flash.toY, hit.flash.kind)
    noteSandRangedShot(grid, hit.flash.kind)
    if (hit.target.hp <= 0 && hit.target.alive) dirty = true
  }
  const report = runtime.counters
  report.successfulSteps += result.counters.successfulSteps
  report.rejectedIntentions += result.counters.rejectedIntentions
  report.stationaryBlockers += result.counters.stationaryBlockers
  report.contestedDestinations += result.counters.contestedDestinations
  report.alternativeMovements += result.counters.alternativeMovements
  report.dependencyLinks += result.counters.dependencyLinks
  report.resolverPasses += result.counters.resolverPasses
  report.occupancySafeguardActivations += result.counters.occupancySafeguardActivations
  report.targetDeprioritizations += result.counters.targetDeprioritizations
  report.trappedExcluded += result.counters.trappedExcluded
  report.aggroMs += result.counters.aggroMs
  report.movementMs += result.counters.movementMs
  if (grid.probe) grid.probe.observation.meter.targetingMs += result.counters.aggroMs
  if (runtime.debug) runtime.debugFrames = result.debugUnits
  return dirty
}

function runSiege(
  player: BattleCity, enemy: BattleCity, options: RunOptions, rules: SimRules, prepared?: ProceduralBattle,
): FightResult {
  if (!prepared) assertBattleSupported(rules, player, enemy)
  const tick = rules.tick
  const duration = options.duration ?? rules.duration
  const replay = options.replay ?? false
  const audit = options.audit ?? false
  const probe = options.probe ?? null
  const started = probe ? performance.now() : 0
  const maxTicks = Math.max(0, Math.round(duration / tick))
  const grid = prepared ? makeTerrainGrid(prepared, probe) : makeGrid(
    [...makeSimBuildings(rules, player, 0), ...makeSimBuildings(rules, enemy, 1)],
    rules,
  )
  if (grid.mode === 'procedural') grid.replay = replay
  const gold: [number, number] = [player.gold, enemy.gold]
  let playerSpawned = 0
  let enemySpawned = 0

  const frames: FightFrame[] = []
  let ticks = 0
  let endReason: FightEnd = 'armies-gone'
  const keepAt: [number | null, number | null] = [null, null]

  paint(grid)
  paintUnits(grid)
  const sandOn = grid.mode === 'procedural' && sandMovementCombatEnabled(rules)
  if (sandOn && grid.mode === 'procedural') initSandRuntime(grid, options.sandDebug === true)
  else rebuildFields(grid, false, probe)
  if (probe) {
    probe.observation.geometry = {
      width: grid.geometry.width, height: grid.geometry.height,
      costScale: grid.mode === 'procedural' ? grid.movement.costScale : 1,
    }
    sampleOpening(probe, grid)
  }
  if (replay) frames.push(snapshot(0, grid, player, enemy))

  const finished = (): FightEnd | null => {
    if (keepAt[0] !== null || keepAt[1] !== null) return 'keeps'
    const attackingPlayer = grid.units.some((unit) => unit.side === 0 && unit.hp > 0)
    const attackingEnemy = grid.units.some((unit) => unit.side === 1 && unit.hp > 0)
    const canTick = grid.buildings.some(
      (building) =>
        building.alive &&
        building.interval > 0 &&
        (isMilitaryKind(rules, building.kind) || isEcoKind(rules, building.kind) || isTowerKind(rules, building.kind)),
    )
    if (!attackingPlayer && !attackingEnemy && !canTick) return 'armies-gone'
    return null
  }

  const towerPulses: SimBuilding[] | null = prepared ? [] : null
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
          if (isTowerKind(rules, building.kind)) {
            if (towerPulses) towerPulses.push(building)
            else fireTower(grid, building, probe)
          } else if (isEcoKind(rules, building.kind)) {
            pulseEco(rules, building, gold)
          } else if (isMilitaryKind(rules, building.kind)) {
            spawnedThisTick = tryPulse(grid, building, gold)
          }
        }
      }
      if (!spawnedThisTick && isMilitaryKind(rules, building.kind) && tryDrain(grid, building)) {
        spawnedThisTick = true
      }
      if (spawnedThisTick) {
        if (building.side === 0) playerSpawned += 1
        else enemySpawned += 1
      }
    }
    // A short prepared gap can put a new unit in reach on its spawn tick.
    // Let both cities finish spawning before either side can shoot those units.
    if (towerPulses) {
      for (const tower of towerPulses) fireTower(grid, tower, probe)
      towerPulses.length = 0
    }
    grid.units = grid.units.filter((unit) => unit.hp > 0)
    paintUnits(grid)
    if (audit) assertMovementInvariants(grid, ticks, 'spawn')

    let dirty = false
    let directed: FlowDigest[] | null = null
    grid.attackFlashes = []
    const movementStarted = probe ? performance.now() : 0
    if (sandOn && grid.mode === 'procedural' && grid.sand) {
      if (runSandPhase(grid, ticks, audit)) dirty = true
    } else {
      rebuildFields(grid, true, probe)
      // Digest before movement. Death ticks are hashed even when this tick is not
      // a sample, because a later rebuild would overwrite the fields units used.
      if (probe && WATCH_TICKS.has(ticks)) directed = digestGrid(grid)
      resetTargetingCache(grid)
      const slotsStarted = probe ? performance.now() : 0
      const slots = assignAttackSlots(grid)
      if (probe) {
        probe.observation.meter.attackSlotsMs += performance.now() - slotsStarted
        probe.observation.meter.attackSlotsCalls += 1
      }
      // Equal remaining distance used to fall through to array order, which is
      // player-spawned units first. Those units moved before their mirrors and
      // changed the later melee check. Same-distance units now plan together.
      if (resolveUnits(grid, slots, probe)) dirty = true
    }
    if (probe) probe.observation.meter.movementMs += performance.now() - movementStarted
    paintUnits(grid)
    if (audit) assertMovementInvariants(grid, ticks, 'move')
    const died = killBuildings(grid, t, keepAt, probe, ticks)
    if (died) dirty = true
    if (probe && dirty && !directed && !(sandOn && grid.mode === 'procedural' && grid.sand)) directed = digestGrid(grid)
    if (dirty) {
      paint(grid)
      if (sandOn && grid.mode === 'procedural' && grid.sand) regenerateSandMasks(grid)
      else rebuildFields(grid, false, probe)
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
    loot += raidLootFor(building.kind, rules)
  }

  if (probe) {
    if (grid.mode === 'procedural' && grid.sand) probe.observation.sand = { ...grid.sand.counters }
    probe.observation.endGold = [gold[0], gold[1]]
    probe.observation.meter.ticks = ticks
    probe.observation.meter.totalMs = performance.now() - started
    probe.observation.meter.topologyRevision = grid.topologyRev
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

export class BattlePreparationError extends Error {
  constructor(readonly failure: BattlePreparationFailure) {
    super(failure.message)
  }

  get code() { return this.failure.code }
}

function prepareForResolution(player: City, enemy: City, rules: SimRules, seed: string | undefined): ProceduralBattle | undefined {
  if (rules.territory.mode === 'legacy') return undefined
  assertBattleSupported(rules, player, enemy)
  const prepared = prepareBattle(player, enemy, rules, seed ?? '')
  if (!prepared.ok) throw new BattlePreparationError(prepared)
  if (prepared.context.mode !== 'procedural') throw new Error('Expected a procedural battlefield.')
  return prepared.context
}

export function resolveSiege(player: City, enemy: City, options: ResolveOptions = {}): FightResult {
  const rules = options.rules ?? shippedRules()
  const prepared = prepareForResolution(player, enemy, rules, options.seed)
  return prepared ? resolvePreparedSiege(prepared, options) : runSiege(player, enemy, options, rules)
}

/** Resolve exactly the field prepared by the activation path. */
export function resolvePreparedSiege(
  battle: ProceduralBattle,
  options: Pick<ResolveOptions, 'duration' | 'replay' | 'audit' | 'sandDebug'> = {},
): FightResult {
  assertBattleSupported(battle.rules)
  return runSiege(battle.cities[0], battle.cities[1], options, battle.rules, battle)
}

/** Same battle as resolveSiege, plus timings and compact samples. */
export function observeSiege(
  player: City,
  enemy: City,
  options: ResolveOptions = {},
): { result: FightResult; observation: FightObservation } {
  const probe = createProbe()
  const rules = options.rules ?? shippedRules()
  const prepared = prepareForResolution(player, enemy, rules, options.seed)
  const result = runSiege(prepared?.cities[0] ?? player, prepared?.cities[1] ?? enemy, { ...options, probe }, rules, prepared)
  return { result, observation: probe.observation }
}

/** Observe an already prepared matchup, including unactivated development scenarios. */
export function observePreparedSiege(
  battle: PreparedBattle,
  options: Pick<ResolveOptions, 'duration' | 'replay' | 'audit' | 'sandDebug'> = {},
): { result: FightResult; observation: FightObservation } {
  if (!import.meta.env.DEV || battle.mode !== 'procedural') {
    throw new Error('The movement harness requires a prepared procedural battle in development mode.')
  }
  const probe = createProbe()
  const result = runSiege(battle.cities[0], battle.cities[1], { ...options, probe }, battle.rules, battle)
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
  rules: SimRules = shippedRules(),
): KeepFlowView {
  if (rules.territory.mode !== 'legacy') throw new UnsupportedBattleModeError('Field inspection requires the prepared battlefield.')
  assertBattleSupported(rules, player, enemy)
  return keepFlowView(
    makeGrid([...makeSimBuildings(rules, player, 0), ...makeSimBuildings(rules, enemy, 1)], rules),
    player.buildings.length, playerHp, enemyHp,
  )
}

export function computePreparedKeepFlowFields(
  battle: ProceduralBattle, playerHp: readonly number[], enemyHp: readonly number[],
): KeepFlowView {
  assertBattleSupported(battle.rules)
  return keepFlowView(makeTerrainGrid(battle, null), battle.cities[0].buildings.length, playerHp, enemyHp)
}

function keepFlowView(grid: Grid, enemyAt: number, playerHp: readonly number[], enemyHp: readonly number[]): KeepFlowView {
  grid.buildings.forEach((building, index) => {
    const hp = index < enemyAt ? playerHp[index] : enemyHp[index - enemyAt]
    building.hp = hp ?? building.hp
    building.alive = building.hp > 0
  })
  paint(grid)
  if (grid.mode === 'procedural') rebuildFields(grid)
  else {
    computeFlow(grid, 0, 'smash')
    computeFlow(grid, 1, 'smash')
  }
  return { nextX: grid.smash.nextX, nextY: grid.smash.nextY }
}

function rebuildFields(grid: Grid, withContactBlock = false, probe: Probe | null = null) {
  if (grid.mode === 'procedural') {
    rebuildTerrainFields(grid, withContactBlock, probe)
    return
  }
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

function installFlow(target: FlowSet, side: 0 | 1, field: FlowField) {
  target.dist[side] = field.dist
  target.nextX[side] = field.nextX
  target.nextY[side] = field.nextY
  target.aroundX[side] = field.aroundX
  target.aroundY[side] = field.aroundY
}

function rebuildTerrainFields(grid: TerrainGrid, withContactBlock: boolean, probe: Probe | null) {
  const started = probe ? performance.now() : 0
  // Read both previous fields before a lookup can overwrite a borrowed masked slot.
  const masks = ([0, 1] as const).map(side =>
    withContactBlock && fillContactMask(grid, side) ? grid.maskScratch[side] : undefined,
  )
  chargeCacheCheck(probe, started)
  for (const side of [0, 1] as const) {
    const mask = masks[side]
    const wasLootFallback = grid.loot.dist[side] === grid.smash.dist[side]
    const meter = probe?.observation.meter
    for (const kind of ['smash', 'rush', 'loot', 'siege'] as const) {
      const row = meter?.flow[kind]
      const priorBuilds = row?.calls
      const priorMs = row?.ms ?? 0
      const before = meter ? performance.now() : 0
      const field = grid.movement.flow(kind, side, kind === 'smash' || kind === 'loot' ? mask : undefined)
      installFlow(flowOf(grid, kind), side, field)
      if (meter && row) {
        if (row.calls === priorBuilds) {
          noteFlowHit(meter, kind, side)
          if (kind === 'smash' && withContactBlock && grid.maskedSmash[side] && !mask) meter.emptyMaskRestores++
        }
        if (kind === 'loot' && !wasLootFallback && field.dist === grid.smash.dist[side]) {
          noteLootFallback(meter, side, grid.topologyRev === 1 ? 'cold' : 'loot-targets')
        }
        meter.cacheCheckMs += Math.max(0, performance.now() - before - (row.ms - priorMs))
      }
    }
    grid.maskedSmash[side] = mask !== undefined
  }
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

function snapshotCleanSmash(grid: LegacyGrid, side: 0 | 1) {
  const slot = grid.cache.smash[side]
  const smash = grid.smash
  slot.cleanDist.set(smash.dist[side])
  slot.cleanNextX.set(smash.nextX[side])
  slot.cleanNextY.set(smash.nextY[side])
  slot.cleanAroundX.set(smash.aroundX[side])
  slot.cleanAroundY.set(smash.aroundY[side])
  slot.cleanRev = grid.topologyRev
}

function restoreCleanSmash(grid: LegacyGrid, side: 0 | 1) {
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
function ensureSmash(grid: LegacyGrid, side: 0 | 1, withContactBlock: boolean, probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const slot = grid.cache.smash[side]
  const rev = grid.topologyRev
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

  const blocked = fillContactMask(grid, side)
  const scratch = grid.maskScratch[side]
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

function ensureStatic(grid: LegacyGrid, side: 0 | 1, kind: 'rush' | 'siege', probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const slot = grid.cache[kind][side]
  const rev = grid.topologyRev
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
    if (building.alive && building.side === goalSide && isLootTarget(grid.rules, building.kind)) return true
  }
  return false
}

function aliasLootToSmash(grid: LegacyGrid, side: 0 | 1) {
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

function unaliasLoot(grid: LegacyGrid, side: 0 | 1) {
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

function ensureLoot(grid: LegacyGrid, side: 0 | 1, probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const slot = grid.cache.loot[side]
  const rev = grid.topologyRev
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

function seedGoals(grid: LegacyGrid, side: 0 | 1, kind: FlowKind, dist: Int32Array, heap: HeapNode[]) {
  const goalSide = (side === 0 ? 1 : 0) as 0 | 1
  let any = false
  for (const building of grid.buildings) {
    if (!building.alive || building.side !== goalSide) continue
    if (kind === 'smash' || kind === 'rush') {
      if (building.kind !== 'keep') continue
    } else     if (kind === 'loot') {
      if (!isLootTarget(grid.rules, building.kind)) continue
    }
    // siege: any enemy building
    any = true
    for (const cell of building.cells) {
      const index = mapIndex(grid, cell.x, cell.y)
      dist[index] = 0
      pushNode(heap, 0, index)
    }
  }
  return any
}

function ensureStepCosts(grid: LegacyGrid, side: 0 | 1, kind: FlowKind): Int32Array {
  const slot = grid.cache.costs[kind][side]
  if (slot.rev === grid.topologyRev) return slot.step
  const goalSide = (side === 0 ? 1 : 0) as 0 | 1
  const smashBreakCost = grid.rules.smashBreakCost
  const avoidBreakCost = grid.rules.avoidBreakCost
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
        ? { side: hit.side, kind: hit.kind, alive: true, lootTarget: kind === 'loot' && isLootTarget(grid.rules, hit.kind) }
        : null,
      smashBreakCost,
      avoidBreakCost,
    )
  }
  slot.rev = grid.topologyRev
  return step
}

function relax(grid: LegacyGrid, dist: Int32Array, costs: Int32Array, blocked: Uint8Array | undefined, heap: HeapNode[]) {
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
  side: 0 | 1,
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
  const order = SIDE_NEIGHBOR_INDEX[side]
  for (let index = 0; index < cells; index++) {
    const baseDist = dist[index]!
    if (baseDist >= INF || baseDist === 0) continue
    let best = baseDist
    let bestX = -1
    let bestY = -1
    const origin = index * 4
    for (let step = 0; step < 4; step++) {
      const next = neighbors[origin + order[step]!]!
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
  grid: LegacyGrid,
  side: 0 | 1,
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
  const order = SIDE_NEIGHBOR_INDEX[side]
  for (let index = 0; index < cells; index++) {
    const aheadX = nextX[index]!
    if (aheadX < 0) continue
    if (occ[nextY[index]! * width + aheadX] === 0) continue
    let bestD = dist[index]!
    let bestX = -1
    let bestY = -1
    const origin = index * 4
    for (let step = 0; step < 4; step++) {
      const neighbor = neighbors[origin + order[step]!]!
      if (neighbor < 0) continue
      if (occ[neighbor] !== 0) continue
      const sideDist = dist[neighbor]!
      if (sideDist < bestD) {
        bestD = sideDist
        bestX = xs[neighbor]!
        bestY = ys[neighbor]!
      }
    }
    aroundX[index] = bestX
    aroundY[index] = bestY
  }
}

function computeFlow(
  grid: LegacyGrid,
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
  writeNext(grid.geometry, side, dist, nextX, nextY, blocked)
  writeAround(grid, side, dist, nextX, nextY, aroundX, aroundY)
  finish()
}

function nearestEnemyUnit(grid: LegacyGrid, tower: SimBuilding): Unit | null {
  const cx = tower.centerX
  const cy = tower.centerY
  const range = tower.range
  const side = tower.side
  const limit = side === 0 ? grid.rules.geometry.playerTowerMaxX : grid.rules.geometry.enemyTowerMinX
  let best: Unit | null = null
  let bestDist = range * range
  for (const unit of grid.units) {
    if (unit.hp <= 0 || unit.side === side) continue
    if (side === 0 ? unit.x > limit : unit.x < limit) continue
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

/** Acquire on each pulse, with frontage, radius and target preference ahead of LOS. */
function nearestClearTowerTarget(grid: TerrainGrid, tower: SimBuilding, meter: RangedTiming | undefined): Unit | null {
  const { origin, centroid, rangeSquared } = tower.towerSight!
  const { side } = tower
  const limit = grid.towerLimits[side]
  const buildingRules = {
    buildingAt: grid.buildingAt, shooterSide: side, originBuilding: tower, shootOverFriendlyWalls: true,
  }
  let best: Unit | null = null
  let bestDist = rangeSquared
  for (const unit of grid.units) {
    if (unit.hp <= 0 || unit.side === side) continue
    if (meter) meter.candidates += 1
    if (side === 0 ? unit.x > limit : unit.x < limit) {
      if (meter) meter.frontageRejected += 1
      continue
    }
    const dist = rangedCentroidDistanceSquared(centroid, unit)
    if (dist > rangeSquared) {
      if (meter) meter.rangeRejected += 1
      continue
    }
    if (dist > bestDist || (dist === bestDist && best && compareRangedPosition(side, unit, best) >= 0)) {
      if (meter) meter.preferenceRejected += 1
      continue
    }
    const started = meter ? performance.now() : 0
    const sight = checkRangedEligibility(grid.battlefield, { origin, target: unit }, grid.rangedTerrain, buildingRules)
    if (meter) {
      meter.losCalls += 1
      meter.losMs += performance.now() - started
      if (!sight.eligible) {
        if (sight.reason === 'terrain') meter.terrainBlocked += 1
        else if (sight.reason === 'building') meter.buildingBlocked += 1
        else meter.invalidEndpoints += 1
      }
    }
    if (!sight.eligible) continue
    best = unit
    bestDist = dist
  }
  return best
}

function fireTower(grid: Grid, tower: SimBuilding, probe: Probe | null) {
  const started = probe ? performance.now() : 0
  const ranged = grid.mode === 'procedural' ? probe?.observation.meter.ranged : undefined
  const target = grid.mode === 'procedural'
    ? nearestClearTowerTarget(grid, tower, ranged)
    : nearestEnemyUnit(grid, tower)
  if (probe) {
    const elapsed = performance.now() - started
    probe.observation.meter.targetingMs += elapsed
    probe.observation.meter.targetingCalls += 1
    if (ranged) ranged.targetingMs += elapsed
  }
  if (target) {
    target.hp -= tower.damage
    if (ranged) ranged.shots += 1
  }
}

/** True when this shot lands. Cooldown advances either way, matching the old strike functions. */
function expendShot(unit: Unit, tick: number): boolean {
  unit.cooldown -= tick
  if (unit.cooldown > 0) return false
  unit.cooldown += unit.interval
  return true
}

/**
 * Every ray on a mirrored battlefield blocks exactly when its mirror blocks.
 * Used by the symmetry diagnostics. Returns the first disagreeing ray.
 */
export function mirroredSightMismatch(player: City, enemy: City, rules: SimRules = shippedRules()): string | null {
  if (rules.territory.mode !== 'legacy') throw new UnsupportedBattleModeError('This diagnostic compares legacy rays.')
  assertBattleSupported(rules, player, enemy)
  const grid = makeGrid([...makeSimBuildings(rules, player, 0), ...makeSimBuildings(rules, enemy, 1)], rules)
  paint(grid)
  const rays: [number, number, number, number][] = []
  for (let ay = 0; ay < grid.geometry.height; ay++) {
    for (let ax = 0; ax < grid.geometry.width; ax += 2) {
      for (let by = 0; by < grid.geometry.height; by += 2) {
        for (let bx = ax; bx < grid.geometry.width; bx += 2) rays.push([ax, ay, bx, by])
      }
    }
  }
  for (const [ax, ay, bx, by] of rays) {
    const left = hasLineOfSight(grid, ax, ay, bx, by)
    const right = hasLineOfSight(grid, grid.geometry.width - 1 - ax, ay, grid.geometry.width - 1 - bx, by)
    if (left !== right) {
      return `${ax},${ay}->${bx},${by} is ${left ? 'clear' : 'blocked'} and the mirror is ${right ? 'clear' : 'blocked'}`
    }
  }
  return null
}

/** True if no building tiles sit between the two cells (endpoints may touch buildings). */
function unitTargetSightClear(grid: Grid, unit: Unit, other: Unit): boolean {
  if (
    unitAttackRangesCombatEnabled(grid.rules)
    && grid.mode === 'procedural'
    && unit.attackKind === 'ranged'
  ) {
    const origin: RangedEndpoint = { x: unit.cell.x + 0.5, y: unit.cell.y + 0.5, cell: unit.cell }
    const target: RangedEndpoint = { x: other.cell.x + 0.5, y: other.cell.y + 0.5, cell: other.cell }
    return rangedUnitSightClear(grid, unit.side, origin, target)
  }
  const from = tileOf(unit)
  const to = tileOf(other)
  return hasLineOfSight(grid, from.x, from.y, to.x, to.y)
}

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
  const versioned = unitAttackRangesCombatEnabled(grid.rules)
  let best: Unit | null = null
  let bestDist = versioned ? Number.POSITIVE_INFINITY : range
  for (const other of grid.units) {
    if (other.side === unit.side || other.hp <= 0) continue
    const dist = Math.hypot(unit.x - other.x, unit.y - other.y)
    if (versioned) {
      if (dist > range) continue
    } else if (dist > bestDist) {
      continue
    }
    if (requireLos && !unitTargetSightClear(grid, unit, other)) continue
    if (versioned) {
      const otherCell = tileOf(other)
      const better = best === null
        || dist < bestDist
        || (dist === bestDist && compareRangedPosition(unit.side, otherCell, tileOf(best)) < 0)
      if (better) {
        best = other
        bestDist = dist
      }
    } else {
      best = other
      bestDist = dist
    }
  }
  return best
}

function resetTargetingCache(grid: Grid): void {
  if (grid.mode === 'procedural') grid.targetingCache = null
}

/** Versioned combat: nearest enemy the attacker can damage right now (range + LOS when ranged). */
function nearestStrikeableFoe(grid: Grid, unit: Unit): Unit | null {
  if (!unitAttackRangesCombatEnabled(grid.rules)) return null
  const unitIndex = grid.units.indexOf(unit)
  if (grid.mode === 'procedural' && unitIndex >= 0 && grid.targetingCache?.has(unitIndex)) {
    const cached = grid.targetingCache.get(unitIndex) ?? null
    if (cached === null || cached.hp <= 0) return null
    if (minSquaredCellDistance([unit.cell], [cached.cell]) > squaredAttackRangeLimit(unit.attackRange)) {
      return null
    }
    const view = combatOccupancyFor(grid)
    if (!canStrikeLivingUnit(grid, unit, cached, view)) return null
    return cached
  }
  const view = combatOccupancyFor(grid)
  const rangeSq = squaredAttackRangeLimit(unit.attackRange)
  let best: Unit | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const other of grid.units) {
    if (other.side === unit.side || other.hp <= 0) continue
    if (minSquaredCellDistance([unit.cell], [other.cell]) > rangeSq) continue
    if (grid.mode === 'procedural') {
      if (!canStrikeLivingUnit(grid, unit, other, view)) continue
    } else if (!canStrikeEnemyUnit(grid, unit, other)) continue
    const dist = Math.hypot(unit.x - other.x, unit.y - other.y)
    const otherCell = tileOf(other)
    const better = best === null
      || dist < bestDist
      || (dist === bestDist && compareRangedPosition(unit.side, otherCell, tileOf(best)) < 0)
    if (better) {
      best = other
      bestDist = dist
    }
  }
  if (grid.mode === 'procedural' && unitIndex >= 0) {
    if (!grid.targetingCache) grid.targetingCache = new Map()
    grid.targetingCache.set(unitIndex, best)
  }
  return best
}

type StepPlan = { kind: 'stay' } | { kind: 'charge' } | { kind: 'move'; x: number; y: number }

type UnitPlan = {
  unit: Unit
  step: StepPlan
  strikeUnit: Unit | null
  strikeBuilding: SimBuilding | null
  /** Ranged building strike endpoint; planning and resolution must use the same cell. */
  strikeBuildingEndpoint: RangedEndpoint | null
  /** Slot attacks land only after the step, and only from an orthogonal neighbor. */
  buildingNeedsAdjacent: boolean
}

/**
 * Choose a step without moving. Budget is spent later, so every unit in a
 * tied-distance group sees the same occupancy.
 * Already standing on the goal spends nothing. A blocked step keeps the
 * gained budget, which is what the old refund did.
 */
function planStepToward(grid: Grid, unit: Unit, goalX: number, goalY: number): StepPlan {
  const from = tileOf(unit)
  if (from.x === goalX && from.y === goalY) return { kind: 'stay' }
  const gain = unit.speed * grid.rules.tick
  if (unit.moveAcc + gain < departureCost(grid, unit)) return { kind: 'charge' }

  const candidates: { x: number; y: number; score: number }[] = []
  for (const [dx, dy] of DIRS) {
    const nx = from.x + dx
    const ny = from.y + dy
    if (!tileFreeFor(grid, nx, ny, unit)) continue
    const score = chebyshev(nx, ny, goalX, goalY)
    candidates.push({ x: nx, y: ny, score })
  }
  if (candidates.length === 0) return { kind: 'charge' }
  candidates.sort((a, b) => a.score - b.score || a.y - b.y || lateralTie(unit.side, a.x, b.x))
  const best = candidates[0]!
  return { kind: 'move', x: best.x, y: best.y }
}

/**
 * Same chebyshev and same y means the east and west neighbors tied.
 * The player still takes the smaller x. The enemy takes the larger x,
 * which is that step reflected across the battlefield.
 */
function lateralTie(side: 0 | 1, ax: number, bx: number): number {
  return side === 0 ? ax - bx : bx - ax
}

function engageRangeOf(rules: SimRules, unit: Unit): number {
  return engageRangeFor(rules, unit.role)
}

function acquisitionRangeOf(grid: Grid, unit: Unit): number {
  if (!unitAttackRangesCombatEnabled(grid.rules) && unit.order === 'hunt') return huntStrategicRange(grid)
  if (unitAttackRangesCombatEnabled(grid.rules)) return unit.acquisitionRange
  return engageRangeOf(grid.rules, unit)
}

function combatOccupancyFor(grid: Grid): UnitOccupancyView {
  if (grid.combatOccupancy) return grid.combatOccupancy
  const view: UnitOccupancyView = {
    cellsOf(unit: { readonly cell: LogicalCell }) {
      return [unit.cell] as const
    },
    buildingBlocksTile(x: number, y: number) {
      if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return true
      const index = mapIndex(grid, x, y)
      if (grid.occ[index] !== 0) return true
      if (grid.mode === 'procedural') return !grid.movement.canStandAt(index)
      return false
    },
    enemyOnIntermediate(attackerSide: 0 | 1, x: number, y: number) {
      const occupant = unitAt(grid, x, y)
      return occupant !== null && occupant.hp > 0 && occupant.side !== attackerSide
    },
  }
  grid.combatOccupancy = view
  return view
}

function huntStrategicRange(grid: Grid): number {
  return grid.geometry.width + grid.geometry.height
}

function rangedUnitSightClear(grid: TerrainGrid, side: 0 | 1, origin: RangedEndpoint, target: RangedEndpoint): boolean {
  const meter = grid.mode === 'procedural' ? grid.probe?.observation.meter.ranged : undefined
  const started = meter ? performance.now() : 0
  const sight = checkRangedEligibility(grid.battlefield, { origin, target }, grid.rangedTerrain, {
    buildingAt: grid.buildingAt,
    shooterSide: side,
    shootOverFriendlyWalls: false,
  })
  if (meter) {
    meter.losCalls += 1
    meter.losMs += performance.now() - started
    if (!sight.eligible) {
      if (sight.reason === 'terrain') meter.terrainBlocked += 1
      else if (sight.reason === 'building') meter.buildingBlocked += 1
      else meter.invalidEndpoints += 1
    }
  }
  return sight.eligible
}

function canStrikeLivingUnit(
  grid: TerrainGrid,
  unit: Unit,
  foe: Unit,
  view: UnitOccupancyView,
): boolean {
  if (unit.attackKind === 'melee') {
    return canMeleeStrikeFootprints([unit.cell], [foe.cell], unit.attackRange, {
      blocksTile: view.buildingBlocksTile,
      enemyOnIntermediate: (x, y) => view.enemyOnIntermediate(unit.side, x, y),
    })
  }
  if (!withinRangedAttackDistance([unit.cell], [foe.cell], unit.attackRange)) return false
  const origin: RangedEndpoint = { x: unit.cell.x + 0.5, y: unit.cell.y + 0.5, cell: unit.cell }
  const target: RangedEndpoint = { x: foe.cell.x + 0.5, y: foe.cell.y + 0.5, cell: foe.cell }
  return rangedUnitSightClear(grid, unit.side, origin, target)
}

function canStrikeEnemyUnit(grid: Grid, unit: Unit, foe: Unit): boolean {
  if (!unitAttackRangesCombatEnabled(grid.rules)) {
    const from = tileOf(unit)
    const to = tileOf(foe)
    const manhattan = Math.abs(from.x - to.x) + Math.abs(from.y - to.y)
    return manhattan === 1 || Math.hypot(unit.x - foe.x, unit.y - foe.y) <= grid.rules.meleeRange
  }
  const view = combatOccupancyFor(grid)
  if (grid.mode === 'procedural') return canStrikeLivingUnit(grid, unit, foe, view)
  if (unit.attackKind === 'ranged') {
    return canUnitDamageUnitWithSight(
      unit,
      foe,
      grid.rules,
      view,
      (origin, target) => rangedUnitSightClear(grid as unknown as TerrainGrid, unit.side, origin, target),
    )
  }
  return canUnitDamageUnit(unit, foe, grid.rules, view)
}

function recordAttackFlash(grid: Grid, unit: Unit, targetX: number, targetY: number, kind: UnitAttackKind) {
  if (!unitAttackRangesCombatEnabled(grid.rules)) return
  if (grid.mode === 'procedural' && !grid.replay) return
  grid.attackFlashes.push({
    side: unit.side,
    fromX: unit.x,
    fromY: unit.y,
    toX: targetX,
    toY: targetY,
    kind,
  })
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
    if (x >= 0 && y >= 0 && x < grid.geometry.width && y < grid.geometry.height) {
      const d = grid.rush.dist[unit.side][mapIndex(grid, x, y)]!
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

function planEngage(grid: Grid, unit: Unit, probe: Probe | null): UnitPlan | null {
  const aimStarted = probe ? performance.now() : 0
  let foe: Unit | null
  let strikeFoe: Unit | null = null
  if (unitAttackRangesCombatEnabled(grid.rules)) {
    strikeFoe = nearestStrikeableFoe(grid, unit)
    if (strikeFoe) {
      foe = strikeFoe
    } else if (unit.order === 'hunt') {
      foe = nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
        ?? nearestFoe(grid, unit, huntStrategicRange(grid), false)
    } else {
      foe = nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
    }
  } else {
    const range = acquisitionRangeOf(grid, unit)
    foe = unit.order === 'hunt'
      ? nearestFoe(grid, unit, range, false)
      : nearestFoe(grid, unit, range, true)
    strikeFoe = foe
  }
  if (probe) {
    probe.observation.meter.targetingMs += performance.now() - aimStarted
    probe.observation.meter.targetingCalls += 1
  }
  if (!foe) return null
  if (
    strikeFoe
    && (unitAttackRangesCombatEnabled(grid.rules) || canStrikeEnemyUnit(grid, unit, strikeFoe))
  ) {
    return {
      unit,
      step: { kind: 'stay' },
      strikeUnit: strikeFoe,
      strikeBuilding: null,
      strikeBuildingEndpoint: null,
      buildingNeedsAdjacent: false,
    }
  }
  const from = tileOf(unit)
  const to = tileOf(foe)
  let bestAdj: { x: number; y: number } | null = null
  let bestD = Number.POSITIVE_INFINITY
  const order = SIDE_NEIGHBOR_INDEX[unit.side]
  for (let step = 0; step < 4; step++) {
    const [dx, dy] = DIRS[order[step]!]!
    const nx = to.x + dx
    const ny = to.y + dy
    if (!tileFreeFor(grid, nx, ny, unit)) continue
    const d = chebyshev(from.x, from.y, nx, ny)
    if (d < bestD) {
      bestD = d
      bestAdj = { x: nx, y: ny }
    }
  }
  const goal = bestAdj ?? to
  return {
    unit,
    step: planStepToward(grid, unit, goal.x, goal.y),
    strikeUnit: null,
    strikeBuilding: null,
    strikeBuildingEndpoint: null,
    buildingNeedsAdjacent: false,
  }
}

function minSiegeFlowDistance(grid: Grid, unit: Unit, building: SimBuilding): number {
  if (grid.mode !== 'procedural') return 0
  const flow = flowOf(grid, 'siege')
  if (!flow) return Number.POSITIVE_INFINITY
  const dist = flow.dist[unit.side]
  let best = Number.POSITIVE_INFINITY
  for (const cell of building.cells) {
    const d = dist[mapIndex(grid, cell.x, cell.y)]!
    if (d < best) best = d
  }
  return best
}

function planRangedBuildingStrike(grid: Grid, unit: Unit): UnitPlan | null {
  if (!unitAttackRangesCombatEnabled(grid.rules) || grid.mode !== 'procedural') return null
  if (!unit.attackBuildings || unit.attackKind !== 'ranged') return null
  if (unit.order === 'hunt' && livingEnemyUnits(grid, unit.side)) return null
  const origin: RangedEndpoint = { x: unit.cell.x + 0.5, y: unit.cell.y + 0.5, cell: unit.cell }
  const stats = unitCombatStats(grid.rules, unit.kind)
  const buildingRules = {
    buildingAt: grid.buildingAt,
    shooterSide: unit.side,
    shootOverFriendlyWalls: false,
  }
  const prioritizeSiege = unit.role === 'siege' || unit.order === 'siege'
  let bestBuilding: SimBuilding | null = null
  let bestEndpoint: RangedEndpoint | null = null
  let bestSiege = Number.POSITIVE_INFINITY
  let bestDist = Number.POSITIVE_INFINITY
  for (const building of grid.buildings) {
    if (building.side === unit.side || !building.alive) continue
    const endpoint = findRangedBuildingTargetInRange(
      grid.battlefield,
      origin,
      { id: building.id, side: building.side, alive: building.alive, cells: building.cells },
      stats.attackRange,
      grid.rangedTerrain,
      buildingRules,
    )
    if (!endpoint?.cell) continue
    const cell = endpoint.cell
    const dx = cell.x - unit.cell.x
    const dy = cell.y - unit.cell.y
    const dist = dx * dx + dy * dy
    const siegeD = prioritizeSiege ? minSiegeFlowDistance(grid, unit, building) : 0
    const better = bestEndpoint === null
      || siegeD < bestSiege
      || (siegeD === bestSiege && dist < bestDist)
      || (siegeD === bestSiege && dist === bestDist && bestEndpoint.cell
        && compareRangedPosition(unit.side, cell, bestEndpoint.cell) < 0)
    if (better) {
      bestSiege = siegeD
      bestDist = dist
      bestBuilding = building
      bestEndpoint = endpoint
    }
  }
  if (!bestBuilding || !bestEndpoint) return null
  return {
    unit,
    step: { kind: 'stay' },
    strikeUnit: null,
    strikeBuilding: bestBuilding,
    strikeBuildingEndpoint: bestEndpoint,
    buildingNeedsAdjacent: false,
  }
}

function hasRangedBuildingStrike(grid: Grid, unit: Unit): boolean {
  return planRangedBuildingStrike(grid, unit) !== null
}

function progress(grid: Grid, unit: Unit): number {
  const { x, y } = tileOf(unit)
  if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return INF + x
  // All fields, including aliases and both sides, share the battle's integer scale.
  const flow = flowForUnit(grid, unit) ?? grid.smash
  return flow.dist[unit.side][mapIndex(grid, x, y)]!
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
      if (!canStandAt(grid, x, y)) continue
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

  const order = SIDE_NEIGHBOR_INDEX[unit.side]
  for (let step = 0; step < 4; step++) {
    const [dx, dy] = DIRS[order[step]!]!
    const hit = occupant(grid, tileX + dx, tileY + dy)
    if (hit && hit.alive && hit.side !== unit.side) return hit
  }

  if (tileX < 0 || tileY < 0 || tileX >= grid.geometry.width || tileY >= grid.geometry.height) return null
  const flow = flowForUnit(grid, unit)
  if (!flow) return null
  const index = mapIndex(grid, tileX, tileY)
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
    if (shouldSeekUnits(unit)) {
      if (unitAttackRangesCombatEnabled(grid.rules)) {
        const peelFoe = unit.order === 'hunt'
          ? nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
            ?? nearestFoe(grid, unit, huntStrategicRange(grid), false)
          : nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
        if (peelFoe) continue
      } else if (nearestFoe(grid, unit, engageRangeOf(grid.rules, unit))) {
        continue
      }
    }
    if (unitAttackRangesCombatEnabled(grid.rules) && hasRangedBuildingStrike(grid, unit)) continue
    const building = contactBuilding(grid, unit)
    if (!building) continue
    // Mirrored cities reuse building ids. The key has to include the side or
    // the second keep is handed the first keep's perimeter.
    const cacheKey = `${building.side}:${building.id}`
    let slots = cache.get(cacheKey)
    if (!slots) {
      slots = perimeterSlots(grid, building)
      cache.set(cacheKey, slots)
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
      if (d < bestD || (d === bestD && best && preferredSlot(unit.side, slot, best))) {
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

/**
 * Equal-distance attack tiles used to keep whichever slot the footprint
 * listed first. That list is not a mirror. Smaller y, then the player's
 * smaller x and the enemy's larger x, is the same choice after reflection.
 */
function preferredSlot(
  side: 0 | 1,
  candidate: { x: number; y: number },
  current: { x: number; y: number },
): boolean {
  if (candidate.y !== current.y) return candidate.y < current.y
  return side === 0 ? candidate.x < current.x : candidate.x > current.x
}

function adjacentToBuilding(unit: Unit, building: SimBuilding): boolean {
  const { x, y } = tileOf(unit)
  for (const cell of building.cells) {
    if (Math.abs(cell.x - x) + Math.abs(cell.y - y) === 1) return true
  }
  return false
}

function rangedBuildingStrikeEndpointStillLegal(
  grid: TerrainGrid,
  unit: Unit,
  building: SimBuilding,
  attackRange: number,
  endpoint: RangedEndpoint,
): boolean {
  if (!building.alive || !endpoint.cell) return false
  const cell = endpoint.cell
  if (!building.cells.some((entry) => entry.x === cell.x && entry.y === cell.y)) return false
  const origin: RangedEndpoint = {
    x: unit.cell.x + 0.5,
    y: unit.cell.y + 0.5,
    cell: unit.cell,
  }
  const dx = cell.x - unit.cell.x
  const dy = cell.y - unit.cell.y
  if (dx * dx + dy * dy > attackRange * attackRange) return false
  return checkRangedEligibility(
    grid.battlefield,
    { origin, target: endpoint },
    grid.rangedTerrain,
    {
      buildingAt: grid.buildingAt,
      shooterSide: unit.side,
      shootOverFriendlyWalls: false,
      targetBuilding: { side: building.side, id: building.id },
    },
  ).eligible
}

function resolveRangedBuildingStrikeEndpoint(
  grid: TerrainGrid,
  unit: Unit,
  building: SimBuilding,
  attackRange: number,
  planned: RangedEndpoint | null,
): RangedEndpoint | undefined {
  const buildingRules = {
    buildingAt: grid.buildingAt,
    shooterSide: unit.side,
    shootOverFriendlyWalls: false,
  }
  const target = { id: building.id, side: building.side, alive: building.alive, cells: building.cells }
  const origin: RangedEndpoint = { x: unit.cell.x + 0.5, y: unit.cell.y + 0.5, cell: unit.cell }
  if (planned && rangedBuildingStrikeEndpointStillLegal(grid, unit, building, attackRange, planned)) {
    return planned
  }
  return findRangedBuildingTargetInRange(
    grid.battlefield,
    origin,
    target,
    attackRange,
    grid.rangedTerrain,
    buildingRules,
  )
}

function idlePlan(unit: Unit): UnitPlan {
  return {
    unit,
    step: { kind: 'stay' },
    strikeUnit: null,
    strikeBuilding: null,
    strikeBuildingEndpoint: null,
    buildingNeedsAdjacent: false,
  }
}

function planMarch(grid: Grid, unit: Unit, slot: AttackSlot | null): UnitPlan {
  const { x: tileX, y: tileY } = tileOf(unit)
  if (tileX < 0 || tileY < 0 || tileX >= grid.geometry.width || tileY >= grid.geometry.height) return idlePlan(unit)

  if (slot) {
    const step =
      tileX === slot.x && tileY === slot.y
        ? ({ kind: 'stay' } as const)
        : planStepToward(grid, unit, slot.x, slot.y)
    return {
      unit,
      step,
      strikeUnit: null,
      strikeBuilding: slot.building.alive ? slot.building : null,
      strikeBuildingEndpoint: null,
      buildingNeedsAdjacent: true,
    }
  }

  const stoodOn = occupant(grid, tileX, tileY)
  if (stoodOn && stoodOn.side !== unit.side) {
    const order = SIDE_NEIGHBOR_INDEX[unit.side]
    for (let step = 0; step < 4; step++) {
      const [dx, dy] = DIRS[order[step]!]!
      if (tileFreeFor(grid, tileX + dx, tileY + dy, unit)) {
        return {
          unit,
          step: planStepToward(grid, unit, tileX + dx, tileY + dy),
          strikeUnit: null,
          strikeBuilding: null,
          strikeBuildingEndpoint: null,
          buildingNeedsAdjacent: false,
        }
      }
    }
    return {
      unit,
      step: { kind: 'stay' },
      strikeUnit: null,
      strikeBuilding: canAssaultBuildings(grid, unit) ? stoodOn : null,
      strikeBuildingEndpoint: null,
      buildingNeedsAdjacent: false,
    }
  }

  const flow = flowForUnit(grid, unit)
  if (!flow) return idlePlan(unit)
  const index = mapIndex(grid, tileX, tileY)
  const nx = flow.nextX[unit.side][index]!
  const ny = flow.nextY[unit.side][index]!
  if (nx < 0 || ny < 0) return idlePlan(unit)

  const ahead = occupant(grid, nx, ny)
  if (ahead && ahead.side !== unit.side) {
    return {
      unit,
      step: { kind: 'stay' },
      strikeUnit: null,
      strikeBuilding: canAssaultBuildings(grid, unit) && adjacentToBuilding(unit, ahead) ? ahead : null,
      strikeBuildingEndpoint: null,
      buildingNeedsAdjacent: false,
    }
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
    const order = SIDE_NEIGHBOR_INDEX[unit.side]
    for (let step = 0; step < 4; step++) {
      const [dx, dy] = DIRS[order[step]!]!
      const sx = tileX + dx
      const sy = tileY + dy
      if (!tileFreeFor(grid, sx, sy, unit)) continue
      const d = dist[mapIndex(grid, sx, sy)]!
      if (d < bestD) {
        bestD = d
        best = { x: sx, y: sy }
      }
    }
    if (best) {
      return {
        unit,
        step: planStepToward(grid, unit, best.x, best.y),
        strikeUnit: null,
        strikeBuilding: null,
        strikeBuildingEndpoint: null,
        buildingNeedsAdjacent: false,
      }
    }
    // The only shorter tile is occupied by a unit. Ask to step there; the
    // resolver allows it when that unit is leaving, including a swap.
    const blocker = unitAt(grid, tx, ty)
    if (blocker && blocker.hp > 0 && blocker !== unit && canStandAt(grid, tx, ty)) {
      const gain = unit.speed * grid.rules.tick
      return {
        unit,
        step: unit.moveAcc + gain < departureCost(grid, unit)
          ? { kind: 'charge' } : { kind: 'move', x: tx, y: ty },
        strikeUnit: null,
        strikeBuilding: null,
        strikeBuildingEndpoint: null,
        buildingNeedsAdjacent: false,
      }
    }
    return idlePlan(unit)
  }
  return {
    unit,
    step: planStepToward(grid, unit, tx, ty),
    strikeUnit: null,
    strikeBuilding: null,
    strikeBuildingEndpoint: null,
    buildingNeedsAdjacent: false,
  }
}

function resolveUnits(grid: Grid, slots: Map<Unit, AttackSlot>, probe: Probe | null): boolean {
  const groups = new Map<number, Unit[]>()
  for (const unit of grid.units) {
    if (unit.hp <= 0) continue
    const key = progress(grid, unit)
    const list = groups.get(key)
    if (list) list.push(unit)
    else groups.set(key, [unit])
  }
  let dirty = false
  const distances = [...groups.keys()].sort((a, b) => a - b)
  for (const distance of distances) {
    resetTargetingCache(grid)
    const plans: UnitPlan[] = []
    for (const unit of groups.get(distance)!) {
      if (unit.hp <= 0) continue
      const slot = slots.get(unit) ?? null
      const engaged = shouldSeekUnits(unit) ? planEngage(grid, unit, probe) : null
      const rangedSiege = engaged ? null : planRangedBuildingStrike(grid, unit)
      plans.push(engaged ?? rangedSiege ?? planMarch(grid, unit, slot))
    }
    if (applyPlans(grid, plans)) dirty = true
  }
  return dirty
}

function departureCost(grid: Grid, unit: Unit): number {
  if (grid.mode === 'legacy') return STEP_COST
  const { x, y } = tileOf(unit)
  return grid.movement.stepBudgetCost(mapIndex(grid, x, y)) ?? Infinity
}

function applyPlans(grid: Grid, plans: readonly UnitPlan[]): boolean {
  const accepted = acceptedMoves(grid, plans)
  const moved: { unit: Unit; cell: Readonly<Cell> }[] = []
  for (const plan of plans) {
    const gain = plan.unit.speed * grid.rules.tick
    if (plan.step.kind === 'charge') {
      plan.unit.moveAcc += gain
    } else if (plan.step.kind === 'move') {
      if (accepted.has(plan.unit)) {
        plan.unit.moveAcc += gain - departureCost(grid, plan.unit)
        moved.push({ unit: plan.unit, cell: plan.step })
      } else {
        plan.unit.moveAcc += gain
      }
    }
  }
  // Clear every origin before writing destinations so a swap does not erase
  // the other unit's new occupancy.
  for (const move of moved) {
    const from = tileOf(move.unit)
    const old = mapIndex(grid, from.x, from.y)
    if (grid.unitOcc[old] !== 0) grid.unitOcc[old] = 0
  }
  for (const move of moved) {
    const { x, y } = move.cell
    const pos = center(x, y)
    move.unit.cell = move.cell
    move.unit.x = pos.x
    move.unit.y = pos.y
    const idx = grid.units.indexOf(move.unit)
    if (idx >= 0) grid.unitOcc[mapIndex(grid, x, y)] = idx + 1
  }

  const unitDamage: { target: Unit; damage: number }[] = []
  const buildingDamage: { target: SimBuilding; damage: number }[] = []
  for (const plan of plans) {
    if (plan.unit.hp <= 0) continue
    if (plan.strikeUnit && plan.strikeUnit.hp > 0) {
      const strikeOk = unitAttackRangesCombatEnabled(grid.rules)
        ? canStrikeEnemyUnit(grid, plan.unit, plan.strikeUnit)
        : true
      if (strikeOk && expendShot(plan.unit, grid.rules.tick)) {
        unitDamage.push({ target: plan.strikeUnit, damage: plan.unit.damage })
        recordAttackFlash(grid, plan.unit, plan.strikeUnit.x, plan.strikeUnit.y, plan.unit.attackKind)
        if (grid.mode === 'procedural') {
          const rangedMeter = grid.probe?.observation.meter.ranged
          if (rangedMeter && plan.unit.attackKind === 'ranged') rangedMeter.shots += 1
        }
      }
    }
    const building = plan.strikeBuilding
    if (!building || !building.alive) continue
    if (plan.buildingNeedsAdjacent && !adjacentToBuilding(plan.unit, building)) continue
    if (
      unitAttackRangesCombatEnabled(grid.rules)
      && plan.unit.attackKind === 'ranged'
      && grid.mode === 'procedural'
      && !plan.buildingNeedsAdjacent
    ) {
      const attackRange = plan.unit.attackRange
      const endpoint = resolveRangedBuildingStrikeEndpoint(
        grid,
        plan.unit,
        building,
        attackRange,
        plan.strikeBuildingEndpoint,
      )
      if (!endpoint) continue
      if (!expendShot(plan.unit, grid.rules.tick)) continue
      buildingDamage.push({ target: building, damage: plan.unit.damage })
      recordAttackFlash(grid, plan.unit, endpoint.x, endpoint.y, 'ranged')
      continue
    }
    if (expendShot(plan.unit, grid.rules.tick)) buildingDamage.push({ target: building, damage: plan.unit.damage })
  }
  for (const hit of unitDamage) hit.target.hp -= hit.damage
  let dirty = false
  for (const hit of buildingDamage) {
    hit.target.hp -= hit.damage
    if (hit.target.hp <= 0 && hit.target.alive) dirty = true
  }
  return dirty
}

type MovePlan = UnitPlan & { step: { kind: 'move'; x: number; y: number } }

function acceptedMoves(grid: Grid, plans: readonly UnitPlan[]): Set<Unit> {
  let active: MovePlan[] = []
  for (const plan of plans) {
    if (plan.step.kind === 'move') active.push(plan as MovePlan)
  }
  while (active.length > 0) {
    const claims = new Map<string, number>()
    for (const plan of active) {
      const key = `${plan.step.x},${plan.step.y}`
      claims.set(key, (claims.get(key) ?? 0) + 1)
    }
    const unique = active.filter((plan) => claims.get(`${plan.step.x},${plan.step.y}`) === 1)
    const leaving = new Set(unique.map((plan) => plan.unit))
    const ok = unique.filter((plan) => destinationOpen(grid, plan, leaving, unique))
    if (ok.length === active.length) return new Set(ok.map((plan) => plan.unit))
    active = ok
  }
  return new Set()
}

function destinationOpen(grid: Grid, plan: MovePlan, leaving: ReadonlySet<Unit>, unique: readonly MovePlan[]): boolean {
  if (grid.mode === 'procedural' && !canStandAt(grid, plan.step.x, plan.step.y)) return false
  const occ = unitAt(grid, plan.step.x, plan.step.y)
  if (!occ || occ.hp <= 0 || occ === plan.unit) return true
  if (!leaving.has(occ)) return false
  const occPlan = unique.find((entry) => entry.unit === occ)
  if (!occPlan) return false
  return occPlan.step.x !== plan.step.x || occPlan.step.y !== plan.step.y
}

/** Writes the contact mask into the reused scratch buffer. Reads the smash field already stored. */
function fillContactMask(grid: Grid, side: 0 | 1): boolean {
  const blocked = grid.maskScratch[side]
  blocked.fill(0)
  const nextX = grid.smash.nextX[side]
  const nextY = grid.smash.nextY[side]
  let hasContact = false
  for (const unit of grid.units) {
    if (unit.side !== side || unit.hp <= 0) continue
    const { x, y } = tileOf(unit)
    if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) continue
    const index = mapIndex(grid, x, y)
    const nx = nextX[index]!
    const ny = nextY[index]!
    if (grid.occ[index] !== 0 || (nx >= 0 && ny >= 0 && occupant(grid, nx, ny))) {
      blocked[index] = 1
      hasContact = true
    }
  }
  return hasContact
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
  if (grid.mode === 'procedural' && grid.sand && unit.sandId !== undefined) {
    return grid.sand.traces.get(unit.sandId) ?? emptyTrace(unit)
  }
  if (shouldSeekUnits(unit)) {
    let foe: Unit | null = null
    if (unitAttackRangesCombatEnabled(grid.rules)) {
      const strike = nearestStrikeableFoe(grid, unit)
      if (strike) foe = strike
      else if (unit.order === 'hunt') {
        foe = nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
          ?? nearestFoe(grid, unit, huntStrategicRange(grid), false)
      } else foe = nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
    } else {
      foe = unit.order === 'hunt'
        ? nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), false)
        : nearestFoe(grid, unit, acquisitionRangeOf(grid, unit), true)
    }
    if (foe) {
      return {
        intent: 'engage',
        target: requireUnit(grid.rules, foe.kind).label,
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
      target: requireBuilding(grid.rules, building.kind).label,
      targetX: building.centerX,
      targetY: building.centerY,
      tiles: [slot.x, slot.y],
    }
  }
  return traceMarch(grid, unit)
}

function traceMarch(grid: Grid, unit: Unit): Trace {
  let { x, y } = tileOf(unit)
  if (x < 0 || y < 0 || x >= grid.geometry.width || y >= grid.geometry.height) return emptyTrace(unit)
  const flow = flowForUnit(grid, unit)
  if (!flow) return emptyTrace(unit)
  const nextX = flow.nextX[unit.side]
  const nextY = flow.nextY[unit.side]
  const dist = flow.dist[unit.side]
  const tiles: number[] = []
  const seen = new Set<number>()
  let goalX = -1
  let goalY = -1
  const limit = grid.mode === 'procedural' ? grid.geometry.cells : grid.geometry.width + grid.geometry.height
  for (let step = 0; step < limit; step++) {
    const index = mapIndex(grid, x, y)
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
    target: requireBuilding(grid.rules, hit.kind).label,
    targetX: hit.centerX,
    targetY: hit.centerY,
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

function packAttackVisuals(grid: Grid, side: 0 | 1) {
  if (!unitAttackRangesCombatEnabled(grid.rules) || grid.attackFlashes.length === 0) return undefined
  const attacks = grid.attackFlashes
    .filter((flash) => flash.side === side)
    .map(({ fromX, fromY, toX, toY, kind }) => ({ fromX, fromY, toX, toY, kind }))
  return attacks.length > 0 ? attacks : undefined
}

function snapshot(t: number, grid: Grid, player: BattleCity, enemy: BattleCity): FightFrame {
  const slots = grid.mode === 'procedural' && grid.sand ? new Map<Unit, AttackSlot>() : assignAttackSlots(grid)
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
      attacks: packAttackVisuals(grid, 0),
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
      attacks: packAttackVisuals(grid, 1),
    },
    ...(grid.mode === 'procedural' && grid.sand?.debug && grid.sand.debugFrames
      ? { sand: grid.sand.debugFrames.map((unit) => ({
        id: unit.id,
        side: unit.side,
        x: unit.x,
        y: unit.y,
        behavior: unit.behavior,
        hasAggro: unit.hasAggro,
        aggroX: unit.aggroX,
        aggroY: unit.aggroY,
        acquisitionRange: unit.acquisitionRange,
        attackRange: unit.attackRange,
        candidates: unit.candidates,
        moved: unit.moved,
        repeatedFailures: unit.repeatedFailures,
        excluded: unit.excluded,
        centerward: unit.centerward,
        buildingFallback: unit.buildingFallback,
        bypass: unit.bypass,
        bandMin: unit.bandMin,
        bandMax: unit.bandMax,
        battlefieldRegion: unit.battlefieldRegion,
        hqAttractionEligible: unit.hqAttractionEligible,
        laneMin: unit.laneMin,
        laneMax: unit.laneMax,
        laneObjectiveSuppresses: unit.laneObjectiveSuppresses,
      })) }
      : {}),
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
  const slots = grid.mode === 'procedural' && grid.sand ? new Map<Unit, AttackSlot>() : assignAttackSlots(grid)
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
    const sandActive = grid.mode === 'procedural' && grid.sand !== null
    const flowKind = living && !sandActive ? activeFlowKind(grid, unit) : null
    let nextX = -1
    let nextY = -1
    let dist = -1
    if (flowKind && tile.x >= 0 && tile.y >= 0 && tile.x < grid.geometry.width && tile.y < grid.geometry.height) {
      const flow = flowOf(grid, flowKind)
      const at = mapIndex(grid, tile.x, tile.y)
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
        dist: dist < 0 || grid.mode === 'legacy' ? dist : dist / grid.movement.costScale,
        ...(grid.mode === 'procedural' ? { moveBudget: unit.moveAcc } : {}),
      })
    }
  }
  sample.playerUnits = playerUnits
  sample.enemyUnits = enemyUnits
  sample.unitChecksum = checksum >>> 0
  sample.marks = marks
}

/** Narrow exports for regression tests of legacy target selection. */
export function nearestFoeForRegression(
  grid: Grid,
  unit: Unit,
  range: number,
  requireLos = true,
): Unit | null {
  return nearestFoe(grid, unit, range, requireLos)
}

export function createLegacyTargetingGrid(rules: SimRules = shippedRules()): LegacyGrid {
  return makeGrid([], rules)
}

/** Prepared procedural grid with flow fields for versioned strike regression. */
export function createPreparedTargetingGrid(battle: ProceduralBattle): TerrainGrid {
  const grid = makeTerrainGrid(battle, null)
  paint(grid)
  rebuildFields(grid)
  return grid
}

export function nearestStrikeableFoeForRegression(grid: Grid, unit: Unit): Unit | null {
  return nearestStrikeableFoe(grid, unit)
}

export function planEngageForRegression(grid: Grid, unit: Unit): UnitPlan | null {
  return planEngage(grid, unit, null)
}

export function applyPlansForRegression(grid: Grid, plans: readonly UnitPlan[]): boolean {
  return applyPlans(grid, plans)
}

export function canStrikeEnemyUnitForRegression(grid: Grid, unit: Unit, foe: Unit): boolean {
  return canStrikeEnemyUnit(grid, unit, foe)
}

export function resetTargetingCacheForRegression(grid: Grid): void {
  resetTargetingCache(grid)
}
