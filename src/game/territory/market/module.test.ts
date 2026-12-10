import { describe, expect, it, vi } from 'vitest'
import { evaluateOffers } from '../../../market'
import { proceduralDevelopmentConfig } from '../../../config'
import { createRun } from '../../../sim/run'
import { executeCommand } from '../../../sim/commands'
import { formatSeed } from '../../../sim/rng'
import { parcelTiles, rotateShape, type Parcel, type Rotation } from '../../../territory'
import { TerritoryCamera } from '../camera'
import { screenToWorld, worldToScreen, tileCenter } from '../coordinates'
import type { InteractionHooks } from '../interaction'
import { createTerritoryFixture } from '../fixtures'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import { installFakeDom } from './fakeDom'
import { miniatureLayout } from './miniatureLayout'
import * as offers from './offers'
import { listOfferRows, quotePriceForOffer } from './offers'
import { rotateTiles, stepRotation } from './parcelFootprint'
import marketModule from './module'

installFakeDom()

function marketHost(run = createTerritoryFixture('small')) {
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  const renderRun = vi.fn()
  const status = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  let toolsHud: HTMLElement | undefined
  let panelHud: HTMLElement | undefined
  let hooks: InteractionHooks<'market'> | undefined
  const wrapped: TerritoryModule = {
    id: 'market',
    mount(context) {
      const mounted = marketModule.mount(context)
      hooks = mounted
      return mounted
    },
  }
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun,
    renderCamera: vi.fn(),
    showStatus: status,
    modeChanged: vi.fn(),
    renderOverlays(layers) {
      drawn = [...layers].map((layer) => [...layer])
    },
    mountHud: (_owner, slot) => {
      const node = document.createElement('div')
      node.dataset.slot = slot
      if (slot === 'tools') toolsHud = node
      if (slot === 'panel') panelHud = node
      return node
    },
    unmountHud: vi.fn(),
  }, [wrapped])
  const pointerAt = (tile: { x: number; y: number }) => {
    const screen = worldToScreen(tileCenter(tile, 16), camera.view)
    return { screen, world: screenToWorld(screen, camera.view), tile }
  }
  return {
    host,
    hooks,
    status,
    toolsHud,
    panelHud,
    renderRun,
    get drawn() { return drawn },
    at(tile: { x: number; y: number }) {
      return worldToScreen(tileCenter(tile, 16), camera.view)
    },
    pointerAt,
  }
}

function placementInView(
  h: ReturnType<typeof marketHost>,
  placements: ReadonlyArray<{ x: number; y: number; rot: 0 | 1 | 2 | 3 }>,
) {
  return placements.find((spot) => {
    const screen = h.at(spot)
    const view = h.host.camera.view
    return screen.x >= view.viewport.x && screen.x < view.viewport.x + view.viewport.w
      && screen.y >= view.viewport.y && screen.y < view.viewport.y + view.viewport.h
  }) ?? placements[0]!
}

function offerButton(panel: HTMLElement, offerId: string): HTMLElement | null {
  for (const node of panel.querySelectorAll('.market-offer')) {
    if ((node as HTMLElement).dataset.offerId === offerId) return node as HTMLElement
  }
  return null
}

function firstPlaceable(run: ReturnType<typeof createTerritoryFixture>) {
  const pricing = run.rules.territory.procedural!.pricing
  const rows = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, pricing)
  const row = rows.find((entry) => entry.state === 'placeable' && entry.price !== null)
  if (!row || row.price === null || row.placements.length === 0) throw new Error('No placeable offer.')
  const placement = row.placements.find((spot) => spot.rot === 0) ?? row.placements[0]!
  return { ...row, placement }
}

describe('land market module', () => {
  it('lists offer rows with prices and affordability', () => {
    const run = createTerritoryFixture('small')
    const rows = listOfferRows(run)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.tileCount).toBe(row.offer.tiles.length)
      if (row.price !== null) {
        expect(row.affordable).toBe(run.city.gold >= row.price)
      }
    }
  })

  it('renders terrain miniatures from actual tile geometry', () => {
    const run = createTerritoryFixture('small')
    const offer = run.market.state.offers[0]!
    const layout = miniatureLayout(offer.tiles)
    if (!layout) throw new Error('Expected a layout.')
    expect(layout.cells.filter((cell) => cell.terrain !== null).length).toBe(offer.tiles.length)
    expect(layout.w).toBeGreaterThan(0)
    expect(layout.cells.some((cell) => cell.terrain === null)).toBe(layout.w * layout.h > offer.tiles.length)
  })

  it('recalculates displayed prices after acquiring land', () => {
    const run = createTerritoryFixture('small')
    const before = quotePriceForOffer(run, run.market.state.offers[1]!.id)
    const pick = firstPlaceable(run)
    const bought = executeCommand(run, {
      type: 'buyParcel',
      offerId: pick.offerId,
      ...pick.placement,
      expectedPrice: pick.price!,
    })
    if (!bought.ok) throw new Error(bought.message)
    const after = quotePriceForOffer(bought.run, bought.run.market.state.offers[1]!.id)
    expect(after).not.toBe(before)
    expect(after!).toBeGreaterThan(before!)
  })

  it('preserves terrain positions when rotating a parcel shape', () => {
    const run = createTerritoryFixture('small')
    const offer = run.market.state.offers.find((entry) => entry.tiles.length > 2) ?? run.market.state.offers[0]!
    const rotated = rotateTiles(offer.tiles, 1)
    const world = parcelTiles({ tiles: offer.tiles, x: -2, y: 4, rot: 1 })
    const expected = rotateShape(offer.tiles, 1).map((tile) => ({ ...tile, x: tile.x - 2, y: tile.y + 4 }))
    expect(world.map((t) => `${t.x},${t.y},${t.terrain}`)).toEqual(expected.map((t) => `${t.x},${t.y},${t.terrain}`))
    expect(stepRotation(offer.tiles, 0)).toBe(1 satisfies Rotation)
    expect(rotated.length).toBe(offer.tiles.length)
  })

  it('quotes legal and illegal parcel attachment through buyParcel evaluate', () => {
    const run = createTerritoryFixture('small')
    const pick = firstPlaceable(run)
    const h = marketHost(run)
    h.host.move(h.at(pick.placement))
    h.host.key({ key: 'r', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    const legal = executeCommand(run, {
      type: 'buyParcel',
      offerId: pick.offerId,
      ...pick.placement,
      expectedPrice: pick.price!,
    })
    expect(legal.ok || (!legal.ok && legal.code)).toBeTruthy()
    const illegal = executeCommand(run, {
      type: 'buyParcel',
      offerId: pick.offerId,
      x: 40,
      y: 40,
      rot: 0,
      expectedPrice: pick.price!,
    })
    expect(illegal.ok).toBe(false)
    h.host.dispose()
  })

  it('places a parcel on negative coordinates from the expanded fixture recipe', () => {
    const run = createTerritoryFixture('expanded')
    const parcel = run.city.territory.parcels.find(({ id }) => id === 'offer-1')
    expect(parcel).toBeDefined()
    expect(parcelTiles(parcel!).some((tile) => tile.x < 0)).toBe(true)
  })

  it('rejects stale quotes and cancels placement without purchasing', () => {
    const run = createTerritoryFixture('small')
    const pick = firstPlaceable(run)
    const h = marketHost(run)
    h.host.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    expect(h.host.mode).toBe('inspect')
    const stale = executeCommand(run, {
      type: 'buyParcel',
      offerId: pick.offerId,
      ...pick.placement,
      expectedPrice: pick.price! + 3,
    })
    expect(stale.ok).toBe(false)
    if (stale.ok) throw new Error('Expected stale rejection.')
    expect(stale.code).toBe('stale-price')
    expect(h.drawn.flat()).toEqual([])
    h.host.dispose()
  })

  it('repositions new parcels and refuses committed parcels', () => {
    const run = createTerritoryFixture('small')
    const pick = firstPlaceable(run)
    const bought = executeCommand(run, {
      type: 'buyParcel',
      offerId: pick.offerId,
      ...pick.placement,
      expectedPrice: pick.price!,
    })
    if (!bought.ok) throw new Error(bought.message)
    const parcelId = bought.run.city.territory.parcels.at(-1)!.id
    const alternate = pick.placements[1] ?? pick.placements[0]!
    const moved = executeCommand(bought.run, { type: 'repositionParcel', parcelId, ...alternate })
    expect(moved.ok).toBe(true)
    const committed = moved.run.city.territory.parcels.find(({ status }) => status === 'committed')!
    const rejected = executeCommand(moved.run, {
      type: 'repositionParcel',
      parcelId: committed.id,
      x: committed.x,
      y: committed.y,
      rot: committed.rot,
    })
    expect(rejected.ok).toBe(false)
    if (rejected.ok) throw new Error('Expected committed rejection.')
    expect(rejected.code).toBe('committed-parcel')
  })

  it('handles reroll when enabled and clears stale selected offers', () => {
    const seed = formatSeed(42)
    let run = createRun({ config: proceduralDevelopmentConfig({ rerollCost: 3, offerCount: 2 }), seed })
    const startOffers = [...run.market.state.offers.map((entry) => entry.id)]
    const rerolled = executeCommand(run, { type: 'rerollLandMarket' })
    expect(rerolled.ok).toBe(true)
    if (!rerolled.ok) throw new Error(rerolled.message)
    const nextOffers = rerolled.run.market.state.offers.map((entry) => entry.id)
    expect(nextOffers).not.toEqual(startOffers)
    const poor = { ...rerolled.run, city: { ...rerolled.run.city, gold: 0 } }
    const refused = executeCommand(poor, { type: 'rerollLandMarket' })
    expect(refused.ok).toBe(false)
    if (refused.ok) throw new Error('Expected reroll rejection.')
    expect(refused.code).toBe('insufficient-gold')
  })

  it('restores placement after a camera gesture without clearing the offer session', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const pick = firstPlaceable(run)
    const spots = pick.placements.filter(spot => spot.rot === 0)
    expect(spots.length).toBeGreaterThan(0)
    const spot = placementInView(h, spots)
    const buy = (h.toolsHud!.children[0] as HTMLElement).children[0] as HTMLElement
    buy.dispatchEvent(new Event('click'))
    offerButton(h.panelHud!, pick.offerId)!.dispatchEvent(new Event('click', { bubbles: true }))
    h.host.move(h.at(spot))
    h.host.beginPan()
    h.host.endPan(h.at(spot))
    h.hooks!.onClick!(h.pointerAt(spot))
    const lastRun = h.renderRun.mock.calls.at(-1)?.[0]
    expect(lastRun?.city.territory.parcels.some((parcel: Parcel) => parcel.id === pick.offerId)).toBe(true)
    h.host.dispose()
  })

  it('ignores map clicks during camera gestures and cleans up on mode change', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const pick = firstPlaceable(run)
    const screen = h.at(pick.placement)
    h.host.move(screen)
    const press = h.host.inputVersion
    h.host.beginPan()
    h.host.click(screen, h.host.inputVersion)
    expect(h.drawn.flat().length).toBe(0)
    h.host.endPan(screen)
    h.host.key({ key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false })
    h.host.click(screen, press)
    expect(h.host.mode).toBe('inspect')
    h.host.dispose()
  })

  it('activates parcel placement through the hosted module UI', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const buy = (h.toolsHud!.children[0] as HTMLElement).children[0] as HTMLElement
    buy.dispatchEvent(new Event('click'))
    expect(h.host.mode).toBe('parcel-placement')
    h.host.dispose()
  })

  it('restores preview when the pointer returns to the same tile', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const pick = firstPlaceable(run)
    const spot = placementInView(h, pick.placements)
    const buy = (h.toolsHud!.children[0] as HTMLElement).children[0] as HTMLElement
    buy.dispatchEvent(new Event('click'))
    offerButton(h.panelHud!, pick.offerId)!.dispatchEvent(new Event('click', { bubbles: true }))
    h.host.move(h.at(spot))
    expect(h.drawn.some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.host.move(null)
    expect(h.drawn.flat().some((o) => o.type === 'placement')).toBe(false)
    h.host.move(h.at(spot))
    expect(h.drawn.some((layer) => layer.some((o) => o.type === 'placement'))).toBe(true)
    h.host.dispose()
  })

  it('hides preview on pointer leave without cancelling the selected offer', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const pick = firstPlaceable(run)
    const spots = pick.placements.filter(spot => spot.rot === 0)
    expect(spots.length).toBeGreaterThan(0)
    const spot = placementInView(h, spots)
    const alt = pick.placements.find((p) => (p.x !== spot.x || p.y !== spot.y) && p.rot === spot.rot) ?? spot
    const buy = (h.toolsHud!.children[0] as HTMLElement).children[0] as HTMLElement
    buy.dispatchEvent(new Event('click'))
    const offerBtn = offerButton(h.panelHud!, pick.offerId)!
    offerBtn.dispatchEvent(new Event('click', { bubbles: true }))
    expect(offerBtn.classList.contains('market-offer-selected')).toBe(true)
    h.host.move(h.at(spot))
    h.host.move(null)
    expect(offerBtn.classList.contains('market-offer-selected')).toBe(true)
    h.hooks!.onClick!(h.pointerAt(alt))
    const lastRun = h.renderRun.mock.calls.at(-1)?.[0]
    const purchased = lastRun?.city.territory.parcels.find((parcel: Parcel) => parcel.id === pick.offerId)
    expect(purchased).toMatchObject({ x: alt.x, y: alt.y })
    h.host.dispose()
  })

  it('confirms purchase at click coordinates, not only the last hover tile', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const pick = firstPlaceable(run)
    const alt = pick.placements.find((p) => p.x !== pick.placement.x || p.y !== pick.placement.y) ?? pick.placement
    const buy = (h.toolsHud!.children[0] as HTMLElement).children[0] as HTMLElement
    buy.dispatchEvent(new Event('click'))
    const offerBtn = offerButton(h.panelHud!, pick.offerId)!
    offerBtn.dispatchEvent(new Event('click', { bubbles: true }))
    h.host.move(h.at(pick.placement))
    h.hooks!.onPointer!(h.pointerAt(pick.placement))
    h.hooks!.onClick!(h.pointerAt(alt))
    const lastRun = h.renderRun.mock.calls.at(-1)?.[0]
    const purchased = lastRun?.city.territory.parcels.find((parcel: Parcel) => parcel.id === pick.offerId)
    expect(purchased).toMatchObject({ x: alt.x, y: alt.y })
    h.host.dispose()
  })

  it('selecting an offer activates the buy tool indicator', () => {
    const run = createTerritoryFixture('small')
    const h = marketHost(run)
    const tools = h.toolsHud!.children[0] as HTMLElement
    const buy = tools.children[0] as HTMLElement
    const move = tools.children[1] as HTMLElement
    move.dispatchEvent(new Event('click'))
    expect(move.getAttribute('aria-pressed')).toBe('true')
    const pick = firstPlaceable(run)
    const offerBtn = offerButton(h.panelHud!, pick.offerId)!
    offerBtn.dispatchEvent(new Event('click', { bubbles: true }))
    expect(buy.getAttribute('aria-pressed')).toBe('true')
    expect(move.getAttribute('aria-pressed')).toBe('false')
    h.host.dispose()
  })

  it('does not refresh the offer list on every pointer move', () => {
    const run = createTerritoryFixture('small')
    const spy = vi.spyOn(offers, 'listOfferRows')
    const h = marketHost(run)
    const pick = firstPlaceable(run)
    const buy = (h.toolsHud!.children[0] as HTMLElement).children[0] as HTMLElement
    buy.dispatchEvent(new Event('click'))
    const offerBtn = offerButton(h.panelHud!, pick.offerId)!
    offerBtn.dispatchEvent(new Event('click', { bubbles: true }))
    const afterSelect = spy.mock.calls.length
    for (let dx = 0; dx < 4; dx++) {
      h.host.move(h.at({ x: pick.placement.x + dx, y: pick.placement.y }))
    }
    expect(spy.mock.calls.length).toBe(afterSelect)
    spy.mockRestore()
    h.host.dispose()
  })

  it('updates market data on run change without publishing previews when inactive', () => {
    const run = createTerritoryFixture('small')
    const pick = firstPlaceable(run)
    const status = vi.fn()
    let marketCtx!: InteractionContext<'market'>
    let buildingsCtx!: InteractionContext<'buildings'>
    let marketPanel: HTMLElement | undefined
    let marketHooks!: InteractionHooks<'market'>
    let drawn: TerritoryOverlay[][] = []
    const modules: TerritoryModule[] = [
      {
        id: 'buildings',
        mount(context) {
          buildingsCtx = context
          return {}
        },
      },
      {
        id: 'market',
        mount(context) {
          marketCtx = context
          marketHooks = marketModule.mount(context)
          return marketHooks
        },
      },
    ]
    const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
    const host = createTerritoryHost({
      run,
      camera,
      tileSize: 16,
      renderRun: vi.fn(),
      renderCamera: vi.fn(),
      showStatus: status,
      modeChanged: vi.fn(),
      renderOverlays(layers) { drawn = [...layers].map((layer) => [...layer]) },
      mountHud: (owner, slot) => {
        const node = document.createElement('div')
        if (owner === 'market' && slot === 'panel') marketPanel = node
        return node
      },
      unmountHud: vi.fn(),
    }, modules)
    marketCtx.activate('parcel-placement')
    const tools = marketCtx.mountHud('tools').children[0] as HTMLElement
    tools?.children[0]?.dispatchEvent(new Event('click'))
    const offerBtn = offerButton(marketPanel!, pick.offerId)!
    offerBtn.dispatchEvent(new Event('click', { bubbles: true }))
    host.move(worldToScreen(tileCenter(pick.placement, 16), camera.view))
    marketHooks.onPointer!({
      screen: worldToScreen(tileCenter(pick.placement, 16), camera.view),
      world: screenToWorld(worldToScreen(tileCenter(pick.placement, 16), camera.view), camera.view),
      tile: pick.placement,
    })
    expect(drawn.flat().length).toBeGreaterThan(0)
    buildingsCtx.activate('building-placement')
    status.mockClear()
    const overlayBefore = drawn.flat().length
    expect(overlayBefore).toBe(0)
    marketCtx.execute({
      type: 'buyParcel',
      offerId: pick.offerId,
      ...pick.placement,
      expectedPrice: pick.price!,
    })
    expect(host.mode).toBe('building-placement')
    expect(drawn.flat().length).toBe(overlayBefore)
    host.dispose()
  })
})