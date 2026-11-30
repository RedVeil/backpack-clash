import { describe, expect, it } from 'vitest'
import { SHOP_KINDS } from '../balance'
import { catalogueShop, isShopKind } from './shop'

describe('shop', () => {
  it('exposes the full deterministic catalogue', () => {
    const shop = catalogueShop()
    expect(shop.kinds).toEqual([...SHOP_KINDS])
    expect(shop.kinds.length).toBeGreaterThan(8)
    expect(isShopKind('barracks')).toBe(true)
    expect(isShopKind('guardhouse')).toBe(false)
    expect(isShopKind('gate')).toBe(false)
    expect(shop.kinds).not.toContain('gate')
  })
})
