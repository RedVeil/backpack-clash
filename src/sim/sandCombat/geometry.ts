import { canMeleeStrikeFootprints, canMeleeStrikePair, withinRangedAttackDistance } from '../../battlefield/attack'
import {
  checkRangedEligibility,
  findRangedBuildingTargetInRange,
  traverseRangedTiles,
  type RangedEndpoint,
} from '../../battlefield/ranged'
import type { LaneObjectiveIndex, SandCombatBuilding, SandCombatCell, SandCombatField, SandCombatUnit } from './types'

export function cellIndex(width: number, x: number, y: number): number {
  return y * width + x
}

export function inBounds(width: number, height: number, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < width && y < height
}

/**
 * Squared distance between cell indices.
 * A cardinal step toward a diagonal target reduces this and leaves Chebyshev unchanged,
 * so approach, ranking, and pursuit progress use this value.
 */
export function approachDistance(a: SandCombatCell, b: SandCombatCell): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}

/** Euclidean distance between tile centres. Matches the existing acquisition check. */
export function centerDistance(a: SandCombatCell, b: SandCombatCell): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function endpoint(cell: SandCombatCell): RangedEndpoint {
  return { x: cell.x + 0.5, y: cell.y + 0.5, cell }
}

export type SandWorld = {
  readonly field: SandCombatField
  readonly units: readonly SandCombatUnit[]
  readonly buildings: readonly SandCombatBuilding[]
  readonly byId: ReadonlyMap<number, SandCombatUnit>
  readonly unitAt: ReadonlyMap<number, number>
  readonly buildingAt: ReadonlyMap<number, SandCombatBuilding>
  readonly advance: readonly [Uint8Array, Uint8Array]
  readonly cells: ReadonlyMap<number, SandCombatCell>
  /** Present on revision 3 ticks for shared lane-objective scans. */
  readonly laneObjectives?: LaneObjectiveIndex
}

export function physicalOpen(world: SandWorld, x: number, y: number): boolean {
  const { width, height, masks } = world.field
  if (!inBounds(width, height, x, y)) return false
  const index = cellIndex(width, x, y)
  if (masks.physicalBlocked[index]) return false
  if (world.buildingAt.has(index)) return false
  return true
}

export function advancePermitted(world: SandWorld, side: 0 | 1, x: number, y: number): boolean {
  const { width, height } = world.field
  if (!inBounds(width, height, x, y)) return false
  return world.advance[side][cellIndex(width, x, y)] === 1
}

/**
 * Melee aggro blockers: rock, water, walls, and other buildings.
 * Forest does not block. Units do not block. The target cell itself is not a blocker.
 */
export function meleeAggroClear(world: SandWorld, from: SandCombatCell, to: SandCombatCell): boolean {
  const { battlefield, terrainAt } = world.field
  let blocked = false
  const result = traverseRangedTiles(battlefield, { origin: endpoint(from), target: endpoint(to) }, (index, role) => {
    if (role === 'origin' || role === 'target' || role === 'both') return
    const terrain = terrainAt(index)
    if (terrain === 'rock' || terrain === 'water') {
      blocked = true
      return false
    }
    const building = world.buildingAt.get(index)
    if (building?.alive) {
      blocked = true
      return false
    }
    return undefined
  })
  return result === 'complete' && !blocked
}

/** Ranged aggro uses the existing ranged LOS rules. Water does not block. Units do not block. */
export function rangedAggroClear(world: SandWorld, attacker: SandCombatUnit, to: SandCombatCell): boolean {
  const occupant = world.buildingAt.get(cellIndex(world.field.width, to.x, to.y))
  // The building being acquired is the shot's target, so its own cell is not a sight blocker.
  const targetBuilding = (world.field.revision ?? 1) >= 2
    && occupant
    && occupant.alive
    && occupant.side !== attacker.side
    ? { side: occupant.side, id: occupant.id }
    : undefined
  const sight = checkRangedEligibility(
    world.field.battlefield,
    { origin: endpoint(attacker.cell), target: endpoint(to) },
    world.field.rangedTerrain,
    {
      buildingAt: (index) => {
        const building = world.buildingAt.get(index)
        if (!building) return null
        return { side: building.side, id: building.id, isWall: building.isWall, alive: building.alive }
      },
      shooterSide: attacker.side,
      shootOverFriendlyWalls: false,
      targetBuilding,
    },
  )
  return sight.eligible
}

export function aggroClear(world: SandWorld, attacker: SandCombatUnit, to: SandCombatCell): boolean {
  if (attacker.attackKind === 'melee') return meleeAggroClear(world, attacker.cell, to)
  return rangedAggroClear(world, attacker, to)
}

export function canStrikeUnit(
  world: SandWorld,
  attacker: SandCombatUnit,
  from: SandCombatCell,
  _foe: SandCombatUnit,
  foeCell: SandCombatCell,
): boolean {
  if (attacker.attackKind === 'melee') {
    return canMeleeStrikeFootprints([from], [foeCell], attacker.attackRange, {
      blocksTile: (x, y) => !physicalOpen(world, x, y),
      enemyOnIntermediate: (x, y) => {
        const id = world.unitAt.get(cellIndex(world.field.width, x, y))
        if (id === undefined) return false
        const other = world.byId.get(id)
        return other !== undefined && other.side !== attacker.side && other.hp > 0
      },
    })
  }
  if (!withinRangedAttackDistance([from], [foeCell], attacker.attackRange)) return false
  const sight = checkRangedEligibility(
    world.field.battlefield,
    { origin: endpoint(from), target: endpoint(foeCell) },
    world.field.rangedTerrain,
    {
      buildingAt: (index) => {
        const building = world.buildingAt.get(index)
        if (!building) return null
        return { side: building.side, id: building.id, isWall: building.isWall, alive: building.alive }
      },
      shooterSide: attacker.side,
      shootOverFriendlyWalls: false,
    },
  )
  return sight.eligible
}

export function buildingStrikeEndpoint(
  world: SandWorld,
  attacker: SandCombatUnit,
  from: SandCombatCell,
  building: SandCombatBuilding,
): RangedEndpoint | undefined {
  if (!building.alive || building.side === attacker.side) return undefined
  if (attacker.attackKind === 'melee') {
    const policy = {
      blocksTile: (x: number, y: number) => {
        const index = cellIndex(world.field.width, x, y)
        if (world.buildingAt.get(index)?.id === building.id) return false
        return !physicalOpen(world, x, y)
      },
      enemyOnIntermediate: (x: number, y: number) => {
        const id = world.unitAt.get(cellIndex(world.field.width, x, y))
        if (id === undefined) return false
        const other = world.byId.get(id)
        return other !== undefined && other.side !== attacker.side
      },
    }
    let best: SandCombatCell | undefined
    let bestD = Number.POSITIVE_INFINITY
    for (const cell of building.cells) {
      if (!canMeleeStrikePair(from, cell, attacker.attackRange, policy)) continue
      const d = approachDistance(from, cell)
      if (d < bestD) {
        bestD = d
        best = cell
      }
    }
    if (!best) return undefined
    return endpoint(best)
  }
  return findRangedBuildingTargetInRange(
    world.field.battlefield,
    endpoint(from),
    { id: building.id, side: building.side, alive: building.alive, cells: building.cells },
    attacker.attackRange,
    world.field.rangedTerrain,
    {
      buildingAt: (index) => {
        const hit = world.buildingAt.get(index)
        if (!hit) return null
        return { side: hit.side, id: hit.id, isWall: hit.isWall, alive: hit.alive }
      },
      shooterSide: attacker.side,
      shootOverFriendlyWalls: false,
    },
  )
}
