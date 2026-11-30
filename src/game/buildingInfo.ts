import {
  balance,
  engageRangeFor,
  isEcoKind,
  isMilitaryKind,
  isTowerKind,
  spawnBatchSize,
  type BuildingKind,
  type UnitKind,
  type UnitOrder,
  type UnitRole,
} from '../balance'
import type { UnitIntent } from '../sim/types'

/** Short label that fits inside a footprint. */
export function shortLabel(kind: BuildingKind): string {
  const full = balance.buildings[kind].label
  if (full.length <= 10) return full
  const parts = full.split(' ')
  if (parts.length > 1) return parts.map((part) => part[0]).join('')
  return full.slice(0, 8)
}

export function buildingTooltip(kind: BuildingKind, hp?: number): string {
  const spec = balance.buildings[kind]
  const lines: string[] = [`<strong>${spec.label}</strong>`]
  lines.push(describe(kind))
  const hpText = hp !== undefined ? `${Math.max(0, Math.round(hp))}/${spec.hp}` : `${spec.hp}`
  lines.push(`HP ${hpText}`)
  if (isTowerKind(kind) && 'damage' in spec && 'range' in spec) {
    lines.push(`DMG ${spec.damage} · Range ${spec.range} · ${spec.interval}s`)
  }
  if (isEcoKind(kind) && 'goldPulse' in spec) {
    lines.push(`+${spec.goldPulse} gold / ${spec.interval}s`)
  }
  if (isMilitaryKind(kind) && 'spawns' in spec && spec.spawns) {
    const unit = balance.units[spec.spawns]
    const count = spawnBatchSize(kind)
    lines.push(
      `Spawns ${count}× ${unit.label} / ${spec.interval}s · Upkeep ${'upkeep' in spec ? spec.upkeep : 0}`,
    )
    lines.push(`Unit HP ${unit.hp} · DMG ${unit.damage} · Spd ${unit.speed}`)
  }
  if (spec.loot > 0) lines.push(`Raid loot ${spec.loot}`)
  if (spec.scars) lines.push('Can be scarred (−25% output next fight)')
  return lines.join('<br>')
}

export function unitTooltip(kind: UnitKind, hp: number, intent: UnitIntent, target: string): string {
  const spec = balance.units[kind]
  const lines = [
    `<strong>${spec.label}</strong>`,
    `${orderName(spec.order)} · ${roleName(spec.role)}`,
    `Aggro ${engageRangeFor(spec.role)} · Peel ${spec.peelToUnits ? 'on' : 'off'} · Buildings ${spec.attackBuildings ? 'on' : 'off'}`,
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

function describe(kind: BuildingKind): string {
  if (kind === 'keep') return 'Destroy the enemy City Center to win.'
  if (kind === 'wall') return 'Impassable to friendly units; enemies must break through or go around.'
  if (isEcoKind(kind)) return 'Produces gold on a clock during combat.'
  if (isMilitaryKind(kind)) return 'Spawns units at its output facing on a clock.'
  if (isTowerKind(kind)) return 'Static defense. Fires at enemies in range.'
  if (kind === 'smithy' || kind.startsWith('armour') || kind === 'weaponsmith' || kind === 'engineeringWorkshop') {
    return 'Support building (buffs stub — connection field still shown).'
  }
  if (kind === 'temple' || kind === 'hospital' || kind === 'warShrine' || kind === 'sanctuary') {
    return 'Support building (effects stub).'
  }
  if (kind === 'academy') return 'Research building (discoveries stub).'
  return balance.buildings[kind].label
}

/** Buildings that share a connection/buff neighborhood when placing. */
export function linkFamily(kind: BuildingKind): string | null {
  if (isEcoKind(kind)) return 'eco'
  if (isMilitaryKind(kind)) return 'army'
  if (isTowerKind(kind) || kind === 'wall') return 'defense'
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
