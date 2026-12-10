/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest'
import { createTerritoryFixture } from '../fixtures'
import { mountBuildingShop } from './shopView'

describe('building shop category bar', () => {
  it('expands one category row at a time and arms selection without collapsing', () => {
    const run = createTerritoryFixture('small')
    const controller = new AbortController()
    let armed: string | null = null
    const shop = mountBuildingShop({
      onSelect(kind) {
        armed = kind
      },
    }, controller.signal)
    document.body.append(shop.dock)
    shop.sync(run, null, true)
    const categories = [...shop.dock.querySelectorAll<HTMLButtonElement>('.territory-buildings-shop-category')]
    expect(categories.length).toBeGreaterThan(0)
    categories[0]!.click()
    expect(categories[0]!.getAttribute('aria-expanded')).toBe('true')
    expect((shop.dock.querySelector('.territory-buildings-shop-expanded') as HTMLElement).hidden).toBe(false)
    const item = shop.dock.querySelector<HTMLButtonElement>('.territory-buildings-shop-item')
    expect(item).toBeTruthy()
    item!.click()
    expect(armed).toBe(item!.dataset.kind)
    expect(categories[0]!.getAttribute('aria-expanded')).toBe('true')
    categories[0]!.click()
    expect(categories[0]!.getAttribute('aria-expanded')).toBe('false')
    categories[1]!.click()
    expect(categories[1]!.getAttribute('aria-expanded')).toBe('true')
    expect(categories[0]!.getAttribute('aria-expanded')).toBe('false')
    controller.abort()
    shop.dock.remove()
  })
})