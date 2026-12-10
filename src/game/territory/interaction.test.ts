import { describe, expect, it, vi } from 'vitest'
import { priceForTerritory } from '../../market'
import { enumeratePlacements } from '../../territory'
import { TerritoryCamera } from './camera'
import { worldToScreen, tileCenter } from './coordinates'
import { createTerritoryFixture } from './fixtures'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from './interaction'
import type { TerritoryOverlay } from './overlays'

function harness() {
  const run = createTerritoryFixture('small')
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  const renderRun = vi.fn()
  const status = vi.fn()
  const modeChanged = vi.fn()
  const unmountHud = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  const buildingHover = vi.fn()
  const buildingClick = vi.fn()
  const marketClick = vi.fn()
  const terrainClick = vi.fn()
  const buildingKey = vi.fn(() => true)
  const buildingExit = vi.fn()
  const marketExit = vi.fn()
  const marketRunChanged = vi.fn()
  const moduleDispose = vi.fn()
  const listen = vi.fn()
  const hudElement = new EventTarget() as HTMLElement
  let buildings!: InteractionContext<'buildings'>
  let market!: InteractionContext<'market'>
  let terrain!: InteractionContext<'terrain'>
  const modules: TerritoryModule[] = [
    { id: 'buildings', mount(context) {
      buildings = context
      context.mountHud('tools').addEventListener('click', listen, { signal: context.signal })
      return {
        onPointer: buildingHover, onKey: buildingKey, onClick: buildingClick,
        onExit: buildingExit, dispose: moduleDispose,
      }
    } },
    { id: 'market', mount(context) {
      market = context
      return { onClick: marketClick, onExit: marketExit, onRunChange: marketRunChanged, dispose: moduleDispose }
    } },
    { id: 'terrain', mount(context) {
      terrain = context
      return { onClick: terrainClick, dispose: moduleDispose }
    } },
  ]
  const host = createTerritoryHost({
    run, camera, tileSize: 16, renderRun, renderCamera: vi.fn(), modeChanged, showStatus: status,
    renderOverlays(layers) { drawn = [...layers].map((layer) => [...layer]).filter((layer) => layer.length) },
    mountHud: () => hudElement, unmountHud,
  }, modules)
  const inWorld = worldToScreen(tileCenter({ x: 3, y: 3 }, 16), camera.view)
  return {
    buildings, market, terrain, host, inWorld, status, run, renderRun, modeChanged, unmountHud,
    buildingHover, buildingClick, buildingKey, marketClick, terrainClick, buildingExit, marketExit,
    marketRunChanged, moduleDispose, hudElement, listen, get drawn() { return drawn },
  }
}

const esc = { key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false }
const shaped: TerritoryOverlay = { type: 'placement', cells: [{ x: -1, y: -1 }], shape: 'parcel', valid: true }
const tint: TerritoryOverlay = { type: 'tiles', cells: [{ x: 1, y: 1 }] }

describe('territory interaction host', () => {
  it('routes clicks, hover and keys to one mode and rejects stale presses', () => {
    const h = harness()
    const { host, inWorld } = h
    host.move(inWorld)
    const beforeSwitch = host.inputVersion
    host.click(inWorld, beforeSwitch)
    expect(h.buildingClick).toHaveBeenCalledWith(expect.objectContaining({ tile: { x: 3, y: 3 } }))
    expect(host.key({ ...esc, key: 'r' })).toBe(true)
    expect(h.buildingKey).toHaveBeenCalledOnce()

    h.buildings.activate('building-placement')
    h.buildings.select({ type: 'building', id: 'a' })
    h.market.activate('parcel-placement')
    host.click(inWorld, beforeSwitch)
    host.click(inWorld, host.inputVersion)
    expect(h.marketClick).toHaveBeenCalledOnce()
    expect(h.market.selection).toBeNull()

    h.terrain.activate('terrain-clearing')
    host.click(inWorld, host.inputVersion)
    host.click({ x: 30, y: 12 }, host.inputVersion)
    expect(h.terrainClick).toHaveBeenCalledOnce()
    expect(h.buildingClick).toHaveBeenCalledOnce()
    expect(h.marketClick).toHaveBeenCalledOnce()
    expect(h.terrain.run).toBe(h.run)
    host.dispose()
  })

  it('routes temporary camera gestures exclusively without cancelling the active tool', () => {
    const h = harness()
    const { host, inWorld } = h
    h.buildings.activate('building-placement')
    host.move(inWorld)
    const press = host.inputVersion
    host.beginPan()
    expect(h.buildings.pointer).toBeNull()
    expect(h.modeChanged).toHaveBeenLastCalledWith('camera')
    const hoverCount = h.buildingHover.mock.calls.length
    host.camera.pan({ x: -100, y: 60 })
    host.move(inWorld)
    host.click(inWorld, host.inputVersion)
    expect(host.key({ ...esc, key: 'r' })).toBe(false)
    expect(h.buildingHover).toHaveBeenCalledTimes(hoverCount)
    expect(h.buildingClick).not.toHaveBeenCalled()
    host.endPan(inWorld)
    expect(host.mode).toBe('building-placement')
    expect(h.buildingHover).toHaveBeenCalledTimes(hoverCount + 1)
    host.click(inWorld, press)
    expect(h.buildingClick).not.toHaveBeenCalled()

    host.togglePanMode()
    expect(host.mode).toBe('camera')
    expect(host.key(esc)).toBe(true)
    expect(host.mode).toBe('inspect')
    host.dispose()
  })

  it('keeps independent overlays and cancels without editing the run', () => {
    const h = harness()
    h.market.activate('parcel-placement')
    h.market.preview.replace([shaped])
    h.terrain.preview.replace([tint])
    expect(h.drawn).toEqual([[shaped], [tint]])
    h.market.preview.clear()
    expect(h.drawn).toEqual([[tint]])
    h.market.preview.replace([shaped])
    h.market.select({ type: 'tile', tile: { x: -1, y: -1 } })
    h.host.key(esc)
    expect(h.marketExit).toHaveBeenCalledWith('parcel-placement')
    expect(h.host.mode).toBe('inspect')
    expect(h.market.selection).toBeNull()
    expect(h.drawn).toEqual([[tint]])
    expect(h.market.run).toBe(h.run)
    expect(h.renderRun).toHaveBeenCalledOnce()
    h.host.dispose()
  })

  it('publishes accepted command state, displays rejections and preserves the camera on expansion', () => {
    const h = harness()
    h.host.camera.pan({ x: 75, y: -20 })
    h.host.camera.zoomBy(0.7)
    const view = h.host.camera.view
    const offer = h.run.market.state.offers[0]!
    const price = priceForTerritory(offer.tiles, h.run.city.territory, h.run.rules.territory.procedural!.pricing)
    if (!price.ok) throw new Error(price.message)
    const placement = enumeratePlacements(h.run.city.territory, offer.tiles, h.run.rules.territory.limits)[0]
    if (!placement) throw new Error('expected a legal parcel placement in the interaction fixture')
    const purchase = { type: 'buyParcel', offerId: offer.id, expectedPrice: price.price, ...placement } as const
    const rejected = h.market.execute({ ...purchase, expectedPrice: price.price + 1 })
    expect(rejected).toMatchObject({ ok: false, code: 'stale-price' })
    if (rejected.ok) throw new Error('Expected a stale quote.')
    expect(h.status).toHaveBeenLastCalledWith(rejected.message)
    expect(h.market.run).toBe(h.run)
    expect(h.market.evaluate(purchase)).toMatchObject({ legal: true, goldDelta: -price.price })
    const result = h.market.execute(purchase)
    expect(result.ok).toBe(true)
    expect(h.terrain.run).toBe(result.run)
    expect(h.terrain.run.city.gold).toBe(h.run.city.gold - price.price)
    expect(h.terrain.run.city.territory.parcels.at(-1)).toMatchObject({ x: placement.x, status: 'new' })
    expect(h.marketRunChanged).toHaveBeenLastCalledWith(result.run)
    expect(h.renderRun).toHaveBeenLastCalledWith(result.run)
    expect(h.host.camera.view).toEqual(view)
    h.host.dispose()
  })

  it('cleans up modules, listeners, slots and overlays once and rejects late preview writes', () => {
    const h = harness()
    h.buildings.preview.replace([tint])
    h.market.preview.replace([shaped])
    h.hudElement.dispatchEvent(new Event('click'))
    h.host.dispose()
    h.host.dispose()
    h.hudElement.dispatchEvent(new Event('click'))
    h.host.click(h.inWorld, h.host.inputVersion)
    h.market.preview.replace([shaped])
    expect(h.listen).toHaveBeenCalledOnce()
    expect(h.buildingClick).not.toHaveBeenCalled()
    expect(h.buildingExit).toHaveBeenCalledOnce()
    expect(h.moduleDispose).toHaveBeenCalledTimes(3)
    expect(h.buildings.signal.aborted && h.market.signal.aborted && h.terrain.signal.aborted).toBe(true)
    expect(h.unmountHud.mock.calls).toEqual([['buildings'], ['market'], ['terrain']])
    expect(h.drawn).toEqual([])
  })
})
