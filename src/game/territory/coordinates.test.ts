import { describe, expect, it } from 'vitest'
import { attachParcel, ownedTiles, type Coord, type Parcel, type Territory } from '../../territory'
import { createRun } from '../../sim/run'
import { TerritoryCamera } from './camera'
import {
  clientToScreen, containsPoint, footprintAt, parcelAt, screenToWorld,
  territoryWorldBounds, tileBounds, tileCenter, tileToWorld, viewportBounds, worldToScreen, worldToTile,
} from './coordinates'
import { createTerritoryFixture } from './fixtures'

const size = 16

describe('territory coordinates', () => {
  it('round-trips negative tiles and uses half-open tile edges', () => {
    const tile = { x: -3, y: -1 }
    expect(tileToWorld(tile, size)).toEqual({ x: -48, y: -16 })
    expect(tileBounds(tile, size)).toEqual({ x: -48, y: -16, w: 16, h: 16 })
    expect(worldToTile(tileCenter(tile, size), size)).toEqual(tile)
    expect(worldToTile({ x: -0.01, y: -16.01 }, size)).toEqual({ x: -1, y: -2 })
    expect(worldToTile({ x: 0, y: -16 }, size)).toEqual({ x: 0, y: -1 })
  })

  it('converts CSS-scaled client coordinates to the logical canvas', () => {
    const canvas = { x: 100, y: 20, w: 400, h: 300 }
    expect(clientToScreen({ x: 200, y: 80 }, canvas, { w: 800, h: 600 })).toEqual({ x: 200, y: 120 })
  })

  it('round-trips screen and world after zoom and pan in an inset viewport', () => {
    const viewport = { x: 30, y: 60, w: 520, h: 340 }
    const camera = new TerritoryCamera(viewport, { minZoom: 0.5, maxZoom: 3, fitPadding: 10 })
    camera.fit({ x: -80, y: -120, w: 640, h: 320 })
    const anchor = { x: 150, y: 100 }
    const world = screenToWorld(anchor, camera.view)
    camera.zoomBy(2, anchor)
    expect(screenToWorld(anchor, camera.view).x).toBeCloseTo(world.x)
    expect(screenToWorld(anchor, camera.view).y).toBeCloseTo(world.y)
    const beforePan = worldToScreen(world, camera.view)
    camera.pan({ x: 40, y: -15 })
    const afterPan = worldToScreen(world, camera.view)
    expect(afterPan.x).toBeCloseTo(beforePan.x + 40)
    expect(afterPan.y).toBeCloseTo(beforePan.y - 15)
    const roundTrip = screenToWorld(afterPan, camera.view)
    expect(roundTrip.x).toBeCloseTo(world.x)
    expect(roundTrip.y).toBeCloseTo(world.y)
    expect(viewportBounds(camera.view)).toEqual(camera.worldBounds)
    expect(camera.worldBounds.x).toBeCloseTo(screenToWorld(viewport, camera.view).x)
    expect(camera.worldBounds.w).toBeCloseTo(viewport.w / camera.view.zoom)
    expect(worldToScreen(camera.worldBounds, camera.view).y).toBeCloseTo(viewport.y)
    expect(containsPoint(viewport, { x: 550, y: 100 })).toBe(false)
    camera.zoomBy(100, anchor)
    expect(camera.view.zoom).toBe(3)
    camera.zoomBy(0.01, anchor)
    expect(camera.view.zoom).toBe(0.5)

    const { center, zoom } = camera.view
    camera.resize({ x: 0, y: 85, w: 641, h: 481 })
    expect(camera.view.center).toEqual(center)
    expect(camera.view.zoom).toBe(zoom)
    expect(worldToScreen(center, camera.view)).toEqual({ x: 321, y: 326 })
  })

  it('hits rotated buildings and parcels by actual mask and leaves corners empty', () => {
    const expanded = createTerritoryFixture('expanded')
    const { city } = expanded
    const barracks = city.buildings.find(({ kind }) => kind === 'barracks')!
    expect(barracks.rot).toBe(2)
    for (const occupied of barracks.cells) expect(footprintAt(city.buildings, occupied)).toBe(barracks)
    const deltas = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }] as const
    const occupied = new Set(barracks.cells.map((c) => `${c.x},${c.y}`))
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
    expect(footprintAt(city.buildings, emptyCorner!)).toBeNull()

    const north = city.territory.parcels.find(({ id }) => id === 'offer-0')!
    expect(north).toMatchObject({ rot: 3, status: 'new' })
    expect(parcelAt(city.territory, { x: 3, y: -3 })).toBe(north)
    expect(parcelAt(city.territory, { x: 2, y: -3 })).toBeNull()
    expect(parcelAt(city.territory, { x: -5, y: 3 })?.status).toBe('new')
    expect(parcelAt(city.territory, barracks.cells[0]!)?.status).toBe('committed')
  })

  it('recomputes dynamic bounds and fits legal expansion on each axis', () => {
    const makeParcel = (id: string, { x, y }: Coord): Parcel => ({
      id, x, y, rot: 0, status: 'committed', tiles: [{ x: 0, y: 0, terrain: 'grass' }],
    })
    let territory: Territory = { startingTileCount: 1, parcels: [makeParcel('start', { x: 0, y: 0 })] }
    expect(territoryWorldBounds({ startingTileCount: 0, parcels: [] }, size)).toBeNull()
    expect(territoryWorldBounds(territory, size)).toEqual({ x: 0, y: 0, w: size, h: size })
    for (const [index, point] of [{ x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }].entries()) {
      const result = attachParcel(territory, makeParcel(String(index), point), { maxWidth: 4, maxHeight: 4 })
      if (!result.ok) throw new Error(result.message)
      territory = result.territory
    }
    const bounds = territoryWorldBounds(territory, size)!
    expect(bounds).toEqual({ x: -size, y: -size, w: 3 * size, h: 3 * size })
    expect(parcelAt(territory, { x: -1, y: -1 })).toBeNull()
    const camera = new TerritoryCamera({ x: 0, y: 55, w: 275, h: 240 })
    camera.fit(bounds)
    for (const tile of ownedTiles(territory)) {
      expect(containsPoint(camera.view.viewport, worldToScreen(tileCenter(tile, size), camera.view))).toBe(true)
    }
  })

  it('maps shipped square data and the legacy headquarters without procedural offsets', () => {
    const run = createRun()
    const grid = run.rules.geometry.grid
    expect(territoryWorldBounds(run.city.territory, size)).toEqual({ x: 0, y: 0, w: grid * size, h: grid * size })
    const last = { x: grid - 1, y: grid - 1 }
    expect(parcelAt(run.city.territory, last)?.id).toBe('legacy')
    expect(parcelAt(run.city.territory, { x: grid, y: grid - 1 })).toBeNull()
    const [keep] = run.city.buildings
    expect(footprintAt(run.city.buildings, keep!)).toBe(keep)
  })

  it('reuses real generation and provides different terrain distributions', () => {
    const small = createTerritoryFixture('small')
    const expanded = createTerritoryFixture('expanded')
    expect(small.city.territory.startingTileCount).toBe(48)
    expect(ownedTiles(expanded.city.territory)).toHaveLength(69)
    expect(new Set(ownedTiles(expanded.city.territory).map(({ terrain }) => terrain)).size).toBe(5)
    expect(new Set(ownedTiles(small.city.territory).map(({ terrain }) => terrain)).size).toBeGreaterThanOrEqual(4)
  })
})
