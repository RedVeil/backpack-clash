import type { BuildingKind, UnitKind, UnitOrder, UnitRole } from '../balance'
import {
  isEcoKind,
  isMilitaryKind,
  isTowerKind,
  requireBuilding,
  requireUnit,
  scarCutPercent,
  spawnBatchSize,
} from '../sim/catalog'
import { resolveUnitAttackFields } from '../sim/unitAttackFields'
import type { SimRules } from '../sim/rules'
import type { UnitIntent } from '../sim/types'

/** Short label that fits inside a footprint. */
export function shortLabel(rules: SimRules, kind: BuildingKind): string {
  const full = requireBuilding(rules, kind).label
  if (full.length <= 10) return full
  const parts = full.split(' ')
  if (parts.length > 1) return parts.map((part) => part[0]).join('')
  return full.slice(0, 8)
}

export function buildingTooltip(rules: SimRules, kind: BuildingKind, hp?: number): string {
  const spec = requireBuilding(rules, kind)
  const lines: string[] = [`<strong>${spec.label}</strong>`]
  lines.push(describe(rules, kind))
  const hpText = hp !== undefined ? `${Math.max(0, Math.round(hp))}/${spec.hp}` : `${spec.hp}`
  lines.push(`HP ${hpText}`)
  if (isTowerKind(rules, kind) && spec.damage !== undefined && spec.range !== undefined) {
    lines.push(`DMG ${spec.damage} · Range ${spec.range} · ${spec.interval}s`)
  }
  if (isEcoKind(rules, kind) && spec.goldPulse !== undefined) {
    lines.push(`+${spec.goldPulse} gold / ${spec.interval}s`)
  }
  if (isMilitaryKind(rules, kind) && spec.spawns) {
    const unit = requireUnit(rules, spec.spawns)
    const count = spawnBatchSize(rules, kind)
    lines.push(`Spawns ${count}× ${unit.label} / ${spec.interval}s · Upkeep ${spec.upkeep ?? 0}`)
    lines.push(`Unit HP ${unit.hp} · DMG ${unit.damage} · Spd ${unit.speed}`)
  }
  if (spec.loot > 0) lines.push(`Raid loot ${spec.loot}`)
  if (spec.scars) lines.push(`Can be scarred (−${scarCutPercent(rules)}% output next fight)`)
  return lines.join('<br>')
}

export function unitTooltip(
  rules: SimRules,
  kind: UnitKind,
  hp: number,
  intent: UnitIntent,
  target: string,
): string {
  const spec = requireUnit(rules, kind)
  const combat = resolveUnitAttackFields(rules, spec, spec.role)
  const lines = [
    `<strong>${spec.label}</strong>`,
    `${orderName(spec.order)} · ${roleName(spec.role)}`,
    `Attack ${combat.attackRange} (${combat.attackKind}) · Aggro ${combat.acquisitionRange} · Peel ${spec.peelToUnits ? 'on' : 'off'} · Buildings ${spec.attackBuildings ? 'on' : 'off'}`,
    `HP ${Math.max(0, Math.round(hp))}/${spec.hp}`,
    `DMG ${spec.damage} · ${spec.interval}s · Spd ${spec.speed}`,
  ]
  if (target) {
    const verb = intent === 'engage' ? 'Engaging' : intent === 'assault' ? 'Assaulting' : 'Marching to'
    lines.push(`${verb} ${target}`)
  }
  return lines.join('<br>')
}

function roleName(role: UnitRole): string {
  if (role === 'hq') return 'Role: Keep'
  if (role === 'raid') return 'Role: Raid'
  if (role === 'assault') return 'Role: Assault'
  if (role === 'ranged') return 'Role: Ranged'
  if (role === 'siege') return 'Role: Siege'
  return 'Role: Anti-cavalry'
}

function orderName(order: UnitOrder): string {
  if (order === 'smash') return 'Order: Smash to Keep'
  if (order === 'rush') return 'Order: Rush Keep'
  if (order === 'hunt') return 'Order: Hunt units'
  if (order === 'loot') return 'Order: Loot'
  return 'Order: Siege buildings'
}

function describe(rules: SimRules, kind: BuildingKind): string {
  if (kind === 'keep') return 'Destroy the enemy City Center to win.'
  if (kind === 'wall') return 'Impassable to friendly units; enemies must break through or go around.'
  if (isEcoKind(rules, kind)) return 'Produces gold on a clock during combat.'
  if (isMilitaryKind(rules, kind)) return 'Spawns units at its output facing on a clock.'
  if (isTowerKind(rules, kind)) return 'Static defense. Fires at enemies in range.'
  if (kind === 'smithy' || kind.startsWith('armour') || kind === 'weaponsmith' || kind === 'engineeringWorkshop') {
    return 'Support building (buffs stub — connection field still shown).'
  }
  if (kind === 'temple' || kind === 'hospital' || kind === 'warShrine' || kind === 'sanctuary') {
    return 'Support building (effects stub).'
  }
  if (kind === 'academy') return 'Research building (discoveries stub).'
  return requireBuilding(rules, kind).label
}

/** Buildings that share a connection/buff neighborhood when placing. */
export function linkFamily(rules: SimRules, kind: BuildingKind): string | null {
  if (isEcoKind(rules, kind)) return 'eco'
  if (isMilitaryKind(rules, kind)) return 'army'
  if (isTowerKind(rules, kind) || kind === 'wall') return 'defense'
  if (
    kind === 'smithy' ||
    kind === 'armoury' ||
    kind === 'weaponsmith' ||
    kind === 'engineeringWorkshop' ||
    kind === 'temple' ||
    kind === 'hospital' ||
    kind === 'warShrine' ||
    kind === 'sanctuary' ||
    kind === 'academy'
  ) {
    return 'support'
  }
  return null
}
