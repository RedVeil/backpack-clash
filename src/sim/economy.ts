import { balance, isEcoKind, isMilitaryKind, isTowerKind, type BuildingKind } from '../balance'
import type { PlacedBuilding } from './types'

function goldPulseOf(kind: BuildingKind): number {
  const spec = balance.buildings[kind]
  return 'goldPulse' in spec && spec.goldPulse !== undefined ? spec.goldPulse : 0
}

function intervalOf(kind: BuildingKind): number {
  const spec = balance.buildings[kind]
  return 'interval' in spec && spec.interval !== undefined ? spec.interval : 0
}

function upkeepOf(kind: BuildingKind): number {
  const spec = balance.buildings[kind]
  return 'upkeep' in spec && spec.upkeep !== undefined ? spec.upkeep : 0
}

function damageOf(kind: BuildingKind): number {
  const spec = balance.buildings[kind]
  return 'damage' in spec && spec.damage !== undefined ? spec.damage : 0
}

function rangeOf(kind: BuildingKind): number {
  const spec = balance.buildings[kind]
  return 'range' in spec && spec.range !== undefined ? spec.range : 0
}

/** Scarred eco buildings keep interval, yield × scarYield. */
export function ecoPulseGold(building: PlacedBuilding): number {
  if (!isEcoKind(building.kind)) return 0
  const full = goldPulseOf(building.kind)
  if (!building.scarred) return full
  return Math.floor(full * balance.scarYield)
}

export function pulseInterval(building: PlacedBuilding): number {
  return intervalOf(building.kind)
}

export function militaryUpkeep(building: PlacedBuilding): number {
  if (!isMilitaryKind(building.kind)) return 0
  return upkeepOf(building.kind)
}

/** Scarred military accumulates fractional spawn charge (0.75 per pulse). */
export function spawnChargeGain(building: PlacedBuilding): number {
  if (!isMilitaryKind(building.kind)) return 0
  return building.scarred ? balance.scarYield : 1
}

export function towerRange(building: PlacedBuilding): number {
  if (!isTowerKind(building.kind)) return 0
  return rangeOf(building.kind)
}

export function towerDamage(building: PlacedBuilding): number {
  if (!isTowerKind(building.kind)) return 0
  const full = damageOf(building.kind)
  if (!building.scarred) return full
  return Math.floor(full * balance.scarYield)
}

export function towerInterval(building: PlacedBuilding): number {
  if (!isTowerKind(building.kind)) return 0
  return intervalOf(building.kind)
}

export function raidLootFor(kind: BuildingKind): number {
  return balance.buildings[kind].loot
}
