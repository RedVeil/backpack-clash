import { ordinaryAdvancePermitted } from '../../battlefield/navigation'
import {
  createExecutionState,
  executeSandMovements,
  placementOverlaps,
  resolveSandMovements,
  type SandMovementIntention,
} from '../sandMovement'
import { buildLaneObjectiveIndex } from './laneObjectives'
import { planCandidates, toResolverCandidates } from './candidates'
import { SAND_TARGET_FAIL_THRESHOLD } from './constants'
import { approachDistance, canStrikeUnit, cellIndex, type SandWorld } from './geometry'
import { approachAccess, originExcluded, pruneSandMemory, rememberQuiet, selectAim } from './targets'
import {
  blankMemory,
  emptySandCounters,
  type SandCombatBuilding,
  type SandCombatCell,
  type SandCombatField,
  type SandCombatTickResult,
  type SandCombatUnit,
  type SandDebugUnit,
  type SandMemory,
  type SandStrike,
  type SandTickCounters,
  type SandUnitMemory,
} from './types'

function sameCell(a: SandCombatCell, b: SandCombatCell): boolean {
  return a.x === b.x && a.y === b.y
}

function buildWorld(
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
  cells: ReadonlyMap<number, SandCombatCell>,
): SandWorld {
  const unitAt = new Map<number, number>()
  const byId = new Map<number, SandCombatUnit>()
  for (const unit of units) {
    if (unit.hp <= 0) continue
    byId.set(unit.id, unit)
    const cell = cells.get(unit.id) ?? unit.cell
    unitAt.set(cellIndex(field.width, cell.x, cell.y), unit.id)
  }
  const buildingAt = new Map<number, SandCombatBuilding>()
  for (const building of buildings) {
    if (!building.alive) continue
    for (const cell of building.cells) {
      buildingAt.set(cellIndex(field.width, cell.x, cell.y), building)
    }
  }
  return {
    field,
    units,
    buildings,
    byId,
    unitAt,
    buildingAt,
    advance: [
      ordinaryAdvancePermitted(field.masks, 0),
      ordinaryAdvancePermitted(field.masks, 1),
    ],
    cells,
  }
}

function memoryOf(memory: SandMemory, id: number): SandUnitMemory {
  let row = memory.get(id)
  if (!row) {
    row = blankMemory()
    memory.set(id, row)
  }
  return row
}

function gainOf(unit: SandCombatUnit, field: SandCombatField): number {
  return unit.speed * field.tickDt
}

export function stepSandCombat(
  memory: SandMemory,
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
): SandCombatTickResult {
  const counters: SandTickCounters = emptySandCounters()
  const living = units.filter((unit) => unit.hp > 0)
  const livingIds = new Set(living.map((unit) => unit.id))
  const buildingIds = new Set(buildings.filter((building) => building.alive).map((building) => building.id))
  pruneSandMemory(memory, livingIds, buildingIds, field.tick)
  const cells = new Map<number, SandCombatCell>(living.map((unit) => [unit.id, unit.cell]))
  const worldBase = buildWorld(field, living, buildings, cells)
  const world =
    (field.revision ?? 1) >= 3
      ? { ...worldBase, laneObjectives: buildLaneObjectiveIndex(worldBase) }
      : worldBase
  const aggroStarted = performance.now()
  const plans = new Map<number, ReturnType<typeof planCandidates>>()
  const intentions: SandMovementIntention[] = []
  const allowed = new Map<number, Set<number>>()
  for (const unit of living) {
    const row = memoryOf(memory, unit.id)
    const aim = selectAim(world, unit, row, false)
    if (row.pursuitKey !== (aim?.key ?? null)) row.failStreak = 0
    const plan = planCandidates(world, unit, aim, row)
    plans.set(unit.id, plan)
    row.behavior = plan.behavior
    row.excluded = originExcluded(world, unit)
    if (plan.behavior === 'trapped') counters.trappedExcluded += 1
    const candidates = toResolverCandidates(world, unit, plan)
    const permit = new Set<number>()
    for (const candidate of candidates) {
      const cell = candidate.destinationCells[0]!
      permit.add(cellIndex(field.width, cell.x, cell.y))
    }
    allowed.set(unit.id, permit)
    intentions.push({
      id: unit.id,
      side: unit.side,
      anchor: unit.cell,
      occupiedCells: [unit.cell],
      movementBudget: unit.moveAcc + gainOf(unit, field),
      candidates,
    })
  }
  counters.aggroMs += performance.now() - aggroStarted

  const movementStarted = performance.now()
  const resolved = resolveSandMovements(
    {
      width: field.width,
      height: field.height,
      tick: field.tick,
      isNavigable: (cell, mover) => {
        const index = cellIndex(field.width, cell.x, cell.y)
        if (cell.x < 0 || cell.y < 0 || cell.x >= field.width || cell.y >= field.height) return false
        if (field.masks.physicalBlocked[index]) return false
        if (world.buildingAt.has(index)) return false
        return allowed.get(Number(mover.id))?.has(index) === true
      },
    },
    intentions,
    {
      diagnostics: field.debug,
      shouldRemainStationary: (ctx) => {
        const self = world.byId.get(Number(ctx.unit.id))
        const winner = world.byId.get(Number(ctx.lostContestTo.id))
        if (!self || !winner || winner.side === self.side) return false
        return canStrikeUnit(world, self, self.cell, winner, ctx.winnerProjectedAnchor)
      },
    },
  )
  counters.movementMs += performance.now() - movementStarted
  counters.occupancySafeguardActivations = resolved.occupancySafeguardActivations
  const counts = resolved.counts
  if (counts) {
    counters.rejectedIntentions = counts.rejected
    counters.stationaryBlockers = counts.stationaryBlockers
    counters.contestedDestinations = counts.contested
    counters.resolverPasses = counts.passCount
  }

  let executionFailed = false
  let executionFailure: string | null = null
  if (resolved.invalidReason) {
    executionFailed = true
    executionFailure = resolved.invalidReason
  } else if (placementOverlaps(intentions, resolved.accepted).length > 0) {
    executionFailed = true
    executionFailure = 'placement-overlap'
  }

  const moving = resolved.accepted.filter((move) => !sameCell(move.fromCells[0]!, move.toCells[0]!))
  const state = createExecutionState(intentions)
  const executed = executionFailed ? [] : executeSandMovements(state, resolved.accepted)
  if (!executionFailed && executed.length !== moving.length) {
    executionFailed = true
    executionFailure = 'atomic-batch-rejected'
  }
  if (executionFailed) counters.atomicExecutionFailures += 1

  const positions = new Map<number, SandCombatCell>()
  const moveAcc = new Map<number, number>()
  if (!executionFailed) {
    for (const move of executed) {
      const cell = move.toCells[0]!
      positions.set(Number(move.id), { x: cell.x, y: cell.y })
      cells.set(Number(move.id), { x: cell.x, y: cell.y })
    }
    const originAt = new Map<number, number>()
    let alternatives = 0
    for (const move of executed) {
      const from = move.fromCells[0]!
      originAt.set(cellIndex(field.width, from.x, from.y), Number(move.id))
      if (move.candidateIndex > 0 && !sameCell(from, move.toCells[0]!)) alternatives += 1
    }
    let links = 0
    for (const move of executed) {
      const dest = move.toCells[0]!
      if (sameCell(move.fromCells[0]!, dest)) continue
      const prior = originAt.get(cellIndex(field.width, dest.x, dest.y))
      if (prior !== undefined && prior !== Number(move.id)) links += 1
    }
    counters.dependencyLinks = links
    counters.alternativeMovements = alternatives
    counters.successfulSteps = executed.length
  }

  const attackWorld = buildWorld(field, living, buildings, cells)
  for (const unit of living) {
    const plan = plans.get(unit.id)!
    const moved = positions.get(unit.id)
    const gain = gainOf(unit, field)
    const cost = field.departureCost(cellIndex(field.width, unit.cell.x, unit.cell.y))
    const deliberateStay = plan.ready && plan.steps.every((ranked) => ranked.stay)
    if (moved && !executionFailed) moveAcc.set(unit.id, unit.moveAcc + gain - cost)
    else if (deliberateStay) moveAcc.set(unit.id, unit.moveAcc)
    else moveAcc.set(unit.id, unit.moveAcc + gain)

    const row = memoryOf(memory, unit.id)
    const landed = moved ?? unit.cell
    const aim = plan.aim
    if (plan.ready && aim && !aim.immediate && !executionFailed) {
      const before = approachDistance(unit.cell, aim.cell)
      const after = approachDistance(landed, aim.cell)
      if (after < before) row.failStreak = 0
      else {
        row.failStreak += 1
        if (row.failStreak >= SAND_TARGET_FAIL_THRESHOLD) {
          rememberQuiet(row, aim, field.tick, approachAccess(attackWorld, landed, aim.cell))
          row.failStreak = 0
          counters.targetDeprioritizations += 1
        }
      }
    }
    row.pursuitKey = aim?.key ?? null
    row.repeatedFailures = row.failStreak > 0 || row.quietUntil.size > 0
    if (moved) {
      row.prevX = unit.cell.x
      row.prevY = unit.cell.y
      row.hasPrev = true
      if (plan.behavior === 'advance' || plan.behavior === 'fallback') row.ordinarySteps += 1
    }
  }

  const recordTraces = field.recordTraces !== false
  const cooldowns = new Map<number, number>()
  const strikes: SandStrike[] = []
  const traces = new Map<number, SandCombatTickResult['traces'] extends ReadonlyMap<number, infer V> ? V : never>()
  const behaviors = new Map<number, string>()
  const debugUnits: SandDebugUnit[] | null = field.debug ? [] : null
  for (const unit of living) {
    const plan = plans.get(unit.id)!
    const landed = cells.get(unit.id) ?? unit.cell
    const row = memoryOf(memory, unit.id)
    const aim = selectAim(attackWorld, { ...unit, cell: landed }, row, true)
    behaviors.set(unit.id, plan.behavior)
    if (aim?.immediate) {
      let cooldown = unit.cooldown - field.tickDt
      if (cooldown <= 0) {
        cooldown += unit.interval
        const from = { x: landed.x + 0.5, y: landed.y + 0.5 }
        const to = { x: aim.cell.x + 0.5, y: aim.cell.y + 0.5 }
        strikes.push({
          attackerId: unit.id,
          damage: unit.damage,
          kind: unit.attackKind,
          fromX: from.x,
          fromY: from.y,
          toX: to.x,
          toY: to.y,
          unitId: aim.unitId,
          buildingId: aim.buildingId,
        })
      }
      cooldowns.set(unit.id, cooldown)
    }
    const moved = positions.has(unit.id)
    if (recordTraces) {
      traces.set(unit.id, {
        intent: aim ? (aim.kind === 'unit' ? 'engage' : 'assault') : plan.aim ? (plan.aim.kind === 'unit' ? 'engage' : 'assault') : 'march',
        target: (aim ?? plan.aim)?.label ?? '',
        targetX: (aim ?? plan.aim)?.cell.x ?? landed.x,
        targetY: (aim ?? plan.aim)?.cell.y ?? landed.y,
        tiles: moved ? [landed.x, landed.y] : [],
      })
    }
    if (debugUnits) {
      debugUnits.push({
        id: unit.id,
        side: unit.side,
        x: landed.x,
        y: landed.y,
        behavior: plan.behavior,
        hasAggro: plan.aim !== null,
        aggroX: plan.aim?.cell.x ?? landed.x,
        aggroY: plan.aim?.cell.y ?? landed.y,
        acquisitionRange: unit.acquisitionRange,
        attackRange: unit.attackRange,
        candidates: plan.steps.map((ranked, rank) => ({ x: ranked.cell.x, y: ranked.cell.y, rank })),
        moved,
        acceptedX: landed.x,
        acceptedY: landed.y,
        repeatedFailures: row.repeatedFailures,
        excluded: row.excluded,
        centerward: plan.centerward,
        buildingFallback: plan.buildingFallback,
        bypass: plan.bypass,
        bandMin: field.hqBands?.[unit.side]?.minRow ?? -1,
        bandMax: field.hqBands?.[unit.side]?.maxRow ?? -1,
        battlefieldRegion: plan.battlefieldRegion,
        hqAttractionEligible: plan.hqAttractionEligible,
        laneMin: plan.laneMin,
        laneMax: plan.laneMax,
        laneObjectiveSuppresses: plan.laneObjectiveSuppresses,
      })
    }
  }

  return {
    moveAcc,
    positions: executionFailed ? new Map() : positions,
    cooldowns,
    strikes,
    executionFailed,
    executionFailure,
    counters,
    debugUnits,
    traces,
    behaviors,
  }
}
