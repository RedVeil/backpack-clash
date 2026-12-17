import { NO_OPENING_DISTANCE } from '../../battlefield/navigation'
import type { SandMovementCandidate } from '../sandMovement'
import { SAND_HQ_CENTERWARD_INTERVAL, SAND_MOVE_BUDGET_TOLERANCE } from './constants'
import {
  advancePermitted,
  approachDistance,
  cellIndex,
  physicalOpen,
  type SandWorld,
} from './geometry'
import { battlefieldRegion, type SandBattlefieldRegion } from './battlefieldRegion'
import { bandCenter, centerwardDy, rowsOutsideBand } from './hqBand'
import { laneObjectiveAhead, laneRowBounds } from './laneObjectives'
import { buildingFallbackSelected, type SandAim } from './targets'
import type { LaneObjectiveIndex, SandCombatCell, SandCombatUnit, SandHqBand, SandUnitMemory } from './types'

const CARDINALS = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
] as const

export type RankedStep = {
  readonly cell: SandCombatCell
  readonly stay: boolean
}

export type CandidatePlan = {
  readonly behavior: string
  readonly aim: SandAim | null
  readonly steps: readonly RankedStep[]
  readonly ready: boolean
  readonly centerward: boolean
  readonly buildingFallback: boolean
  readonly bypass: 'up' | 'down' | 'none'
  readonly battlefieldRegion?: SandBattlefieldRegion
  readonly hqAttractionEligible?: boolean
  readonly laneMin?: number
  readonly laneMax?: number
  readonly laneObjectiveSuppresses?: boolean
}

function forwardOf(side: 0 | 1): { dx: number; dy: number } {
  return side === 0 ? { dx: 1, dy: 0 } : { dx: -1, dy: 0 }
}

function backOf(side: 0 | 1): { dx: number; dy: number } {
  return side === 0 ? { dx: -1, dy: 0 } : { dx: 1, dy: 0 }
}

function stay(cell: SandCombatCell): RankedStep {
  return { cell, stay: true }
}

function step(cell: SandCombatCell): RankedStep {
  return { cell, stay: false }
}

function occupantId(world: SandWorld, x: number, y: number, self: number): number | undefined {
  const id = world.unitAt.get(cellIndex(world.field.width, x, y))
  if (id === undefined || id === self) return undefined
  return id
}

function congestion(world: SandWorld, origin: SandCombatCell, dx: number, dy: number, self: number): number {
  let count = 0
  for (let distance = 1; distance <= 3; distance++) {
    const x = origin.x + dx * distance
    const y = origin.y + dy * distance
    if (!physicalOpen(world, x, y) && occupantId(world, x, y, self) === undefined) break
    if (occupantId(world, x, y, self) !== undefined) count += 1
  }
  return count
}

function finiteOpening(distance: number): boolean {
  return distance !== NO_OPENING_DISTANCE && distance >= 0
}

/** E06.1d tie: equal openings prefer down. */
function preferredDown(world: SandWorld, unit: SandCombatUnit): boolean | null {
  const index = cellIndex(world.field.width, unit.cell.x, unit.cell.y)
  const layer = world.field.masks.sides[unit.side]
  const up = layer.openingDistanceUp[index] ?? NO_OPENING_DISTANCE
  const down = layer.openingDistanceDown[index] ?? NO_OPENING_DISTANCE
  const upOk = finiteOpening(up)
  const downOk = finiteOpening(down)
  if (!upOk && !downOk) return null
  if (upOk && !downOk) return false
  if (!upOk && downOk) return true
  if (up !== down) return down < up
  const upCrowd = congestion(world, unit.cell, 0, -1, unit.id)
  const downCrowd = congestion(world, unit.cell, 0, 1, unit.id)
  if (upCrowd !== downCrowd) return downCrowd < upCrowd
  return true
}

type Lateral = {
  readonly dy: -1 | 1
  readonly distance: number | null
  readonly crowd: number
  readonly openingRow: number | null
}

function openingOf(world: SandWorld, unit: SandCombatUnit, dy: -1 | 1): { distance: number | null; openingRow: number | null } {
  const index = cellIndex(world.field.width, unit.cell.x, unit.cell.y)
  const layer = world.field.masks.sides[unit.side]
  const raw = (dy < 0 ? layer.openingDistanceUp[index] : layer.openingDistanceDown[index]) ?? NO_OPENING_DISTANCE
  if (!finiteOpening(raw)) return { distance: null, openingRow: null }
  return { distance: raw, openingRow: unit.cell.y + dy * raw }
}

/**
 * Equal opening distance and congestion used to prefer down on every unit.
 * v2 compares the opening rows to the opposing HQ center, then alternates by unit id and tick.
 */
function hqBypassBiasPermitted(
  world: SandWorld,
  unit: SandCombatUnit,
  band: SandHqBand | null,
  laneIndex: LaneObjectiveIndex | undefined,
): boolean {
  if ((world.field.revision ?? 1) < 3 || !band || !laneIndex) return (world.field.revision ?? 1) >= 2
  if (battlefieldRegion(world.field, unit.side, unit.cell.x, unit.cell.y) !== 'enemy-town') return false
  if (rowsOutsideBand(unit.cell.y, band) === 0) return false
  if (laneObjectiveAhead(world, unit, laneIndex)) return false
  return true
}

function lateralChoices(
  world: SandWorld,
  unit: SandCombatUnit,
  allowExclusion: boolean,
  hqBias: boolean,
): Lateral[] {
  const choices: Lateral[] = []
  for (const dy of [-1, 1] as const) {
    const opening = openingOf(world, unit, dy)
    if (!allowExclusion && opening.distance === null) continue
    if (allowExclusion && !physicalOpen(world, unit.cell.x, unit.cell.y + dy)) continue
    choices.push({
      dy,
      distance: opening.distance,
      crowd: congestion(world, unit.cell, 0, dy, unit.id),
      openingRow: opening.openingRow,
    })
  }
  const band = (world.field.revision ?? 1) >= 2 ? world.field.hqBands?.[unit.side] ?? null : null
  const center = hqBias && band ? bandCenter(band) : null
  const preferDown = ((unit.id + world.field.tick) & 1) === 1
  choices.sort((a, b) => {
    const ad = a.distance ?? Number.POSITIVE_INFINITY
    const bd = b.distance ?? Number.POSITIVE_INFINITY
    if (ad !== bd) return ad - bd
    if (a.crowd !== b.crowd) return a.crowd - b.crowd
    if (center !== null && a.openingRow !== null && b.openingRow !== null) {
      const ag = Math.abs(a.openingRow - center)
      const bg = Math.abs(b.openingRow - center)
      if (ag !== bg) return ag - bg
    }
    if (a.dy === b.dy) return 0
    return (a.dy === 1) === preferDown ? -1 : 1
  })
  return choices
}

function orderedLaterals(
  world: SandWorld,
  unit: SandCombatUnit,
  allowExclusion: boolean,
  hqBias: boolean,
): Array<-1 | 1> {
  if ((world.field.revision ?? 1) < 2) {
    const prefer = allowExclusion
      ? congestion(world, unit.cell, 0, 1, unit.id) <= congestion(world, unit.cell, 0, -1, unit.id)
      : preferredDown(world, unit)
    if (prefer === null) return []
    return prefer ? [1, -1] : [-1, 1]
  }
  return lateralChoices(world, unit, allowExclusion, hqBias).map((choice) => choice.dy)
}

function bypassOf(dy: -1 | 1 | undefined): 'up' | 'down' | 'none' {
  if (dy === -1) return 'up'
  if (dy === 1) return 'down'
  return 'none'
}

function hqBand(world: SandWorld, unit: SandCombatUnit): SandHqBand | null {
  if ((world.field.revision ?? 1) < 2) return null
  return world.field.hqBands?.[unit.side] ?? null
}

function centerwardDue(unit: SandCombatUnit, memory: SandUnitMemory, band: SandHqBand): boolean {
  if (rowsOutsideBand(unit.cell.y, band) === 0) return false
  const phase = ((unit.id % SAND_HQ_CENTERWARD_INTERVAL) + SAND_HQ_CENTERWARD_INTERVAL) % SAND_HQ_CENTERWARD_INTERVAL
  return memory.ordinarySteps % SAND_HQ_CENTERWARD_INTERVAL === phase
}

function hqAttractionContext(
  world: SandWorld,
  unit: SandCombatUnit,
  memory: SandUnitMemory,
  band: SandHqBand,
  aim: SandAim | null,
): {
  readonly region: SandBattlefieldRegion
  readonly laneSuppresses: boolean
  readonly eligible: boolean
  readonly laneMin: number
  readonly laneMax: number
} {
  const region = battlefieldRegion(world.field, unit.side, unit.cell.x, unit.cell.y)
  const { minRow: laneMin, maxRow: laneMax } = laneRowBounds(unit.cell.y)
  if ((world.field.revision ?? 1) < 3) {
    return {
      region,
      laneMin,
      laneMax,
      laneSuppresses: false,
      eligible: rowsOutsideBand(unit.cell.y, band) > 0 && centerwardDue(unit, memory, band),
    }
  }
  const laneIndex = world.laneObjectives
  const laneSuppresses = laneIndex ? laneObjectiveAhead(world, unit, laneIndex) : false
  const eligible =
    region === 'enemy-town'
    && rowsOutsideBand(unit.cell.y, band) > 0
    && aim === null
    && !laneSuppresses
    && centerwardDue(unit, memory, band)
  return { region, laneMin, laneMax, laneSuppresses, eligible }
}

/**
 * A soft step toward the nearest edge of the HQ band.
 * Rejected when it is illegal, congested, a reverse of the last step, or would enter a blocked forward row.
 */
function centerwardStep(
  world: SandWorld,
  unit: SandCombatUnit,
  memory: SandUnitMemory,
  band: SandHqBand,
): RankedStep | null {
  const dy = centerwardDy(unit.cell.y, band)
  if (dy === 0) return null
  const x = unit.cell.x
  const y = unit.cell.y + dy
  if (!physicalOpen(world, x, y)) return null
  if (!advancePermitted(world, unit.side, x, y)) return null
  if (memory.hasPrev && memory.prevX === x && memory.prevY === y) return null
  if (occupantId(world, x, y, unit.id) !== undefined) return null
  const forward = forwardOf(unit.side)
  if (!physicalOpen(world, unit.cell.x + forward.dx, unit.cell.y + forward.dy)) return null
  if (!physicalOpen(world, x + forward.dx, y + forward.dy)) return null
  if (!advancePermitted(world, unit.side, x + forward.dx, y + forward.dy)) return null
  const crowd = congestion(world, unit.cell, 0, dy, unit.id)
  const ahead = congestion(world, unit.cell, forward.dx, forward.dy, unit.id)
  if (crowd > ahead) return null
  if (rowsOutsideBand(y, band) >= rowsOutsideBand(unit.cell.y, band)) return null
  return step({ x, y })
}

function lateralOpen(world: SandWorld, unit: SandCombatUnit, dy: number): boolean {
  const index = cellIndex(world.field.width, unit.cell.x, unit.cell.y)
  const layer = world.field.masks.sides[unit.side]
  const distance = dy < 0 ? layer.openingDistanceUp[index] : layer.openingDistanceDown[index]
  return finiteOpening(distance ?? NO_OPENING_DISTANCE)
}

function pushMove(
  world: SandWorld,
  unit: SandCombatUnit,
  dx: number,
  dy: number,
  into: RankedStep[],
  allowStrategicExclusion: boolean,
): void {
  const x = unit.cell.x + dx
  const y = unit.cell.y + dy
  if (!physicalOpen(world, x, y)) return
  if (!allowStrategicExclusion && !advancePermitted(world, unit.side, x, y)) return
  into.push(step({ x, y }))
}

function ordinarySteps(
  world: SandWorld,
  unit: SandCombatUnit,
  memory: SandUnitMemory,
  allowExclusion: boolean,
  aim: SandAim | null,
): {
  steps: RankedStep[]
  centerward: boolean
  bypass: 'up' | 'down' | 'none'
  hqContext: ReturnType<typeof hqAttractionContext> | null
} {
  const steps: RankedStep[] = []
  const forward = forwardOf(unit.side)
  const band = hqBand(world, unit)
  const hqBias = band
    ? hqBypassBiasPermitted(world, unit, band, world.laneObjectives)
    : (world.field.revision ?? 1) >= 2
  pushMove(world, unit, forward.dx, forward.dy, steps, allowExclusion)
  const laterals = orderedLaterals(world, unit, allowExclusion, hqBias)
  for (const dy of laterals) {
    if (!allowExclusion && !lateralOpen(world, unit, dy)) continue
    pushMove(world, unit, 0, dy, steps, allowExclusion)
  }
  let centerward = false
  const hqContext = band ? hqAttractionContext(world, unit, memory, band, aim) : null
  if (hqContext?.eligible) {
    const correction = centerwardStep(world, unit, memory, band!)
    if (correction) {
      steps.unshift(correction)
      centerward = true
    }
  }
  steps.push(stay(unit.cell))
  return { steps, centerward, bypass: bypassOf(laterals[0]), hqContext }
}

function escapeSteps(world: SandWorld, unit: SandCombatUnit): { steps: RankedStep[]; bypass: 'up' | 'down' | 'none' } {
  const forward = forwardOf(unit.side)
  const back = backOf(unit.side)
  const band = hqBand(world, unit)
  const hqBias = band
    ? hqBypassBiasPermitted(world, unit, band, world.laneObjectives)
    : (world.field.revision ?? 1) >= 2
  const preferDown = (world.field.revision ?? 1) < 2 ? preferredDown(world, unit) : null
  const chosen = (world.field.revision ?? 1) < 2
    ? (preferDown === false ? [-1, 1] as const : [1, -1] as const)
    : (() => {
      const masked = orderedLaterals(world, unit, false, hqBias)
      return masked.length > 0 ? masked : orderedLaterals(world, unit, true, hqBias)
    })()
  const deltas = [
    forward,
    ...chosen.map((dy) => ({ dx: 0, dy })),
    back,
  ]
  const permitted: RankedStep[] = []
  const physical: RankedStep[] = []
  for (const delta of deltas) {
    const x = unit.cell.x + delta.dx
    const y = unit.cell.y + delta.dy
    if (!physicalOpen(world, x, y)) continue
    const move = step({ x, y })
    if (advancePermitted(world, unit.side, x, y)) permitted.push(move)
    else physical.push(move)
  }
  const steps = [...permitted, ...physical, stay(unit.cell)]
  return { steps: steps.length > 1 ? steps : [stay(unit.cell)], bypass: bypassOf(chosen[0]) }
}

/** Rank a step back to the previous cell after every other legal step, ahead of staying. */
function demoteImmediateReverse(steps: readonly RankedStep[], memory: SandUnitMemory): RankedStep[] {
  if (!memory.hasPrev) return [...steps]
  const reverseAt = steps.findIndex((ranked) => !ranked.stay && ranked.cell.x === memory.prevX && ranked.cell.y === memory.prevY)
  if (reverseAt < 0) return [...steps]
  const alternatives = steps.some((ranked, index) => index !== reverseAt && !ranked.stay)
  if (!alternatives) return [...steps]
  const next = steps.filter((_, index) => index !== reverseAt)
  const stayAt = next.findIndex((ranked) => ranked.stay)
  next.splice(stayAt < 0 ? next.length : stayAt, 0, steps[reverseAt]!)
  return next
}

function isBack(side: 0 | 1, from: SandCombatCell, to: SandCombatCell): boolean {
  const back = backOf(side)
  return to.x - from.x === back.dx && to.y - from.y === back.dy
}

function isForward(side: 0 | 1, from: SandCombatCell, to: SandCombatCell): boolean {
  const forward = forwardOf(side)
  return to.x - from.x === forward.dx && to.y - from.y === forward.dy
}

function pursuitSteps(world: SandWorld, unit: SandCombatUnit, aim: SandAim, memory: SandUnitMemory): RankedStep[] {
  const current = approachDistance(unit.cell, aim.cell)
  const forwardBlocked = !physicalOpen(world, unit.cell.x + forwardOf(unit.side).dx, unit.cell.y + forwardOf(unit.side).dy)
  const options: { step: RankedStep; score: number; y: number; x: number }[] = []
  let reducing = 0
  const drafted: { x: number; y: number; reducing: boolean }[] = []
  for (const delta of CARDINALS) {
    const x = unit.cell.x + delta.dx
    const y = unit.cell.y + delta.dy
    if (!physicalOpen(world, x, y)) continue
    const next = approachDistance({ x, y }, aim.cell)
    const reduces = next < current
    drafted.push({ x, y, reducing: reduces })
    if (reduces) reducing += 1
  }
  for (const delta of drafted) {
    const next = approachDistance(delta, aim.cell)
    const occupied = occupantId(world, delta.x, delta.y, unit.id) !== undefined
    const back = isBack(unit.side, unit.cell, delta)
    const reverse = memory.hasPrev && delta.x === memory.prevX && delta.y === memory.prevY
    const onlyReducing = delta.reducing && reducing === 1
    const targetChanged = memory.pursuitKey !== aim.key
    const excluded = !advancePermitted(world, unit.side, unit.cell.x, unit.cell.y)
    const allowReverse = targetChanged || forwardBlocked || excluded || onlyReducing
    let score = next * 10
    if (occupied) score += 4
    if (back && !delta.reducing) score += 3
    if (unit.order === 'rush' && isForward(unit.side, unit.cell, delta) && next <= current) score -= 5
    if (reverse && !allowReverse) score += 30
    options.push({
      step: step(delta),
      score,
      y: delta.y,
      x: unit.side === 0 ? delta.x : -delta.x,
    })
  }
  options.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x)
  return [...options.map((option) => option.step), stay(unit.cell)]
}

export function planCandidates(
  world: SandWorld,
  unit: SandCombatUnit,
  aim: SandAim | null,
  memory: SandUnitMemory,
): CandidatePlan {
  const index = cellIndex(world.field.width, unit.cell.x, unit.cell.y)
  const cost = world.field.departureCost(index)
  const gain = unit.speed * world.field.tickDt
  const ready = Number.isFinite(cost) && unit.moveAcc + gain + SAND_MOVE_BUDGET_TOLERANCE >= cost
  const excluded = !advancePermitted(world, unit.side, unit.cell.x, unit.cell.y)
  let behavior = 'advance'
  let steps: RankedStep[]
  let centerward = false
  let bypass: 'up' | 'down' | 'none' = 'none'
  let hqContext: ReturnType<typeof hqAttractionContext> | null = null
  if (aim?.immediate) {
    behavior = 'attack'
    steps = [stay(unit.cell)]
  } else if (aim) {
    behavior = 'aggro'
    steps = pursuitSteps(world, unit, aim, memory)
  } else if (excluded) {
    behavior = 'escape'
    const escaped = escapeSteps(world, unit)
    steps = escaped.steps
    bypass = escaped.bypass
  } else if (world.field.forwardRouteMissing[unit.side]) {
    behavior = 'fallback'
    const planned = ordinarySteps(world, unit, memory, true, aim)
    steps = planned.steps
    centerward = planned.centerward
    bypass = planned.bypass
    hqContext = planned.hqContext
  } else {
    behavior = 'advance'
    const planned = ordinarySteps(world, unit, memory, false, aim)
    steps = planned.steps
    centerward = planned.centerward
    bypass = planned.bypass
    hqContext = planned.hqContext
  }
  if (behavior === 'advance' || behavior === 'fallback') steps = demoteImmediateReverse(steps, memory)
  if (!ready) {
    behavior = `${behavior}-charging`
    steps = [stay(unit.cell)]
    centerward = false
  }
  if (behavior === 'escape' && steps.length === 1) behavior = 'trapped'
  return {
    behavior,
    aim,
    steps,
    ready,
    centerward,
    buildingFallback: buildingFallbackSelected(world, unit, aim),
    bypass,
    battlefieldRegion: hqContext?.region,
    hqAttractionEligible: hqContext?.eligible,
    laneMin: hqContext?.laneMin,
    laneMax: hqContext?.laneMax,
    laneObjectiveSuppresses: hqContext?.laneSuppresses,
  }
}

export function toResolverCandidates(
  world: SandWorld,
  unit: SandCombatUnit,
  plan: CandidatePlan,
): SandMovementCandidate[] {
  const index = cellIndex(world.field.width, unit.cell.x, unit.cell.y)
  const cost = world.field.departureCost(index)
  const seen = new Set<string>()
  const candidates: SandMovementCandidate[] = []
  for (const ranked of plan.steps) {
    const key = `${ranked.cell.x},${ranked.cell.y}`
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push({
      destinationCells: [ranked.cell],
      movementCost: ranked.stay ? 0 : cost,
    })
  }
  if (candidates.length === 0) {
    candidates.push({ destinationCells: [unit.cell], movementCost: 0 })
  }
  return candidates
}
