import { describe, expect, it } from 'vitest'
import { createRng } from '../../sim/rng'
import type { Rng } from '../../sim/rng'
import { ownedTiles, validateParcel, validateTerritory } from '../index'
import type { TerrainKind } from '../types'
import { TERRAIN_KINDS } from '../types'
import {
  MAX_WEIGHT,
  TerritoryGenerationError,
  generateParcel,
  generateStartingTerritory,
  validateParcelParams,
  validateStartingParams,
} from './index'
import type { GenerationErrorCode, ParcelParams, StartingTerritoryParams } from './index'
import { pickWeighted } from './random'
import { PROVISIONAL_PARCEL, PROVISIONAL_STARTING } from './provisional'
import { baseWeights, buildableWeights, drawTerrain, resolveWeights } from './terrain'

const seed = (n: number) => `mulberry32-1:${n}`
const clone = <T>(v: T): T => structuredClone(v)
const START = PROVISIONAL_STARTING.small

function fnv(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}

/** A stream that replays fixed floats, to force edge draws no seed is likely to hit. */
function scripted(values: number[]): Rng {
  let i = 0
  return {
    algorithm: 'mulberry32-1',
    seed: 'mulberry32-1:0',
    nextUint32: () => 0,
    nextFloat: () => values[i++ % values.length],
    derive: () => scripted(values),
  }
}

function codeOf(run: () => unknown): GenerationErrorCode {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(TerritoryGenerationError)
    return (error as TerritoryGenerationError).code
  }
  throw new Error('expected a TerritoryGenerationError')
}

describe('ordinary output is unchanged by the hardening', () => {
  it('matches pinned fingerprints (starting territory changes when headquarters grass reservation is enabled)', () => {
    const hash = (make: (i: number) => unknown, n: number) => fnv(Array.from({ length: n }, (_, i) => JSON.stringify(make(i + 1))).join('|'))
    const start = (name: string) => hash((i) => generateStartingTerritory(createRng(seed(i)), PROVISIONAL_STARTING[name]), 100)
    expect(start('small')).toBe('a2416e3b')
    expect(start('medium')).toBe('209a1849')
    expect(start('rectangleOnly')).toBe('73f42bcb')
    expect(hash((i) => generateParcel(createRng(seed(i)), PROVISIONAL_PARCEL), 300)).toBe('9c22c96c')
  })
})

describe('extreme weights', () => {
  it('accepts weights up to MAX_WEIGHT on every kind, with jitter, for terrain and shape', () => {
    const big = Object.fromEntries(TERRAIN_KINDS.map((k) => [k, MAX_WEIGHT]))
    const parcel: ParcelParams = {
      ...clone(PROVISIONAL_PARCEL),
      shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { rectangle: MAX_WEIGHT, elongated: MAX_WEIGHT, lShaped: MAX_WEIGHT, stepped: MAX_WEIGHT } },
      terrain: { weights: big, clustering: 0.5, weightJitter: 1 },
    }
    const start: StartingTerritoryParams = { ...clone(START), terrain: { weights: big, clustering: 0.5, weightJitter: 1 } }
    for (let s = 1; s <= 200; s++) {
      const p = generateParcel(createRng(seed(s)), parcel)
      expect(validateParcel(p, { maxWidth: 6, maxHeight: 6 })).toEqual({ ok: true })
      for (const t of p.tiles) expect(TERRAIN_KINDS).toContain(t.terrain)
      const t = generateStartingTerritory(createRng(seed(s)), start)
      expect(validateTerritory(t, start.limits)).toEqual({ ok: true })
    }
  })

  it('rejects weights above MAX_WEIGHT, infinite, NaN, negative and non-numeric ones as invalid-params', () => {
    for (const bad of [MAX_WEIGHT * 2, 1e300, Number.MAX_VALUE, Infinity, -Infinity, Number.NaN, -1, '5', null, {}]) {
      const terrain = { ...clone(START), terrain: { weights: { grass: bad as number }, clustering: 0 } }
      expect(codeOf(() => generateStartingTerritory(createRng(seed(1)), terrain))).toBe('invalid-params')
      const parcel = { ...clone(PROVISIONAL_PARCEL), terrain: { weights: { grass: bad as number }, clustering: 0 } }
      expect(codeOf(() => generateParcel(createRng(seed(1)), parcel))).toBe('invalid-params')
      const shape = { ...clone(PROVISIONAL_PARCEL), shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { rectangle: bad as number } } }
      expect(codeOf(() => generateParcel(createRng(seed(1)), shape))).toBe('invalid-params')
    }
  })

  it('a huge weight next to a smaller one keeps the proportions', () => {
    const params: ParcelParams = {
      ...clone(PROVISIONAL_PARCEL),
      minTiles: 16,
      maxTiles: 16,
      shape: { ...clone(PROVISIONAL_PARCEL.shape), weights: { rectangle: 1, stepped: 1 } },
      terrain: { weights: { grass: MAX_WEIGHT, forest: MAX_WEIGHT / 3 }, clustering: 0 },
    }
    let grass = 0
    let total = 0
    for (let s = 1; s <= 600; s++) {
      for (const t of generateParcel(createRng(seed(s)), params).tiles) {
        total++
        if (t.terrain === 'grass') grass++
      }
    }
    expect(grass / total).toBeGreaterThan(0.72)
    expect(grass / total).toBeLessThan(0.78)
  })

  it('tiny positive weights stay valid even when jitter underflows them to zero', () => {
    const params: ParcelParams = { ...clone(PROVISIONAL_PARCEL), terrain: { weights: { rock: Number.MIN_VALUE }, clustering: 0, weightJitter: 1 } }
    for (let s = 1; s <= 200; s++) expect(generateParcel(createRng(seed(s)), params).tiles.every((t) => t.terrain === 'rock')).toBe(true)
    expect(resolveWeights(scripted([0]), params.terrain)).toEqual(baseWeights(params.terrain))
  })

  it('a weighted draw with no positive weight is a loud error, never an undefined terrain', () => {
    expect(() => pickWeighted(scripted([0.5]), [0, 0, 0])).toThrow('positive weight')
    expect(() => drawTerrain(scripted([0.5]), [0, 0, 0, 0, 0, 0])).toThrow('positive weight')
  })
})

describe('buildable weights after jitter', () => {
  const kinds: TerrainKind[] = ['grass']
  const terrain = { weights: { grass: 1, forest: 1 }, clustering: 0, weightJitter: 1 }

  it('jitter can zero the only buildable weight, and the configured weights take over', () => {
    const configured = baseWeights(terrain)
    const effective = resolveWeights(scripted([0, 0.999, 0.5, 0.5, 0.5, 0.5]), terrain)
    expect(effective[TERRAIN_KINDS.indexOf('grass')]).toBe(0)
    expect(effective[TERRAIN_KINDS.indexOf('forest')]).toBeGreaterThan(0)
    const fallback = buildableWeights(effective, configured, kinds)
    expect(fallback.some((w) => w > 0)).toBe(true)
    expect(drawTerrain(scripted([0.3]), fallback)).toBe('grass')
  })

  it('leaves the jittered buildable weights alone when any is positive', () => {
    const configured = baseWeights(terrain)
    const effective = [0.5, 3, 0, 0, 0, 0]
    expect(buildableWeights(effective, configured, kinds)).toEqual([0.5, 0, 0, 0, 0, 0])
  })

  it('every jittered territory still meets the buildable minimum, block and terrain vocabulary', () => {
    const params: StartingTerritoryParams = {
      ...clone(START),
      terrain: { weights: { grass: 1, forest: 5, rock: 5 }, clustering: 0.4, weightJitter: 1 },
      buildable: { terrains: ['grass'], minTiles: 60, minRectWidth: 5, minRectHeight: 5 },
    }
    for (let s = 1; s <= 500; s++) {
      const tiles = ownedTiles(generateStartingTerritory(createRng(seed(s)), params))
      expect(tiles.filter((t) => t.terrain === 'grass').length).toBeGreaterThanOrEqual(60)
      for (const t of tiles) expect(TERRAIN_KINDS).toContain(t.terrain)
    }
  })
})

describe('malformed nested parameters give structured errors', () => {
  const junk: unknown[] = [null, 'x', 5, [], true]
  const startWith = (change: (p: Record<string, any>) => void) => {
    const p = clone(START) as unknown as Record<string, any>
    change(p)
    return p as unknown as StartingTerritoryParams
  }
  const parcelWith = (change: (p: Record<string, any>) => void) => {
    const p = clone(PROVISIONAL_PARCEL) as unknown as Record<string, any>
    change(p)
    return p as unknown as ParcelParams
  }

  it('the whole parameter object', () => {
    for (const bad of [null, undefined, 'x', 5, true]) {
      expect(codeOf(() => generateStartingTerritory(createRng(seed(1)), bad as never))).toBe('invalid-params')
      expect(codeOf(() => generateParcel(createRng(seed(1)), bad as never))).toBe('invalid-params')
    }
  })

  it('each nested object of a starting territory', () => {
    const paths: Array<(p: Record<string, any>, v: unknown) => void> = [
      (p, v) => (p.limits = v),
      (p, v) => (p.shape = v),
      (p, v) => (p.buildable = v),
      (p, v) => (p.terrain = v),
      (p, v) => (p.terrain.weights = v),
      (p, v) => (p.buildable.terrains = v),
      (p, v) => (p.acceptance = v),
      (p, v) => (p.acceptance = { maxTerrainFraction: v }),
    ]
    paths.forEach((set, index) => {
      for (const bad of junk) {
        if (index === 7 && Array.isArray(bad)) continue
        const params = startWith((p) => set(p, bad))
        const check = validateStartingParams(params)
        expect(check.ok, `path ${index} with ${JSON.stringify(bad)}`).toBe(false)
        if (!check.ok) expect(check.code).toBe('invalid-params')
        expect(codeOf(() => generateStartingTerritory(createRng(seed(1)), params))).toBe('invalid-params')
      }
    })
  })

  it('acceptance.maxTerrainFraction in particular, including bad entries', () => {
    for (const bad of [null, 'x', 5, true, { lava: 0.5 }, { grass: 2 }, { grass: 'a' }, { grass: null }]) {
      const params = startWith((p) => (p.acceptance = { maxTerrainFraction: bad }))
      expect(codeOf(() => generateStartingTerritory(createRng(seed(1)), params))).toBe('invalid-params')
    }
    const ok = startWith((p) => (p.acceptance = { maxTerrainFraction: { forest: 0.5 } }))
    expect(validateStartingParams(ok)).toEqual({ ok: true })
  })

  it('each nested object of a parcel', () => {
    const paths: Array<(p: Record<string, any>, v: unknown) => void> = [
      (p, v) => (p.shape = v),
      (p, v) => (p.terrain = v),
      (p, v) => (p.shape.weights = v),
      (p, v) => (p.terrain.weights = v),
    ]
    paths.forEach((set, index) => {
      for (const bad of junk) {
        const params = parcelWith((p) => set(p, bad))
        const check = validateParcelParams(params)
        expect(check.ok, `path ${index} with ${JSON.stringify(bad)}`).toBe(false)
        if (!check.ok) expect(check.code).toBe('invalid-params')
        expect(codeOf(() => generateParcel(createRng(seed(1)), params))).toBe('invalid-params')
      }
    })
  })

  it('wrong scalar types inside valid objects', () => {
    const cases: Array<() => unknown> = [
      () => generateStartingTerritory(createRng(seed(1)), startWith((p) => (p.shape.minThickness = '5'))),
      () => generateStartingTerritory(createRng(seed(1)), startWith((p) => (p.buildable.minTiles = null))),
      () => generateStartingTerritory(createRng(seed(1)), startWith((p) => (p.terrain.clustering = '0.5'))),
      () => generateStartingTerritory(createRng(seed(1)), startWith((p) => (p.terrain.weightJitter = 'a'))),
      () => generateStartingTerritory(createRng(seed(1)), startWith((p) => (p.buildable.terrains = [{}]))),
      () => generateParcel(createRng(seed(1)), parcelWith((p) => (p.minTiles = '4'))),
      () => generateParcel(createRng(seed(1)), parcelWith((p) => (p.shape.steppedMinFill = null))),
      () => generateParcel(createRng(seed(1)), parcelWith((p) => (p.shape.weights = { rectangle: '1' }))),
    ]
    for (const run of cases) expect(codeOf(run)).toBe('invalid-params')
  })
})

describe('error contract for the integration layer', () => {
  /** The adapter documented in TERRITORY_GENERATION.md, written against the market's published failure shape. */
  function toGenerationFailure(error: unknown): { ok: false; code: 'exhausted' | 'impossible'; message: string } {
    if (error instanceof TerritoryGenerationError) {
      if (error.code === 'unsatisfiable' || error.code === 'invalid-params') return { ok: false, code: 'impossible', message: error.message }
      if (error.code === 'attempts-exhausted') return { ok: false, code: 'exhausted', message: error.message }
    }
    throw error
  }

  it('every error carries a code and a message, and is an Error', () => {
    try {
      generateParcel(createRng(seed(1)), { ...PROVISIONAL_PARCEL, id: '' })
    } catch (error) {
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).name).toBe('TerritoryGenerationError')
      expect((error as TerritoryGenerationError).code).toBe('invalid-params')
      expect((error as Error).message).toContain('id')
    }
  })

  it('maps invalid and unsatisfiable parameters to impossible, exhausted attempts to exhausted', () => {
    const unsat = () => generateStartingTerritory(createRng(seed(1)), { ...clone(START), tileCount: 10_000 })
    const invalid = () => generateParcel(createRng(seed(1)), { ...clone(PROVISIONAL_PARCEL), minTiles: 0 })
    const exhausted = () => generateStartingTerritory(createRng(seed(1)), { ...clone(START), maxAttempts: 3, acceptance: { minLargestBuildableRectArea: 96 } })
    for (const run of [unsat, invalid]) {
      try {
        run()
      } catch (error) {
        expect(toGenerationFailure(error)).toMatchObject({ ok: false, code: 'impossible' })
      }
    }
    try {
      exhausted()
    } catch (error) {
      expect(toGenerationFailure(error)).toMatchObject({ ok: false, code: 'exhausted' })
    }
  })

  it('internal-invalid and programming errors are not adapted and propagate', () => {
    const internal = new TerritoryGenerationError('internal-invalid', 'defect')
    expect(() => toGenerationFailure(internal)).toThrow(internal)
    const bug = new TypeError('bug')
    expect(() => toGenerationFailure(bug)).toThrow(bug)
    expect(() => generateParcel(null as never, PROVISIONAL_PARCEL)).toThrow(TypeError)
    try {
      generateParcel(null as never, PROVISIONAL_PARCEL)
    } catch (error) {
      expect(error).not.toBeInstanceOf(TerritoryGenerationError)
    }
  })
})
