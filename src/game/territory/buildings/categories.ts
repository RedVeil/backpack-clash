import type { ShopKind } from '../../../balance'
import { requireBuilding } from '../../../sim/catalog'
import type { SimRules } from '../../../sim/rules'
import { linkFamily } from '../../buildingInfo'

export type ShopCategoryId = 'eco' | 'army' | 'defense' | 'support' | 'other'

const LABELS: Record<ShopCategoryId, string> = {
  eco: 'Economy',
  army: 'Military',
  defense: 'Defense',
  support: 'Support',
  other: 'Other',
}

export function shopCategory(rules: SimRules, kind: ShopKind): ShopCategoryId {
  const family = linkFamily(rules, kind)
  if (family === 'eco') return 'eco'
  if (family === 'army') return 'army'
  if (family === 'defense') return 'defense'
  if (family === 'support') return 'support'
  return 'other'
}

export function categoryLabel(id: ShopCategoryId): string {
  return LABELS[id]
}

export function groupedShopKinds(rules: SimRules, kinds: readonly ShopKind[]): { id: ShopCategoryId; label: string; kinds: ShopKind[] }[] {
  const order: ShopCategoryId[] = ['eco', 'army', 'defense', 'support', 'other']
  const buckets = new Map<ShopCategoryId, ShopKind[]>()
  for (const id of order) buckets.set(id, [])
  for (const kind of kinds) {
    buckets.get(shopCategory(rules, kind))!.push(kind)
  }
  return order
    .map((id) => ({ id, label: categoryLabel(id), kinds: buckets.get(id)! }))
    .filter((group) => group.kinds.length > 0)
}

export function shopPriceLabel(rules: SimRules, kind: ShopKind): string {
  return String(requireBuilding(rules, kind).cost)
}