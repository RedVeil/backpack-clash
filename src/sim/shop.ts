import { SHOP_KINDS, type ShopKind } from '../balance'
import type { ShopState } from './types'

export function catalogueShop(): ShopState {
  return { kinds: [...SHOP_KINDS] }
}

export function isShopKind(kind: string): kind is ShopKind {
  return (SHOP_KINDS as readonly string[]).includes(kind)
}
