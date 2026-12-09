import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createRng } from '../../sim/rng'
import { ownedTiles, validateParcel, validateTerritory } from '../index'
import type { ParcelTile, TerrainKind } from '../types'
import { TERRAIN_KINDS } from '../types'
import {
  TerritoryGenerationError,
  generateParcelDetailed,
  generateStartingTerritoryDetailed,
  buildCountConstraints,
  maxCount,
  solveCounts,
  minCount,
  validateParcelParams,
  validateStartingParams,
} from './index'
import type { CompositionConstraints, GenerationErrorCode, ParcelParams, StartingTerritoryParams } from './index'
import { constructionProblems } from './verify'
import { PROVISIONAL_BUILDABLE, PROVISIONAL_CONSTRAINED_PARCEL, PROVISIONAL_CONSTRAINED_STARTING } from './provisional'

const seed = (n: number) => `mulberry32-1:${n}`
const SEEDS = 1000
const clone = <T>(v: T): T => structuredClone(v)
const BUILDABLE: readonly TerrainKind[] = PROVISIONAL_BUILDABLE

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

/** Percent bounds in whole numbers, so the checks below use integer arithmetic only. */
type Percent = { min?: Partial<Record<TerrainKind, number>>; max?: Partial<Record<TerrainKind, number>>; groups?: Array<{ kinds: TerrainKind[]; min?: number; max?: number }>; buildableMin?: number }

function toComposition(p: Percent): CompositionConstraints {
  const scale = (t?: Partial<Record<TerrainKind, number>>) => t && Object.fromEntries(Object.entries(t).map(([k, v]) => [k, (v as number) / 100]))
  return {
    min: scale(p.min),
    max: scale(p.max),
    groups: p.groups?.map((g) => ({ kinds: g.kinds, min: g.min === undefined ? undefined : g.min / 100, max: g.max === undefined ? undefined : g.max / 100 })),
  }
}

/** Independent of the generator: counts tiles and compares `count / total` with whole percents by cross-multiplication. */
function compositionProblems(tiles: readonly { terrain: TerrainKind }[], p: Percent): string[] {
  const total = tiles.length
  const count = (kinds: readonly TerrainKind[]) => tiles.filter((t) => kinds.includes(t.terrain)).length
  const out: string[] = []
  const check = (label: string, n: number, min?: number, max?: number) => {
    if (min !== undefined && n * 100 < min * total) out.push(`${label}: ${n}/${total} below ${min}%`)
    if (max !== undefined && n * 100 > max * total) out.push(`${label}: ${n}/${total} above ${max}%`)
  }
  for (const kind of TERRAIN_KINDS) check(kind, count([kind]), p.min?.[kind], p.max?.[kind])
  for (const g of p.groups ?? []) check(g.kinds.join('+'), count(g.kinds), g.min, g.max)
  if (p.buildableMin !== undefined) check('buildable', count(BUILDABLE), p.buildableMin)
  return out
}

/** Whether a rectangle (either orientation) of buildable tiles exists, by brute force over the tile set. */
function hasBuildableRect(tiles: readonly ParcelTile[], w: number, h: number): boolean {
  const ok = new Set(tiles.filter((t) => BUILDABLE.includes(t.terrain)).map((t) => `${t.x},${t.y}`))
  const fits = (rw: number, rh: number) =>
    tiles.some((t) => {
      for (let dy = 0; dy < rh; dy++) for (let dx = 0; dx < rw; dx++) if (!ok.has(`${t.x + dx},${t.y + dy}`)) return false
      return true
    })
  return fits(w, h) || fits(h, w)
}

const STARTING_PERCENT: Percent = {
  min: { grass: 45, forest: 5 },
  max: { grass: 80, forest: 25, rock: 10, water: 10, fertile: 20, mineral: 10 },
  groups: [{ kinds: ['rock', 'water'], max: 15 }],
  buildableMin: 65,
}
const PARCEL_PERCENT: Percent = {
  min: { grass: 40 },
  max: { grass: 85, forest: 30, rock: 15, water: 15, fertile: 40, mineral: 25 },
  groups: [{ kinds: ['rock', 'water'], max: 20 }],
  buildableMin: 60,
}

const stats: string[] = []
const timeIt = <T>(run: () => T): [T, number] => {
  const t0 = performance.now()
  const value = run()
  return [value, performance.now() - t0]
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

describe('integer rounding', () => {
  it('rounds minimums up and maximums down, absorbing binary error', () => {
    expect(minCount(0.15, 40)).toBe(6)
    expect(maxCount(0.15, 40)).toBe(6)
    expect(minCount(0.65, 64)).toBe(42)
    expect(maxCount(0.1, 5)).toBe(0)
    expect(minCount(0.05, 3)).toBe(1)
    expect(minCount(0, 7)).toBe(0)
    expect(maxCount(1, 7)).toBe(7)
    for (let total = 1; total <= 80; total++) {
      for (let pct = 0; pct <= 100; pct++) {
        expect(minCount(pct / 100, total) * 100).toBeGreaterThanOrEqual(pct * total)
        expect((minCount(pct / 100, total) - 1) * 100).toBeLessThan(pct * total)
        expect(maxCount(pct / 100, total) * 100).toBeLessThanOrEqual(pct * total)
        expect((maxCount(pct / 100, total) + 1) * 100).toBeGreaterThan(pct * total)
      }
    }
  })
})

describe('starting territory: randomized size and hard composition', () => {
  const params = PROVISIONAL_CONSTRAINED_STARTING

  it(`${SEEDS} seeds: size in 48..64 recorded, composition, buildable fraction and 4x4 block hold`, () => {
    const sizes = new Map<number, number>()
    const attempts: number[] = []
    const runtimes: number[] = []
    for (let s = 1; s <= SEEDS; s++) {
      const [r, ms] = timeIt(() => generateStartingTerritoryDetailed(createRng(seed(s)), params))
      runtimes.push(ms)
      attempts.push(r.attempts)
      const tiles = ownedTiles(r.territory)
      const where = `seed ${s}`
      expect(tiles.length, where).toBeGreaterThanOrEqual(48)
      expect(tiles.length, where).toBeLessThanOrEqual(64)
      expect(r.territory.startingTileCount, where).toBe(tiles.length)
      expect(validateTerritory(r.territory, params.limits), where).toEqual({ ok: true })
      expect(compositionProblems(tiles, STARTING_PERCENT), where).toEqual([])
      expect(hasBuildableRect(tiles, 4, 4), where).toBe(true)
      sizes.set(tiles.length, (sizes.get(tiles.length) ?? 0) + 1)
    }
    expect(sizes.size).toBeGreaterThanOrEqual(12)
    const sorted = [...runtimes].sort((a, b) => a - b)
    stats.push(
      `starting 48-64: ${SEEDS} seeds, 0 failures, sizes seen ${sizes.size}/17, attempts mean ${mean(attempts).toFixed(3)} max ${Math.max(...attempts)}, ` +
        `rejection rate ${(((attempts.reduce((a, b) => a + b, 0) - SEEDS) / attempts.reduce((a, b) => a + b, 0)) * 100).toFixed(2)}%, ` +
        `runtime mean ${mean(runtimes).toFixed(3)} ms p95 ${sorted[Math.floor(0.95 * SEEDS)].toFixed(3)} ms max ${sorted[SEEDS - 1].toFixed(3)} ms`,
    )
  })

  it('exact size is still supported, and a one-value range draws the same territory', () => {
    const exact: StartingTerritoryParams = { ...clone(params), tileRange: undefined, tileCount: 56 }
    const single: StartingTerritoryParams = { ...clone(params), tileRange: { min: 56, max: 56 } }
    for (let s = 1; s <= 200; s++) {
      const a = generateStartingTerritoryDetailed(createRng(seed(s)), exact).territory
      const b = generateStartingTerritoryDetailed(createRng(seed(s)), single).territory
      expect(a.startingTileCount).toBe(56)
      expect(b).toEqual(a)
      expect(compositionProblems(ownedTiles(a), STARTING_PERCENT)).toEqual([])
    }
  })

  it('is deterministic for equal seeds and varies between seeds', () => {
    const a = generateStartingTerritoryDetailed(createRng(seed(7)), params).territory
    expect(generateStartingTerritoryDetailed(createRng(seed(7)), params).territory).toEqual(a)
    const distinct = new Set<string>()
    for (let s = 1; s <= 50; s++) distinct.add(JSON.stringify(generateStartingTerritoryDetailed(createRng(seed(s)), params).territory))
    expect(distinct.size).toBe(50)
  })

  it('keeps silhouette and size independent of terrain weights', () => {
    const other = clone(params)
    other.terrain.weights = { grass: 40, forest: 20, rock: 3, water: 3, fertile: 30, mineral: 4 }
    const shape = (t: ReturnType<typeof generateStartingTerritoryDetailed>) =>
      ownedTiles(t.territory).map((x) => `${x.x},${x.y}`).join(' ')
    let differs = 0
    for (let s = 1; s <= 50; s++) {
      const a = generateStartingTerritoryDetailed(createRng(seed(s)), params)
      const b = generateStartingTerritoryDetailed(createRng(seed(s)), other)
      expect(shape(b)).toBe(shape(a))
      if (JSON.stringify(a.territory) !== JSON.stringify(b.territory)) differs++
    }
    expect(differs).toBeGreaterThan(40)
  })

  it('enforces each individual minimum and maximum, including exact fractions', () => {
    const cases: Percent[] = [
      { min: { forest: 25 }, max: { forest: 25 } },
      { min: { water: 10 }, max: { water: 10 }, buildableMin: 65 },
      { min: { fertile: 20, mineral: 10 }, max: { fertile: 20, mineral: 10 } },
      { max: { grass: 45 }, min: { grass: 45 }, buildableMin: 50 },
      { min: { rock: 5 }, max: { rock: 5 } },
    ]
    for (const [i, c] of cases.entries()) {
      const p = clone(params)
      p.buildable.minFraction = c.buildableMin === undefined ? undefined : c.buildableMin / 100
      p.terrain.composition = toComposition(c)
      p.terrain.weights = { grass: 30, forest: 25, rock: 10, water: 10, fertile: 15, mineral: 10 }
      for (let s = 1; s <= 100; s++) {
        const t = generateStartingTerritoryDetailed(createRng(seed(s)), p).territory
        expect(compositionProblems(ownedTiles(t), c), `case ${i} seed ${s}`).toEqual([])
      }
    }
  })

  it('enforces combined constraints and the minimum buildable fraction at their boundaries', () => {
    const c: Percent = { groups: [{ kinds: ['rock', 'water'], min: 12, max: 12 }, { kinds: ['forest', 'rock'], max: 30 }], buildableMin: 70 }
    const p = clone(params)
    p.buildable.minFraction = 0.7
    p.terrain.composition = toComposition(c)
    p.terrain.weights = { grass: 50, forest: 20, rock: 8, water: 8, fertile: 10, mineral: 4 }
    for (let s = 1; s <= 200; s++) {
      const t = generateStartingTerritoryDetailed(createRng(seed(s)), p).territory
      const tiles = ownedTiles(t)
      expect(compositionProblems(tiles, c), `seed ${s}`).toEqual([])
      expect(tiles.filter((x) => BUILDABLE.includes(x.terrain)).length * 100).toBeGreaterThanOrEqual(70 * tiles.length)
    }
  })

  it('does not count forest as buildable and does not hardcode mineral eligibility', () => {
    const p = clone(params)
    p.buildable.terrains = ['grass', 'fertile']
    p.buildable.minFraction = 0.8
    p.terrain.composition = toComposition({ max: { mineral: 10 }, min: { forest: 5 } })
    for (let s = 1; s <= 100; s++) {
      const tiles = ownedTiles(generateStartingTerritoryDetailed(createRng(seed(s)), p).territory)
      const good = tiles.filter((t) => t.terrain === 'grass' || t.terrain === 'fertile').length
      expect(good * 100).toBeGreaterThanOrEqual(80 * tiles.length)
    }
  })

  it('keeps the reserved rectangle within the final composition limits', () => {
    const p = clone(params)
    p.buildable.minRectWidth = 5
    p.buildable.minRectHeight = 5
    p.terrain.composition = toComposition({ max: { grass: 45, fertile: 30, mineral: 25 }, min: { grass: 45 } })
    p.buildable.minFraction = 0.9
    p.terrain.weights = { grass: 45, fertile: 30, mineral: 25 }
    for (let s = 1; s <= 100; s++) {
      const tiles = ownedTiles(generateStartingTerritoryDetailed(createRng(seed(s)), p).territory)
      expect(hasBuildableRect(tiles, 5, 5)).toBe(true)
      expect(compositionProblems(tiles, { max: { grass: 45, fertile: 30, mineral: 25 }, min: { grass: 45 } })).toEqual([])
    }
  })
})

describe('parcels: hard composition and construction space', () => {
  const params = PROVISIONAL_CONSTRAINED_PARCEL

  it(`${SEEDS} seeds: composition, buildable fraction and size-appropriate rectangle hold`, () => {
    const attempts: number[] = []
    const runtimes: number[] = []
    const sizes = new Set<number>()
    for (let s = 1; s <= SEEDS; s++) {
      const [r, ms] = timeIt(() => generateParcelDetailed(createRng(seed(s)), params))
      runtimes.push(ms)
      attempts.push(r.attempts)
      const tiles = r.parcel.tiles
      const n = tiles.length
      const where = `seed ${s} (${r.kind}, ${n} tiles)`
      sizes.add(n)
      expect(n).toBeGreaterThanOrEqual(3)
      expect(n).toBeLessThanOrEqual(16)
      expect(validateParcel(r.parcel, { maxWidth: params.maxWidth, maxHeight: params.maxHeight }), where).toEqual({ ok: true })
      expect(compositionProblems(tiles, PARCEL_PERCENT), where).toEqual([])
      const rect = n >= 12 ? [3, 2] : n >= 8 ? [2, 2] : [1, 3]
      expect(hasBuildableRect(tiles, rect[0], rect[1]), where).toBe(true)
    }
    expect(sizes.size).toBeGreaterThanOrEqual(10)
    const sorted = [...runtimes].sort((a, b) => a - b)
    const total = attempts.reduce((a, b) => a + b, 0)
    stats.push(
      `parcel 3-16: ${SEEDS} seeds, 0 failures, attempts mean ${mean(attempts).toFixed(3)} max ${Math.max(...attempts)}, ` +
        `rejection rate ${(((total - SEEDS) / total) * 100).toFixed(2)}%, runtime mean ${mean(runtimes).toFixed(4)} ms p95 ${sorted[Math.floor(0.95 * SEEDS)].toFixed(4)} ms max ${sorted[SEEDS - 1].toFixed(4)} ms`,
    )
  })

  it('is deterministic and draws one value per call', () => {
    const a = generateParcelDetailed(createRng(seed(3)), params)
    expect(generateParcelDetailed(createRng(seed(3)), params)).toEqual(a)
    const r1 = createRng(seed(9))
    const r2 = createRng(seed(9))
    generateParcelDetailed(r1, params)
    r2.nextUint32()
    expect(r1.nextUint32()).toBe(r2.nextUint32())
  })

  it('keeps silhouettes independent of terrain weights', () => {
    const other = clone(params)
    other.terrain.weights = { grass: 30, forest: 20, rock: 5, water: 5, fertile: 30, mineral: 10 }
    for (let s = 1; s <= 100; s++) {
      const a = generateParcelDetailed(createRng(seed(s)), params)
      const b = generateParcelDetailed(createRng(seed(s)), other)
      expect(b.parcel.tiles.map((t) => `${t.x},${t.y}`)).toEqual(a.parcel.tiles.map((t) => `${t.x},${t.y}`))
    }
  })

  it('applies percentage rounding on small parcels', () => {
    // 3 tiles: rock+water max 20% is 0 tiles; buildable min 60% is 2 tiles; forest min 5% is 1 tile.
    const small = clone(params)
    small.minTiles = 3
    small.maxTiles = 3
    small.buildable = { terrains: PROVISIONAL_BUILDABLE, minFraction: 0.6 }
    small.shape = { weights: { elongated: 1 }, compactMaxAspect: 8, elongatedMinAspect: 1.001, steppedMinFill: 0.6 }
    small.terrain.composition = toComposition({ min: { forest: 5 }, groups: [{ kinds: ['rock', 'water'], max: 20 }] })
    for (let s = 1; s <= 300; s++) {
      const tiles = generateParcelDetailed(createRng(seed(s)), small).parcel.tiles
      expect(tiles).toHaveLength(3)
      expect(tiles.filter((t) => t.terrain === 'rock' || t.terrain === 'water')).toHaveLength(0)
      expect(tiles.filter((t) => t.terrain === 'forest').length).toBeGreaterThanOrEqual(1)
      expect(tiles.filter((t) => BUILDABLE.includes(t.terrain)).length).toBeGreaterThanOrEqual(2)
    }
    for (const n of [3, 4, 5, 6, 7]) {
      const p = clone(small)
      p.minTiles = n
      p.maxTiles = n
      p.buildable = { terrains: PROVISIONAL_BUILDABLE, minFraction: 0.6 }
      p.terrain.composition = toComposition({ min: { forest: 5 }, max: { forest: 40, rock: 15 } })
      for (let s = 1; s <= 50; s++) {
        const tiles = generateParcelDetailed(createRng(seed(s)), p).parcel.tiles
        const forest = tiles.filter((t) => t.terrain === 'forest').length
        expect(forest, `n=${n}`).toBeGreaterThanOrEqual(minCount(0.05, n))
        expect(forest * 100).toBeGreaterThanOrEqual(5 * n)
        expect(forest * 100).toBeLessThanOrEqual(40 * n)
        expect(tiles.filter((t) => t.terrain === 'rock').length * 100).toBeLessThanOrEqual(15 * n)
      }
    }
  })

  it('detects that rounding makes an equal minimum and maximum infeasible on a small parcel', () => {
    const p = clone(params)
    p.minTiles = 3
    p.maxTiles = 3
    p.buildable = undefined
    p.terrain.composition = { min: { forest: 0.05 }, max: { forest: 0.05 } }
    // 5% of 3 tiles: at least 1 tile (rounded up) but at most 0 tiles (rounded down).
    expect(validateParcelParams(p)).toMatchObject({ ok: false, code: 'unsatisfiable' })
    p.minTiles = 20
    p.maxTiles = 20
    p.maxWidth = 20
    p.maxHeight = 20
    expect(validateParcelParams(p)).toEqual({ ok: true })
  })

  it('satisfies elongated and compact rectangle requirements by size', () => {
    const elongated = clone(params)
    elongated.minTiles = 3
    elongated.maxTiles = 8
    elongated.maxWidth = 8
    elongated.maxHeight = 3
    elongated.shape = { weights: { elongated: 1 }, compactMaxAspect: 2, elongatedMinAspect: 2.5, steppedMinFill: 0.6 }
    elongated.buildable = { terrains: PROVISIONAL_BUILDABLE, minFraction: 0.6, rects: [{ minParcelTiles: 3, width: 1, height: 3 }] }
    let strips = 0
    for (let s = 1; s <= 300; s++) {
      const tiles = generateParcelDetailed(createRng(seed(s)), elongated).parcel.tiles
      expect(hasBuildableRect(tiles, 1, 3)).toBe(true)
      if (new Set(tiles.map((t) => t.y)).size === 1 || new Set(tiles.map((t) => t.x)).size === 1) strips++
    }
    expect(strips).toBeGreaterThan(0)

    const compact = clone(elongated)
    compact.minTiles = 6
    compact.maxTiles = 6
    compact.shape.weights = { rectangle: 1 }
    compact.buildable = { terrains: PROVISIONAL_BUILDABLE, rects: [{ minParcelTiles: 6, width: 3, height: 2 }] }
    for (let s = 1; s <= 100; s++) {
      const tiles = generateParcelDetailed(createRng(seed(s)), compact).parcel.tiles
      expect(hasBuildableRect(tiles, 3, 2)).toBe(true)
      expect(tiles.every((t) => BUILDABLE.includes(t.terrain))).toBe(true)
    }
  })

  it('does not demand a square area of every parcel', () => {
    const strip = clone(params)
    strip.minTiles = 4
    strip.maxTiles = 4
    strip.maxWidth = 4
    strip.maxHeight = 1
    strip.shape.weights = { rectangle: 1 }
    strip.shape.compactMaxAspect = 4
    strip.buildable = { terrains: PROVISIONAL_BUILDABLE, minFraction: 0.75, rects: [{ minParcelTiles: 3, width: 1, height: 3 }] }
    for (let s = 1; s <= 100; s++) {
      const tiles = generateParcelDetailed(createRng(seed(s)), strip).parcel.tiles
      expect(hasBuildableRect(tiles, 1, 3)).toBe(true)
    }
  })

  it('bounds attempts when a shape kind only sometimes holds the rectangle, and reports a structured failure', () => {
    // A 5-tile L within 3x3 is either 3x3 minus a 2x2 (no 2x2 block) or a 2x3 box minus one tile (has one).
    const hard: ParcelParams = {
      ...clone(params),
      minTiles: 5,
      maxTiles: 5,
      maxWidth: 3,
      maxHeight: 3,
      shape: { weights: { lShaped: 1 }, compactMaxAspect: 2, elongatedMinAspect: 2.5, steppedMinFill: 0.6 },
      buildable: { terrains: PROVISIONAL_BUILDABLE, rects: [{ minParcelTiles: 5, width: 2, height: 2 }] },
      terrain: { weights: { grass: 1 }, clustering: 0 },
      maxAttempts: 1,
    }
    let ok = 0
    let failed = 0
    for (let s = 1; s <= 300; s++) {
      try {
        expect(hasBuildableRect(generateParcelDetailed(createRng(seed(s)), hard).parcel.tiles, 2, 2)).toBe(true)
        ok++
      } catch (error) {
        expect(error).toBeInstanceOf(TerritoryGenerationError)
        expect((error as TerritoryGenerationError).code).toBe('attempts-exhausted')
        expect((error as TerritoryGenerationError).message).toContain('2x2')
        failed++
      }
    }
    expect(ok).toBeGreaterThan(0)
    expect(failed).toBeGreaterThan(0)
    const patient = { ...hard, maxAttempts: 64 }
    for (let s = 1; s <= 300; s++) {
      expect(hasBuildableRect(generateParcelDetailed(createRng(seed(s)), patient).parcel.tiles, 2, 2)).toBe(true)
    }
    stats.push(`bounded attempts: L-only 5-tile parcel needing 2x2, maxAttempts 1 -> ${ok} ok / ${failed} attempts-exhausted of 300; maxAttempts 64 -> 300 ok`)
  })
})

describe('infeasible and conflicting constraints fail with structure, never silently', () => {
  const start = (mutate: (p: StartingTerritoryParams) => void): StartingTerritoryParams => {
    const p = clone(PROVISIONAL_CONSTRAINED_STARTING)
    mutate(p)
    return p
  }
  const parcel = (mutate: (p: ParcelParams) => void): ParcelParams => {
    const p = clone(PROVISIONAL_CONSTRAINED_PARCEL)
    mutate(p)
    return p
  }

  it('rejects impossible starting compositions as unsatisfiable before drawing', () => {
    const impossible: Array<[string, StartingTerritoryParams, RegExp]> = [
      ['minimums above 100%', start((p) => (p.terrain.composition = { min: { grass: 0.6, forest: 0.5 } })), /feasible/],
      ['min above max by rounding', start((p) => (p.terrain.composition = { min: { rock: 0.01 }, max: { rock: 0.01 } }) && (p.tileRange = { min: 48, max: 50 })), /rock/],
      ['group max below member minimums', start((p) => (p.terrain.composition = { min: { rock: 0.1, water: 0.1 }, groups: [{ kinds: ['rock', 'water'], max: 0.15 }] })), /rock\+water|rock|water/],
      ['minimum on a zero-weight kind', start((p) => (p.terrain.composition = { min: { mineral: 0.2 } }) && (p.terrain.weights = { grass: 1, forest: 1 })), /mineral/],
      ['buildable above what max fractions allow', start((p) => (p.terrain.composition = { max: { grass: 0.3, fertile: 0.1, mineral: 0.1 } })), /buildable/],
      ['buildable fraction plus forest minimum', start((p) => { p.buildable.minFraction = 0.98; p.terrain.composition = { min: { forest: 0.05 } } }), /integer composition/],
      ['rectangle area above allowed buildable counts', start((p) => { p.buildable.minRectWidth = 5; p.buildable.minRectHeight = 5; p.terrain.composition = { max: { grass: 0.3, fertile: 0.1, mineral: 0.1 } } }), /buildable/],
    ]
    for (const [name, params, message] of impossible) {
      const check = validateStartingParams(params)
      expect(check.ok, name).toBe(false)
      if (!check.ok) {
        expect(check.code, name).toBe('unsatisfiable')
        expect(check.message, name).toMatch(message)
      }
      expectCode(() => generateStartingTerritoryDetailed(createRng(seed(1)), params), 'unsatisfiable')
    }
  })

  it('reports an empty size range without returning a size outside it', () => {
    const p = start((q) => {
      q.tileRange = { min: 120, max: 130 }
    })
    const e = expectCode(() => generateStartingTerritoryDetailed(createRng(seed(1)), p), 'unsatisfiable')
    expect(e.message).toMatch(/120\.\.130/)
  })

  it('drops infeasible sizes from the range but never leaves it', () => {
    const p = start((q) => {
      q.tileRange = { min: 40, max: 64 }
      q.shape.minFillRatio = 0.9
      q.shape.maxFillRatio = 1
      q.shape.minThickness = 6
    })
    const seen = new Set<number>()
    for (let s = 1; s <= 200; s++) seen.add(generateStartingTerritoryDetailed(createRng(seed(s)), p).territory.startingTileCount)
    for (const n of seen) expect(n >= 40 && n <= 64).toBe(true)
    expect(seen.size).toBeGreaterThan(1)
  })

  it('rejects impossible parcel compositions and conflicting buildable space', () => {
    const impossible: Array<[string, ParcelParams, RegExp]> = [
      ['minimums above 100%', parcel((p) => (p.terrain.composition = { min: { grass: 0.7, forest: 0.4 } })), /satisfies/],
      ['rectangle larger than every parcel', parcel((p) => (p.buildable = { terrains: PROVISIONAL_BUILDABLE, rects: [{ minParcelTiles: 1, width: 5, height: 5 }] })), /rectangle/],
      ['rectangle outside the size limits', parcel((p) => { p.maxWidth = 3; p.maxHeight = 3; p.buildable = { terrains: PROVISIONAL_BUILDABLE, rects: [{ minParcelTiles: 3, width: 1, height: 5 }] } }), /rectangle/],
      ['terrain limits leave too few buildable tiles for the rectangle', parcel((p) => { p.buildable = { terrains: PROVISIONAL_BUILDABLE, minFraction: 0.6, rects: [{ minParcelTiles: 3, width: 1, height: 3 }] }; p.terrain.composition = { min: { forest: 0.3, water: 0.3 } } }), /buildable|integer composition|total tiles/],
      ['no buildable terrain has weight', parcel((p) => { p.terrain.weights = { forest: 1, rock: 1 }; p.terrain.composition = undefined }), /buildable terrain/],
      ['buildable minimum above the largest parcel', parcel((p) => (p.buildable = { terrains: PROVISIONAL_BUILDABLE, minTiles: 40 })), /satisfies/],
    ]
    for (const [name, params, message] of impossible) {
      const check = validateParcelParams(params)
      expect(check.ok, name).toBe(false)
      if (!check.ok) {
        expect(check.code, name).toBe('unsatisfiable')
        expect(check.message, name).toMatch(message)
      }
      expectCode(() => generateParcelDetailed(createRng(seed(1)), params), 'unsatisfiable')
    }
  })

  it('rejects malformed constraint objects as invalid-params', () => {
    const bad: unknown[] = [
      { min: { grass: 1.5 } },
      { min: { grass: -0.1 } },
      { max: { lava: 0.1 } },
      { min: { grass: 0.8 }, max: { grass: 0.5 } },
      { min: [] },
      { groups: [{ kinds: [], max: 0.1 }] },
      { groups: [{ kinds: ['rock', 'rock'], max: 0.1 }] },
      { groups: [{ kinds: ['lava'], max: 0.1 }] },
      { groups: [{ kinds: ['rock'], min: 0.5, max: 0.1 }] },
      { groups: 'rock' },
      { groups: [null] },
      null,
    ]
    for (const composition of bad) {
      const s = clone(PROVISIONAL_CONSTRAINED_STARTING)
      s.terrain.composition = composition as CompositionConstraints
      const a = validateStartingParams(s)
      expect(a.ok, JSON.stringify(composition)).toBe(false)
      if (!a.ok) expect(a.code).toBe('invalid-params')
      const p = clone(PROVISIONAL_CONSTRAINED_PARCEL)
      p.terrain.composition = composition as CompositionConstraints
      const b = validateParcelParams(p)
      expect(b.ok, JSON.stringify(composition)).toBe(false)
      if (!b.ok) expect(b.code).toBe('invalid-params')
    }
    const edits: Array<(p: StartingTerritoryParams) => void> = [
      (p) => (p.tileCount = 50),
      (p) => (p.tileRange = { min: 0, max: 5 }),
      (p) => (p.tileRange = { min: 60, max: 50 }),
      (p) => (p.tileRange = { min: 1.5, max: 5 }),
      (p) => (p.buildable.minFraction = 1.2),
      (p) => (p.tileRange = null as never),
    ]
    for (const edit of edits) {
      const p = clone(PROVISIONAL_CONSTRAINED_STARTING)
      edit(p)
      const r = validateStartingParams(p)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.code).toBe('invalid-params')
    }
    const missing = clone(PROVISIONAL_CONSTRAINED_STARTING)
    missing.tileRange = undefined
    expect(validateStartingParams(missing)).toMatchObject({ ok: false, code: 'invalid-params' })
    const badBuildable: unknown[] = [null, [], { terrains: [] }, { terrains: ['lava'] }, { terrains: ['grass'], minFraction: 2 }, { terrains: ['grass'], minTiles: -1 }, { terrains: ['grass'], rects: 'x' }, { terrains: ['grass'], rects: [{ minParcelTiles: 0, width: 1, height: 1 }] }]
    for (const buildable of badBuildable) {
      const p = clone(PROVISIONAL_CONSTRAINED_PARCEL)
      p.buildable = buildable as never
      expect(validateParcelParams(p)).toMatchObject({ ok: false, code: 'invalid-params' })
    }
    const p = clone(PROVISIONAL_CONSTRAINED_PARCEL)
    p.maxAttempts = 0
    expect(validateParcelParams(p)).toMatchObject({ ok: false, code: 'invalid-params' })
  })

  it('never weakens a constraint: a configuration that cannot be met fails rather than relaxing', () => {
    const p = clone(PROVISIONAL_CONSTRAINED_STARTING)
    p.acceptance = { minLargestBuildableRectArea: 1000 }
    expectCode(() => generateStartingTerritoryDetailed(createRng(seed(1)), p), 'attempts-exhausted')
  })
})

describe('backward compatibility', () => {
  it('leaves unconstrained starting and parcel parameters on the original code path', () => {
    const provisionalExact: StartingTerritoryParams = {
      limits: { maxWidth: 14, maxHeight: 14 },
      tileCount: 96,
      shape: { minFillRatio: 0.7, maxFillRatio: 0.95, maxAspectRatio: 1.6, minThickness: 5 },
      buildable: { terrains: PROVISIONAL_BUILDABLE, minTiles: 64, minRectWidth: 5, minRectHeight: 5 },
      terrain: { weights: { grass: 70, forest: 12, rock: 5, water: 4, fertile: 6, mineral: 3 }, clustering: 0.5 },
    }
    const r = generateStartingTerritoryDetailed(createRng(seed(5)), provisionalExact)
    expect(r.territory.startingTileCount).toBe(96)
    // Size range without constraints still uses the original per-tile terrain sampling.
    const ranged = { ...clone(provisionalExact), tileCount: undefined, tileRange: { min: 90, max: 100 } }
    const sizes = new Set<number>()
    for (let s = 1; s <= 100; s++) sizes.add(generateStartingTerritoryDetailed(createRng(seed(s)), ranged).territory.startingTileCount)
    expect(sizes.size).toBeGreaterThan(5)
  })
})

describe('statistics', () => {
  it('writes the run statistics when GENERATION_CONSTRAINTS_OUT is set', () => {
    expect(stats.length).toBeGreaterThan(0)
    if (process.env.GENERATION_CONSTRAINTS_OUT) writeFileSync(process.env.GENERATION_CONSTRAINTS_OUT, stats.join('\n') + '\n')
  })
})

describe('duplicate buildable terrain kinds', () => {
  it('are rejected for starting territories and parcels', () => {
    for (const terrains of [['grass', 'grass'], ['grass', 'fertile', 'grass']] as TerrainKind[][]) {
      const s = clone(PROVISIONAL_CONSTRAINED_STARTING)
      s.buildable.terrains = terrains
      expect(validateStartingParams(s)).toMatchObject({ ok: false, code: 'invalid-params' })
      expectCode(() => generateStartingTerritoryDetailed(createRng(seed(1)), s), 'invalid-params')
      const p = clone(PROVISIONAL_CONSTRAINED_PARCEL)
      p.buildable = { terrains, minFraction: 0.6 }
      expect(validateParcelParams(p)).toMatchObject({ ok: false, code: 'invalid-params' })
      expectCode(() => generateParcelDetailed(createRng(seed(1)), p), 'invalid-params')
    }
  })

  it('cannot double-count buildable tiles in the solver even if one reaches it', () => {
    const terrain = { weights: { grass: 1, forest: 1 }, clustering: 0, composition: { min: { forest: 0.5 } } }
    // Only 50% of 10 tiles can be grass. A doubled grass index would claim 100% buildable.
    const doubled = buildCountConstraints(10, terrain, { terrains: ['grass', 'grass'], minTiles: 0, minFraction: 0.8 })
    expect(solveCounts(doubled, [5, 5, 0, 0, 0, 0])).toMatchObject({ ok: false, proven: true })
    const single = buildCountConstraints(10, terrain, { terrains: ['grass'], minTiles: 0, minFraction: 0.8 })
    expect(solveCounts(single, [5, 5, 0, 0, 0, 0])).toMatchObject({ ok: false, proven: true })
  })
})

describe('post-generation construction assertions', () => {
  const tile = (x: number, y: number, terrain: TerrainKind): ParcelTile => ({ x, y, terrain })
  const row = (kinds: TerrainKind[]) => kinds.map((k, x) => tile(x, 0, k))

  it('count tiles, fractions and rectangles from the tiles alone', () => {
    const spec = { terrains: ['grass'] as TerrainKind[], minTiles: 3, minFraction: 0.75, rects: [{ width: 1, height: 3 }] }
    expect(constructionProblems(row(['grass', 'grass', 'grass', 'grass']), spec)).toEqual([])
    expect(constructionProblems(row(['grass', 'grass', 'forest', 'grass']), spec).join()).toMatch(/rectangle/)
    expect(constructionProblems(row(['grass', 'grass', 'forest', 'grass']), { ...spec, minFraction: 0.8, rects: [] }).join()).toMatch(/fraction/)
    expect(constructionProblems(row(['grass', 'grass']), { ...spec, minFraction: undefined, rects: [] }).join()).toMatch(/need 3/)
    // A duplicated kind in the spec does not inflate the count.
    expect(constructionProblems(row(['grass', 'forest', 'forest', 'forest']), { ...spec, terrains: ['grass', 'grass'], minTiles: 2, minFraction: 0.5, rects: [] })).toHaveLength(2)
  })
})

describe('bounded cost of broad tile ranges', () => {
  it('rejects ranges wider than the documented bound before any scan', () => {
    const p = clone(PROVISIONAL_CONSTRAINED_STARTING)
    p.limits = { maxWidth: 256, maxHeight: 256 }
    p.tileRange = { min: 1, max: 100_000 }
    const [r, ms] = timeIt(() => validateStartingParams(p))
    expect(r).toMatchObject({ ok: false, code: 'invalid-params' })
    expect(ms).toBeLessThan(50)
  })

  it('validates and generates the widest allowed range on large limits in practical time', () => {
    const p = clone(PROVISIONAL_CONSTRAINED_STARTING)
    p.limits = { maxWidth: 64, maxHeight: 64 }
    p.tileRange = { min: 600, max: 1111 }
    p.shape = { minFillRatio: 0.7, maxFillRatio: 0.95, maxAspectRatio: 1.6, minThickness: 5 }
    const [r, ms] = timeIt(() => validateStartingParams(p))
    expect(r).toEqual({ ok: true })
    const [t, gen] = timeIt(() => generateStartingTerritoryDetailed(createRng(seed(1)), p))
    expect(t.territory.startingTileCount).toBeGreaterThanOrEqual(600)
    expect(t.territory.startingTileCount).toBeLessThanOrEqual(1111)
    expect(ms + gen).toBeLessThan(2000)
    stats.push(`512-size range on 64x64 limits: validate ${ms.toFixed(1)} ms, generate ${gen.toFixed(1)} ms`)
  })
})
