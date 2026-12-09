import { describe, expect, it } from 'vitest'
import { occupiedCells, placedOutput, resolveFootprint } from '../geometry/footprint'
import { laneGeometry, shippedRules } from '../sim/rules'
import { mirrorFacing, worldBuilding } from '../sim/world'
import { isTraversable, PROVISIONAL_TERRAIN_TABLE } from '../terrain'
import { legacySquareTerritory, type ParcelTile, type TerrainKind, type Territory } from '../territory'
import {
  assembleBattlefield,
  BATTLEFIELD_LIMITS,
  localToWorldBuilding,
  localToWorldCell,
  localToWorldOutput,
  localToWorldPoint,
  PROVISIONAL_BATTLEFIELD_PARAMS,
  reflectCell,
  reflectFacing,
  reflectPoint,
  transformFacing,
  worldToLocalCell,
  worldToLocalPoint,
  type BattlefieldParams,
} from './index'

const params = { ...PROVISIONAL_BATTLEFIELD_PARAMS, neutralTiles: 2, minHeight: 1 }
const city = (tiles: readonly ParcelTile[], x = 0, y = 0): Territory => ({
  startingTileCount: tiles.length,
  parcels: [{ id: 'start', tiles, x, y, rot: 0, status: 'committed' }],
})
const rectangle = (w: number, h: number, x = 0, y = 0, terrain: TerrainKind = 'grass') => city(
  Array.from({ length: w * h }, (_, i) => ({ x: i % w, y: Math.floor(i / w), terrain })),
  x,
  y,
)
const irregular = city([
  { x: 0, y: 0, terrain: 'fertile' }, { x: 1, y: 0, terrain: 'forest' },
  { x: 0, y: 1, terrain: 'water' }, { x: 0, y: 2, terrain: 'rock' },
], -4, -6)

function assemble(player: Territory, opponent: Territory, options: BattlefieldParams = params) {
  const result = assembleBattlefield(player, opponent, options)
  if (!result.ok) throw new Error(result.message)
  return result.battlefield
}

describe('battlefield assembly', () => {
  it.each([shippedRules().geometry, laneGeometry({ ...shippedRules().config, grid: 24 })])(
    'projects the legacy $laneW × $laneH geometry and occupied cells exactly',
    (geometry) => {
      const territory = legacySquareTerritory(geometry.grid)
      const map = assemble(territory, territory, { ...params, neutralTiles: geometry.neutral })
      expect([map.width, map.height]).toEqual([geometry.laneW, geometry.laneH])
      expect(map.neutral).toEqual({ x: geometry.grid, y: 0, w: geometry.neutral, h: geometry.grid })
      expect(map.cities[1].worldBounds.x).toBe(geometry.enemyCityOrigin)
      const cells = [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 3 }]
      for (const side of [0, 1] as const) {
        expect([...map.ownedCells(side)]).toHaveLength(geometry.grid ** 2)
        expect(localToWorldBuilding(map.cities[side], cells)).toEqual(
          worldBuilding(side, { x: 2, y: 2, w: 2, h: 2, cells }, geometry),
        )
      }
    },
  )

  it.each([
    { short: 2, height: 5, top: 1 }, // odd padding: one row above, two below
    { short: 3, height: 5, top: 1 },
    { short: 5, height: 8, top: 1 }, // minimum height can pad both cities
  ])('centers the full bounds with downward odd padding ($short / $height)', ({ short, height, top }) => {
    const a = rectangle(3, 5, -4, -6)
    const b = rectangle(1, short, 7, -8)
    const map = assemble(a, b, { ...params, minHeight: height })
    const swap = assemble(b, a, { ...params, minHeight: height })
    expect([map.width, map.height]).toEqual([6, height])
    expect(map.cities[0].localBounds).toEqual({ x: -4, y: -6, w: 3, h: 5 })
    expect(map.cities[1].worldBounds).toEqual({ x: 5, y: top, w: 1, h: short })
    expect(swap.cities[0].worldBounds).toEqual({ x: 0, y: top, w: 1, h: short })
  })

  it('classifies all four regions and opens routes across unowned frontage', () => {
    const map = assemble(irregular, rectangle(1, 1))
    expect(map.cellAt({ x: 0, y: 0 })).toEqual({ region: 'owned-city', owner: 0, terrain: 'fertile' })
    expect(map.cellAt({ x: 1, y: 0 })).toEqual({ region: 'owned-city', owner: 0, terrain: 'forest' })
    expect(map.cellAt({ x: 1, y: 1 })).toEqual({ region: 'city-gap', owner: null, city: 0, terrain: 'grass' })
    expect(map.cellAt({ x: 2, y: 2 })).toEqual({ region: 'central-neutral', owner: null, terrain: 'grass' })
    expect(map.cellAt({ x: 4, y: 2 })).toEqual({ region: 'extra-neutral', owner: null, city: 1, terrain: 'grass' })
    // Only one owned tile reaches the left city's forward edge. All three edge
    // rows still have traversable frontage into the central strip.
    for (let y = 0; y < map.height; y++) {
      for (const x of [1, 2]) {
        expect(isTraversable(PROVISIONAL_TERRAIN_TABLE, map.cellAt({ x, y })!.terrain)).toBe(true)
      }
    }
    expect([...map.ownedCells(0)]).toEqual([
      { x: 0, y: 0, terrain: 'fertile' }, { x: 1, y: 0, terrain: 'forest' },
      { x: 0, y: 1, terrain: 'water' }, { x: 0, y: 2, terrain: 'rock' },
    ])
  })

  it('keeps neutral assignments separate from owned terrain and gap grass', () => {
    const map = assemble(irregular, rectangle(1, 1))
    const center = map.indexOf({ x: 2, y: 0 })!
    const extra = map.indexOf({ x: 4, y: 0 })!
    const result = map.withNeutralTerrain([{ index: center, terrain: 'rock' }, { index: extra, terrain: 'water' }])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.battlefield.cellAt({ x: 2, y: 0 })).toEqual({ region: 'central-neutral', owner: null, terrain: 'rock' })
    expect(result.battlefield.cellAt({ x: 4, y: 0 })).toEqual({ region: 'extra-neutral', owner: null, city: 1, terrain: 'water' })
    expect(map.terrainAtIndex(center)).toBe('grass')
    expect([...result.battlefield.ownedCells(0)]).toEqual([...map.ownedCells(0)])
    for (const index of [0, map.indexOf({ x: 1, y: 1 })!, -1, 0.5, map.width * map.height]) {
      expect(map.withNeutralTerrain([{ index, terrain: 'forest' }])).toMatchObject({ ok: false, code: 'invalid-neutral-assignment', index })
    }
    expect(map.withNeutralTerrain([{ index: center, terrain: 'fertile' as 'grass' }])).toMatchObject({
      ok: false, code: 'invalid-neutral-assignment', index: center,
    })
  })

  it('supports a zero-width separation and derives a snapshot without editing either input', () => {
    const player = structuredClone(irregular)
    const before = structuredClone(player)
    const opponent = rectangle(2, 1)
    const map = assemble(player, opponent, { ...params, neutralTiles: 0 })
    expect(map.neutral).toEqual({ x: 2, y: 0, w: 0, h: 3 })
    expect(map.cellAt({ x: 2, y: 1 })).toEqual({ region: 'owned-city', owner: 1, terrain: 'grass' })
    expect(player).toEqual(before)
    Object.assign(player.parcels[0]!.tiles[0]!, { terrain: 'rock' })
    expect(map.terrainAtIndex(0)).toBe('fertile')
  })

  it('rejects invalid parameters, territories, and empty cities with structured codes', () => {
    const a = rectangle(2, 2)
    for (const options of [
      null, {}, { ...params, neutralTiles: -1 }, { ...params, neutralTiles: 1.5 },
      { ...params, neutralTiles: Infinity }, { ...params, minHeight: 0 },
      { ...params, maxHeight: BATTLEFIELD_LIMITS.maxHeight + 1 },
      { ...params, minHeight: 4, maxHeight: 3 }, { ...params, maxWidth: Number.MAX_SAFE_INTEGER },
    ]) {
      expect(assembleBattlefield(a, a, options as BattlefieldParams)).toMatchObject({ ok: false, code: 'invalid-parameters' })
    }
    expect(assembleBattlefield(a, { parcels: [], startingTileCount: 0 }, params)).toMatchObject({
      ok: false, code: 'empty-territory', side: 1,
    })
    expect(assembleBattlefield(null as unknown as Territory, a, params)).toMatchObject({
      ok: false, code: 'invalid-territory', side: 0, cause: { code: 'invalid-parcel' },
    })
    const disconnected = city([{ x: 0, y: 0, terrain: 'grass' }, { x: 1, y: 1, terrain: 'grass' }])
    expect(assembleBattlefield(a, disconnected, params)).toMatchObject({
      ok: false, code: 'invalid-territory', side: 1, cause: { code: 'parcel-disconnected' },
    })
  })

  it('rejects dimensions over either maximum and accepts an exact technical boundary', () => {
    const { maxWidth, maxHeight } = BATTLEFIELD_LIMITS
    const a = rectangle(3, 2)
    const b = rectangle(1, 4)
    expect(assembleBattlefield(a, b, { ...params, maxWidth: 5 })).toMatchObject({
      ok: false, code: 'dimensions-exceeded', width: 6, height: 4, maxWidth: 5,
    })
    expect(assembleBattlefield(a, b, { ...params, maxHeight: 3 })).toMatchObject({
      ok: false, code: 'dimensions-exceeded', width: 6, height: 4, maxHeight: 3,
    })
    const thin = rectangle(1, maxHeight)
    const boundary = assemble(thin, thin, { minHeight: maxHeight, neutralTiles: maxWidth - 2, maxWidth, maxHeight })
    expect(boundary.coordinateAt(maxWidth * maxHeight - 1)).toEqual({ x: maxWidth - 1, y: maxHeight - 1 })
  })
})

describe('battlefield transforms', () => {
  it('round-trips valid indices, rejects fractional and out-of-envelope queries', () => {
    const map = assemble(irregular, rectangle(2, 5))
    for (let i = 0; i < map.width * map.height; i++) {
      const cell = { x: i % map.width, y: Math.floor(i / map.width) }
      expect(map.coordinateAt(i)).toEqual(cell)
      expect(map.indexOf(cell)).toBe(i)
      expect(map.terrainAtIndex(i)).toBe(map.cellAt(cell)?.terrain)
    }
    for (const index of [-1, 1.5, Infinity, NaN, map.width * map.height]) {
      expect(map.coordinateAt(index)).toBeUndefined()
      expect(map.terrainAtIndex(index)).toBeUndefined()
    }
    for (const cell of [{ x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1.5, y: 0 }, { x: 0, y: map.height }, { x: map.width, y: 0 }]) {
      expect(map.indexOf(cell)).toBeUndefined()
      expect(map.cellAt(cell)).toBeUndefined()
    }
  })

  it('round-trips cells, centers, edges, and other continuous coordinates on both sides', () => {
    const map = assemble(irregular, rectangle(2, 5, -12, -10))
    const swap = assemble(rectangle(2, 5, -12, -10), irregular)
    expect(reflectCell(0, map.width)).toBe(map.width - 1)
    expect(reflectPoint(0, map.width)).toBe(map.width)
    for (const region of map.cities) {
      const cell = { x: region.localBounds.x, y: region.localBounds.y }
      const mapped = localToWorldCell(region, cell)
      expect(worldToLocalCell(region, mapped)).toEqual(cell)
      const center = { x: cell.x + 0.5, y: cell.y + 0.5 }
      expect(localToWorldPoint(region, center)).toEqual({ x: mapped.x + 0.5, y: mapped.y + 0.5 })
      for (const point of [cell, center, { x: cell.x - 2.25, y: cell.y + 0.125 }]) {
        const projected = localToWorldPoint(region, point)
        expect(worldToLocalPoint(region, projected)).toEqual(point)
        expect(localToWorldPoint(swap.cities[1 - region.side]!, point)).toEqual({
          x: reflectPoint(projected.x, map.width), y: projected.y,
        })
      }
    }
    for (const facing of [0, 1, 2, 3] as const) {
      expect(transformFacing(map.cities[0], facing)).toBe(facing)
      expect(transformFacing(map.cities[1], facing)).toBe(mirrorFacing(facing))
      expect(reflectFacing(reflectFacing(facing))).toBe(facing)
    }
  })

  it('projects rotated irregular footprints and authored outputs without reselecting a door', () => {
    const map = assemble(rectangle(5, 5), rectangle(5, 5, -8, -6))
    const shape = resolveFootprint({
      shape: 'cells',
      cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      output: { x: 2, y: 0, facing: 0 },
    })
    const cells = occupiedCells(shape, 1, -7, -5)
    const output = placedOutput(shape, 1, -7, -5)
    const region = map.cities[1]
    expect(localToWorldBuilding(region, cells)).toEqual({
      x: 9, y: 1, w: 2, h: 2,
      cells: [{ x: 10, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 2 }],
    })
    expect(localToWorldOutput(region, output)).toEqual({ cell: { x: 9, y: 3 }, facing: 1 })
    expect(localToWorldOutput(region, placedOutput(shape, 0, -7, -5))).toEqual({ cell: { x: 8, y: 1 }, facing: 2 })
    expect(localToWorldOutput(region, null)).toBeNull()
  })
})
