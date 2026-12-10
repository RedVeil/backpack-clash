import { isEcoKind, isMilitaryKind, isTowerKind, requireBuilding } from './catalog'
import type { SimRules } from './rules'
import { shippedRules } from './rules'
import type { PlacedBuilding } from './types'

function use(rules?: SimRules): SimRules {
  return rules ?? shippedRules()
}

function goldPulseOf(rules: SimRules, kind: string): number {
  return requireBuilding(rules, kind).goldPulse ?? 0
}

function intervalOf(rules: SimRules, kind: string): number {
  return requireBuilding(rules, kind).interval ?? 0
}

function upkeepOf(rules: SimRules, kind: string): number {
  return requireBuilding(rules, kind).upkeep ?? 0
}

function damageOf(rules: SimRules, kind: string): number {
  return requireBuilding(rules, kind).damage ?? 0
}

function rangeOf(rules: SimRules, kind: string): number {
  return requireBuilding(rules, kind).range ?? 0
}

/** Scarred eco buildings keep interval, yield × scarYield. */
export function ecoPulseGold(building: PlacedBuilding, rules?: SimRules): number {
  const active = use(rules)
  if (!isEcoKind(active, building.kind)) return 0
  const full = goldPulseOf(active, building.kind)
  if (!building.scarred) return full
  return Math.floor(full * active.scarYield)
}

export function pulseInterval(building: Pick<PlacedBuilding, 'kind'>, rules?: SimRules): number {
  return intervalOf(use(rules), building.kind)
}

export function militaryUpkeep(building: PlacedBuilding, rules?: SimRules): number {
  const active = use(rules)
  if (!isMilitaryKind(active, building.kind)) return 0
  return upkeepOf(active, building.kind)
}

/** Scarred military accumulates fractional spawn charge (0.75 per pulse at the shipped yield). */
export function spawnChargeGain(building: PlacedBuilding, rules?: SimRules): number {
  const active = use(rules)
  if (!isMilitaryKind(active, building.kind)) return 0
  return building.scarred ? active.scarYield : 1
}

export function towerRange(building: Pick<PlacedBuilding, 'kind'>, rules?: SimRules): number {
  const active = use(rules)
  if (!isTowerKind(active, building.kind)) return 0
  return rangeOf(active, building.kind)
}

export function towerDamage(building: Pick<PlacedBuilding, 'kind' | 'scarred'>, rules?: SimRules): number {
  const active = use(rules)
  if (!isTowerKind(active, building.kind)) return 0
  const full = damageOf(active, building.kind)
  if (!building.scarred) return full
  return Math.floor(full * active.scarYield)
}

export function towerInterval(building: PlacedBuilding, rules?: SimRules): number {
  const active = use(rules)
  if (!isTowerKind(active, building.kind)) return 0
  return intervalOf(active, building.kind)
}

export function raidLootFor(kind: string, rules?: SimRules): number {
  return requireBuilding(use(rules), kind).loot
}
