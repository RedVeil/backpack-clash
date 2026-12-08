import type { BuildingKind } from '../balance'
import { requireBuilding } from './catalog'
import type { SimRules } from './rules'
import { shippedRules } from './rules'
import type { City, PlacedBuilding } from './types'

export type UpgradeOption = {
  into: BuildingKind
  cost: number
  label: string
}

export function upgradeOptions(kind: BuildingKind, rules?: SimRules): UpgradeOption[] {
  const active = rules ?? shippedRules()
  const rows = active.config.upgrades[kind]
  if (!rows) return []
  return rows.map((row) => ({
    into: row.into as BuildingKind,
    cost: row.cost,
    label: requireBuilding(active, row.into).label,
  }))
}

export function canUpgrade(city: City, buildingId: string, into: BuildingKind, rules?: SimRules): boolean {
  const building = city.buildings.find((entry) => entry.id === buildingId)
  if (!building) return false
  const option = upgradeOptions(building.kind, rules).find((row) => row.into === into)
  if (!option) return false
  return city.gold >= option.cost
}

/** Permanent specialization; footprint stays the same for this catalogue. */
export function upgradeBuilding(
  city: City,
  buildingId: string,
  into: BuildingKind,
  rules?: SimRules,
): City | null {
  const building = city.buildings.find((entry) => entry.id === buildingId)
  if (!building) return null
  const option = upgradeOptions(building.kind, rules).find((row) => row.into === into)
  if (!option || city.gold < option.cost) return null
  const buildings = city.buildings.map((entry) =>
    entry.id === buildingId ? ({ ...entry, kind: into } satisfies PlacedBuilding) : entry,
  )
  return { ...city, gold: city.gold - option.cost, buildings }
}
