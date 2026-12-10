import { FLOW_UNREACHABLE, OPEN_TILE_COST } from '../../config/limits'
import { traversalStepCost, type StepBuilding } from '../../sim/flowSearch'
import type { FlowKind, InvalidationReason } from '../../sim/observe'
import { movementSpeedModifier, type TerrainTable } from '../../terrain'
import { TERRAIN_KINDS } from '../../territory'
import { BATTLEFIELD_LIMITS, type Battlefield } from '../assembly'
import type { BattlefieldSide } from '../geometry'
import { createField, FlowSearch, type FlowField } from './search'

export { FLOW_UNREACHABLE }
export type { FlowField, FlowKind }

/** One building, with its footprint projected to row-major world indices. */
export type MovementBuilding = Readonly<StepBuilding & { cells: Iterable<number> }>
export type BuildingCosts = Readonly<{ smashBreakCost: number; avoidBreakCost: number }>

type FieldSlot = { revision: number; field: FlowField }
type MaskedSlot = FieldSlot & { mask: Uint8Array }
type SmashCosts = { revision: number; costs: Int32Array }

const MAX_COST_SCALE = 1024
const NEW_SLOT_REVISION = -2
const BLOCKED = -1

export class MovementCostOverflowError extends RangeError {
  readonly code = 'movement-cost-overflow'
}


function prepareTravel(battlefield: Battlefield, table: TerrainTable, breakCost: number) {
  const { width, height } = battlefield
  if (!Number.isInteger(width) || width < 2 || width > BATTLEFIELD_LIMITS.maxWidth ||
      !Number.isInteger(height) || height < 1 || height > BATTLEFIELD_LIMITS.maxHeight) {
    throw new RangeError('Invalid terrain movement battlefield dimensions.')
  }
  const speeds = TERRAIN_KINDS.map((kind) => movementSpeedModifier(table, kind))
  const travel = new Int32Array(width * height)
  let slowest = 1
  for (let index = 0; index < travel.length; index++) {
    const terrain = battlefield.terrainAtIndex(index)
    const code = terrain === undefined ? -1 : TERRAIN_KINDS.indexOf(terrain)
    if (code < 0) throw new RangeError(`Missing battlefield terrain at index ${index}.`)
    travel[index] = code
    const speed = speeds[code]
    if (speed > 0 && speed < slowest) slowest = speed
  }

  // A shortest path can be simple and pay for at most cells - 1 departures.
  // Allow for the biggest departure cost including a possible building surcharge.
  const maxStep = Math.floor((FLOW_UNREACHABLE - 1) / (travel.length - 1))
  const unscaledBound = Math.ceil(1 / slowest) + breakCost - OPEN_TILE_COST
  let scale = slowest === 1 ? 1 : Math.min(MAX_COST_SCALE, Math.floor(maxStep / unscaledBound))
  if (scale < 1 || unscaledBound > maxStep) {
    throw new MovementCostOverflowError('Terrain and building costs exceed the flow distance limit for this battlefield.')
  }
  // Check the actual encoded maximum as well, including floating-point rounding.
  while (Math.ceil(scale / slowest) + scale * (breakCost - OPEN_TILE_COST) > maxStep) scale--

  const encoded = speeds.map((speed) => speed > 0 ? Math.ceil(scale / speed) : BLOCKED)
  for (let index = 0; index < travel.length; index++) travel[index] = encoded[travel[index]]
  return { travel, scale }
}

export function validateBattlefieldMovement(battlefield: Battlefield, table: TerrainTable, costs: BuildingCosts): void {
  prepareTravel(battlefield, table, Math.max(costs.smashBreakCost, costs.avoidBreakCost))
}

function isGoal(kind: FlowKind, side: BattlefieldSide, building: StepBuilding): boolean {
  if (building.side === side) return false
  if (kind === 'siege') return true
  return kind === 'loot' ? building.lootTarget : building.kind === 'keep'
}

function masksMatch(cached: Uint8Array, mask: Uint8Array): boolean {
  for (let index = 0; index < mask.length; index++) {
    if (cached[index] !== Number(mask[index] !== 0)) return false
  }
  return true
}

/**
 * One movement instance per immutable battlefield and terrain/cost config.
 * Flow arrays are borrowed read-only views. A later rebuild of their slot can
 * overwrite them. Callers retaining historical fields must copy the arrays.
 */
export function createTerrainMovement(
  battlefield: Battlefield,
  table: TerrainTable,
  { smashBreakCost, avoidBreakCost }: BuildingCosts,
  onBuild?: (kind: FlowKind, side: BattlefieldSide, ms: number, reason: InvalidationReason) => void,
) {
  if (!Number.isSafeInteger(smashBreakCost) || smashBreakCost < OPEN_TILE_COST ||
      !Number.isSafeInteger(avoidBreakCost) || avoidBreakCost < OPEN_TILE_COST) {
    throw new RangeError('Building costs must be positive safe integers.')
  }
  const { travel, scale } = prepareTravel(battlefield, table, Math.max(smashBreakCost, avoidBreakCost))
  const cells = travel.length
  const search = new FlowSearch(battlefield.width, battlefield.height)
  const scratchCosts = new Int32Array(cells)
  const smashCosts: [SmashCosts?, SmashCosts?] = []
  const clean: Record<FlowKind, [FieldSlot?, FieldSlot?]> = { rush: [], smash: [], siege: [], loot: [] }
  const masked: [MaskedSlot?, MaskedSlot?] = []
  let revision = -1
  let occupied = new Int32Array(cells)
  let scratchOccupancy = new Int32Array(cells)
  let buildings: StepBuilding[] = []
  let hasLoot: [boolean, boolean] = [false, false]

  /** Publish a new building snapshot. Equal revisions are a no-op. */
  function updateTopology(nextRevision: number, entries: Iterable<MovementBuilding>): void {
    if (!Number.isSafeInteger(nextRevision) || nextRevision < 0 || nextRevision < revision) {
      throw new RangeError('Topology revision must be a nondecreasing nonnegative safe integer.')
    }
    if (nextRevision === revision) return

    scratchOccupancy.fill(0)
    const nextBuildings: StepBuilding[] = []
    const nextLoot: [boolean, boolean] = [false, false]
    for (const { side, kind, alive, lootTarget, cells: footprint } of entries) {
      if (!alive) continue
      nextBuildings.push({ side, kind, alive, lootTarget })
      if (lootTarget) nextLoot[side] = true
      let hasCell = false
      for (const index of footprint) {
        if (!Number.isInteger(index) || index < 0 || index >= cells || scratchOccupancy[index] !== 0) {
          throw new RangeError(`Invalid or overlapping building footprint at world index ${index}.`)
        }
        scratchOccupancy[index] = nextBuildings.length
        hasCell = true
      }
      if (!hasCell) throw new RangeError('A living building must have an occupied footprint.')
    }
    const prior = occupied
    occupied = scratchOccupancy
    scratchOccupancy = prior
    buildings = nextBuildings
    hasLoot = nextLoot
    revision = nextRevision
  }

  function costsFor(kind: FlowKind, side: BattlefieldSide): Int32Array {
    const retained = kind === 'smash'
      ? (smashCosts[side] ??= { revision: NEW_SLOT_REVISION, costs: new Int32Array(cells) })
      : undefined
    if (retained?.revision === revision) return retained.costs

    const costs = retained?.costs ?? scratchCosts
    const goalSide = side === 0 ? 1 : 0
    for (let index = 0; index < cells; index++) {
      const terrainCost = travel[index]
      const mark = occupied[index]
      if (terrainCost === BLOCKED || mark === 0) {
        costs[index] = terrainCost
        continue
      }
      const building = buildings[mark - 1]
      if (isGoal(kind, side, building)) {
        costs[index] = 0
        continue
      }
      const cost = traversalStepCost(kind, goalSide, building, smashBreakCost, avoidBreakCost)
      costs[index] = cost < 0 ? BLOCKED : terrainCost + scale * (cost - OPEN_TILE_COST)
    }
    if (retained) retained.revision = revision
    return costs
  }

  function build(slot: FieldSlot, kind: FlowKind, side: BattlefieldSide, mask?: Uint8Array) {
    const started = onBuild ? performance.now() : 0
    search.build(slot.field, side, costsFor(kind, side), occupied, mask)
    if (onBuild) {
      const previous = mask ? Math.max(slot.revision, clean.smash[side]?.revision ?? NEW_SLOT_REVISION) : slot.revision
      const reason = previous < 0 ? 'cold' : previous === revision ? 'contact-mask' : 'topology'
      onBuild(kind, side, performance.now() - started, reason)
    }
    slot.revision = revision
  }

  /** Only Smash and its Loot alias use the caller's optional contact mask. */
  function flow(kind: FlowKind, side: BattlefieldSide, contactMask?: Uint8Array): FlowField {
    const goalSide = side === 0 ? 1 : 0
    if (kind === 'loot' && !hasLoot[goalSide]) kind = 'smash'
    if (kind === 'smash' && contactMask) {
      if (contactMask.length !== cells) throw new RangeError('Contact mask must match the battlefield size.')
      const last = masked[side]
      if (last?.revision === revision && masksMatch(last.mask, contactMask)) return last.field
      if (contactMask.some((value) => value !== 0)) {
        const slot = masked[side] ??= {
          revision: NEW_SLOT_REVISION,
          field: createField(cells),
          mask: new Uint8Array(cells),
        }
        for (let index = 0; index < cells; index++) slot.mask[index] = Number(contactMask[index] !== 0)
        build(slot, kind, side, slot.mask)
        return slot.field
      }
    }
    const slot = clean[kind][side] ??= { revision: NEW_SLOT_REVISION, field: createField(cells) }
    if (slot.revision !== revision) {
      build(slot, kind, side)
    }
    return slot.field
  }

  return {
    costScale: scale,
    updateTopology,
    flow,
    /** World tile eligibility against terrain and buildings. Unit claims are separate. */
    canStandAt: (index: number): boolean => travel[index] > 0 && occupied[index] === 0,
    /** Effective speed fraction for routing and physical movement. Zero outside or on blocked terrain. */
    speedModifierAt: (index: number): number => travel[index] > 0 ? scale / travel[index] : 0,
    /** Spend this much base-speed travel budget to leave the tile on an accepted step. */
    stepBudgetCost: (index: number): number | undefined => travel[index] > 0 ? travel[index] / scale : undefined,
  }
}
