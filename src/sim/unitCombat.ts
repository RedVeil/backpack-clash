import type { UnitAttackKind } from '../config/types'
import {
  canMeleeStrikeFootprints,
  withinRangedAttackDistance,
  type LogicalCell,
} from '../battlefield/attack'
import { findRangedBuildingTarget, type RangedEndpoint } from '../battlefield/ranged'
import { unitAttackRangesCombatEnabled } from './battleMode'
import type { SimRules } from './rules'
import { requireUnit } from './catalog'
import type { UnitKind } from '../balance'

export type UnitCombatStats = Readonly<{
  attackRange: number
  acquisitionRange: number
  attackKind: UnitAttackKind
}>

export function unitCombatStats(rules: SimRules, kind: UnitKind): UnitCombatStats {
  const spec = requireUnit(rules, kind)
  return {
    attackRange: spec.attackRange,
    acquisitionRange: spec.acquisitionRange,
    attackKind: spec.attackKind,
  }
}

export type UnitOccupancyView = Readonly<{
  readonly cellsOf: (unit: { readonly cell: LogicalCell }) => readonly LogicalCell[]
  readonly buildingBlocksTile: (x: number, y: number) => boolean
  readonly unitOn: (x: number, y: number) => boolean
}>

export function canUnitDamageUnit(
  attacker: { readonly cell: LogicalCell; readonly kind: UnitKind },
  target: { readonly cell: LogicalCell },
  rules: SimRules,
  view: UnitOccupancyView,
): boolean {
  if (!unitAttackRangesCombatEnabled(rules)) return false
  const stats = unitCombatStats(rules, attacker.kind)
  const from = view.cellsOf(attacker)
  const to = view.cellsOf(target)
  if (stats.attackKind === 'melee') {
    return canMeleeStrikeFootprints(from, to, stats.attackRange, {
      blocksTile: view.buildingBlocksTile,
      unitOn: view.unitOn,
    })
  }
  if (!withinRangedAttackDistance(from, to, stats.attackRange)) return false
  return true
}

export function canUnitDamageUnitWithSight(
  attacker: { readonly cell: LogicalCell; readonly kind: UnitKind; readonly side: 0 | 1 },
  target: { readonly cell: LogicalCell },
  rules: SimRules,
  view: UnitOccupancyView,
  rangedCheck: (origin: RangedEndpoint, target: RangedEndpoint) => boolean,
): boolean {
  if (!canUnitDamageUnit(attacker, target, rules, view)) return false
  const stats = unitCombatStats(rules, attacker.kind)
  if (stats.attackKind === 'melee') return true
  const origin: RangedEndpoint = { x: attacker.cell.x + 0.5, y: attacker.cell.y + 0.5, cell: attacker.cell }
  const targetEndpoint: RangedEndpoint = { x: target.cell.x + 0.5, y: target.cell.y + 0.5, cell: target.cell }
  return rangedCheck(origin, targetEndpoint)
}

export type RangedBuildingStrike = Readonly<{
  building: { readonly id: string; readonly side: 0 | 1; readonly alive: boolean; readonly cells: readonly LogicalCell[] }
  target: RangedEndpoint
}>

export function findRangedUnitBuildingStrike(
  battlefield: Parameters<typeof findRangedBuildingTarget>[0],
  origin: RangedEndpoint,
  building: RangedBuildingStrike['building'],
  terrainRules: Parameters<typeof findRangedBuildingTarget>[3],
  buildingRules: Parameters<typeof findRangedBuildingTarget>[4],
): RangedEndpoint | undefined {
  return findRangedBuildingTarget(battlefield, origin, building, terrainRules, buildingRules)
}