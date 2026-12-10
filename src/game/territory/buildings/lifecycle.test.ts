/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import { priceForTerritory } from '../../../market'
import { TerritoryCamera } from '../camera'
import { tileCenter, worldToScreen } from '../coordinates'
import { createTerritoryFixture, placementForOffer } from '../fixtures'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import buildingsModule from './module'
import type { ShopKind } from '../../../balance'
import { shopCategory } from './categories'

function legalWallTile(h: ReturnType<typeof dualHarness>) {
  for (let y = -8; y < 12; y++) {
    for (let x = -8; x < 12; x++) {
      const quote = h.buildings.evaluate({ type: 'placeBuilding', kind: 'wall', x, y, rot: 0, facing: 0 })
      if (quote.legal) return { x, y }
    }
  }
  throw new Error('No legal wall tile')
}

function dualHarness() {
  const run = createTerritoryFixture('small')
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  const status = vi.fn()
  const modeChanged = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  const hud = new Map<string, Map<'tools' | 'panel', HTMLElement>>()
  const mountHud = (owner: string, slot: 'tools' | 'panel') => {
    const owned = hud.get(owner) ?? new Map()
    let node = owned.get(slot)
    if (!node) {
      node = document.createElement('div')
      owned.set(slot, node)
    }
    hud.set(owner, owned)
    return node
  }
  let buildings!: InteractionContext<'buildings'>
  let market!: InteractionContext<'market'>
  let marketRunChanges = 0
  const modules: TerritoryModule[] = [
    {
      id: 'buildings',
      mount(context) {
        buildings = context as InteractionContext<'buildings'>
        return buildingsModule.mount(context as InteractionContext<'buildings'>)
      },
    },
    {
      id: 'market',
      mount(context) {
        market = context as InteractionContext<'market'>
        return {
          onRunChange() {
            marketRunChanges++
          },
        }
      },
    },
  ]
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun: vi.fn(),
    renderCamera: vi.fn(),
    modeChanged,
    showStatus: status,
    renderOverlays(layers) {
      drawn = [...layers].map((layer) => [...layer]).filter((layer) => layer.length > 0)
    },
    mountHud,
    unmountHud: vi.fn(),
  }, modules)
  const screenAt = (tile: { x: number; y: number }) => worldToScreen(tileCenter(tile, 16), camera.view)
  return { buildings, market, host, status, drawn: () => drawn, screenAt, modeChanged, get marketRunChanges() { return marketRunChanges } }
}

function shopDock() {
  return document.querySelector('[data-shop-dock]') as HTMLElement
}

function selectShopKind(h: ReturnType<typeof dualHarness>, kind: ShopKind) {
  const dock = shopDock()
  const cat = shopCategory(h.buildings.run.rules, kind)
  const catBtn = dock.querySelector<HTMLButtonElement>(`[data-category="${cat}"]`)!
  if (catBtn.getAttribute('aria-expanded') !== 'true') catBtn.click()
  dock.querySelector<HTMLButtonElement>(`[data-kind="${kind}"]`)!.click()
}

describe('buildings mode lifecycle', () => {
  it('keeps a shop placement session across inspect → building-placement transition', () => {
    const h = dualHarness()
    expect(h.host.mode).toBe('inspect')
    selectShopKind(h, 'farm')
    expect(h.host.mode).toBe('building-placement')
    const farmBtn = shopDock().querySelector<HTMLButtonElement>('[data-kind="farm"]')!
    expect(farmBtn.getAttribute('aria-pressed')).toBe('true')
    h.host.move(h.screenAt({ x: 3, y: 2 }))
    expect(h.drawn().some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.host.dispose()
  })

  it('arms placement from another module after switching back', () => {
    const h = dualHarness()
    h.market.activate('parcel-placement')
    expect(h.host.mode).toBe('parcel-placement')
    selectShopKind(h, 'wall')
    expect(h.host.mode).toBe('building-placement')
    expect(shopDock().querySelector('[data-kind="wall"]')?.getAttribute('aria-pressed')).toBe('true')
    h.host.dispose()
  })

  it('starts repositioning after inspect selection without losing the move session', () => {
    const h = dualHarness()
    const farm = h.buildings.run.city.buildings.find((b) => b.kind === 'farm')!
    h.host.click(h.screenAt(farm.cells[0]!), h.host.inputVersion)
    const reposition = [...h.buildings.mountHud('panel').querySelectorAll('button')].find((el) => el.textContent?.includes('Reposition'))
    reposition!.click()
    expect(h.host.mode).toBe('building-placement')
    h.host.move(h.screenAt({ x: farm.x + 1, y: farm.y }))
    expect(h.drawn().some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.host.dispose()
  })

  it('cancels placement on escape without changing city state', () => {
    const h = dualHarness()
    const count = h.buildings.run.city.buildings.length
    selectShopKind(h, 'farm')
    h.host.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    expect(h.host.mode).toBe('inspect')
    expect(h.buildings.run.city.buildings.length).toBe(count)
    expect(shopDock().querySelector('[data-kind="farm"]')?.getAttribute('aria-pressed')).toBe('false')
    h.host.dispose()
  })

  it('ignores the facing hotkey during a building move session', () => {
    const h = dualHarness()
    const farm = h.buildings.run.city.buildings.find((b) => b.kind === 'farm')!
    h.host.click(h.screenAt(farm.cells[0]!), h.host.inputVersion)
    const reposition = [...h.buildings.mountHud('panel').querySelectorAll('button')].find((el) => el.textContent?.includes('Reposition'))
    reposition!.click()
    expect(h.host.key({ key: 'f', repeat: false, shift: false, alt: false, ctrl: false, meta: false })).toBe(false)
    h.host.dispose()
  })

  it('restores placement preview after pointer leave using the saved anchor', () => {
    const h = dualHarness()
    selectShopKind(h, 'barracks')
    const tile = { x: 2, y: 0 }
    h.host.move(h.screenAt(tile))
    expect(h.drawn().some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.host.move(null)
    expect(h.drawn().flat().some((o) => o.type === 'placement')).toBe(false)
    h.host.move(h.screenAt(tile))
    expect(h.drawn().some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.host.dispose()
  })

  it('rotates from the HUD using the last map anchor after the pointer leaves', () => {
    const h = dualHarness()
    selectShopKind(h, 'barracks')
    const tile = { x: 2, y: 0 }
    h.host.move(h.screenAt(tile))
    const before = h.drawn()
    h.host.move(null)
    h.host.key({ key: 'r', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    expect(h.drawn()).not.toEqual(before)
    h.host.dispose()
  })

  it('stays passive while another module owns the mode during run updates', () => {
    const h = dualHarness()
    selectShopKind(h, 'farm')
    h.host.move(h.screenAt({ x: 3, y: 2 }))
    expect(h.drawn().some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.market.activate('parcel-placement')
    expect(h.host.mode).toBe('parcel-placement')
    expect(h.drawn().every((layer) => !layer.some((o) => o.type === 'placement'))).toBe(true)
    const offer = h.market.run.market.state.offers[0]!
    const quote = priceForTerritory(offer.tiles, h.market.run.city.territory, h.market.run.rules.territory.procedural!.pricing)
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const place = placementForOffer(h.market.run, offer.id)
    const bought = h.market.execute({
      type: 'buyParcel',
      offerId: offer.id,
      ...place,
      expectedPrice: quote.price,
    })
    expect(bought.ok).toBe(true)
    if (!bought.ok) return
    const gold = shopDock().querySelector('.territory-buildings-gold')
    expect(gold?.textContent).toBe(`Gold ${h.buildings.run.city.gold}`)
    h.host.dispose()
  })

  it('allows repeated wall placement without returning to inspect', () => {
    const h = dualHarness()
    selectShopKind(h, 'wall')
    const tile = legalWallTile(h)
    const before = h.buildings.run.city.buildings.length
    h.host.move(h.screenAt(tile))
    h.host.click(h.screenAt(tile), h.host.inputVersion)
    expect(h.buildings.run.city.buildings.length).toBe(before + 1)
    expect(h.host.mode).toBe('building-placement')
    expect(shopDock().querySelector('[data-kind="wall"]')?.getAttribute('aria-pressed')).toBe('true')
    h.host.dispose()
  })
})