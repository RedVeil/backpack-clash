import type { BuildingKind } from '../../../balance'
import {
  isEcoKind,
  isMilitaryKind,
  isTowerKind,
  requireBuilding,
  requireUnit,
  spawnBatchSize,
} from '../../../sim/catalog'
import type { SimRules } from '../../../sim/rules'

/** One-line stats for shop cards and the inspector. Omits unfinished synergy/food systems. */
export function buildingStatLine(rules: SimRules, kind: BuildingKind): string {
  const spec = requireBuilding(rules, kind)
  if (kind === 'wall') return 'Blocks units'
  if (isEcoKind(rules, kind) && spec.goldPulse !== undefined) {
    return `+${spec.goldPulse} gold / ${spec.interval}s`
  }
  if (isTowerKind(rules, kind) && spec.damage !== undefined && spec.range !== undefined) {
    return `DMG ${spec.damage} · range ${spec.range} · ${spec.interval}s`
  }
  if (isMilitaryKind(rules, kind) && spec.spawns) {
    const unit = requireUnit(rules, spec.spawns)
    const count = spawnBatchSize(rules, kind)
    return `${count}× ${unit.label} / ${spec.interval}s`
  }
  if (spec.hp !== undefined) return `HP ${spec.hp}`
  return spec.label
}