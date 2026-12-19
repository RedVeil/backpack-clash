import { compareRangedPosition } from '../../battlefield/ranged'
import { SAND_TARGET_QUIET_TICKS } from './constants'
import {
  advancePermitted,
  aggroClear,
  buildingStrikeEndpoint,
  canStrikeUnit,
  approachDistance,
  cellIndex,
  centerDistance,
  inBounds,
  physicalOpen,
  type SandWorld,
} from './geometry'
import type { SandCombatBuilding, SandCombatCell, SandCombatUnit, SandMemory, SandUnitMemory } from './types'

export type SandAim = {
  readonly key: string
  readonly label: string
  readonly cell: SandCombatCell
  readonly immediate: boolean
  readonly kind: 'unit' | 'building'
  readonly unitId?: number
  readonly buildingId?: string
}

type ScoredAim = SandAim & {
  readonly roleRank: number
  readonly access: 'immediate' | 'open' | 'temporary'
  readonly dist: number
}

function livingEnemies(world: SandWorld, side: 0 | 1): boolean {
  for (const unit of world.units) {
    if (unit.side !== side && unit.hp > 0) return true
  }
  return false
}

function forwardBuilding(world: SandWorld, unit: SandCombatUnit): SandCombatBuilding | null {
  const dx = unit.side === 0 ? 1 : -1
  const x = unit.cell.x + dx
  const y = unit.cell.y
  if (!inBounds(world.field.width, world.field.height, x, y)) return null
  const index = cellIndex(world.field.width, x, y)
  const building = world.buildingAt.get(index)
  if (!building || !building.alive || building.side === unit.side) return null
  return building
}

function searchRadius(unit: SandCombatUnit): number {
  return Math.max(unit.acquisitionRange, unit.attackRange)
}

function rankedAccess(
  immediate: boolean,
  access: 'open' | 'temporary' | 'persistent',
): 'immediate' | 'open' | 'temporary' | null {
  if (immediate) return 'immediate'
  if (access === 'persistent') return null
  return access
}

export type ApproachClass = 'open' | 'temporary' | 'persistent'

export function approachAccess(world: SandWorld, from: SandCombatCell, aim: SandCombatCell): ApproachClass {
  return accessOf(world, from, aim)
}

function accessOf(world: SandWorld, from: SandCombatCell, aim: SandCombatCell): ApproachClass {
  const current = approachDistance(from, aim)
  let open = false
  let temporary = false
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
  for (const [dx, dy] of steps) {
    const x = from.x + dx
    const y = from.y + dy
    if (!physicalOpen(world, x, y)) continue
    if (approachDistance({ x, y }, aim) >= current) continue
    const occupied = world.unitAt.has(cellIndex(world.field.width, x, y))
    if (occupied) temporary = true
    else open = true
  }
  if (open) return 'open'
  if (temporary) return 'temporary'
  return 'persistent'
}

function clearQuiet(memory: SandUnitMemory, key: string): void {
  memory.quietUntil.delete(key)
  memory.quietCell.delete(key)
  memory.quietAccess.delete(key)
}

function quiet(
  memory: SandUnitMemory,
  key: string,
  cell: SandCombatCell,
  tick: number,
  access: ApproachClass,
): boolean {
  const until = memory.quietUntil.get(key)
  if (until === undefined) return false
  const stamp = `${cell.x},${cell.y}`
  const recorded = memory.quietCell.get(key)
  const recordedAccess = memory.quietAccess.get(key)
  const cellMoved = recorded !== undefined && recorded !== stamp
  const opened = access === 'open' && recordedAccess !== 'open'
  if (tick >= until || opened || cellMoved) {
    clearQuiet(memory, key)
    return false
  }
  return true
}

function lootBuilding(world: SandWorld, aim: SandAim): boolean {
  return aim.kind === 'building' && world.buildings.some((building) => building.id === aim.buildingId && building.lootTarget)
}

/** E06.1d ranks. A living enemy anywhere keeps hunt off buildings. Rush and loot ignore non-blocking buildings. */
function roleRankV1(
  world: SandWorld,
  unit: SandCombatUnit,
  aim: SandAim,
  enemies: boolean,
  blockerId: string | null,
): number {
  if (unit.order === 'hunt') {
    if (aim.kind === 'unit') return 0
    if (aim.kind === 'building' && unit.attackBuildings && !enemies) return 1
    return 9
  }
  if (unit.order === 'rush') {
    if (unit.peelToUnits && aim.kind === 'unit') return 0
    if (unit.attackBuildings && aim.kind === 'building' && aim.buildingId === blockerId) return 1
    return 9
  }
  if (unit.order === 'loot') {
    if (lootBuilding(world, aim)) return 0
    if (unit.peelToUnits && aim.kind === 'unit') return 1
    if (unit.attackBuildings && aim.buildingId === blockerId) return 2
    return 9
  }
  if (unit.order === 'siege') {
    if (!unit.peelToUnits) return aim.kind === 'building' && unit.attackBuildings ? 0 : 9
    if (aim.kind === 'unit') return 0
    if (aim.kind === 'building' && unit.attackBuildings) return 1
    return 9
  }
  if (aim.kind === 'unit' && unit.peelToUnits) return 0
  if (aim.kind === 'building' && unit.attackBuildings) {
    return aim.buildingId === blockerId ? 1 : 2
  }
  return 9
}

/**
 * Preference among targets that already passed range, line of sight, and approach.
 * Lower is preferred. 9 is ineligible. Immediate attacks are ordered ahead of this rank.
 */
function roleRankV2(
  world: SandWorld,
  unit: SandCombatUnit,
  aim: SandAim,
  blockerId: string | null,
): number {
  const building = aim.kind === 'building' && unit.attackBuildings
  const blocking = building && aim.buildingId === blockerId
  if (unit.order === 'hunt') {
    if (aim.kind === 'unit') return 0
    if (building) return 1
    return 9
  }
  if (unit.order === 'rush') {
    if (unit.peelToUnits && aim.kind === 'unit') return 0
    if (blocking) return 1
    if (building) return 2
    return 9
  }
  if (unit.order === 'loot') {
    if (lootBuilding(world, aim)) return 0
    if (unit.peelToUnits && aim.kind === 'unit') return 1
    if (building) return 2
    return 9
  }
  if (unit.order === 'siege') {
    if (!unit.peelToUnits) return building ? 0 : 9
    if (aim.kind === 'unit') return 0
    if (building) return 1
    return 9
  }
  if (aim.kind === 'unit' && unit.peelToUnits) return 0
  if (building) return blocking ? 1 : 2
  return 9
}

function roleRank(
  world: SandWorld,
  unit: SandCombatUnit,
  aim: SandAim,
  enemies: boolean,
  blockerId: string | null,
): number {
  if ((world.field.revision ?? 1) >= 2) return roleRankV2(world, unit, aim, blockerId)
  return roleRankV1(world, unit, aim, enemies, blockerId)
}

/**
 * Role-specific attack eligibility without range or line-of-sight checks.
 * Used for lane-objective scans that guide HQ attraction only.
 */
export function sandObjectiveEligible(
  world: SandWorld,
  unit: SandCombatUnit,
  target:
    | { readonly kind: 'unit'; readonly unit: SandCombatUnit }
    | { readonly kind: 'building'; readonly building: SandCombatBuilding },
): boolean {
  const enemies = livingEnemies(world, unit.side)
  const blocker = forwardBuilding(world, unit)
  const cell =
    target.kind === 'unit'
      ? (world.cells.get(target.unit.id) ?? target.unit.cell)
      : target.building.cells[0]!
  const aim: SandAim =
    target.kind === 'unit'
      ? { key: `u:${target.unit.id}`, label: target.unit.kind, cell, immediate: false, kind: 'unit', unitId: target.unit.id }
      : {
        key: `b:${target.building.id}`,
        label: target.building.kind,
        cell,
        immediate: false,
        kind: 'building',
        buildingId: target.building.id,
      }
  return roleRank(world, unit, aim, enemies, blocker?.id ?? null) < 9
}

/** A selected building that is not that role's first building preference. */
export function buildingFallbackSelected(world: SandWorld, unit: SandCombatUnit, aim: SandAim | null): boolean {
  if (!aim || aim.kind !== 'building' || (world.field.revision ?? 1) < 2) return false
  if (unit.order === 'siege') return false
  const blocker = forwardBuilding(world, unit)
  const rank = roleRankV2(world, unit, aim, blocker?.id ?? null)
  if (rank >= 9) return false
  if (unit.order === 'hunt') return true
  return rank >= 2
}

function consider(scored: ScoredAim[], aim: ScoredAim): void {
  if (aim.roleRank >= 9) return
  scored.push(aim)
}

/**
 * Local target. There is no map-wide search.
 * v2 keeps a living enemy elsewhere from blocking an eligible nearby building.
 * Persistent approaches and quiet targets lose to accessible ones.
 * When nothing accessible remains, the caller resumes directional advance.
 */
export function selectAim(world: SandWorld, unit: SandCombatUnit, memory: SandUnitMemory, attackOnly: boolean): SandAim | null {
  const from = world.cells.get(unit.id) ?? unit.cell
  const radius = searchRadius(unit)
  const enemies = livingEnemies(world, unit.side)
  const blocker = forwardBuilding(world, unit)
  const scored: ScoredAim[] = []

  for (const other of world.units) {
    if (other.side === unit.side || other.hp <= 0 || other.id === unit.id) continue
    const cell = world.cells.get(other.id) ?? other.cell
    if (centerDistance(from, cell) > radius) continue
    if (!aggroClear(world, { ...unit, cell: from }, cell)) continue
    const immediate = canStrikeUnit(world, unit, from, other, cell)
    if (attackOnly && !immediate) continue
    const key = `u:${other.id}`
    const access = rankedAccess(immediate, accessOf(world, from, cell))
    if (!access) continue
    if (!immediate && quiet(memory, key, cell, world.field.tick, access === 'immediate' ? 'open' : access)) continue
    const aim: SandAim = { key, label: other.kind, cell, immediate, kind: 'unit', unitId: other.id }
    consider(scored, { ...aim, roleRank: roleRank(world, unit, aim, enemies, blocker?.id ?? null), access, dist: centerDistance(from, cell) })
  }

  if (unit.attackBuildings) {
    for (const building of world.buildings) {
      if (!building.alive || building.side === unit.side || building.cells.length === 0) continue
      let cell: SandCombatCell | null = null
      let bestD = Number.POSITIVE_INFINITY
      for (const candidate of building.cells) {
        const dist = centerDistance(from, candidate)
        if (dist > radius || dist >= bestD) continue
        if (!aggroClear(world, { ...unit, cell: from }, candidate)) continue
        bestD = dist
        cell = candidate
      }
      if (!cell) continue
      const strike = buildingStrikeEndpoint(world, unit, from, building)
      const immediate = strike?.cell !== undefined
      const aimCell = immediate ? strike.cell! : cell
      if (attackOnly && !immediate) continue
      const key = `b:${building.id}`
      const access = rankedAccess(immediate, accessOf(world, from, aimCell))
      if (!access) continue
      if (!immediate && quiet(memory, key, aimCell, world.field.tick, access === 'immediate' ? 'open' : access)) continue
      const aim: SandAim = {
        key, label: building.kind, cell: aimCell, immediate, kind: 'building', buildingId: building.id,
      }
      consider(scored, { ...aim, roleRank: roleRank(world, unit, aim, enemies, blocker?.id ?? null), access, dist: centerDistance(from, cell) })
    }
  }

  if ((world.field.revision ?? 1) < 2 && unit.peelToUnits && scored.some((aim) => aim.kind === 'unit')) {
    const immediateUnit = scored.some((aim) => aim.kind === 'unit' && aim.immediate)
    for (let i = scored.length - 1; i >= 0; i--) {
      const aim = scored[i]!
      if (aim.kind !== 'building') continue
      if (!immediateUnit && aim.immediate) continue
      scored.splice(i, 1)
    }
  }

  scored.sort((a, b) => {
    if (a.immediate !== b.immediate) return a.immediate ? -1 : 1
    if (a.roleRank !== b.roleRank) return a.roleRank - b.roleRank
    const accessRank = (access: ScoredAim['access']) => access === 'immediate' || access === 'open' ? 0 : 1
    if (accessRank(a.access) !== accessRank(b.access)) return accessRank(a.access) - accessRank(b.access)
    if (a.dist !== b.dist) return a.dist - b.dist
    return compareRangedPosition(unit.side, a.cell, b.cell)
  })
  const best = scored[0]
  if (!best) return null
  return {
    key: best.key,
    label: best.label,
    cell: best.cell,
    immediate: best.immediate,
    kind: best.kind,
    unitId: best.unitId,
    buildingId: best.buildingId,
  }
}

export function rememberQuiet(memory: SandUnitMemory, aim: SandAim, tick: number, access: ApproachClass): void {
  memory.quietUntil.set(aim.key, tick + SAND_TARGET_QUIET_TICKS)
  memory.quietCell.set(aim.key, `${aim.cell.x},${aim.cell.y}`)
  memory.quietAccess.set(aim.key, access)
  memory.repeatedFailures = true
}

/** Drop dead units, dead targets, and quiet entries whose time has passed. */
export function pruneSandMemory(
  memory: SandMemory,
  livingUnitIds: ReadonlySet<number>,
  livingBuildingIds: ReadonlySet<string>,
  tick: number,
): void {
  for (const id of memory.keys()) {
    if (!livingUnitIds.has(id)) memory.delete(id)
  }
  for (const row of memory.values()) {
    for (const key of row.quietUntil.keys()) {
      const until = row.quietUntil.get(key) ?? 0
      const stale = key.startsWith('u:')
        ? !livingUnitIds.has(Number(key.slice(2)))
        : key.startsWith('b:')
          ? !livingBuildingIds.has(key.slice(2))
          : true
      if (stale || tick >= until) clearQuiet(row, key)
    }
    row.repeatedFailures = row.failStreak > 0 || row.quietUntil.size > 0
  }
}

export function originExcluded(world: SandWorld, unit: SandCombatUnit): boolean {
  return !advancePermitted(world, unit.side, unit.cell.x, unit.cell.y)
}
