/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, afterEach, vi } from 'vitest'
import { formatSeed } from '../../../sim/rng'
import { TerritoryCamera } from '../camera'
import { createTerritoryHost, type TerritoryModule } from '../interaction'
import buildingsModule from '../buildings/module'
import landModule from '../land/module'
import { worldToScreen, tileCenter } from '../coordinates'
import { isPurchaseFrontier, mapTiles } from '../../../territory/fullMap'
import terrainModule from '../terrain/module'
import { canExecuteBuildEdits } from './lifecycle'
import type { PlayUiBridge } from './playUi'
import { mountTerrainSidebarShell } from './terrainSidebar'
import { mountUnifiedShop } from './unifiedShop'
import { createPlayHud } from './hud'
import { createProceduralPlayRun } from './run'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
  document.body.innerHTML = '<div id="hud"></div>'
})

function proceduralHarness(seed = formatSeed(42)) {
  document.body.innerHTML = '<div id="hud"></div>'
  const run = createProceduralPlayRun({ seed, runKey: `ui-${seed}` })
  const state = { run }
  const resize = vi.fn()
  const bridge: PlayUiBridge = {
    proceduralPlay: true,
    sidebarHost: document.createElement('div'),
    shopDockHost: document.createElement('div'),
    unifiedShop: null,
    market: null,
    buildings: null,
    terrain: null,
    requestViewportResize: resize,
  }
  const hud = createPlayHud({ onReady() {}, onNewRun() {}, onExplorer() {} })
  bridge.sidebarHost = hud.sidebarHost
  bridge.shopDockHost = hud.root
  const sidebar = mountTerrainSidebarShell(new AbortController().signal, resize)
  hud.sidebarHost.append(sidebar.root)
  const unified = mountUnifiedShop(bridge, new AbortController().signal)
  bridge.unifiedShop = unified
  hud.root.append(unified.dock)
  const camera = new TerritoryCamera({ x: 0, y: 64, w: 800, h: 480 })
  const host = createTerritoryHost({
    run: state.run,
    camera,
    tileSize: 16,
    canEdit: () => canExecuteBuildEdits(state.run, false),
    renderRun(next) { state.run = next; unified.sync(next, true) },
    renderCamera: vi.fn(),
    renderOverlays: vi.fn(),
    showStatus: vi.fn(),
    modeChanged: () => unified.sync(state.run, true),
    mountHud: hud.mount.bind(hud),
    unmountHud: hud.unmount.bind(hud),
    playUi: bridge,
  }, [
    buildingsModule,
    landModule,
    terrainModule,
  ] as TerritoryModule[])
  unified.sync(state.run, true)
  cleanups.push(() => host.dispose())
  return {
    host,
    bridge,
    unified,
    hud,
    sidebar,
    state,
    resize,
    dispose: () => host.dispose(),
  }
}

describe('procedural play UI shell', () => {
  it('shows unified shop categories including Land', () => {
    const { unified } = proceduralHarness()
    const labels = [...unified!.dock.querySelectorAll('[data-category]')].map((b) => b.textContent)
    expect(labels).toContain('Land')
    expect(labels).toContain('Economy')
  })

  it('expands only one category at a time and toggles collapse', () => {
    const { unified } = proceduralHarness()
    const land = unified!.dock.querySelector<HTMLButtonElement>('[data-category="land"]')!
    const eco = unified!.dock.querySelector<HTMLButtonElement>('[data-category="eco"]')!
    land.click()
    expect(land.getAttribute('aria-expanded')).toBe('true')
    expect(eco.getAttribute('aria-expanded')).toBe('false')
    eco.click()
    expect(eco.getAttribute('aria-expanded')).toBe('true')
    expect(land.getAttribute('aria-expanded')).toBe('false')
    eco.click()
    expect(eco.getAttribute('aria-expanded')).toBe('false')
  })

  it('shows a live quote and purchases one highlighted tile without refitting the camera', () => {
    const { unified, host, state } = proceduralHarness()
    unified.dock.querySelector<HTMLButtonElement>('[data-category="land"]')!.click()
    expect(unified.dock.querySelector('[data-land-price]')?.textContent).toContain('2 gold per tile · 0 acquired · 12')
    unified.dock.querySelector<HTMLButtonElement>('[data-land-tool]')!.click()
    expect(host.mode).toBe('land-purchase')
    host.camera.fit(true)
    const camera = host.camera.view
    const map = state.run.city.territory.map!
    const tile = mapTiles(map).find(tile => isPurchaseFrontier(map, tile))!
    const point = worldToScreen(tileCenter(tile, 16), camera)
    host.move(point)
    expect(unified.dock.querySelector('.territory-shop-land-hint')?.textContent).toContain(tile.terrain)
    host.click(point, host.inputVersion)
    expect(state.run.city.territory.map?.acquired).toBe(1)
    expect(unified.dock.querySelector('[data-land-price]')?.textContent).toContain('1 acquired · 11 until')
    expect(host.camera.view).toEqual(camera)
  })

  it('does not tint the map with construction overlays until the player enables them', () => {
    const { bridge } = proceduralHarness()
    const construction = bridge.sidebarHost.querySelector<HTMLInputElement>('input[data-toggle="suitability"]')
    expect(construction?.checked).toBe(false)
  })

  it('keeps terrain sidebar visible and collapsible without stealing build mode', () => {
    const { host, sidebar } = proceduralHarness()
    expect(document.querySelector('[data-terrain-sidebar]')).toBeTruthy()
    expect(host.mode).toBe('inspect')
    sidebar.toggle.click()
    expect(sidebar.collapsed()).toBe(true)
    expect(host.mode).toBe('inspect')
  })

  it('cancels land purchasing when arming a building from the shop', () => {
    const h = proceduralHarness(formatSeed(11))
    const offerBtn = h.unified!.dock.querySelector<HTMLButtonElement>('[data-category="land"]')!
    offerBtn.click()
    const firstOffer = h.unified!.dock.querySelector<HTMLButtonElement>('[data-land-tool]')!
    firstOffer.click()
    expect(h.host.mode).toBe('land-purchase')
    h.unified!.dock.querySelector<HTMLButtonElement>('[data-category="eco"]')!.click()
    const building = h.unified!.dock.querySelector<HTMLButtonElement>('[data-kind]')!
    building.click()
    expect(h.host.mode).toBe('building-placement')
  })

  it('activates terrain clearing and returns to inspect on cancel', () => {
    const { host, bridge } = proceduralHarness()
    bridge.terrain?.activateClearing()
    expect(host.mode).toBe('terrain-clearing')
    bridge.terrain?.cancelClearing()
    expect(host.mode).toBe('inspect')
  })
})