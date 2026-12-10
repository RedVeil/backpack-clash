import { describe, expect, it, vi, beforeAll } from 'vitest'

type FakeEl = {
  tagName: string
  className: string
  textContent: string
  type: string
  checked: boolean
  role?: string
  style: Record<string, string>
  dataset: Record<string, string>
  children: FakeEl[]
  listeners: Map<string, Array<{ fn: EventListener; signal?: AbortSignal }>>
  parent: FakeEl | null
  append(...nodes: Array<FakeEl | string>): void
  replaceChildren(): void
  appendChild(node: FakeEl): void
  addEventListener(type: string, fn: EventListener, opts?: { signal?: AbortSignal }): void
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  querySelectorAll(selector: string): FakeEl[]
  dispatchEvent(type: string): void
}

function fakeElement(tag: string): FakeEl {
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    classList: {
      add(...names: string[]) {
        const parts = new Set(el.className.split(' ').filter(Boolean))
        for (const name of names) parts.add(name)
        el.className = [...parts].join(' ')
      },
    },
    textContent: '',
    type: '',
    checked: false,
    style: {},
    dataset: {},
    children: [],
    listeners: new Map(),
    parent: null,
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === 'string') this.children.push(fakeElement('span'))
        else {
          node.parent = this
          this.children.push(node)
        }
      }
    },
    replaceChildren() { this.children = [] },
    appendChild(node) { node.parent = this; this.children.push(node) },
    addEventListener(type, fn, opts) {
      const list = this.listeners.get(type) ?? []
      list.push({ fn, signal: opts?.signal })
      this.listeners.set(type, list)
      opts?.signal?.addEventListener('abort', () => {
        const next = (this.listeners.get(type) ?? []).filter((entry) => entry.fn !== fn)
        this.listeners.set(type, next)
      })
    },
    setAttribute(name, value) { this.dataset[name] = value },
    getAttribute(name) { return this.dataset[name] ?? null },
    querySelectorAll(selector: string) {
      const all: FakeEl[] = []
      const walk = (node: FakeEl) => {
        if (selector === 'button[data-mode]' && node.tagName === 'BUTTON' && node.dataset.mode) all.push(node)
        if (selector === 'input[data-toggle]' && node.tagName === 'INPUT' && node.dataset.toggle) all.push(node)
        for (const child of node.children) walk(child)
      }
      walk(this)
      return all
    },
    dispatchEvent(type: string) {
      for (const entry of this.listeners.get(type) ?? []) entry.fn(new Event(type))
    },
  } as FakeEl
  return el
}

beforeAll(() => {
  const doc = {
    createElement: (tag: string) => fakeElement(tag),
    createTextNode: (text: string) => {
      const node = fakeElement('span')
      node.textContent = text
      return node
    },
  }
  vi.stubGlobal('document', doc)
})
import { priceForTerritory } from '../../../market'
import { ownedTiles, TERRAIN_KINDS } from '../../../territory'
import { PROVISIONAL_TERRAIN_TABLE } from '../../../terrain/table'
import { TerritoryCamera } from '../camera'
import { worldToScreen, tileCenter, footprintAt } from '../coordinates'
import { createTerritoryFixture, placementForOffer } from '../fixtures'
import { createTerritoryHost, type InteractionContext, type TerritoryModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import terrainModule from './module'
import {
  buildLegend,
  buildTerrainOverlays,
  inspectTile,
  suitabilityForKind,
  terrainIssueForTile,
} from './terrainLogic'
import { buildOccupancyIndex } from '../../../territory'

function terrainHost(fixture: 'small' | 'expanded' = 'expanded', prepare?: (run: ReturnType<typeof createTerritoryFixture>) => void) {
  const run = createTerritoryFixture(fixture)
  prepare?.(run)
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  let currentRun = run
  const renderRun = vi.fn((next) => { currentRun = next })
  const status = vi.fn()
  const modeChanged = vi.fn()
  let drawn: TerritoryOverlay[][] = []
  let ctx!: InteractionContext<'terrain'>
  const panelEl = fakeElement('div')
  const toolsEl = fakeElement('div')
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun,
    renderCamera: vi.fn(),
    modeChanged,
    showStatus: status,
    renderOverlays(layers) { drawn = [...layers].map((layer) => [...layer]).filter((l) => l.length) },
    mountHud: (_owner, slot) => (slot === 'tools' ? toolsEl : panelEl) as unknown as HTMLElement,
    unmountHud: vi.fn(),
  }, [{
    ...terrainModule,
    mount(context: InteractionContext<'terrain'>) {
      ctx = context
      return terrainModule.mount(context)
    },
  } satisfies TerritoryModule])
  return {
    host, get run() { return currentRun }, ctx, status, renderRun, modeChanged, panelEl, toolsEl,
    get drawn() { return drawn },
    tileScreen(tile: { x: number; y: number }) {
      return worldToScreen(tileCenter(tile, 16), camera.view)
    },
  }
}

function marketTerrainHost(fixture: 'small' | 'expanded' = 'small') {
  const run = createTerritoryFixture(fixture)
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  let currentRun = run
  const terrainPreview = vi.fn()
  let terrainCtx!: InteractionContext<'terrain'>
  let marketCtx!: InteractionContext<'market'>
  let drawn: TerritoryOverlay[][] = []
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun: (next) => { currentRun = next },
    renderCamera: vi.fn(),
    modeChanged: vi.fn(),
    showStatus: vi.fn(),
    renderOverlays(layers) { drawn = [...layers].map((layer) => [...layer]).filter((l) => l.length) },
    mountHud: () => document.createElement('div'),
    unmountHud: vi.fn(),
  }, [
    {
      ...terrainModule,
      mount(context: InteractionContext<'terrain'>) {
        terrainCtx = context
        const hooks = terrainModule.mount(context)
        const base = context.preview.replace.bind(context.preview)
        context.preview.replace = (overlays) => {
          terrainPreview(overlays)
          base(overlays)
        }
        return hooks
      },
    },
    {
      id: 'market',
      mount(context: InteractionContext<'market'>) {
        marketCtx = context
        return {}
      },
    } satisfies TerritoryModule,
  ])
  return {
    host, terrainCtx, marketCtx, terrainPreview, get run() { return currentRun }, drawn,
  }
}

const esc = { key: 'Escape', repeat: false, shift: false, alt: false, ctrl: false, meta: false }

describe('terrain logic', () => {
  it('describes all six terrain kinds from the active table', () => {
    const legend = buildLegend(PROVISIONAL_TERRAIN_TABLE)
    expect(legend.map((e) => e.kind)).toEqual(['grass', 'forest', 'rock', 'water', 'fertile', 'mineral'])
    const forest = legend.find((e) => e.kind === 'forest')!
    expect(forest.lines.some((l) => l.includes('10'))).toBe(true)
    expect(forest.lines.some((l) => l.includes('50%'))).toBe(true)
    expect(suitabilityForKind(PROVISIONAL_TERRAIN_TABLE, 'rock')).toBe('blocked')
    expect(suitabilityForKind(PROVISIONAL_TERRAIN_TABLE, 'forest')).toBe('requires-clearing')
    expect(suitabilityForKind(PROVISIONAL_TERRAIN_TABLE, 'fertile')).toBe('fertile-bonus')
  })

  it('inspects each terrain kind on the expanded fixture', () => {
    const run = createTerritoryFixture('expanded')
    const index = buildOccupancyIndex(run.city.territory)
    for (const kind of TERRAIN_KINDS) {
      const tile = ownedTiles(run.city.territory).find((t) => t.terrain === kind)
      if (!tile) {
        expect(kind, 'fixture still exposes the major terrain kinds').not.toBe('grass')
        continue
      }
      const info = inspectTile(run, tile!, index)
      expect(info.owned && info.terrain === kind).toBe(true)
    }
  })

  it('classifies suitability overlays for owned tiles', () => {
    const run = createTerritoryFixture('expanded')
    const overlays = buildTerrainOverlays(run.city.territory, run.rules.territory.terrain, {
      suitability: true, movement: false, ranged: false, economic: false,
    })
    expect(overlays.some((o) => o.type === 'tiles')).toBe(true)
    const kinds = new Set(ownedTiles(run.city.territory).map((t) => t.terrain))
    expect(kinds.size).toBeGreaterThanOrEqual(5)
  })
})

describe('terrain interaction module', () => {
  it('preserves shared inspect mode until the player activates terrain tools', () => {
    const h = terrainHost('small')
    expect(h.host.mode).toBe('inspect')
    expect(h.ctx.mode).toBe('inspect')
    expect(h.drawn).toEqual([])
    h.ctx.activate('terrain-inspection')
    expect(h.host.mode).toBe('terrain-inspection')
    h.host.dispose()
  })

  it('does not publish terrain overlays while another module owns interaction', () => {
    const h = marketTerrainHost('small')
    h.marketCtx.activate('parcel-placement')
    h.terrainPreview.mockClear()
    const offer = h.run.market.state.offers[0]!
    const price = priceForTerritory(offer.tiles, h.run.city.territory, h.run.rules.territory.procedural!.pricing)
    if (!price.ok) throw new Error(price.message)
    const place = placementForOffer(h.run, offer.id)
    const result = h.marketCtx.execute({
      type: 'buyParcel', offerId: offer.id, expectedPrice: price.price, ...place,
    })
    expect(result.ok).toBe(true)
    expect(h.terrainPreview).not.toHaveBeenCalled()
    h.terrainCtx.activate('terrain-inspection')
    expect(h.terrainPreview).toHaveBeenCalled()
    h.host.dispose()
  })

  it('keeps overlay toggle preferences and publishes only after terrain mode is active', () => {
    const h = terrainHost('expanded')
    const movement = h.toolsEl.querySelectorAll('input[data-toggle]')
      .find((node) => node.dataset.toggle === 'movement')!
    movement.checked = true
    movement.dispatchEvent('change')
    expect(h.drawn).toEqual([])
    h.ctx.activate('terrain-inspection')
    expect(h.drawn.length).toBeGreaterThan(0)
    h.host.dispose()
  })

  it('inspects negative coordinates and unowned tiles without claiming ownership', () => {
    const h = terrainHost('expanded')
    h.ctx.activate('terrain-inspection')
    const owned = ownedTiles(h.run.city.territory).find((t) => t.x < 0 && t.terrain === 'fertile')
      ?? ownedTiles(h.run.city.territory).find((t) => t.x < 0)!
    const unowned = { x: 2, y: -3 }
    const index = buildOccupancyIndex(h.run.city.territory)
    expect(inspectTile(h.run, owned, index).owned).toBe(true)
    expect(inspectTile(h.run, unowned, index)).toEqual({ owned: false, tile: unowned })

    h.host.move(h.tileScreen(owned))
    h.host.click(h.tileScreen(owned), h.host.inputVersion)
    expect(h.ctx.selection).toEqual({ type: 'tile', tile: { x: owned.x, y: owned.y } })

    h.host.move(h.tileScreen(unowned))
    h.host.click(h.tileScreen(unowned), h.host.inputVersion)
    expect(h.status).toHaveBeenCalledWith('That tile is not owned.')
    h.host.dispose()
  })

  it('notes occupied tiles without selecting buildings', () => {
    const h = terrainHost('small')
    h.ctx.activate('terrain-inspection')
    const hq = h.run.city.buildings[0]!
    const cell = hq.cells[0]!
    const info = inspectTile(h.run, cell)
    expect(info.owned).toBe(true)
    if (info.owned) {
      expect(info.occupiedBy).toBe(hq.kind)
      expect(footprintAt(h.run.city.buildings, cell)?.id).toBe(hq.id)
    }
    h.host.move(h.tileScreen(cell))
    h.host.click(h.tileScreen(cell), h.host.inputVersion)
    expect(h.ctx.selection?.type).toBe('tile')
    h.host.dispose()
  })

  it('quotes configurable clearing cost and clears forest on confirm', () => {
    const h = terrainHost('expanded', (run) => { run.city.gold = 500 })
    const forest = ownedTiles(h.run.city.territory).find((t) => t.terrain === 'forest')!
    const clearing = h.run.rules.territory.terrain.forest.clearing
    expect(clearing.clearable).toBe(true)
    if (!clearing.clearable) throw new Error('forest should be clearable')
    const cost = clearing.cost
    h.ctx.activate('terrain-clearing')
    const screen = h.tileScreen(forest)
    h.host.move(screen)
    expect(h.status.mock.calls.at(-1)?.[0]).toMatch(/Clear for/)
    const goldBefore = h.run.city.gold
    h.host.click(screen, h.host.inputVersion)
    expect(h.run.city.gold).toBe(goldBefore - cost)
    expect(ownedTiles(h.run.city.territory).find((t) => t.x === forest.x && t.y === forest.y)!.terrain).toBe('grass')
    h.host.dispose()
  })

  it('rejects rock, water and unaffordable clearing', () => {
    const h = terrainHost('expanded')
    h.ctx.activate('terrain-clearing')
    const rock = ownedTiles(h.run.city.territory).find((t) => t.terrain === 'rock')!
    const water = ownedTiles(h.run.city.territory).find((t) => t.terrain === 'water')
    for (const tile of water ? [rock, water] : [rock]) {
      h.host.move(h.tileScreen(tile))
      h.host.click(h.tileScreen(tile), h.host.inputVersion)
      expect(h.status.mock.calls.at(-1)?.[0]).toMatch(/cannot|not clearable|Cannot/i)
    }
    const poorRun = createTerritoryFixture('expanded')
    poorRun.city.gold = 0
    const poorCamera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
    let poorCtx!: InteractionContext<'terrain'>
    const poorHost = createTerritoryHost({
      run: poorRun,
      camera: poorCamera,
      tileSize: 16,
      renderRun: vi.fn(),
      renderCamera: vi.fn(),
      modeChanged: vi.fn(),
      showStatus: vi.fn(),
      renderOverlays: vi.fn(),
      mountHud: () => document.createElement('div'),
      unmountHud: vi.fn(),
    }, [{
      ...terrainModule,
      mount(context: InteractionContext<'terrain'>) { poorCtx = context; return terrainModule.mount(context) },
    } satisfies TerritoryModule])
    poorCtx.activate('terrain-clearing')
    const poorForest = ownedTiles(poorRun.city.territory).find((t) => t.terrain === 'forest')!
    const poorScreen = worldToScreen(tileCenter(poorForest, 16), poorCamera.view)
    poorHost.move(poorScreen)
    poorHost.click(poorScreen, poorHost.inputVersion)
    expect(ownedTiles(poorRun.city.territory).find((t) => t.x === poorForest.x && t.y === poorForest.y)!.terrain).toBe('forest')
    h.host.dispose()
    poorHost.dispose()
  })

  it('updates after parcel expansion and run changes from other edits', () => {
    const h = marketTerrainHost('small')
    h.terrainPreview.mockClear()
    const offer = h.run.market.state.offers[0]!
    const price = priceForTerritory(offer.tiles, h.run.city.territory, h.run.rules.territory.procedural!.pricing)
    if (!price.ok) throw new Error(price.message)
    const place = placementForOffer(h.run, offer.id)
    const purchase = { type: 'buyParcel', offerId: offer.id, expectedPrice: price.price, ...place } as const
    h.marketCtx.activate('parcel-placement')
    const result = h.marketCtx.execute(purchase)
    expect(result.ok).toBe(true)
    const added = ownedTiles(h.run.city.territory).find((t) => t.x === place.x && t.y === place.y)
    expect(added).toBeTruthy()
    const issue = terrainIssueForTile(buildOccupancyIndex(h.run.city.territory), { x: place.x, y: place.y }, h.run.rules.territory.terrain)
    expect(issue).toBeNull()
    expect(h.terrainPreview).not.toHaveBeenCalled()
    h.terrainCtx.activate('terrain-inspection')
    expect(h.terrainPreview).toHaveBeenCalled()
    h.host.dispose()
  })

  it('prefers hover inspection over a prior tile selection until the pointer leaves', () => {
    const h = terrainHost('expanded')
    h.ctx.activate('terrain-inspection')
    const tiles = ownedTiles(h.run.city.territory)
    const first = tiles[0]!
    const second = tiles.find((t) => t.x !== first.x || t.y !== first.y)!
    h.host.move(h.tileScreen(first))
    h.host.click(h.tileScreen(first), h.host.inputVersion)
    expect(h.ctx.selection).toEqual({ type: 'tile', tile: { x: first.x, y: first.y } })
    h.host.move(h.tileScreen(second))
    const hovered = inspectTile(h.run, second)
    expect(hovered.owned && hovered.terrain).toBe(second.terrain)
    h.host.move(null)
    expect(h.ctx.selection).toEqual({ type: 'tile', tile: { x: first.x, y: first.y } })
    h.host.dispose()
  })

  it('ignores stale clicks, camera gestures, cancel and cleans up previews', () => {
    const h = terrainHost('expanded')
    h.ctx.activate('terrain-clearing')
    const forest = ownedTiles(h.run.city.territory).find((t) => t.terrain === 'forest')!
    const screen = h.tileScreen(forest)
    h.host.move(screen)
    const press = h.host.inputVersion
    const clearingHover = () => h.drawn.flat().filter((o) => o.type === 'tiles' && o.alpha === 0.4
      && o.cells.some((c) => c.x === forest.x && c.y === forest.y))
    expect(clearingHover().length).toBeGreaterThan(0)
    h.host.beginPan()
    expect(clearingHover()).toEqual([])
    h.host.click(screen, h.host.inputVersion)
    expect(ownedTiles(h.run.city.territory).find((t) => t.x === forest.x && t.y === forest.y)!.terrain).toBe('forest')
    h.host.endPan(screen)
    expect(clearingHover().length).toBeGreaterThan(0)
    h.host.click(screen, press)
    expect(ownedTiles(h.run.city.territory).find((t) => t.x === forest.x && t.y === forest.y)!.terrain).toBe('forest')

    h.ctx.activate('terrain-inspection')
    h.host.move(h.tileScreen(forest))
    h.host.click(h.tileScreen(forest), h.host.inputVersion)
    expect(h.ctx.selection).not.toBeNull()
    h.host.key(esc)
    expect(h.host.mode).toBe('inspect')
    expect(h.ctx.selection).toBeNull()
    h.ctx.preview.replace([{ type: 'tiles', cells: [{ x: 0, y: 0 }] }])
    h.host.dispose()
    expect(h.drawn).toEqual([])
  })
})