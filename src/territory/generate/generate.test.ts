import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createRng } from '../../sim/rng'
import {
  attachParcel,
  boundingRect,
  enumeratePlacements,
  firstEnclosedHole,
  isOrthogonallyConnected,
  isOrthogonallyConvex,
  ownedTiles,
  validateParcel,
  validateTerritory,
} from '../index'
import type { Parcel, ParcelTile, TerrainKind, Territory, TerritoryLimits } from '../types'
import { TERRAIN_KINDS } from '../types'
import {
  PARCEL_SHAPE_KINDS,
  TerritoryGenerationError,
  generateParcel,
  generateParcelDetailed,
  generateStartingTerritory,
  generateStartingTerritoryDetailed,
  measureParcel,
  measureTerritory,
  validateParcelParams,
  validateStartingParams,
} from './index'
import type { GenerationErrorCode, ParcelParams, ParcelShapeKind, StartingTerritoryParams } from './index'
import { rectanglePositions, rasterize } from './grid'
import { PROVISIONAL_BUILDABLE, PROVISIONAL_PARCEL, PROVISIONAL_STARTING } from './provisional'

const seed = (n: number) => `mulberry32-1:${n}`
const SEEDS = 1000

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner)
    Object.freeze(value)
  }
  return value
}

const clone = <T>(v: T): T => structuredClone(v)

function expectCode(run: () => unknown, code: GenerationErrorCode): TerritoryGenerationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(TerritoryGenerationError)
    expect((error as TerritoryGenerationError).code).toBe(code)
    return error as TerritoryGenerationError
  }
  throw new Error(`expected a ${code} failure`)
}

function runLengths(tiles: readonly { x: number; y: number }[], axis: 'x' | 'y'): number[] {
  const counts = new Map<number, number>()
  for (const t of tiles) counts.set(t[axis], (counts.get(t[axis]) ?? 0) + 1)
  return [...counts.values()]
}

const only = (kind: ParcelShapeKind, extra: Partial<ParcelParams> = {}): ParcelParams => ({
  ...clone(PROVISIONAL_PARCEL),
  shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { [kind]: 1 } },
  ...extra,
})

describe('starting territory: legality over many seeds', () => {
  for (const [name, params] of Object.entries(PROVISIONAL_STARTING)) {
    it(`${name}: ${SEEDS} seeds are legal, exact, bounded, thick and buildable`, () => {
      const kinds = PROVISIONAL_BUILDABLE
      for (let s = 1; s <= SEEDS; s++) {
        const result = generateStartingTerritoryDetailed(createRng(seed(s)), params)
        const t = result.territory
        const tiles = ownedTiles(t)
        const where = `seed ${s}`

        expect(validateTerritory(t, params.limits), where).toEqual({ ok: true })
        expect(isOrthogonallyConnected(tiles), where).toBe(true)
        expect(isOrthogonallyConvex(tiles), where).toBe(true)
        expect(firstEnclosedHole(tiles), where).toBeNull()

        expect(tiles.length, where).toBe(params.tileCount)
        expect(t.startingTileCount, where).toBe(params.tileCount)
        expect(t.parcels, where).toHaveLength(1)
        expect(t.parcels[0].status, where).toBe('committed')
        expect(t.parcels[0].id).toBe('starting')
        expect([t.parcels[0].x, t.parcels[0].y, t.parcels[0].rot]).toEqual([0, 0, 0])

        const rect = boundingRect(tiles)!
        expect(rect.w, where).toBeLessThanOrEqual(params.limits.maxWidth)
        expect(rect.h, where).toBeLessThanOrEqual(params.limits.maxHeight)
        const fill = tiles.length / (rect.w * rect.h)
        expect(fill, where).toBeGreaterThanOrEqual(params.shape.minFillRatio - 1e-9)
        expect(fill, where).toBeLessThanOrEqual(params.shape.maxFillRatio + 1e-9)
        expect(Math.max(rect.w, rect.h) / Math.min(rect.w, rect.h), where).toBeLessThanOrEqual(params.shape.maxAspectRatio + 1e-9)

        for (const n of [...runLengths(tiles, 'x'), ...runLengths(tiles, 'y')]) {
          expect(n, where).toBeGreaterThanOrEqual(params.shape.minThickness)
        }

        const good = tiles.filter((x) => kinds.includes(x.terrain as (typeof kinds)[number]))
        expect(good.length, where).toBeGreaterThanOrEqual(params.buildable.minTiles)
        const grid = rasterize(tiles, (x) => kinds.includes(x.terrain as (typeof kinds)[number]))!
        const { minRectWidth: rw, minRectHeight: rh } = params.buildable
        expect(rectanglePositions(grid, rw, rh).length + rectanglePositions(grid, rh, rw).length, where).toBeGreaterThan(0)
        expect(result.attempts).toBeGreaterThanOrEqual(1)
      }
    })
  }

  it('records the actual starting tile count and keeps every parcel committed', () => {
    const t = generateStartingTerritory(createRng(seed(5)), PROVISIONAL_STARTING.small)
    expect(t.startingTileCount).toBe(t.parcels.reduce((n, p) => n + p.tiles.length, 0))
    expect(t.parcels.every((p) => p.status === 'committed')).toBe(true)
  })

  it('honours acceptance constraints', () => {
    const params = PROVISIONAL_STARTING.medium
    for (let s = 1; s <= 200; s++) {
      const { metrics } = generateStartingTerritoryDetailed(createRng(seed(s)), params)
      expect(metrics.buildableFraction).toBeGreaterThanOrEqual(0.7)
      const rect = metrics.largestBuildableRect!
      expect(rect.w * rect.h).toBeGreaterThanOrEqual(64)
      expect(metrics.expansion.frontierTiles).toBeGreaterThanOrEqual(20)
    }
  })

  it('uses the configured parcel id', () => {
    const t = generateStartingTerritory(createRng(seed(1)), { ...PROVISIONAL_STARTING.small, parcelId: 'home' })
    expect(t.parcels[0].id).toBe('home')
  })
})

describe('starting territory: determinism and streams', () => {
  it('equal seed and parameters give equal territories; the caller gets a fresh object each time', () => {
    for (const params of Object.values(PROVISIONAL_STARTING)) {
      const a = generateStartingTerritory(createRng(seed(42)), params)
      const b = generateStartingTerritory(createRng(seed(42)), clone(params))
      expect(b).toEqual(a)
      expect(JSON.stringify(b)).toBe(JSON.stringify(a))
      expect(b).not.toBe(a)
    }
  })

  it('different seeds give varied shapes and terrain', () => {
    const params = PROVISIONAL_STARTING.small
    const shapes = new Set<string>()
    const full = new Set<string>()
    for (let s = 1; s <= 200; s++) {
      const t = generateStartingTerritory(createRng(seed(s)), params)
      shapes.add(ownedTiles(t).map((x) => `${x.x},${x.y}`).join(';'))
      full.add(JSON.stringify(t))
    }
    expect(shapes.size).toBeGreaterThan(100)
    expect(full.size).toBe(200)
  })

  it('draws exactly one value from the supplied stream', () => {
    const used = createRng(seed(9))
    generateStartingTerritory(used, PROVISIONAL_STARTING.small)
    const reference = createRng(seed(9))
    reference.nextUint32()
    expect(used.nextUint32()).toBe(reference.nextUint32())
  })

  it('a derived shape stream and a derived terrain stream are independent: new weights keep the silhouette', () => {
    const base = PROVISIONAL_STARTING.small
    const other = { ...clone(base), terrain: { weights: { grass: 1, water: 1 }, clustering: 0.9 } }
    for (let s = 1; s <= 50; s++) {
      const a = generateStartingTerritory(createRng(seed(s)), base)
      const b = generateStartingTerritory(createRng(seed(s)), other)
      const silhouette = (t: Territory) => ownedTiles(t).map((x) => `${x.x},${x.y}`)
      expect(silhouette(b)).toEqual(silhouette(a))
      expect(JSON.stringify(b)).not.toBe(JSON.stringify(a))
    }
  })

  it('two players seeded alike get identical conditions; differently seeded players get comparable ones', () => {
    const params = PROVISIONAL_STARTING.small
    const a = generateStartingTerritory(createRng(seed(7)), params)
    expect(generateStartingTerritory(createRng(seed(7)), params)).toEqual(a)
    const opts = { limits: params.limits, buildableTerrains: PROVISIONAL_BUILDABLE }
    const ma = measureTerritory(a, opts)
    const mb = measureTerritory(generateStartingTerritory(createRng(seed(8)), params), opts)
    expect(mb.totalTiles).toBe(ma.totalTiles)
    expect(mb.buildableTiles).toBeGreaterThanOrEqual(params.buildable.minTiles)
    expect(ma.buildableTiles).toBeGreaterThanOrEqual(params.buildable.minTiles)
  })

  it('derived streams of one parent give different territories', () => {
    const parent = createRng(seed(3))
    const a = generateStartingTerritory(parent.derive('player:0'), PROVISIONAL_STARTING.small)
    const b = generateStartingTerritory(parent.derive('player:1'), PROVISIONAL_STARTING.small)
    expect(a).not.toEqual(b)
  })
})

describe('starting territory: terrain and buildable space', () => {
  it('forces a buildable rectangle and the buildable minimum even when terrain is mostly blocked', () => {
    const params: StartingTerritoryParams = {
      ...clone(PROVISIONAL_STARTING.small),
      terrain: { weights: { grass: 5, forest: 60, rock: 20, water: 15 }, clustering: 0.6 },
      buildable: { terrains: ['grass'], minTiles: 70, minRectWidth: 6, minRectHeight: 4 },
    }
    for (let s = 1; s <= 200; s++) {
      const t = generateStartingTerritory(createRng(seed(s)), params)
      const tiles = ownedTiles(t)
      const grass = tiles.filter((x) => x.terrain === 'grass')
      expect(grass.length).toBeGreaterThanOrEqual(70)
      const grid = rasterize(tiles, (x) => x.terrain === 'grass')!
      expect(rectanglePositions(grid, 6, 4).length + rectanglePositions(grid, 4, 6).length).toBeGreaterThan(0)
    }
  })

  it('uses only terrain kinds with a positive weight, and clustering keeps neighbours alike', () => {
    const loose = { ...clone(PROVISIONAL_STARTING.small), terrain: { weights: { grass: 1, forest: 1 }, clustering: 0 } }
    const tight = { ...clone(loose), terrain: { weights: { grass: 1, forest: 1 }, clustering: 0.9 } }
    const alike = (params: StartingTerritoryParams) => {
      let same = 0
      let pairs = 0
      for (let s = 1; s <= 30; s++) {
        const tiles = ownedTiles(generateStartingTerritory(createRng(seed(s)), params))
        const at = new Map(tiles.map((t) => [`${t.x},${t.y}`, t.terrain]))
        for (const t of tiles) {
          expect(['grass', 'forest']).toContain(t.terrain)
          const east = at.get(`${t.x + 1},${t.y}`)
          if (east) (pairs++, east === t.terrain && same++)
        }
      }
      return same / pairs
    }
    expect(alike(tight)).toBeGreaterThan(alike(loose) + 0.1)
  })
})

describe('starting territory: failures are clear and bounded', () => {
  const base = PROVISIONAL_STARTING.small
  const mutate = (change: (p: StartingTerritoryParams) => void): StartingTerritoryParams => {
    const p = clone(base)
    change(p)
    return p
  }
  const invalid: Array<[string, StartingTerritoryParams, GenerationErrorCode]> = [
    ['limits of zero', mutate((p) => (p.limits = { maxWidth: 0, maxHeight: 10 })), 'invalid-params'],
    ['limits beyond 256', mutate((p) => (p.limits = { maxWidth: 257, maxHeight: 10 })), 'invalid-params'],
    ['fractional tile count', mutate((p) => (p.tileCount = 10.5)), 'invalid-params'],
    ['zero tile count', mutate((p) => (p.tileCount = 0)), 'invalid-params'],
    ['NaN tile count', mutate((p) => (p.tileCount = Number.NaN)), 'invalid-params'],
    ['empty parcel id', mutate((p) => (p.parcelId = '')), 'invalid-params'],
    ['zero maxAttempts', mutate((p) => (p.maxAttempts = 0)), 'invalid-params'],
    ['fill ratio above 1', mutate((p) => (p.shape.maxFillRatio = 1.2)), 'invalid-params'],
    ['min fill above max fill', mutate((p) => ((p.shape.minFillRatio = 0.9), (p.shape.maxFillRatio = 0.8))), 'invalid-params'],
    ['aspect ratio below 1', mutate((p) => (p.shape.maxAspectRatio = 0.5)), 'invalid-params'],
    ['zero thickness', mutate((p) => (p.shape.minThickness = 0)), 'invalid-params'],
    ['no buildable terrain kinds', mutate((p) => (p.buildable.terrains = [])), 'invalid-params'],
    ['unknown buildable terrain', mutate((p) => (p.buildable.terrains = ['lava' as TerrainKind])), 'invalid-params'],
    ['negative weight', mutate((p) => (p.terrain.weights = { grass: -1 })), 'invalid-params'],
    ['all-zero weights', mutate((p) => (p.terrain.weights = { grass: 0 })), 'invalid-params'],
    ['infinite weight', mutate((p) => (p.terrain.weights = { grass: Number.POSITIVE_INFINITY })), 'invalid-params'],
    ['unknown weight kind', mutate((p) => (p.terrain.weights = { lava: 1 } as never)), 'invalid-params'],
    ['clustering above 1', mutate((p) => (p.terrain.clustering = 1.5)), 'invalid-params'],
    ['bad acceptance fraction', mutate((p) => (p.acceptance = { minBuildableFraction: 2 })), 'invalid-params'],
    ['tile count above the limits', mutate((p) => (p.tileCount = 197)), 'unsatisfiable'],
    ['buildable minimum above the tile count', mutate((p) => (p.buildable.minTiles = 97)), 'unsatisfiable'],
    ['rectangle larger than the tile count', mutate((p) => ((p.buildable.minRectWidth = 10), (p.buildable.minRectHeight = 10))), 'unsatisfiable'],
    ['rectangle outside the limits', mutate((p) => ((p.buildable.minRectWidth = 15), (p.buildable.minRectHeight = 5))), 'unsatisfiable'],
    ['no buildable terrain has weight', mutate((p) => (p.terrain.weights = { forest: 1, rock: 1 })), 'unsatisfiable'],
    ['fill range no box can meet', mutate((p) => ((p.tileCount = 97), (p.shape.minFillRatio = 0.99), (p.shape.maxFillRatio = 1))), 'unsatisfiable'],
    ['thickness that leaves no box', mutate((p) => (p.shape.minThickness = 14)), 'unsatisfiable'],
  ]
  for (const [label, params, code] of invalid) {
    it(`${label} fails with ${code} before any generation`, () => {
      const check = validateStartingParams(params)
      expect(check.ok).toBe(false)
      if (!check.ok) expect(check.code).toBe(code)
      const error = expectCode(() => generateStartingTerritory(createRng(seed(1)), params), code)
      expect(error.message.length).toBeGreaterThan(10)
    })
  }

  it('an acceptance constraint nothing can satisfy ends after the attempt bound', () => {
    const params = { ...clone(base), maxAttempts: 7, acceptance: { minLargestBuildableRectArea: 96 } }
    const error = expectCode(() => generateStartingTerritory(createRng(seed(1)), params), 'attempts-exhausted')
    expect(error.message).toContain('limit 7')
    expect(error.message).toContain('largest buildable rectangle')
  })

  it('a carve that can never reach the count fails with attempts-exhausted, not a loop', () => {
    const params = {
      ...clone(base),
      tileCount: 60,
      limits: { maxWidth: 10, maxHeight: 10 },
      shape: { minFillRatio: 0.3, maxFillRatio: 0.6, maxAspectRatio: 1, minThickness: 8 },
      buildable: { terrains: ['grass' as const], minTiles: 10, minRectWidth: 2, minRectHeight: 2 },
    }
    const error = expectCode(() => generateStartingTerritory(createRng(seed(1)), params), 'attempts-exhausted')
    expect(error.message).toContain('could not be carved')
  })

  it('does not modify frozen parameters', () => {
    const frozen = deepFreeze(clone(PROVISIONAL_STARTING.medium))
    expect(() => generateStartingTerritory(createRng(seed(1)), frozen)).not.toThrow()
    const frozenParcel = deepFreeze(clone(PROVISIONAL_PARCEL))
    expect(() => generateParcel(createRng(seed(1)), frozenParcel)).not.toThrow()
  })
})

describe('starting territory: existing geometry boundaries', () => {
  const rectangleOnly = (w: number, h: number, extra: Partial<StartingTerritoryParams> = {}): StartingTerritoryParams => ({
    limits: { maxWidth: w, maxHeight: h },
    tileCount: w * h,
    shape: { minFillRatio: 1, maxFillRatio: 1, maxAspectRatio: 256, minThickness: 1 },
    buildable: { terrains: ['grass'], minTiles: 1, minRectWidth: 1, minRectHeight: 1 },
    terrain: { weights: { grass: 1 }, clustering: 0 },
    ...extra,
  })

  it('fills the limits exactly at the largest allowed size', () => {
    const params = rectangleOnly(256, 256)
    const t = generateStartingTerritory(createRng(seed(1)), params)
    expect(ownedTiles(t)).toHaveLength(65536)
    expect(validateTerritory(t, params.limits)).toEqual({ ok: true })
  })

  it('makes a single-tile territory', () => {
    const params = rectangleOnly(1, 1)
    const t = generateStartingTerritory(createRng(seed(1)), params)
    expect(ownedTiles(t)).toEqual([{ x: 0, y: 0, terrain: 'grass', parcelId: 'starting' }])
  })

  it('fits a one-tile-wide strip', () => {
    const params = rectangleOnly(1, 9)
    const t = generateStartingTerritory(createRng(seed(1)), params)
    expect(boundingRect(ownedTiles(t))).toEqual({ x: 0, y: 0, w: 1, h: 9 })
  })

  it('carves one tile off an otherwise full box, at the limits', () => {
    const params = rectangleOnly(5, 5, { tileCount: 24, shape: { minFillRatio: 0.9, maxFillRatio: 0.99, maxAspectRatio: 1, minThickness: 4 } })
    for (let s = 1; s <= 100; s++) {
      const t = generateStartingTerritory(createRng(seed(s)), params)
      expect(ownedTiles(t)).toHaveLength(24)
      expect(validateTerritory(t, params.limits)).toEqual({ ok: true })
    }
  })

  it('one more tile than the limits hold is refused', () => {
    expectCode(() => generateStartingTerritory(createRng(seed(1)), rectangleOnly(4, 4, { tileCount: 17 })), 'unsatisfiable')
  })

  it('works on a territory the existing placement search can extend in every direction', () => {
    const params = PROVISIONAL_STARTING.small
    const wide = { maxWidth: 20, maxHeight: 20, minAttachmentTiles: 3 }
    const t = generateStartingTerritory(createRng(seed(11)), params)
    const bar: ParcelTile[] = [
      { x: 0, y: 0, terrain: 'grass' },
      { x: 1, y: 0, terrain: 'grass' },
      { x: 2, y: 0, terrain: 'grass' },
    ]
    expect(enumeratePlacements(t, bar, wide).length).toBeGreaterThan(10)
  })
})

describe('parcel generation', () => {
  it(`${SEEDS} seeds are legal, normalized, in range and new`, () => {
    const params = PROVISIONAL_PARCEL
    const limits: TerritoryLimits = { maxWidth: params.maxWidth, maxHeight: params.maxHeight }
    for (let s = 1; s <= SEEDS; s++) {
      const parcel = generateParcel(createRng(seed(s)), params)
      const where = `seed ${s}`
      expect(validateParcel(parcel, limits), where).toEqual({ ok: true })
      expect(parcel.id).toBe(params.id)
      expect(parcel.status).toBe('new')
      expect([parcel.x, parcel.y, parcel.rot]).toEqual([0, 0, 0])
      expect(parcel.tiles.length, where).toBeGreaterThanOrEqual(params.minTiles)
      expect(parcel.tiles.length, where).toBeLessThanOrEqual(params.maxTiles)
      expect(isOrthogonallyConnected(parcel.tiles), where).toBe(true)
      const rect = boundingRect(parcel.tiles)!
      expect([rect.x, rect.y], where).toEqual([0, 0])
      expect(rect.w, where).toBeLessThanOrEqual(params.maxWidth)
      expect(rect.h, where).toBeLessThanOrEqual(params.maxHeight)
      const keys = parcel.tiles.map((t) => t.y * 1000 + t.x)
      expect(keys, where).toEqual([...keys].sort((a, b) => a - b))
      for (const t of parcel.tiles) expect(TERRAIN_KINDS).toContain(t.terrain)
    }
  })

  it('equal seed and parameters give equal parcels; ids come only from the caller', () => {
    const a = generateParcel(createRng(seed(4)), PROVISIONAL_PARCEL)
    expect(generateParcel(createRng(seed(4)), clone(PROVISIONAL_PARCEL))).toEqual(a)
    const renamed = generateParcel(createRng(seed(4)), { ...PROVISIONAL_PARCEL, id: 'offer-3-1' })
    expect(renamed.id).toBe('offer-3-1')
    expect({ ...renamed, id: a.id }).toEqual(a)
  })

  it('successive calls on one stream give different parcels, and each call takes one draw', () => {
    const rng = createRng(seed(2))
    const parcels = Array.from({ length: 50 }, (_, i) => generateParcel(rng, { ...PROVISIONAL_PARCEL, id: `p${i}` }))
    expect(new Set(parcels.map((p) => JSON.stringify(p.tiles))).size).toBeGreaterThan(30)
    const reference = createRng(seed(2))
    for (let i = 0; i < 50; i++) reference.nextUint32()
    expect(rng.nextUint32()).toBe(reference.nextUint32())
  })

  it('changing one parcel\'s parameters does not change the next parcel on the stream', () => {
    const run = (first: ParcelParams) => {
      const rng = createRng(seed(6))
      generateParcel(rng, first)
      return generateParcel(rng, PROVISIONAL_PARCEL)
    }
    expect(run({ ...PROVISIONAL_PARCEL, minTiles: 6, maxTiles: 6 })).toEqual(run(PROVISIONAL_PARCEL))
  })

  it('shape and terrain are independent streams: new weights keep the silhouette', () => {
    const other: ParcelParams = { ...clone(PROVISIONAL_PARCEL), terrain: { weights: { water: 1 }, clustering: 0 } }
    for (let s = 1; s <= 100; s++) {
      const a = generateParcel(createRng(seed(s)), PROVISIONAL_PARCEL)
      const b = generateParcel(createRng(seed(s)), other)
      expect(b.tiles.map((t) => [t.x, t.y])).toEqual(a.tiles.map((t) => [t.x, t.y]))
      expect(b.tiles.every((t) => t.terrain === 'water')).toBe(true)
    }
  })

  it('shows every configured shape kind with roughly the configured frequency, and many distinct shapes', () => {
    const counts: Record<string, number> = {}
    const shapes = new Set<string>()
    for (let s = 1; s <= 2000; s++) {
      const { parcel, kind } = generateParcelDetailed(createRng(seed(s)), PROVISIONAL_PARCEL)
      counts[kind] = (counts[kind] ?? 0) + 1
      shapes.add(parcel.tiles.map((t) => `${t.x},${t.y}`).join(';'))
    }
    const total = Object.values(PROVISIONAL_PARCEL.shape.weights).reduce((a, b) => a + (b ?? 0), 0)
    for (const kind of PARCEL_SHAPE_KINDS) {
      const expected = (PROVISIONAL_PARCEL.shape.weights[kind] ?? 0) / total
      expect(counts[kind] / 2000).toBeGreaterThan(expected - 0.05)
      expect(counts[kind] / 2000).toBeLessThan(expected + 0.05)
    }
    expect(shapes.size).toBeGreaterThan(100)
  })

  describe('each shape kind alone', () => {
    it('rectangle: a full compact rectangle', () => {
      const params = only('rectangle')
      for (let s = 1; s <= 300; s++) {
        const m = measureParcel(generateParcel(createRng(seed(s)), params))
        expect(m.compactness).toBe(1)
        expect(Math.max(m.width, m.height) / Math.min(m.width, m.height)).toBeLessThanOrEqual(params.shape.compactMaxAspect)
      }
    })

    it('elongated: a full rectangle at least as long as the aspect rule', () => {
      const params = only('elongated')
      for (let s = 1; s <= 300; s++) {
        const m = measureParcel(generateParcel(createRng(seed(s)), params))
        expect(m.compactness).toBe(1)
        expect(Math.max(m.width, m.height) / Math.min(m.width, m.height)).toBeGreaterThanOrEqual(params.shape.elongatedMinAspect)
      }
    })

    it('lShaped: two arms, one notched corner, every corner and orientation seen', () => {
      const params = only('lShaped')
      const notches = new Set<string>()
      for (let s = 1; s <= 400; s++) {
        const parcel = generateParcel(createRng(seed(s)), params)
        const m = measureParcel(parcel)
        expect(m.compactness).toBeLessThan(1)
        expect(new Set(runLengths(parcel.tiles, 'y')).size).toBe(2)
        expect(new Set(runLengths(parcel.tiles, 'x')).size).toBe(2)
        expect(isOrthogonallyConvex(parcel.tiles)).toBe(true)
        const owned = new Set(parcel.tiles.map((t) => `${t.x},${t.y}`))
        notches.add(['0,0', `${m.width - 1},0`, `0,${m.height - 1}`, `${m.width - 1},${m.height - 1}`].map((k) => (owned.has(k) ? 1 : 0)).join(''))
      }
      expect(notches.size).toBe(4)
    })

    it('stepped: carved from a box, at least the configured fill, never a rectangle', () => {
      const params = only('stepped')
      for (let s = 1; s <= 300; s++) {
        const m = measureParcel(generateParcel(createRng(seed(s)), params))
        expect(m.compactness).toBeGreaterThanOrEqual(params.shape.steppedMinFill - 1e-9)
        expect(m.compactness).toBeLessThan(1)
      }
    })
  })

  describe('tile count and dimension constraints', () => {
    const cases: Array<[string, Partial<ParcelParams>]> = [
      ['exactly seven tiles (no rectangle can have seven)', { minTiles: 7, maxTiles: 7, shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { lShaped: 1, stepped: 1 } } }],
      ['exactly twelve tiles', { minTiles: 12, maxTiles: 12 }],
      ['a narrow limit', { maxWidth: 2, maxHeight: 9, minTiles: 3, maxTiles: 10 }],
      ['a flat limit', { maxWidth: 9, maxHeight: 2, minTiles: 3, maxTiles: 10 }],
      ['a large range', { minTiles: 20, maxTiles: 60, maxWidth: 12, maxHeight: 12 }],
    ]
    for (const [label, change] of cases) {
      it(`${label}`, () => {
        const params: ParcelParams = {
          ...clone(PROVISIONAL_PARCEL),
          shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { elongated: 1, lShaped: 1, stepped: 1 }, steppedMinFill: 0.6 },
          ...change,
        }
        const limits = { maxWidth: params.maxWidth, maxHeight: params.maxHeight }
        for (let s = 1; s <= 300; s++) {
          const p = generateParcel(createRng(seed(s)), params)
          expect(p.tiles.length).toBeGreaterThanOrEqual(params.minTiles)
          expect(p.tiles.length).toBeLessThanOrEqual(params.maxTiles)
          expect(validateParcel(p, limits)).toEqual({ ok: true })
        }
      })
    }

    it('makes a one-tile parcel and a parcel as wide as the limit', () => {
      const one = generateParcel(createRng(seed(1)), only('rectangle', { minTiles: 1, maxTiles: 1 }))
      expect(one.tiles).toHaveLength(1)
      const strip = generateParcel(createRng(seed(1)), only('elongated', { minTiles: 6, maxTiles: 6, maxWidth: 6, maxHeight: 1 }))
      expect(boundingRect(strip.tiles)).toEqual({ x: 0, y: 0, w: 6, h: 1 })
    })

    it('uses the whole allowed range and no tile count outside it', () => {
      const seen = new Set<number>()
      for (let s = 1; s <= 600; s++) seen.add(generateParcel(createRng(seed(s)), PROVISIONAL_PARCEL).tiles.length)
      expect(Math.min(...seen)).toBe(PROVISIONAL_PARCEL.minTiles)
      expect(Math.max(...seen)).toBe(PROVISIONAL_PARCEL.maxTiles)
    })
  })

  describe('terrain', () => {
    const terrainOnly = (weights: ParcelParams['terrain']['weights'], clustering = 0, weightJitter = 0): ParcelParams => ({
      ...clone(PROVISIONAL_PARCEL),
      shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { rectangle: 1, lShaped: 1, stepped: 1 } },
      terrain: { weights, clustering, weightJitter },
    })

    it('a single weighted kind fills every tile; zero-weight kinds never appear', () => {
      for (const kind of TERRAIN_KINDS) {
        const p = generateParcel(createRng(seed(1)), terrainOnly({ [kind]: 3 }))
        expect(p.tiles.every((t) => t.terrain === kind)).toBe(true)
      }
      for (let s = 1; s <= 300; s++) {
        const p = generateParcel(createRng(seed(s)), terrainOnly({ grass: 1, forest: 1, rock: 0 }, 0.5))
        expect(p.tiles.every((t) => t.terrain === 'grass' || t.terrain === 'forest')).toBe(true)
      }
    })

    it('tile frequencies follow the weights, with and without clustering', () => {
      const weights = { grass: 6, forest: 3, water: 1 }
      for (const clustering of [0, 0.8]) {
        const params: ParcelParams = { ...terrainOnly(weights, clustering), minTiles: 16, maxTiles: 16 }
        const counts: Record<string, number> = {}
        let total = 0
        for (let s = 1; s <= 1500; s++) {
          for (const t of generateParcel(createRng(seed(s)), params).tiles) {
            counts[t.terrain] = (counts[t.terrain] ?? 0) + 1
            total++
          }
        }
        expect(counts.grass / total).toBeGreaterThan(0.57)
        expect(counts.grass / total).toBeLessThan(0.63)
        expect(counts.forest / total).toBeGreaterThan(0.27)
        expect(counts.forest / total).toBeLessThan(0.33)
        expect(counts.water / total).toBeGreaterThan(0.07)
        expect(counts.water / total).toBeLessThan(0.13)
      }
    })

    it('weight jitter makes compositions differ more between parcels', () => {
      const spread = (jitter: number) => {
        const shares: number[] = []
        for (let s = 1; s <= 400; s++) {
          const p = generateParcel(createRng(seed(s)), { ...terrainOnly({ grass: 1, forest: 1 }, 0, jitter), minTiles: 16, maxTiles: 16 })
          shares.push(p.tiles.filter((t) => t.terrain === 'forest').length / 16)
        }
        const mean = shares.reduce((a, b) => a + b, 0) / shares.length
        return shares.reduce((a, b) => a + (b - mean) ** 2, 0) / shares.length
      }
      expect(spread(1)).toBeGreaterThan(spread(0) * 1.3)
    })
  })

  describe('failures are clear and bounded', () => {
    const mutate = (change: (p: ParcelParams) => void): ParcelParams => {
      const p = clone(PROVISIONAL_PARCEL)
      change(p)
      return p
    }
    const invalid: Array<[string, ParcelParams, GenerationErrorCode]> = [
      ['empty id', mutate((p) => (p.id = '')), 'invalid-params'],
      ['min above max', mutate((p) => ((p.minTiles = 9), (p.maxTiles = 8))), 'invalid-params'],
      ['zero min', mutate((p) => (p.minTiles = 0)), 'invalid-params'],
      ['fractional max', mutate((p) => (p.maxTiles = 8.5)), 'invalid-params'],
      ['more tiles than a parcel may hold', mutate((p) => (p.maxTiles = 65537)), 'invalid-params'],
      ['width beyond 256', mutate((p) => (p.maxWidth = 300)), 'invalid-params'],
      ['zero height', mutate((p) => (p.maxHeight = 0)), 'invalid-params'],
      ['unknown shape kind', mutate((p) => (p.shape.weights = { blob: 1 } as never)), 'invalid-params'],
      ['all-zero shape weights', mutate((p) => (p.shape.weights = { rectangle: 0 })), 'invalid-params'],
      ['negative shape weight', mutate((p) => (p.shape.weights = { rectangle: -1 })), 'invalid-params'],
      ['compact aspect below 1', mutate((p) => (p.shape.compactMaxAspect = 0.9)), 'invalid-params'],
      ['elongated aspect of 1', mutate((p) => (p.shape.elongatedMinAspect = 1)), 'invalid-params'],
      ['stepped fill of 1', mutate((p) => (p.shape.steppedMinFill = 1)), 'invalid-params'],
      ['stepped fill under one half', mutate((p) => (p.shape.steppedMinFill = 0.4)), 'invalid-params'],
      ['all-zero terrain weights', mutate((p) => (p.terrain.weights = {})), 'invalid-params'],
      ['NaN terrain weight', mutate((p) => (p.terrain.weights = { grass: Number.NaN })), 'invalid-params'],
      ['jitter above 1', mutate((p) => (p.terrain.weightJitter = 2)), 'invalid-params'],
      ['fewer tiles fit than the minimum', mutate((p) => ((p.minTiles = 40), (p.maxTiles = 50), (p.maxWidth = 5), (p.maxHeight = 5))), 'unsatisfiable'],
      [
        'rectangles only, prime count, strict aspect',
        mutate((p) => {
          p.minTiles = 7
          p.maxTiles = 7
          p.shape = { ...p.shape, weights: { rectangle: 1 }, compactMaxAspect: 1.5 }
        }),
        'unsatisfiable',
      ],
      [
        'L shapes of two tiles',
        mutate((p) => {
          p.minTiles = 2
          p.maxTiles = 2
          p.shape = { ...p.shape, weights: { lShaped: 1 } }
        }),
        'unsatisfiable',
      ],
      [
        'a positive weight on a kind that cannot occur, next to one that can',
        mutate((p) => {
          p.minTiles = 7
          p.maxTiles = 7
          p.shape = { ...p.shape, weights: { rectangle: 1, lShaped: 1 }, compactMaxAspect: 1.5 }
        }),
        'unsatisfiable',
      ],
    ]
    for (const [label, params, code] of invalid) {
      it(`${label} fails with ${code}`, () => {
        const check = validateParcelParams(params)
        expect(check.ok).toBe(false)
        if (!check.ok) expect(check.code).toBe(code)
        expectCode(() => generateParcel(createRng(seed(1)), params), code)
      })
    }

    it('accepts a zero-weight kind that could not occur', () => {
      const params = mutate((p) => {
        p.minTiles = 7
        p.maxTiles = 7
        p.shape = { ...p.shape, weights: { rectangle: 0, lShaped: 1 }, compactMaxAspect: 1.5 }
      })
      expect(generateParcel(createRng(seed(1)), params).tiles).toHaveLength(7)
    })
  })

  describe('existing geometry rules', () => {
    it('a parcel need not be orthogonally convex on its own', () => {
      const u: Parcel = {
        id: 'u',
        status: 'new',
        x: 0,
        y: 0,
        rot: 0,
        tiles: [
          [0, 0],
          [2, 0],
          [0, 1],
          [1, 1],
          [2, 1],
        ].map(([x, y]) => ({ x, y, terrain: 'grass' as const })),
      }
      expect(validateParcel(u)).toEqual({ ok: true })
      expect(isOrthogonallyConvex(u.tiles)).toBe(false)
    })

    it('generated parcels can be bought: most fit somewhere next to a generated territory, and attaching one stays legal', () => {
      const limits: TerritoryLimits = { maxWidth: 20, maxHeight: 20 }
      let fitted = 0
      const trials = 150
      for (let s = 1; s <= trials; s++) {
        const territory = generateStartingTerritory(createRng(seed(s)), PROVISIONAL_STARTING.small)
        const parcel = generateParcel(createRng(seed(10_000 + s)), { ...PROVISIONAL_PARCEL, id: `offer-${s}` })
        const placements = enumeratePlacements(territory, parcel.tiles, limits)
        if (placements.length === 0) continue
        fitted++
        const placed = attachParcel(territory, { ...parcel, ...placements[0] }, limits)
        expect(placed.ok).toBe(true)
      }
      expect(fitted).toBeGreaterThan(trials * 0.9)
    })
  })
})

describe('randomized parameter sweep', () => {
  const int = (rng: ReturnType<typeof createRng>, lo: number, hi: number) => lo + Math.floor(rng.nextFloat() * (hi - lo + 1))

  it('every well-formed starting configuration yields a legal territory or a bounded, named failure', () => {
    const rng = createRng(seed(777))
    let made = 0
    for (let i = 0; i < 400; i++) {
      const w = int(rng, 1, 18)
      const h = int(rng, 1, 18)
      const minFill = 0.3 + rng.nextFloat() * 0.7
      const params: StartingTerritoryParams = {
        limits: { maxWidth: w, maxHeight: h },
        tileCount: int(rng, 1, w * h),
        shape: { minFillRatio: minFill, maxFillRatio: Math.min(1, minFill + rng.nextFloat() * 0.4), maxAspectRatio: 1 + rng.nextFloat() * 3, minThickness: int(rng, 1, 5) },
        buildable: { terrains: ['grass', 'fertile'], minTiles: int(rng, 0, 20), minRectWidth: int(rng, 1, 4), minRectHeight: int(rng, 1, 4) },
        terrain: { weights: { grass: rng.nextFloat(), forest: rng.nextFloat(), water: rng.nextFloat() }, clustering: rng.nextFloat() },
        maxAttempts: 8,
      }
      try {
        const t = generateStartingTerritory(createRng(seed(i + 1)), params)
        made++
        expect(validateTerritory(t, params.limits)).toEqual({ ok: true })
        expect(ownedTiles(t)).toHaveLength(params.tileCount as number)
      } catch (error) {
        expect(error).toBeInstanceOf(TerritoryGenerationError)
        expect(['unsatisfiable', 'attempts-exhausted']).toContain((error as TerritoryGenerationError).code)
      }
    }
    expect(made).toBeGreaterThan(100)
  })

  it('every well-formed parcel configuration yields a legal parcel or a named failure', () => {
    const rng = createRng(seed(778))
    let made = 0
    for (let i = 0; i < 400; i++) {
      const minTiles = int(rng, 1, 30)
      const params: ParcelParams = {
        id: `fuzz-${i}`,
        minTiles,
        maxTiles: minTiles + int(rng, 0, 30),
        maxWidth: int(rng, 1, 12),
        maxHeight: int(rng, 1, 12),
        shape: {
          weights: { rectangle: rng.nextFloat(), elongated: rng.nextFloat(), lShaped: rng.nextFloat(), stepped: rng.nextFloat() },
          compactMaxAspect: 1 + rng.nextFloat() * 3,
          elongatedMinAspect: 1.1 + rng.nextFloat() * 3,
          steppedMinFill: 0.5 + rng.nextFloat() * 0.49,
        },
        terrain: { weights: { grass: 1, rock: rng.nextFloat() }, clustering: rng.nextFloat(), weightJitter: rng.nextFloat() },
      }
      try {
        for (let k = 0; k < 5; k++) {
          const p = generateParcel(createRng(seed(i * 5 + k + 1)), params)
          made++
          expect(validateParcel(p, { maxWidth: params.maxWidth, maxHeight: params.maxHeight })).toEqual({ ok: true })
          expect(p.tiles.length).toBeGreaterThanOrEqual(params.minTiles)
          expect(p.tiles.length).toBeLessThanOrEqual(params.maxTiles)
        }
      } catch (error) {
        expect(error).toBeInstanceOf(TerritoryGenerationError)
        expect(['unsatisfiable', 'attempts-exhausted']).toContain((error as TerritoryGenerationError).code)
      }
    }
    expect(made).toBeGreaterThan(200)
  })
})

describe('territory metrics', () => {
  it('measures a known L-shaped territory', () => {
    const rows = ['##..', '##..', '####']
    const tiles: ParcelTile[] = []
    rows.forEach((r, y) => [...r].forEach((c, x) => c === '#' && tiles.push({ x, y, terrain: x === 3 ? 'rock' : 'grass' })))
    const territory: Territory = { startingTileCount: tiles.length, parcels: [{ id: 'a', tiles, x: 0, y: 0, rot: 0, status: 'committed' }] }
    const m = measureTerritory(territory, { limits: { maxWidth: 6, maxHeight: 5 }, buildableTerrains: ['grass'] })
    expect(m.totalTiles).toBe(8)
    expect(m.buildableTiles).toBe(7)
    expect(m.buildableFraction).toBeCloseTo(7 / 8)
    expect([m.width, m.height, m.boundingArea]).toEqual([4, 3, 12])
    expect(m.compactness).toBeCloseTo(8 / 12)
    expect(m.perimeter).toBe(14)
    expect(m.expansion.exposedEdges).toEqual({ north: 4, east: 3, south: 4, west: 3 })
    expect(m.expansion.frontierTiles).toBe(13)
    expect([m.expansion.widthSlack, m.expansion.heightSlack]).toEqual([2, 2])
    expect(m.largestOwnedRect).toEqual({ x: 0, y: 0, w: 2, h: 3 })
    expect(m.largestBuildableRect).toEqual({ x: 0, y: 0, w: 2, h: 3 })
    expect(m.terrain).toEqual({ grass: 7, forest: 0, rock: 1, water: 0, fertile: 0, mineral: 0 })
  })

  it('measures an empty territory without failing', () => {
    const m = measureTerritory({ startingTileCount: 0, parcels: [] }, { limits: { maxWidth: 3, maxHeight: 3 }, buildableTerrains: ['grass'] })
    expect(m.totalTiles).toBe(0)
    expect(m.largestBuildableRect).toBeNull()
    expect(m.compactness).toBe(0)
  })
})

describe('purity', () => {
  it('generation code has no platform random call, clock, DOM or Phaser access', () => {
    const dir = new URL('.', import.meta.url).pathname
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    expect(files.length).toBeGreaterThan(8)
    for (const file of files) {
      const source = readFileSync(`${dir}${file}`, 'utf8')
      expect(source, file).not.toMatch(/Math\.random|Date\.now|new Date\(|crypto\./)
      expect(source, file).not.toMatch(/from 'phaser'|document\.|window\./)
      if (file !== 'analysis.ts') expect(source, file).not.toMatch(/performance\.now/)
    }
  })
})
