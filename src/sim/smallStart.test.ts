import { describe, expect, it } from 'vitest'
import { SMALL_START_KEEP, smallStartDevelopmentConfig } from '../config'
import type { GameConfig } from '../config'
import { evaluateOffers } from '../market'
import { canonicalEqual } from '../snapshot/index'
import { ownedTiles, tileCount, validateTerritory } from '../territory'
import type { TerrainKind } from '../territory'
import { executeCommand, type CommandResult, type GameplayCommand, type RejectionCode } from './commands'
import { constructionBlock } from './landCheck'
import { refreshLandMarket } from './land'
import { formatSeed } from './rng'
import { createRun } from './run'
import type { RunState } from './types'

const BUILDABLE: readonly TerrainKind[] = ['grass', 'fertile', 'mineral']
const SEEDS = Array.from({ length: 80 }, (_, i) => formatSeed(i + 1))

const config = (options: Parameters<typeof smallStartDevelopmentConfig>[0] = {}): GameConfig => smallStartDevelopmentConfig({ startGold: 400, ...options })
const runFor = (seed: string, options: Parameters<typeof smallStartDevelopmentConfig>[0] = {}): RunState => createRun({ config: config(options), seed })

type Point = { x: number; y: number; terrain: TerrainKind }

function counts(tiles: readonly Point[]): Record<TerrainKind, number> {
  const out: Record<TerrainKind, number> = { grass: 0, forest: 0, rock: 0, water: 0, fertile: 0, mineral: 0 }
  for (const tile of tiles) out[tile.terrain]++
  return out
}

/** Brute force: is there a w x h block (or h x w) of buildable tiles? Shares nothing with the generator. */
function holdsRect(tiles: readonly Point[], w: number, h: number): boolean {
  const open = new Set(tiles.filter((t) => BUILDABLE.includes(t.terrain)).map((t) => `${t.x},${t.y}`))
  const fits = (rw: number, rh: number) =>
    tiles.some((origin) => {
      for (let dx = 0; dx < rw; dx++) for (let dy = 0; dy < rh; dy++) if (!open.has(`${origin.x + dx},${origin.y + dy}`)) return false
      return true
    })
  return fits(w, h) || fits(h, w)
}

function expectComposition(tiles: readonly Point[], rules: { min?: Partial<Record<TerrainKind, number>>; max: Partial<Record<TerrainKind, number>>; rockWater: number; buildable: number }, label: string): void {
  const n = tiles.length
  const c = counts(tiles)
  for (const [kind, fraction] of Object.entries(rules.min ?? {})) {
    expect(c[kind as TerrainKind] / n, `${label} min ${kind}`).toBeGreaterThanOrEqual(fraction - 1e-9)
  }
  for (const [kind, fraction] of Object.entries(rules.max)) {
    expect(c[kind as TerrainKind] / n, `${label} max ${kind}`).toBeLessThanOrEqual(fraction + 1e-9)
  }
  expect((c.rock + c.water) / n, `${label} rock+water`).toBeLessThanOrEqual(rules.rockWater + 1e-9)
  const buildable = BUILDABLE.reduce((sum, kind) => sum + c[kind], 0)
  expect(buildable / n, `${label} buildable`).toBeGreaterThanOrEqual(rules.buildable - 1e-9)
}

const START = {
  min: { grass: 0.45, forest: 0.05 },
  max: { grass: 0.8, forest: 0.25, rock: 0.1, water: 0.1, fertile: 0.2, mineral: 0.1 },
  rockWater: 0.15,
  buildable: 0.65,
}
const PARCEL = {
  min: { grass: 0.4 },
  max: { grass: 0.85, forest: 0.3, rock: 0.15, water: 0.15, fertile: 0.4, mineral: 0.25 },
  rockWater: 0.2,
  buildable: 0.6,
}

function must(result: CommandResult): RunState {
  expect(result.ok, result.ok ? '' : `${result.code}: ${result.message}`).toBe(true)
  if (!result.ok) throw new Error(result.code)
  return result.run
}

function rejected(run: RunState, command: GameplayCommand, code: RejectionCode): void {
  const result = executeCommand(run, command)
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.code).toBe(code)
  expect(result.run).toBe(run)
}

describe('small procedural starting territories', () => {
  it('give a legal territory and headquarters on every representative seed', () => {
    const sizes = new Set<number>()
    for (const seed of SEEDS) {
      const run = runFor(seed)
      const { territory, buildings } = run.city
      const label = `seed ${seed}`
      expect(validateTerritory(territory, run.rules.territory.limits).ok, label).toBe(true)
      const total = tileCount(territory)
      expect(total, label).toBeGreaterThanOrEqual(48)
      expect(total, label).toBeLessThanOrEqual(64)
      expect(territory.startingTileCount, label).toBe(total)
      sizes.add(total)
      expect(territory.parcels).toHaveLength(1)
      expect(buildings).toHaveLength(1)
      expect(buildings[0]!.kind).toBe('keep')
      expect(buildings[0]!.cells).toHaveLength(SMALL_START_KEEP.w * SMALL_START_KEEP.h)
      expect(constructionBlock(territory, 'keep', buildings[0]!.cells, run.rules), label).toBeNull()
    }
    expect(sizes.size, 'the drawn sizes vary').toBeGreaterThan(8)
  })

  it('satisfy the hard terrain, buildable-fraction, shape and rectangle constraints', () => {
    for (const seed of SEEDS) {
      const run = runFor(seed)
      const tiles = ownedTiles(run.city.territory)
      expectComposition(tiles, START, `seed ${seed}`)
      expect(holdsRect(tiles, SMALL_START_KEEP.w, SMALL_START_KEEP.h), `seed ${seed} rectangle`).toBe(true)
      const xs = tiles.map((t) => t.x)
      const ys = tiles.map((t) => t.y)
      const w = Math.max(...xs) - Math.min(...xs) + 1
      const h = Math.max(...ys) - Math.min(...ys) + 1
      expect(Math.max(w, h) / Math.min(w, h), `seed ${seed} aspect`).toBeLessThanOrEqual(1.5)
      expect(tiles.length / (w * h), `seed ${seed} compactness`).toBeGreaterThanOrEqual(0.7)
    }
  })

  it('give the same territory, headquarters and offers for the same seed, and others for other seeds', () => {
    const a = runFor(formatSeed(7))
    const b = runFor(formatSeed(7))
    expect(canonicalEqual(a.city, b.city)).toBe(true)
    expect(canonicalEqual(a.market, b.market)).toBe(true)
    const other = runFor(formatSeed(8))
    expect(canonicalEqual(other.city.territory, a.city.territory)).toBe(false)
    expect(canonicalEqual(other.market.state.offers, a.market.state.offers)).toBe(false)
  })
})

describe('acquired market parcels', () => {
  it('meet the terrain, buildable and size-dependent rectangle guarantees on every refresh', { timeout: 120_000 }, () => {
    let offers = 0
    const sizes = new Set<number>()
    for (const seed of SEEDS.slice(0, 40)) {
      let run = runFor(seed, { offerCount: 5, rerollCost: 1 })
      for (let refresh = 0; refresh < 3; refresh++) {
        for (const offer of run.market.state.offers) {
          const n = offer.tiles.length
          const label = `seed ${seed} refresh ${refresh} ${offer.id}`
          offers++
          sizes.add(n)
          expect(n, label).toBeGreaterThanOrEqual(4)
          expect(n, label).toBeLessThanOrEqual(16)
          expectComposition(offer.tiles, PARCEL, label)
          if (n < 6) expect(holdsRect(offer.tiles, 1, 2), `${label} 1x2`).toBe(true)
          else if (n < 10) expect(holdsRect(offer.tiles, 2, 2), `${label} 2x2`).toBe(true)
          else expect(holdsRect(offer.tiles, 2, 3), `${label} 2x3`).toBe(true)
        }
        run = must(executeCommand(run, { type: 'rerollLandMarket' }))
      }
    }
    expect(offers).toBeGreaterThan(500)
    expect([...sizes].sort((x, y) => x - y)).toEqual(Array.from({ length: 13 }, (_, i) => 4 + i))
  })

  it('keep their guarantees after being bought and placed', () => {
    let bought = 0
    for (const seed of SEEDS.slice(0, 25)) {
      const run = runFor(seed, { offerCount: 5 })
      const procedural = run.rules.territory.procedural!
      const quotes = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
      const quote = quotes.find((entry) => entry.state === 'placeable' && entry.price !== null)
      if (!quote) continue
      const after = must(executeCommand(run, { type: 'buyParcel', offerId: quote.offerId, ...quote.placements[0]!, expectedPrice: quote.price! }))
      const parcel = after.city.territory.parcels.find((entry) => entry.id === quote.offerId)!
      const tiles = ownedTiles(after.city.territory).filter((tile) => tile.parcelId === parcel.id)
      expect(tiles).toHaveLength(parcel.tiles.length)
      expectComposition(tiles, PARCEL, `seed ${seed} bought`)
      const n = tiles.length
      if (n < 6) expect(holdsRect(tiles, 1, 2)).toBe(true)
      else if (n < 10) expect(holdsRect(tiles, 2, 2)).toBe(true)
      else expect(holdsRect(tiles, 2, 3)).toBe(true)
      bought++
    }
    expect(bought).toBeGreaterThan(15)
  })
})

describe('commands on a small-start run', () => {
  it('reject without changing the run, and consume no randomness', () => {
    const run = runFor(formatSeed(34), { rerollCost: 5 })
    const forest = ownedTiles(run.city.territory).find((tile) => tile.terrain === 'forest')!
    const poor: RunState = { ...run, city: { ...run.city, gold: 1 } }
    rejected(poor, { type: 'clearTerrain', x: forest.x, y: forest.y }, 'insufficient-gold')
    rejected(run, { type: 'buyParcel', offerId: 'offer-nope', x: 0, y: 0, rot: 0, expectedPrice: 1 }, 'unknown-offer')
    rejected(poor, { type: 'rerollLandMarket' }, 'insufficient-gold')
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: forest.x, y: forest.y }, 'needs-clearing')
    const afterRejections = must(executeCommand(run, { type: 'rerollLandMarket' }))
    const direct = must(executeCommand(run, { type: 'rerollLandMarket' }))
    expect(canonicalEqual(afterRejections.market, direct.market)).toBe(true)
    expect(canonicalEqual(refreshLandMarket(poor).state, refreshLandMarket(run).state)).toBe(true)
  })

  it('replays to identical runs from the same command sequence', () => {
    const play = (): RunState => {
      let run = runFor(formatSeed(13), { offerCount: 4, rerollCost: 2 })
      run = must(executeCommand(run, { type: 'rerollLandMarket' }))
      const procedural = run.rules.territory.procedural!
      const quotes = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
      const quote = quotes.find((entry) => entry.state === 'placeable' && entry.price !== null)!
      return must(executeCommand(run, { type: 'buyParcel', offerId: quote.offerId, ...quote.placements[0]!, expectedPrice: quote.price! }))
    }
    const a = play()
    const b = play()
    expect(canonicalEqual({ city: a.city, market: a.market }, { city: b.city, market: b.market })).toBe(true)
  })
})
