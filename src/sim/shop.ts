import type { ShopKind } from '../balance'
import { shopKindIds } from './catalog'
import type { SimRules } from './rules'
import { shippedRules } from './rules'
import type { ShopState } from './types'

export function catalogueShop(rules?: SimRules): ShopState {
  return { kinds: shopKindIds(rules ?? shippedRules()) as ShopKind[] }
}

export function isShopKind(kind: string, rules?: SimRules): kind is ShopKind {
  return shopKindIds(rules ?? shippedRules()).includes(kind)
}
