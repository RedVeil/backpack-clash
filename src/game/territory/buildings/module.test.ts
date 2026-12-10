/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import type { ShopKind } from '../../../balance'
import { priceForTerritory } from '../../../market'
import { buildingOutput } from '../../../sim/facing'
import { ownedTiles } from '../../../territory'
import { TerritoryCamera } from '../camera'
import { footprintAt, tileCenter, worldToScreen } from '../coordinates'
import { createTerritoryFixture, placementForOffer } from '../fixtures'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import buildingsModule from './module'
import { shopCategory } from './categories'

function fullHarness(fixture: 'small' | 'expanded' = 'small') {
  const run = createTerritoryFixture(fixture)
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  const renderRun = vi.fn()
  const status = vi.fn()
  const unmountHud = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  const hud = new Map<'tools' | 'panel', HTMLElement>()
  const mountHud = (_owner: string, slot: 'tools' | 'panel') => {
    let node = hud.get(slot)
    if (!node) {
      node = document.createElement('div')
      hud.set(slot, node)
    }
    return node
  }
  let buildings!: InteractionContext<'buildings'>
  const wrapped: TerritoryModule = {
    id: 'buildings',
    mount(context) {
      buildings = context as InteractionContext<'buildings'>
      return buildingsModule.mount(context as InteractionContext<'buildings'>)
    },
  }
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun,
    renderCamera: vi.fn(),
    modeChanged: vi.fn(),
    showStatus: status,
    renderOverlays(layers) {
      drawn = [...layers].map((layer) => [...layer]).filter((layer) => layer.length > 0)
    },
    mountHud,
    unmountHud,
  }, [wrapped])
  const screenAt = (tile: { x: number; y: number }) => worldToScreen(tileCenter(tile, 16), camera.view)
  return {
    buildings,
    host,
    status,
    run,
    hud,
    unmountHud,
    screenAt,
    get drawn() {
      return drawn
    },
    renderRun,
  }
}

const esc = { key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false }

function legalPlacement(h: ReturnType<typeof fullHarness>, kind: ShopKind) {
  const rots = [0, 1, 2, 3] as const
  for (const rot of rots) {
    for (let y = -8; y < 12; y++) {
      for (let x = -8; x < 12; x++) {
        const quote = h.buildings.evaluate({ type: 'placeBuilding', kind, x, y, rot, facing: 0 })
        if (quote.legal) return { x, y, rot, quote }
      }
    }
  }
  throw new Error(`No legal tile for ${kind}`)
}

function legalMove(h: ReturnType<typeof fullHarness>, buildingId: string, rot: 0 | 1 | 2 | 3) {
  for (let y = -8; y < 12; y++) {
    for (let x = -8; x < 12; x++) {
      const quote = h.buildings.evaluate({ type: 'moveBuilding', buildingId, x, y, rot })
      if (quote.legal) return { x, y, quote }
    }
  }
  throw new Error(`No legal move for ${buildingId}`)
}

describe('buildings territory module', () => {
  it('populates the shop and marks every kind unaffordable at zero gold', () => {
    const h = fullHarness()
    const dock = shopDock()
    let total = 0
    for (const cat of dock.querySelectorAll<HTMLButtonElement>('.territory-buildings-shop-category')) {
      cat.click()
      total += dock.querySelectorAll('.territory-buildings-shop-item').length
    }
    expect(total).toBe(h.run.shop.kinds.length)
    h.run.city.gold = 0
    h.buildings.activate('building-placement')
    h.buildings.activate('inspect')
    selectShopKind(h, 'farm')
    const farm = dock.querySelector<HTMLButtonElement>('[data-kind="farm"]')!
    expect(farm.disabled).toBe(true)
    h.host.dispose()
  })

  it('previews and places a building through evaluate and execute', () => {
    const h = fullHarness('small')
    const kind = 'wall'
    h.buildings.activate('building-placement')
    selectShopKind(h, kind)
    const tile = legalPlacement(h, kind)
    h.host.move(h.screenAt(tile))
    const countBefore = h.buildings.run.city.buildings.length
    h.host.click(h.screenAt(tile), h.host.inputVersion)
    expect(h.buildings.run.city.buildings.length).toBe(countBefore + 1)
    h.host.dispose()
  })

  it('highlights irregular footprints and ignores empty corners when selecting', () => {
    const h = fullHarness('expanded')
    const barracks = h.run.city.buildings.find((b) => b.kind === 'barracks')!
    const occupied = new Set(barracks.cells.map((c) => `${c.x},${c.y}`))
    const deltas = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }] as const
    let emptyCorner: { x: number; y: number } | null = null
    for (const cell of barracks.cells) {
      for (const delta of deltas) {
        const probe = { x: cell.x + delta.x, y: cell.y + delta.y }
        if (!occupied.has(`${probe.x},${probe.y}`)) {
          emptyCorner = probe
          break
        }
      }
      if (emptyCorner) break
    }
    expect(emptyCorner).toBeTruthy()
    expect(footprintAt(h.run.city.buildings, emptyCorner!)).toBeNull()
    h.buildings.activate('inspect')
    h.host.click(h.screenAt(emptyCorner!), h.host.inputVersion)
    expect(h.buildings.selection).toBeNull()
    h.host.click(h.screenAt(barracks.cells[0]!), h.host.inputVersion)
    expect(h.buildings.selection).toEqual({ type: 'building', id: barracks.id })
    h.host.dispose()
  })

  it('rotates placement with R and rejects manual facing on authored outputs', () => {
    const h = fullHarness('small')
    const barracks = h.run.city.buildings.find((b) => b.kind === 'barracks')!
    h.buildings.activate('building-placement')
    selectShopKind(h, 'wall')
    const tile = legalPlacement(h, 'wall')
    h.host.move(h.screenAt(tile))
    expect(h.host.key({ ...esc, key: 'r' })).toBe(true)
    const facing = h.buildings.evaluate({ type: 'setOutputDirection', buildingId: barracks.id, facing: 1 })
    expect(facing.code).toBe('output-direction-fixed')
    h.host.dispose()
  })

  it('repositions through move preview without removing the source until accept', () => {
    const h = fullHarness('expanded')
    const farm = h.run.city.buildings.find((b) => b.kind === 'farm')!
    const before = farm.cells.map((c) => ({ ...c }))
    h.buildings.activate('inspect')
    h.host.click(h.screenAt(farm.cells[0]!), h.host.inputVersion)
    const reposition = [...panelInspector(h).querySelectorAll('button')].find((el) => el.textContent?.includes('Reposition'))
    reposition!.click()
    const dest = legalMove(h, farm.id, farm.rot)
    h.host.move(h.screenAt(dest))
    expect(h.buildings.run.city.buildings.find((b) => b.id === farm.id)!.cells).toEqual(before)
    h.host.click(h.screenAt(dest), h.host.inputVersion)
    expect(h.buildings.run.city.buildings.find((b) => b.id === farm.id)!.x).toBe(dest.x)
    h.host.dispose()
  })

  it('upgrades the selected building when affordable', () => {
    const h = fullHarness()
    const barracks = h.run.city.buildings.find((b) => b.kind === 'barracks')!
    h.host.click(h.screenAt(barracks.cells[0]!), h.host.inputVersion)
    const into = 'guardhouse'
    const button = [...panelInspector(h).querySelectorAll('button')].find((el) => el.textContent?.includes('Guardhouse'))
    expect(button).toBeTruthy()
    button!.dispatchEvent(new Event('click'))
    expect(h.buildings.run.city.buildings.find((b) => b.id === barracks.id)!.kind).toBe(into)
    h.host.dispose()
  })

  it('cancels on escape and clears placement overlays without changing the city', () => {
    const h = fullHarness()
    const count = h.buildings.run.city.buildings.length
    h.buildings.activate('building-placement')
    selectShopKind(h, 'wall')
    h.buildings.preview.replace([{ type: 'placement', cells: [{ x: 0, y: 0 }], valid: false, shape: 'building' }])
    h.host.key(esc)
    expect(h.host.mode).toBe('inspect')
    expect(h.buildings.run.city.buildings.length).toBe(count)
    expect(h.drawn.length).toBe(0)
    h.host.dispose()
  })

  it('reconciles selection and shop when another module changes the run', () => {
    const h = fullHarness('small')
    const farm = h.run.city.buildings.find((b) => b.kind === 'farm')!
    h.host.click(h.screenAt(farm.cells[0]!), h.host.inputVersion)
    const offer = h.buildings.run.market.state.offers[0]!
    const price = priceForTerritory(offer.tiles, h.buildings.run.city.territory, h.buildings.run.rules.territory.procedural!.pricing)
    expect(price.ok).toBe(true)
    if (!price.ok) return
    const place = placementForOffer(h.buildings.run, offer.id)
    const bought = h.buildings.execute({
      type: 'buyParcel',
      offerId: offer.id,
      ...place,
      expectedPrice: price.price,
    })
    expect(bought.ok).toBe(true)
    if (!bought.ok) return
    expect(h.buildings.run.city.gold).toBe(bought.run.city.gold)
    expect(h.buildings.selection?.type === 'building' && h.buildings.selection.id).toBe(farm.id)
    h.host.dispose()
    expect(h.unmountHud).toHaveBeenCalled()
  })

  it('shows military output from evaluate on negative territory coordinates', () => {
    const h = fullHarness('expanded')
    const west = ownedTiles(h.run.city.territory).find((tile) => tile.x < 0)
    expect(west).toBeDefined()
    const anchor = { x: west!.x, y: west!.y }
    const quote = h.buildings.evaluate({ type: 'placeBuilding', kind: 'wall', ...anchor, rot: 0, facing: 0 })
    expect(quote.footprint?.some((cell) => cell.x < 0)).toBe(true)
    const placed = h.buildings.execute({ type: 'placeBuilding', kind: 'wall', ...anchor, rot: 0, facing: 0 })
    expect(placed.ok).toBe(true)
    const barracks = h.run.city.buildings.find((b) => b.kind === 'barracks')!
    const preview = h.buildings.evaluate({
      type: 'moveBuilding',
      buildingId: barracks.id,
      x: barracks.x,
      y: barracks.y,
      rot: barracks.rot,
    })
    expect(preview.output).toEqual(buildingOutput(barracks, h.buildings.run.rules))
    h.host.dispose()
  })
})

function shopDock() {
  return document.querySelector('[data-shop-dock]') as HTMLElement
}

function selectShopKind(h: ReturnType<typeof fullHarness>, kind: ShopKind) {
  const dock = shopDock()
  const cat = shopCategory(h.run.rules, kind)
  const catBtn = dock.querySelector<HTMLButtonElement>(`[data-category="${cat}"]`)!
  if (catBtn.getAttribute('aria-expanded') !== 'true') catBtn.click()
  dock.querySelector<HTMLButtonElement>(`[data-kind="${kind}"]`)!.click()
}

function panelInspector(h: ReturnType<typeof fullHarness>) {
  return h.hud.get('panel')!.querySelector('.territory-buildings-inspector')!
}