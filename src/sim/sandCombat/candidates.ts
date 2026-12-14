import { NO_OPENING_DISTANCE } from '../../battlefield/navigation'
import type { SandMovementCandidate } from '../sandMovement'
import { SAND_MOVE_BUDGET_TOLERANCE } from './constants'
import {
  advancePermitted,
  approachDistance,
  cellIndex,
  physicalOpen,
  type SandWorld,
} from './geometry'
import type { SandAim } from './targets'
import type { SandCombatCell, SandCombatUnit, SandUnitMemory } from './types'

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

function ordinarySteps(world: SandWorld, unit: SandCombatUnit, allowExclusion: boolean): RankedStep[] {
  const steps: RankedStep[] = []
  const forward = forwardOf(unit.side)
  pushMove(world, unit, forward.dx, forward.dy, steps, allowExclusion)
  const preferDown = allowExclusion ? congestion(world, unit.cell, 0, 1, unit.id) <= congestion(world, unit.cell, 0, -1, unit.id) : preferredDown(world, unit)
  if (preferDown !== null) {
    const order = preferDown ? [1, -1] : [-1, 1]
    for (const dy of order) {
      if (!allowExclusion && !lateralOpen(world, unit, dy)) continue
      pushMove(world, unit, 0, dy, steps, allowExclusion)
    }
  }
  steps.push(stay(unit.cell))
  return steps
}

function escapeSteps(world: SandWorld, unit: SandCombatUnit): RankedStep[] {
  const forward = forwardOf(unit.side)
  const back = backOf(unit.side)
  const preferDown = preferredDown(world, unit)
  const deltas = [
    forward,
    preferDown === false ? { dx: 0, dy: -1 } : { dx: 0, dy: 1 },
    preferDown === false ? { dx: 0, dy: 1 } : { dx: 0, dy: -1 },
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
  return steps.length > 1 ? steps : [stay(unit.cell)]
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
  if (aim?.immediate) {
    behavior = 'attack'
    steps = [stay(unit.cell)]
  } else if (aim) {
    behavior = 'aggro'
    steps = pursuitSteps(world, unit, aim, memory)
  } else if (excluded) {
    behavior = 'escape'
    steps = escapeSteps(world, unit)
  } else if (world.field.forwardRouteMissing[unit.side]) {
    behavior = 'fallback'
    steps = ordinarySteps(world, unit, true)
  } else {
    behavior = 'advance'
    steps = ordinarySteps(world, unit, false)
  }
  if (behavior === 'advance' || behavior === 'fallback') steps = demoteImmediateReverse(steps, memory)
  if (!ready) {
    behavior = `${behavior}-charging`
    steps = [stay(unit.cell)]
  }
  if (behavior === 'escape' && steps.length === 1) behavior = 'trapped'
  return { behavior, aim, steps, ready }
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
