import { describe, expect, it } from 'vitest'
import { createRng } from '../sim/rng'
import { additionalTileCount, commitParcels, enumeratePlacements, territoryWithoutParcel, tileCount } from '../territory'
import type { Parcel, ParcelTile, Territory, TerritoryLimits } from '../territory'
import {
  buyParcel,
  createMarket,
  evaluateBuyParcel,
  evaluateOffers,
  grantRewardParcel,
  priceParcel,
  refreshMarket,
  repositionNewParcel,
  rerollOffers,
  ParcelGenerationError,
} from './index'
import type { GeneratorRng, MarketConfig, MarketContext, ParcelGenerator, PricingParams } from './index'
import {
  EXAMPLE_CONFIG,
  EXAMPLE_LIMITS,
  EXAMPLE_PRICING,
  compactStartingTerritory,
  fixtureGenerator,
  runExample,
  startingTerritory,
} from './example'

/** Attachment rules are covered in `src/territory/expansion.test.ts`; keep unit tests focused on market logic. */
const LIMITS: TerritoryLimits = { maxWidth: 6, maxHeight: 6, minAttachmentTiles: 1 }
/** Capacity tests that add single-tile parcels off a 2×2 start. */
const COMPACT_LIMITS = (maxWidth: number, maxHeight: number): TerritoryLimits => ({
  maxWidth,
  maxHeight,
  minAttachmentTiles: 1,
})
const rng = (n = 1) => createRng(`mulberry32-1:${n}`)
const tile = (terrain: ParcelTile['terrain'] = 'grass'): ParcelTile[] => [{ x: 0, y: 0, terrain }]
const row = (n: number, terrain: ParcelTile['terrain'] = 'grass'): ParcelTile[] => Array.from({ length: n }, (_, x) => ({ x, y: 0, terrain }))
const scripted = (shapes: ParcelTile[][]): ParcelGenerator => {
  let i = 0
  return () => shapes[i++ % shapes.length]
}
const cfg = (offerCount: number, maxGenerationAttempts = 20, reroll?: { cost: number }): MarketConfig => ({ offerCount, maxGenerationAttempts, reroll })

function marketWith(shapes: ParcelTile[][], territory = startingTerritory(), limits = LIMITS, gold = 1000): MarketContext {
  const r = refreshMarket(createMarket(), rng(), territory, limits, cfg(shapes.length), scripted(shapes))
  if (!r.ok) throw new Error(r.message)
  return { market: r.market, territory, gold, limits }
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o)
    Object.values(o).forEach(deepFreeze)
  }
  return o
}

function offerRow(ctx: MarketContext, offerId: string) {
  return evaluateOffers(ctx.market, ctx.territory, ctx.limits, EXAMPLE_PRICING).find((e) => e.offerId === offerId)
}

function firstPlacement(ctx: MarketContext, offerId: string) {
  const row = offerRow(ctx, offerId)
  const placement = row?.placements[0]
  if (!placement) throw new Error(`no legal placement for ${offerId}`)
  return placement
}

function buyAt(ctx: MarketContext, offerId: string, expectedPrice?: number) {
  const row = offerRow(ctx, offerId)
  if (!row?.price) throw new Error(`offer ${offerId} not placeable`)
  return buyParcel({
    ...ctx,
    offerId,
    placement: firstPlacement(ctx, offerId),
    pricing: EXAMPLE_PRICING,
    expectedPrice: expectedPrice ?? row.price,
  })
}

describe('pricing', () => {
  const p: PricingParams = EXAMPLE_PRICING
  it('follows the provisional formula', () => {
    expect(priceParcel(tile('grass'), 0, p)).toEqual({ ok: true, price: 10 })
    expect(priceParcel([...row(2, 'grass'), ...[{ x: 0, y: 1, terrain: 'mineral' as const }]], 0, p)).toEqual({ ok: true, price: 50 })
    // 10 x 3 x (1 + 0.05 x 20) = 60
    expect(priceParcel(row(3), 20, p)).toEqual({ ok: true, price: 60 })
  })
  it('larger parcels cost more and terrain changes the price', () => {
    const price = (t: ParcelTile[]) => (priceParcel(t, 0, p) as { price: number }).price
    expect(price(row(4))).toBeGreaterThan(price(row(3)))
    expect(price(tile('mineral'))).toBeGreaterThan(price(tile('rock')))
    expect(price(tile('rock'))).toBeGreaterThan(price(tile('grass')))
  })
  it('rounds the product once, halves up', () => {
    expect(priceParcel(tile('water'), 0, p)).toEqual({ ok: true, price: 13 }) // 12.5
    expect(priceParcel(tile('grass'), 0, { ...p, baseTilePrice: 0.49 })).toEqual({ ok: true, price: 0 })
    expect(priceParcel(tile('grass'), 0, { ...p, baseTilePrice: 0.5 })).toEqual({ ok: true, price: 1 })
  })
  it('rejects invalid parameters and unsafe results', () => {
    const bad = (patch: Partial<PricingParams>) => priceParcel(tile(), 0, { ...p, ...patch })
    for (const patch of [
      { baseTilePrice: -1 },
      { baseTilePrice: NaN },
      { baseTilePrice: Infinity },
      { expansionRate: -0.1 },
      { expansionRate: NaN },
      { terrainModifiers: { ...p.terrainModifiers, rock: -1 } },
      { terrainModifiers: { ...p.terrainModifiers, forest: Infinity } },
      { terrainModifiers: { grass: 1 } as PricingParams['terrainModifiers'] },
    ]) {
      expect(bad(patch)).toMatchObject({ ok: false, code: 'invalid-pricing' })
    }
    expect(bad({ baseTilePrice: 1e300, expansionRate: 1e300 })).toMatchObject({ ok: false, code: 'invalid-price' })
    expect(priceParcel(tile(), -1, p)).toMatchObject({ ok: false, code: 'invalid-price' })
  })
})

describe('offer generation', () => {
  it('is deterministic for a seed and varies across seeds', () => {
    const make = (seed: number) => {
      const r = refreshMarket(createMarket(), rng(seed), startingTerritory(), LIMITS, cfg(3), fixtureGenerator)
      if (!r.ok) throw new Error(r.message)
      return r.market
    }
    expect(make(7)).toEqual(make(7))
    expect([1, 2, 3, 4, 5, 6].some((s) => JSON.stringify(make(s)) !== JSON.stringify(make(1)))).toBe(true)
  })
  it('exposes shape, terrain and stable unique ids', () => {
    const { market } = marketWith([row(2, 'forest'), tile('rock')])
    expect(market.offers.map((o) => o.id)).toEqual(['offer-0', 'offer-1'])
    expect(market.offers[0].tiles).toEqual([{ x: 0, y: 0, terrain: 'forest' }, { x: 1, y: 0, terrain: 'forest' }])
    const again = refreshMarket(market, rng(), startingTerritory(), LIMITS, cfg(2), scripted([tile()]))
    if (!again.ok) throw new Error()
    expect(again.market.offers.map((o) => o.id)).toEqual(['offer-2', 'offer-3'])
    expect(again.market.refreshCount).toBe(2)
  })
  it('drops shapes with no legal attachment and reports them', () => {
    const tooWide = row(20)
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(2), scripted([tooWide, tile()]))
    if (!r.ok) throw new Error()
    expect(r.market.offers).toHaveLength(2)
    expect(r.report).toMatchObject({ produced: 2, attempts: 4, rejected: 2 })
    expect(r.report.shortfall).toBeUndefined()
  })
  it('returns fewer offers with a reason when attempts run out', () => {
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(5, 4), scripted([row(20), tile()]))
    if (!r.ok) throw new Error()
    expect(r.market.offers).toHaveLength(2)
    expect(r.report).toMatchObject({ requested: 5, produced: 2, attempts: 4, shortfall: { reason: 'attempts-exhausted' } })
  })
  it('stops at the attempt bound when nothing fits but capacity remains', () => {
    let calls = 0
    const square = [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => ({ x, y, terrain: 'grass' as const })))
    const r = refreshMarket(createMarket(), rng(), compactStartingTerritory(), COMPACT_LIMITS(3, 3), cfg(3, 25), () => (calls++, square))
    if (!r.ok) throw new Error()
    expect(calls).toBe(25)
    expect(r.market.offers).toEqual([])
    expect(r.report).toMatchObject({ attempts: 25, rejected: 25, shortfall: { reason: 'attempts-exhausted' } })
  })
  it('reports an invalid territory without calling the generator', () => {
    const broken: Territory = { startingTileCount: 99, parcels: [] }
    let calls = 0
    const r = refreshMarket(createMarket(), rng(), broken, LIMITS, cfg(2), () => (calls++, tile()))
    expect(calls).toBe(0)
    expect(r).toMatchObject({ ok: true, report: { produced: 0, shortfall: { reason: 'invalid-territory' } } })
  })
  it('rejects invalid configuration and limits', () => {
    const run = (c: MarketConfig, l = LIMITS) => refreshMarket(createMarket(), rng(), startingTerritory(), l, c, scripted([tile()]))
    for (const c of [cfg(-1), cfg(1.5), cfg(65), cfg(1, 0), cfg(1, 10_001), cfg(1, NaN), cfg(1, 5, { cost: -1 }), cfg(1, 5, { cost: 0.5 })]) {
      expect(run(c)).toMatchObject({ ok: false, code: 'invalid-config' })
    }
    expect(run(cfg(1), { maxWidth: 0, maxHeight: 4 })).toMatchObject({ ok: false, code: 'invalid-limits' })
  })
  it('offerCount 0 yields an empty market without drawing', () => {
    let calls = 0
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(0), () => (calls++, tile()))
    expect(calls).toBe(0)
    expect(r).toMatchObject({ ok: true, report: { produced: 0 } })
  })
  it('gives the generator the stream derived from the refresh count and leaves the root untouched', () => {
    const seen: number[] = []
    const g: ParcelGenerator = (r: GeneratorRng) => (seen.push(r.nextUint32()), tile())
    const root = rng(5)
    refreshMarket(createMarket(), root, startingTerritory(), LIMITS, cfg(2), g)
    const probe = rng(5).derive('market-refresh-0')
    expect(seen).toEqual([probe.nextUint32(), probe.nextUint32()])
    expect(root.nextUint32()).toBe(rng(5).nextUint32())
  })
})

describe('full-capacity territories', () => {
  it('returns territory-full without calling the generator', () => {
    let calls = 0
    const r = refreshMarket(createMarket(), rng(), compactStartingTerritory(), COMPACT_LIMITS(2, 2), cfg(3, 25), () => (calls++, tile()))
    expect(calls).toBe(0)
    expect(r).toMatchObject({ ok: true, report: { produced: 0, attempts: 0, shortfall: { reason: 'territory-full' } } })
  })
  it('is not full while a tile of capacity remains', () => {
    let calls = 0
    refreshMarket(createMarket(), rng(), compactStartingTerritory(), COMPACT_LIMITS(3, 2), cfg(1), () => (calls++, tile()))
    expect(calls).toBe(1)
  })
  it('does not report territory-full when no offers are requested', () => {
    const r = refreshMarket(createMarket(), rng(), compactStartingTerritory(), COMPACT_LIMITS(2, 2), cfg(0), scripted([tile()]))
    if (!r.ok) throw new Error()
    expect(r.report.shortfall).toBeUndefined()
  })
  it('rejects a reroll on a full territory without charge', () => {
    const ctx = {
      ...marketWith([tile()], compactStartingTerritory()),
      limits: COMPACT_LIMITS(2, 2),
      rng: rng(3),
      generate: fixtureGenerator,
    }
    expect(rerollOffers({ ...ctx, config: cfg(2, 20, { cost: 10 }) })).toMatchObject({ ok: false, code: 'no-legal-offers' })
  })
})

describe('generator failures', () => {
  it('counts expected failures, keeps going and reports them', () => {
    const exhausted = { ok: false as const, code: 'exhausted' as const, message: 'out of tries' }
    let i = 0
    const g: ParcelGenerator = () => (i++ % 2 === 0 ? exhausted : tile())
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(2, 10), g)
    if (!r.ok) throw new Error()
    expect(r.market.offers).toHaveLength(2)
    expect(r.report).toMatchObject({ attempts: 4, failed: 2, produced: 2 })
  })
  it('stays bounded when the generator always fails', () => {
    let calls = 0
    const g: ParcelGenerator = () => (calls++, { ok: false, code: 'exhausted', message: 'x' })
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(3, 7), g)
    if (!r.ok) throw new Error()
    expect(calls).toBe(7)
    expect(r.report).toMatchObject({ failed: 7, produced: 0, shortfall: { reason: 'attempts-exhausted' } })
  })
  it('stops at once on impossible constraints, keeping offers already made', () => {
    let i = 0
    const g: ParcelGenerator = () => (i++ === 0 ? tile() : { ok: false, code: 'impossible', message: 'no shape satisfies the weights' })
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(3, 50), g)
    if (!r.ok) throw new Error()
    expect(i).toBe(2)
    expect(r.market.offers).toHaveLength(1)
    expect(r.report).toMatchObject({ attempts: 2, failed: 1, shortfall: { reason: 'generator-impossible', message: 'no shape satisfies the weights' } })
  })
  it('treats a thrown ParcelGenerationError as an expected failure', () => {
    const g: ParcelGenerator = () => {
      throw new ParcelGenerationError('impossible', 'bad params')
    }
    const r = refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(2), g)
    expect(r).toMatchObject({ ok: true, report: { attempts: 1, failed: 1, shortfall: { reason: 'generator-impossible' } } })
  })
  it('does not swallow programming errors or malformed results', () => {
    const boom: ParcelGenerator = () => {
      throw new RangeError('bug')
    }
    expect(() => refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(1), boom)).toThrow(RangeError)
    const bad = (() => 42) as unknown as ParcelGenerator
    expect(() => refreshMarket(createMarket(), rng(), startingTerritory(), LIMITS, cfg(1), bad)).toThrow(TypeError)
  })
  it('leaves state unchanged when a reroll fails because the generator cannot produce', () => {
    const ctx = { ...marketWith([tile()]), rng: rng(3), generate: (() => ({ ok: false, code: 'impossible', message: 'x' })) as ParcelGenerator }
    expect(rerollOffers({ ...ctx, config: cfg(1, 5, { cost: 10 }) })).toMatchObject({ ok: false, code: 'no-legal-offers' })
  })
})

describe('randomness is not altered by rejected operations', () => {
  const ctx = () => ({ ...marketWith([tile(), tile()]), rng: rng(9), generate: fixtureGenerator })
  const offersAfter = (rejectFirst: boolean) => {
    const c = ctx()
    if (rejectFirst) {
      expect(rerollOffers({ ...c, gold: 1, config: cfg(3, 20, { cost: 10 }) })).toMatchObject({ code: 'insufficient-gold' })
      expect(rerollOffers({ ...c, config: cfg(3, 20) })).toMatchObject({ code: 'reroll-disabled' })
      expect(
        rerollOffers({ ...c, territory: compactStartingTerritory(), limits: COMPACT_LIMITS(2, 2), config: cfg(3, 20, { cost: 10 }) }),
      ).toMatchObject({ code: 'no-legal-offers' })
    }
    const ok = rerollOffers({ ...c, config: cfg(3, 20, { cost: 10 }) })
    if (!ok.ok) throw new Error(ok.message)
    const next = refreshMarket(ok.market, c.rng, c.territory, c.limits, cfg(3, 20), fixtureGenerator)
    if (!next.ok) throw new Error()
    return { rerolled: ok.market, refreshed: next.market }
  }
  it('gives the same future offers with and without rejected rerolls', () => {
    expect(offersAfter(true)).toEqual(offersAfter(false))
  })
  it('advances the logical sequence only on success', () => {
    const c = ctx()
    const before = c.market.refreshCount
    rerollOffers({ ...c, gold: 0, config: cfg(1, 5, { cost: 10 }) })
    expect(c.market.refreshCount).toBe(before)
    const ok = rerollOffers({ ...c, config: cfg(1, 5, { cost: 10 }) })
    if (!ok.ok) throw new Error()
    expect(ok.market.refreshCount).toBe(before + 1)
  })
  it('uses a different stream for each refresh', () => {
    const streams: number[] = []
    const g: ParcelGenerator = (r) => (streams.push(r.nextUint32()), tile())
    const root = rng(4)
    const first = refreshMarket(createMarket(), root, startingTerritory(), LIMITS, cfg(1), g)
    if (!first.ok) throw new Error()
    refreshMarket(first.market, root, startingTerritory(), LIMITS, cfg(1), g)
    expect(streams[0]).not.toBe(streams[1])
  })
})

describe('purchases and price progression', () => {
  it('charges the current price, adds a new parcel and marks the offer purchased', () => {
    const ctx = marketWith([row(3)])
    const r = buyAt(ctx, 'offer-0')
    if (!r.ok) throw new Error(r.message)
    expect(r.gold).toBe(970)
    expect(tileCount(r.territory)).toBe(12)
    expect(r.territory.parcels.at(-1)).toMatchObject({ id: 'offer-0', status: 'new' })
    expect(r.market.offers[0].status).toBe('purchased')
  })
  it('raises later prices after each purchase and after reward parcels', () => {
    const ctx = marketWith([row(3), row(3)])
    const quote = (c: MarketContext) => evaluateOffers(c.market, c.territory, c.limits, EXAMPLE_PRICING).find((e) => e.state === 'placeable')!
    expect(quote(ctx).price).toBe(30)
    const bought = buyAt(ctx, 'offer-0')
    if (!bought.ok) throw new Error()
    const afterBuy = { ...ctx, ...bought }
    expect(quote(afterBuy).price).toBe(35) // 10 x 3 x (1 + 0.05 x 3)
    const next = buyAt(afterBuy, 'offer-1')
    if (!next.ok) throw new Error(next.message)
    expect(additionalTileCount(next.territory)).toBe(6)
  })
  it('recomputes every remaining offer price from additional owned tiles', () => {
    const ctx = marketWith([row(3), row(3)])
    const bought = buyAt(ctx, 'offer-0')
    if (!bought.ok) throw new Error()
    const second = evaluateOffers(bought.market, bought.territory, LIMITS, EXAMPLE_PRICING)[1]
    expect(additionalTileCount(bought.territory)).toBe(3)
    expect(second.price).toBe(35)
  })
  it('counts free reward parcels in later prices', () => {
    const ctx = marketWith([tile()])
    const reward: Parcel = { id: 'reward-1', status: 'new', x: 0, y: 0, rot: 0, tiles: row(3) }
    const spot = enumeratePlacements(ctx.territory, reward.tiles, LIMITS)[0]!
    const granted = grantRewardParcel({ ...ctx, parcel: { ...reward, ...spot } })
    if (!granted.ok) throw new Error(granted.message)
    expect(granted.gold).toBe(ctx.gold)
    expect(granted.market).toBe(ctx.market)
    expect(additionalTileCount(granted.territory)).toBe(3)
    expect(evaluateOffers(granted.market, granted.territory, LIMITS, EXAMPLE_PRICING)[0].price).toBe(12) // 10 x 1 x 1.15
  })
  it('rejects insufficient gold without changing state', () => {
    const ctx = deepFreeze(marketWith([row(3)], startingTerritory(), LIMITS, 29))
    const before = structuredClone(ctx)
    const r = buyAt(ctx, 'offer-0', 30)
    expect(r).toMatchObject({ ok: false, code: 'insufficient-gold' })
    expect(ctx).toEqual(before)
  })
  it('rejects a stale price preview', () => {
    const ctx = marketWith([row(3), row(3)])
    const bought = buyAt(ctx, 'offer-0')
    if (!bought.ok) throw new Error()
    const r = buyParcel({
      ...ctx,
      ...bought,
      offerId: 'offer-1',
      placement: firstPlacement({ ...ctx, ...bought }, 'offer-1'),
      pricing: EXAMPLE_PRICING,
      expectedPrice: 30,
    })
    expect(r).toMatchObject({ ok: false, code: 'stale-price' })
  })
  it('rejects a second purchase of the same offer', () => {
    const ctx = marketWith([tile()])
    const first = buyAt(ctx, 'offer-0')
    if (!first.ok) throw new Error()
    const alt = offerRow({ ...ctx, ...first }, 'offer-0')!.placements[1] ?? { x: first.territory.parcels.at(-1)!.x, y: first.territory.parcels.at(-1)!.y + 1, rot: 0 }
    const again = buyParcel({ ...ctx, ...first, offerId: 'offer-0', placement: alt, pricing: EXAMPLE_PRICING, expectedPrice: 10 })
    expect(again).toMatchObject({ ok: false, code: 'offer-unavailable' })
    expect(buyParcel({ ...ctx, offerId: 'nope', placement: firstPlacement(ctx, 'offer-0'), pricing: EXAMPLE_PRICING, expectedPrice: 10 })).toMatchObject({
      code: 'unknown-offer',
    })
  })
  it('rejects bad positions and rotations through territory validation', () => {
    const ctx = deepFreeze(marketWith([row(3)]))
    const legal = firstPlacement(ctx, 'offer-0')
    const buy = (placement: unknown) =>
      buyParcel({ ...ctx, offerId: 'offer-0', placement: placement as never, pricing: EXAMPLE_PRICING, expectedPrice: 30 })
    expect(buy({ x: 0, y: 0, rot: 0 })).toMatchObject({ code: 'overlap' })
    expect(buy({ x: 3, y: 3, rot: 0 }).ok).toBe(false)
    expect(buy(legal)).toMatchObject({ ok: true })
    expect(buy({ x: legal.x, y: legal.y, rot: 7 })).toMatchObject({ code: 'invalid-rotation' })
    expect(buy({ x: 1.5, y: 0, rot: 0 })).toMatchObject({ code: 'invalid-coordinate' })
    expect(buy({ x: 12, y: 0, rot: 0 }).ok).toBe(false)
    expect(buy(undefined)).toMatchObject({ ok: false })
  })
  it('enforces maximum territory dimensions', () => {
    const limits = COMPACT_LIMITS(3, 3)
    const ctx = marketWith([row(3)], compactStartingTerritory(), limits)
    expect(
      buyParcel({
        ...ctx,
        offerId: 'offer-0',
        placement: { x: 2, y: 0, rot: 0 },
        pricing: EXAMPLE_PRICING,
        expectedPrice: 30,
      }),
    ).toMatchObject({ code: 'max-width' })
  })
  it('rejects invalid gold and pricing', () => {
    const ctx = marketWith([tile()])
    const placement = firstPlacement(ctx, 'offer-0')
    const args = { offerId: 'offer-0', placement, pricing: EXAMPLE_PRICING, expectedPrice: 10 }
    expect(buyParcel({ ...ctx, ...args, gold: -1 })).toMatchObject({ code: 'invalid-gold' })
    expect(buyParcel({ ...ctx, ...args, gold: NaN })).toMatchObject({ code: 'invalid-gold' })
    expect(buyParcel({ ...ctx, ...args, pricing: { ...EXAMPLE_PRICING, baseTilePrice: -5 } })).toMatchObject({ code: 'invalid-pricing' })
  })
  it('checks the whole result with the building callback', () => {
    const ctx = marketWith([tile()])
    const placement = firstPlacement(ctx, 'offer-0')
    const args = { ...ctx, offerId: 'offer-0', placement, pricing: EXAMPLE_PRICING, expectedPrice: 10 }
    const calls: number[] = []
    const refuse = (next: Territory, prev: Territory) => (calls.push(tileCount(next) - tileCount(prev)), { ok: false as const, message: 'building' })
    expect(buyParcel({ ...args, buildings: refuse })).toMatchObject({ ok: false, code: 'building-conflict' })
    expect(calls).toEqual([1])
    expect(buyParcel({ ...args, buildings: () => ({ ok: true }) })).toMatchObject({ ok: true })
  })
  it('evaluate previews without changing anything', () => {
    const ctx = deepFreeze(marketWith([tile()]))
    const placement = firstPlacement(ctx, 'offer-0')
    const r = evaluateBuyParcel({ ...ctx, offerId: 'offer-0', placement, pricing: EXAMPLE_PRICING })
    expect(r).toMatchObject({ ok: true, price: 10, gold: 990 })
    expect(ctx.market.offers[0].status).toBe('available')
  })
})

describe('repositioning', () => {
  const bought = () => {
    const ctx = marketWith([tile()])
    const r = buyAt(ctx, 'offer-0')
    if (!r.ok) throw new Error()
    return { ...ctx, ...r }
  }
  it('moves a new parcel for free without changing size or prices', () => {
    const ctx = bought()
    const parcel = ctx.territory.parcels.at(-1)!
    const alts = enumeratePlacements(territoryWithoutParcel(ctx.territory, parcel.id), parcel.tiles, ctx.limits).filter(
      (p) => p.x !== parcel.x || p.y !== parcel.y || p.rot !== parcel.rot,
    )
    const alt = alts[0]
    if (!alt) throw new Error('expected alternate legal reposition')
    const r = repositionNewParcel({ ...ctx, parcelId: 'offer-0', placement: alt })
    if (!r.ok) throw new Error(r.message)
    expect(r.gold).toBe(ctx.gold)
    expect(r.market).toBe(ctx.market)
    expect(tileCount(r.territory)).toBe(tileCount(ctx.territory))
    expect(additionalTileCount(r.territory)).toBe(additionalTileCount(ctx.territory))
    expect(r.territory.parcels.at(-1)).toMatchObject({ x: alt.x, y: alt.y })
  })
  it('refuses committed parcels and unknown ids', () => {
    const ctx = bought()
    const committed = { ...ctx, territory: commitParcels(ctx.territory) }
    expect(repositionNewParcel({ ...committed, parcelId: 'offer-0', placement: { x: -1, y: 0, rot: 0 } })).toMatchObject({ code: 'committed-parcel' })
    expect(repositionNewParcel({ ...ctx, parcelId: 'start', placement: { x: 5, y: 5, rot: 0 } })).toMatchObject({ code: 'committed-parcel' })
    expect(repositionNewParcel({ ...ctx, parcelId: 'zzz', placement: { x: 0, y: 0, rot: 0 } })).toMatchObject({ code: 'unknown-parcel' })
  })
  it('rejects illegal territories and leaves state unchanged', () => {
    const ctx = deepFreeze(bought())
    const before = structuredClone(ctx)
    expect(repositionNewParcel({ ...ctx, parcelId: 'offer-0', placement: { x: 3, y: 3, rot: 0 } }).ok).toBe(false)
    expect(ctx).toEqual(before)
  })
  it('lets the building callback veto a move', () => {
    const ctx = bought()
    const r = repositionNewParcel({
      ...ctx,
      parcelId: 'offer-0',
      placement: { x: -1, y: 0, rot: 0 },
      buildings: (next) => (next.parcels.some((p) => p.id === 'offer-0' && p.x === 2) ? { ok: true } : { ok: false, message: 'tower on tile' }),
    })
    expect(r).toMatchObject({ ok: false, code: 'building-conflict' })
  })
})

describe('offer compatibility after territory changes', () => {
  it('re-evaluates remaining offers after each acquisition', () => {
    const limits = COMPACT_LIMITS(3, 2)
    const ctx = marketWith([tile(), tile(), tile()], compactStartingTerritory(), limits)
    const states = (c: MarketContext) => evaluateOffers(c.market, c.territory, limits, EXAMPLE_PRICING).map((e) => e.state)
    expect(states(ctx)).toEqual(['placeable', 'placeable', 'placeable'])
    const a = buyAt(ctx, 'offer-0')
    if (!a.ok) throw new Error()
    expect(states({ ...ctx, ...a })).toEqual(['purchased', 'placeable', 'placeable'])
    const b = buyAt({ ...ctx, ...a }, 'offer-1')
    if (!b.ok) throw new Error(b.message)
    expect(states({ ...ctx, ...b })).toEqual(['purchased', 'purchased', 'unplaceable'])
  })
  it('changes the placements of an offer when a new parcel is repositioned', () => {
    const limits = COMPACT_LIMITS(3, 2)
    const ctx = marketWith([tile(), tile()], compactStartingTerritory(), limits)
    const a = buyAt(ctx, 'offer-0')
    if (!a.ok) throw new Error()
    const spots = (c: MarketContext) => evaluateOffers(c.market, c.territory, limits, EXAMPLE_PRICING)[1].placements
    const parcel = a.territory.parcels.at(-1)!
    const boughtPlacement = { x: parcel.x, y: parcel.y, rot: parcel.rot }
    const swap = enumeratePlacements(territoryWithoutParcel(a.territory, parcel.id), parcel.tiles, limits).find(
      (p) => p.x !== boughtPlacement.x || p.y !== boughtPlacement.y,
    )
    if (!swap) throw new Error('expected alternate reposition for offer-0')
    const moved = repositionNewParcel({ ...ctx, ...a, parcelId: 'offer-0', placement: swap })
    if (!moved.ok) throw new Error()
    expect(spots({ ...ctx, ...a })).not.toEqual(spots({ ...ctx, ...moved }))
  })
})

describe('reroll primitive', () => {
  const base = () => ({ ...marketWith([tile()]), rng: rng(3), generate: fixtureGenerator })
  it('is disabled unless configured', () => {
    expect(rerollOffers({ ...base(), config: cfg(2) })).toMatchObject({ ok: false, code: 'reroll-disabled' })
  })
  it('charges the configured cost and replaces offers', () => {
    const r = rerollOffers({ ...base(), config: cfg(2, 20, { cost: 15 }) })
    if (!r.ok) throw new Error()
    expect(r.gold).toBe(985)
    expect(r.market.offers.map((o) => o.id)).toEqual(['offer-1', 'offer-2'])
  })
  it('rejects without gold and does not charge when nothing can be generated', () => {
    expect(rerollOffers({ ...base(), gold: 5, config: cfg(1, 5, { cost: 10 }) })).toMatchObject({ code: 'insufficient-gold' })
    const full = { ...base(), territory: compactStartingTerritory(), limits: COMPACT_LIMITS(2, 2), config: cfg(1, 5, { cost: 10 }) }
    expect(rerollOffers(full)).toMatchObject({ ok: false, code: 'no-legal-offers' })
  })
})

describe('headless example', () => {
  it('shows the price progression across purchases and a reward parcel', () => {
    const steps = runExample(rng(1))
    expect(runExample(rng(1))).toEqual(steps)
    const tiles = steps.map((s) => s.additionalTiles)
    expect([...tiles].sort((a, b) => a - b)).toEqual(tiles)
    expect(steps.find((s) => s.step === 'reward parcel (free)')).toBeDefined()
    expect(steps.at(-1)!.additionalTiles).toBeGreaterThan(steps[0].additionalTiles)
    expect(EXAMPLE_CONFIG.offerCount).toBe(3)
    expect(EXAMPLE_LIMITS.maxWidth).toBe(12)
  })
})
