import { balance, type BuildingKind, type UpgradeBase } from '../balance'
import type { City, PlacedBuilding } from './types'

export type UpgradeOption = {
  into: BuildingKind
  cost: number
  label: string
}

export function upgradeOptions(kind: BuildingKind): UpgradeOption[] {
  if (!(kind in balance.upgrades)) return []
  const rows = balance.upgrades[kind as UpgradeBase]
  return rows.map((row) => ({
    into: row.into,
    cost: row.cost,
    label: balance.buildings[row.into].label,
  }))
}

export function canUpgrade(city: City, buildingId: string, into: BuildingKind): boolean {
  const building = city.buildings.find((entry) => entry.id === buildingId)
  if (!building) return false
  const option = upgradeOptions(building.kind).find((row) => row.into === into)
  if (!option) return false
  return city.gold >= option.cost
}

/** Permanent specialization; footprint stays the same for this catalogue. */
export function upgradeBuilding(city: City, buildingId: string, into: BuildingKind): City | null {
  const building = city.buildings.find((entry) => entry.id === buildingId)
  if (!building) return null
  const option = upgradeOptions(building.kind).find((row) => row.into === into)
  if (!option || city.gold < option.cost) return null
  const buildings = city.buildings.map((entry) =>
    entry.id === buildingId ? ({ ...entry, kind: into } satisfies PlacedBuilding) : entry,
  )
  return { ...city, gold: city.gold - option.cost, buildings }
}
