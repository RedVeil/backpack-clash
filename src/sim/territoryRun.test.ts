import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { loadConfig, proceduralDevelopmentConfig, upgradeToSchema2 } from '../config'
import type { GameConfig, ProceduralTerritoryConfig } from '../config'
import { evaluateOffers } from '../market'
import type { MarketOffer } from '../market/types'
import { canonicalEqual } from '../snapshot/index'
import { isLegacySquare, legacySquareTerritory, ownedTiles, tileCount, validateTerritory } from '../territory'
import type { ParcelTile, TerrainKind, Territory } from '../territory'
import { executeCommand, type CommandResult, type GameplayCommand, type RejectionCode } from './commands'
import { assertBattleSupported, battleModeSupported, UnsupportedBattleModeError } from './battleMode'
import { resolveSiege } from './fight'
import { buildingCheck, placeHeadquarters, refreshLandMarket, RunCreationError } from './land'
import { grantRewardParcel } from './landCommands'
import { constructionBlock } from './landCheck'
import { formatSeed } from './rng'
import { applyFightResult, createRun, settleFight } from './run'
import type { FightResult, RunState } from './types'
import { rivalForWins } from '../content/rivals'

const seedOf = (n: number) => formatSeed(n)

function procedural(options: Parameters<typeof proceduralDevelopmentConfig>[0] = {}): GameConfig {
  return proceduralDevelopmentConfig({ startGold: 400, ...options })
}

function proceduralRun(seed = seedOf(1), options: Parameters<typeof proceduralDevelopmentConfig>[0] = {}): RunState {
  return createRun({ config: procedural(options), seed })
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

function snapshotOf(run: RunState): unknown {
  return structuredClone({ city: run.city, market: run.market, phase: run.phase, round: run.round })
}

const LETTER: Record<string, TerrainKind> = { g: 'grass', f: 'forest', r: 'rock', w: 'water', e: 'fertile', m: 'mineral' }

/** A rectangle of grass with terrain overrides keyed "x,y". */
function landOf(width: number, height: number, overrides: Record<string, string> = {}, status: 'new' | 'committed' = 'committed'): Territory {
  const tiles: ParcelTile[] = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) tiles.push({ x, y, terrain: LETTER[overrides[`${x},${y}`] ?? 'g']! })
  }
  return { startingTileCount: tiles.length, parcels: [{ id: 'starting', tiles, x: 0, y: 0, rot: 0, status }] }
}

function offerOf(id: string, width: number, height: number, overrides: Record<string, string> = {}): MarketOffer {
  const tiles = landOf(width, height, overrides).parcels[0]!.tiles
  return { id, tiles, status: 'available' }
}

/** A run on hand-made land with hand-made offers. The headquarters stands where the policy puts it. */
function craft(
  territory: Territory,
  offers: readonly MarketOffer[] = [],
  options: Parameters<typeof proceduralDevelopmentConfig>[0] = {},
  edit?: (config: ProceduralTerritoryConfig) => void,
): RunState {
  const config = procedural(options)
  if (edit) edit(config.territory as ProceduralTerritoryConfig)
  const base = createRun({ config, seed: seedOf(7) })
  const keep = placeHeadquarters(territory, base.rules)
  if (!keep) throw new Error('crafted land has no headquarters site')
  return {
    ...base,
    city: { ...base.city, territory, buildings: [keep] },
    market: { refreshedRound: 1, state: { offers, nextOfferSerial: offers.length, refreshCount: 1 } },
  }
}

function fightResult(outcome: FightResult['outcome'], gold: number): FightResult {
  return {
    outcome,
    endReason: 'keeps',
    duration: 1,
    playerKeepDestroyedAt: outcome === 'loss' ? 1 : null,
    enemyKeepDestroyedAt: outcome === 'win' ? 1 : null,
    loot: 0,
    playerEndGold: gold,
    playerSpawned: 0,
    enemySpawned: 0,
    playerDestroyedIds: [],
    enemyDestroyedIds: [],
    frames: [],
  }
}

describe('legacy mode is the unchanged default', () => {
  it('runs on the square grid with every tile owned and no market', () => {
    const run = createRun({ seed: seedOf(3) })
    expect(run.rules.territory.mode).toBe('legacy')
    expect(isLegacySquare(run.city.territory, run.rules.config.grid)).toBe(true)
    expect(tileCount(run.city.territory)).toBe(run.rules.config.grid ** 2)
    expect(ownedTiles(run.city.territory).every((tile) => tile.terrain === 'grass')).toBe(true)
    expect(run.market.state.offers).toEqual([])
    expect(run.market.refreshedRound).toBeNull()
    const keep = run.city.buildings[0]!
    expect(keep.kind).toBe('keep')
    expect(keep.x).toBe(run.rules.keepOriginX)
    rejected(run, { type: 'rerollLandMarket' }, 'not-procedural')
    rejected(run, { type: 'clearTerrain', x: 0, y: 0 }, 'not-procedural')
    rejected(run, { type: 'repositionParcel', parcelId: 'legacy', x: 0, y: 0, rot: 0 }, 'not-procedural')
  })

  it('keeps the grid check, with no terrain or ownership rule', () => {
    const run = createRun({ seed: seedOf(3) })
    const grid = run.rules.config.grid
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: grid - 1, y: 0 }, 'out-of-bounds')
    must(executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: 0, y: 0 }))
  })

  it('migrates a schema 1 document into a runtime config that plays like the original', () => {
    const original = loadConfig(structuredClone(balance))
    const migrated = upgradeToSchema2(original)
    expect(migrated.schemaVersion).toBe(2)
    expect(migrated.config.territory).toEqual({ mode: 'legacy' })
    const plain = createRun({ seed: seedOf(5) })
    const upgraded = createRun({ config: migrated.config, seed: seedOf(5) })
    expect(canonicalEqual(upgraded.city, plain.city)).toBe(true)
    const a = resolveSiege(plain.city, rivalForWins(0), { duration: 3, rules: plain.rules })
    const b = resolveSiege(upgraded.city, rivalForWins(0), { duration: 3, rules: upgraded.rules })
    expect(canonicalEqual(a, b)).toBe(true)
  })

  it('takes the dimensions of a stored grid', () => {
    const config = { ...structuredClone(balance), grid: 20 }
    const run = createRun({ config })
    expect(isLegacySquare(run.city.territory, 20)).toBe(true)
    expect(tileCount(run.city.territory)).toBe(400)
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: 19, y: 0 }, 'out-of-bounds')
  })

  it('gives rival cities a legacy territory', () => {
    const grid = createRun().rules.config.grid
    expect(isLegacySquare(rivalForWins(0).territory, grid)).toBe(true)
  })
})

describe('procedural run creation', () => {
  it('produces a legal territory and headquarters for every seed tried', { timeout: 60_000 }, () => {
    for (let n = 1; n <= 40; n++) {
      const run = proceduralRun(seedOf(n))
      const { territory, buildings } = run.city
      expect(validateTerritory(territory, run.rules.territory.limits).ok, `seed ${n}`).toBe(true)
      expect(territory.startingTileCount).toBe(320)
      expect(tileCount(territory)).toBe(320)
      expect(territory.parcels).toHaveLength(1)
      expect(territory.parcels[0]!.id).toBe('starting')
      expect(buildings).toHaveLength(1)
      expect(constructionBlock(territory, 'keep', buildings[0]!.cells, run.rules), `seed ${n}`).toBeNull()
      expect(run.market.refreshedRound).toBe(1)
      expect(run.market.state.offers.length).toBeGreaterThan(0)
    }
  })

  it('is a pure function of config, seed and run key', () => {
    const a = proceduralRun(seedOf(11))
    const b = proceduralRun(seedOf(11))
    expect(canonicalEqual(a.city, b.city)).toBe(true)
    expect(canonicalEqual(a.market, b.market)).toBe(true)
    const other = proceduralRun(seedOf(12))
    expect(canonicalEqual(other.city.territory, a.city.territory)).toBe(false)
  })

  it('draws the starting land from its own stream, apart from market and run key', () => {
    const few = proceduralRun(seedOf(21), { offerCount: 1 })
    const many = createRun({ config: procedural({ offerCount: 5 }), seed: seedOf(21), runKey: 'another-run' })
    expect(canonicalEqual(few.city.territory, many.city.territory)).toBe(true)
    expect(canonicalEqual(few.city.buildings, many.city.buildings)).toBe(true)
    expect(canonicalEqual(few.market.state.offers[0]!.tiles, many.market.state.offers[0]!.tiles)).toBe(true)
  })

  it('lets two runs with different configs live side by side', () => {
    const cheap = proceduralRun(seedOf(4), { offerCount: 2 })
    const dear = proceduralRun(seedOf(4), { offerCount: 5 })
    const legacy = createRun({ seed: seedOf(4) })
    expect(cheap.rules).not.toBe(dear.rules)
    expect(cheap.market.state.offers.length).toBeLessThanOrEqual(2)
    expect(dear.market.state.offers.length).toBeGreaterThan(2)
    expect(legacy.rules.territory.mode).toBe('legacy')
    const bought = must(executeCommand(cheap, { type: 'clearTerrain', ...firstForest(cheap) }))
    expect(bought.rules).toBe(cheap.rules)
    expect(dear.city.gold).toBe(400)
  })

  it('freezes territory rules once prepared', () => {
    const run = proceduralRun()
    expect(Object.isFrozen(run.rules.territory)).toBe(true)
    expect(Object.isFrozen(run.rules.territory.terrain)).toBe(true)
    expect(Object.isFrozen(run.rules.territory.procedural)).toBe(true)
    const config = procedural()
    const copy = createRun({ config, seed: seedOf(2) })
    ;(config.territory as { mode: string }).mode = 'legacy'
    expect(copy.rules.territory.mode).toBe('procedural')
  })

  it('fails run creation with a structured error when no acceptable land is found', () => {
    const config = procedural() as { territory: { starting: { acceptance: { minLargestBuildableRectArea: number } } } }
    config.territory.starting.acceptance.minLargestBuildableRectArea = 300
    expect(() => createRun({ config: config as unknown as GameConfig })).toThrow(RunCreationError)
    try {
      createRun({ config: config as unknown as GameConfig })
    } catch (error) {
      expect((error as RunCreationError).code).toBe('starting-territory')
    }
    const result = executeCommand(createRun(), { type: 'startRun', config: config as unknown as GameConfig })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('run-creation-failed')
  })

  it('reports a headquarters failure instead of returning an unplayable run', () => {
    const run = proceduralRun()
    const forestOnly = landOf(12, 12, Object.fromEntries(Array.from({ length: 144 }, (_, i) => [`${i % 12},${Math.floor(i / 12)}`, 'f'])))
    expect(placeHeadquarters(forestOnly, run.rules)).toBeNull()
  })

  it('places the headquarters on the buildable block, nearest the centre', () => {
    const run = proceduralRun()
    const overrides: Record<string, string> = {}
    for (let y = 0; y < 8; y++) for (let x = 0; x < 2; x++) overrides[`${x},${y}`] = 'f'
    const keep = placeHeadquarters(landOf(10, 8, overrides), run.rules)!
    expect([keep.x, keep.y, keep.rot]).toEqual([2, 0, 0])
    expect(placeHeadquarters(landOf(16, 12), run.rules)).toEqual(placeHeadquarters(landOf(16, 12), run.rules))
    const centred = placeHeadquarters(landOf(16, 12), run.rules)!
    expect([centred.x, centred.y]).toEqual([4, 2])
  })
})

function firstForest(run: RunState): { x: number; y: number } {
  const forest = ownedTiles(run.city.territory).find((tile) => tile.terrain === 'forest')
  if (!forest) throw new Error('no forest')
  return { x: forest.x, y: forest.y }
}

describe('land market', () => {
  it('refreshes deterministically from the seed and the refresh counter', () => {
    const a = proceduralRun(seedOf(31))
    const b = proceduralRun(seedOf(31))
    const ra = refreshLandMarket(a)
    const rb = refreshLandMarket(b)
    expect(canonicalEqual(ra.state, rb.state)).toBe(true)
    expect(ra.state.refreshCount).toBe(2)
    expect(canonicalEqual(ra.state.offers, a.market.state.offers)).toBe(false)
    expect(ra.state.offers.every((offer) => !a.market.state.offers.some((old) => old.id === offer.id))).toBe(true)
  })

  it('opens a fresh market each build phase and keeps it in the same round', () => {
    const run = proceduralRun(seedOf(32))
    const bought = buyFirst(run)
    expect(bought.market.state.offers.some((offer) => offer.status === 'purchased')).toBe(true)
    const next = settleFight(bought, fightResult('win', bought.city.gold))
    expect(next.round).toBe(2)
    expect(next.market.refreshedRound).toBe(2)
    expect(next.market.state.refreshCount).toBe(bought.market.state.refreshCount + 1)
    expect(next.market.state.offers.every((offer) => offer.status === 'available')).toBe(true)
    const again = settleFight(bought, fightResult('win', bought.city.gold))
    expect(canonicalEqual(again.market, next.market)).toBe(true)
    const reopened = must(executeCommand(next, { type: 'beginBuildPhase' }))
    expect(reopened.market).toBe(next.market)
  })

  it('keeps the offers under the manual policy', () => {
    const run = proceduralRun(seedOf(32), { refresh: 'manual' })
    const bought = buyFirst(run)
    const next = settleFight(bought, fightResult('win', bought.city.gold))
    expect(next.market.state).toBe(bought.market.state)
  })

  it('does not offer rerolls unless configured', () => {
    const run = proceduralRun(seedOf(33))
    rejected(run, { type: 'rerollLandMarket' }, 'reroll-disabled')
  })

  it('rerolls for the configured cost and replaces the offers', () => {
    const run = proceduralRun(seedOf(33), { rerollCost: 15 })
    const rerolled = must(executeCommand(run, { type: 'rerollLandMarket' }))
    expect(rerolled.city.gold).toBe(385)
    expect(rerolled.market.state.refreshCount).toBe(run.market.state.refreshCount + 1)
    expect(rerolled.market.state.offers.every((offer) => !run.market.state.offers.some((old) => old.id === offer.id))).toBe(true)
    const poor: RunState = { ...run, city: { ...run.city, gold: 14 } }
    rejected(poor, { type: 'rerollLandMarket' }, 'insufficient-gold')
  })

  it('consumes no randomness when a command is rejected', () => {
    const run = proceduralRun(seedOf(34), { rerollCost: 5 })
    const tile = firstForest(run)
    const poor: RunState = { ...run, city: { ...run.city, gold: 2 } }
    rejected(poor, { type: 'clearTerrain', ...tile }, 'insufficient-gold')
    rejected(run, { type: 'buyParcel', offerId: 'offer-nope', x: 0, y: 0, rot: 0, expectedPrice: 1 }, 'unknown-offer')
    rejected(poor, { type: 'rerollLandMarket' }, 'insufficient-gold')
    const afterRejections = must(executeCommand(run, { type: 'rerollLandMarket' }))
    const direct = must(executeCommand(run, { type: 'rerollLandMarket' }))
    expect(canonicalEqual(afterRejections.market, direct.market)).toBe(true)
    expect(canonicalEqual(refreshLandMarket(poor).state, refreshLandMarket(run).state)).toBe(true)
  })
})

function buyFirst(run: RunState): RunState {
  const procedural = run.rules.territory.procedural!
  const quotes = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
  const quote = quotes.find((entry) => entry.state === 'placeable' && entry.price !== null)!
  const spot = quote.placements[0]!
  return must(executeCommand(run, { type: 'buyParcel', offerId: quote.offerId, ...spot, expectedPrice: quote.price! }))
}

describe('buying, repositioning and committing parcels', () => {
  const run = proceduralRun(seedOf(32), { startGold: 400 })
  const procedural = run.rules.territory.procedural!
  const quote = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing).find(
    (entry) => entry.state === 'placeable' && entry.price !== null,
  )!
  const spot = quote.placements[0]!
  const buy = (expectedPrice: number): GameplayCommand => ({ type: 'buyParcel', offerId: quote.offerId, ...spot, expectedPrice })

  it('charges the quoted price, keeps identity and order, and marks the offer purchased', () => {
    const bought = must(executeCommand(run, buy(quote.price!)))
    expect(bought.city.gold).toBe(run.city.gold - quote.price!)
    const parcels = bought.city.territory.parcels
    expect(parcels.map((parcel) => parcel.id)).toEqual(['starting', quote.offerId])
    expect(parcels[1]!.status).toBe('new')
    expect(bought.city.territory.startingTileCount).toBe(320)
    expect(bought.market.state.offers.find((offer) => offer.id === quote.offerId)!.status).toBe('purchased')
    expect(run.city.territory.parcels).toHaveLength(1)
  })

  it('matches the preview to the execution', () => {
    const result = executeCommand(run, buy(quote.price!))
    expect(result.ok && result.preview.goldDelta).toBe(-quote.price!)
    const preview = evaluateCommandPreview(run, buy(quote.price!))
    expect(preview).toBe(-quote.price!)
  })

  it('raises the price of what is left after an expansion', () => {
    const bought = must(executeCommand(run, buy(quote.price!)))
    const after = evaluateOffers(bought.market.state, bought.city.territory, bought.rules.territory.limits, procedural.pricing)
    const before = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
    for (const entry of after) {
      const old = before.find((candidate) => candidate.offerId === entry.offerId)!
      if (entry.price !== null && old.price !== null) expect(entry.price).toBeGreaterThanOrEqual(old.price)
    }
  })

  it('rejects a stale price, a repeat purchase and a purchase it cannot afford, leaving the run alone', () => {
    rejected(run, buy(quote.price! + 1), 'stale-price')
    rejected(run, buy(quote.price! - 1), 'stale-price')
    const poor: RunState = { ...run, city: { ...run.city, gold: quote.price! - 1 } }
    rejected(poor, buy(quote.price!), 'insufficient-gold')
    const bought = must(executeCommand(run, buy(quote.price!)))
    rejected(bought, buy(quote.price!), 'offer-unavailable')
    rejected(run, { type: 'buyParcel', offerId: 'offer-9999', ...spot, expectedPrice: 1 }, 'unknown-offer')
    rejected(run, { ...(buy(quote.price!) as object), x: 1.5 } as unknown as GameplayCommand, 'invalid-coordinate')
    rejected(run, { ...(buy(quote.price!) as object), rot: 7 } as unknown as GameplayCommand, 'invalid-rotation')
  })

  it('rejects a placement that overlaps or floats free of the territory', () => {
    const first = ownedTiles(run.city.territory)[0]!
    const corner = run.market.state.offers.find((offer) => offer.id === quote.offerId)!.tiles[0]!
    rejected(run, { type: 'buyParcel', offerId: quote.offerId, x: first.x - corner.x, y: first.y - corner.y, rot: 0, expectedPrice: quote.price! }, 'parcel-overlap')
    const island = craft(landOf(10, 10), [offerOf('offer-island', 3, 3)])
    const price = quoteFor(island, 'offer-island')
    rejected(island, { type: 'buyParcel', offerId: 'offer-island', x: 12, y: 0, rot: 0, expectedPrice: price }, 'insufficient-attachment')
    rejected(island, { type: 'buyParcel', offerId: 'offer-island', x: 400, y: 400, rot: 0, expectedPrice: price }, 'insufficient-attachment')
  })

  it('repositions a new parcel for free and refuses to move a committed one', () => {
    const bought = must(executeCommand(run, buy(quote.price!)))
    const elsewhere = evaluateOffers(
      run.market.state,
      run.city.territory,
      bought.rules.territory.limits,
      procedural.pricing,
    ).find((entry) => entry.offerId === quote.offerId)
    const other = elsewhere!.placements.find((placement) => placement.x !== spot.x || placement.y !== spot.y || placement.rot !== spot.rot)!
    const moved = must(executeCommand(bought, { type: 'repositionParcel', parcelId: quote.offerId, ...other }))
    expect(moved.city.gold).toBe(bought.city.gold)
    expect(moved.city.territory.parcels.map((parcel) => parcel.id)).toEqual(['starting', quote.offerId])
    rejected(bought, { type: 'repositionParcel', parcelId: 'starting', x: 0, y: 0, rot: 0 }, 'committed-parcel')
    rejected(bought, { type: 'repositionParcel', parcelId: 'ghost', x: 0, y: 0, rot: 0 }, 'unknown-parcel')
  })

  it('commits every parcel with the city and then refuses land commands', () => {
    const bought = must(executeCommand(run, buy(quote.price!)))
    const committed = must(executeCommand(bought, { type: 'commitCity' }))
    expect(committed.city.territory.parcels.every((parcel) => parcel.status === 'committed')).toBe(true)
    expect(committed.city.territory.startingTileCount).toBe(320)
    rejected(committed, { type: 'repositionParcel', parcelId: quote.offerId, x: 0, y: 0, rot: 0 }, 'wrong-phase')
    rejected(committed, { type: 'rerollLandMarket' }, 'wrong-phase')
    expect(bought.city.territory.parcels[1]!.status).toBe('new')
  })

  it('never mutates its input, even when it is frozen', () => {
    const frozen = structuredClone(run) as RunState
    deepFreeze(frozen.city)
    deepFreeze(frozen.market)
    const before = snapshotOf(frozen)
    const bought = must(executeCommand(frozen, buy(quote.price!)))
    must(executeCommand(bought, { type: 'commitCity' }))
    expect(snapshotOf(frozen)).toEqual(before)
  })
})

function evaluateCommandPreview(run: RunState, command: GameplayCommand): number | null {
  const result = executeCommand(run, command)
  return result.ok ? result.preview.goldDelta : null
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

describe('reward parcels', () => {
  it('grants a parcel for free and prices later offers against the larger territory', () => {
    const run = proceduralRun(seedOf(32))
    const reward = { tiles: landOf(3, 3).parcels[0]!.tiles, x: 0, y: 0, rot: 0 as const }
    const spot = evaluateOffers(
      { offers: [{ id: 'reward', tiles: reward.tiles, status: 'available' }], nextOfferSerial: 0, refreshCount: 0 },
      run.city.territory,
      run.rules.territory.limits,
      run.rules.territory.procedural!.pricing,
    )[0]!.placements[0]!
    const granted = grantRewardParcel(run, { ...reward, ...spot })
    expect(granted.ok).toBe(true)
    if (!granted.ok) return
    expect(granted.parcelId).toBe('reward-1')
    expect(granted.run.city.gold).toBe(run.city.gold)
    expect(granted.run.city.territory.parcels.at(-1)).toMatchObject({ id: 'reward-1', status: 'new' })
    expect(tileCount(granted.run.city.territory)).toBe(329)
    expect(run.city.territory.parcels).toHaveLength(1)
    const pricing = run.rules.territory.procedural!.pricing
    const priceBefore = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, pricing)
    const priceAfter = evaluateOffers(granted.run.market.state, granted.run.city.territory, run.rules.territory.limits, pricing)
    const comparable = priceAfter.filter((entry) => entry.price !== null && priceBefore.find((old) => old.offerId === entry.offerId)?.price != null)
    for (const entry of comparable) expect(entry.price!).toBeGreaterThanOrEqual(priceBefore.find((old) => old.offerId === entry.offerId)!.price!)
  })

  it('refuses outside procedural mode, after the run, or in the wrong phase, and on a bad placement', () => {
    const reward = { tiles: landOf(2, 2).parcels[0]!.tiles, x: 0, y: 0, rot: 0 as const }
    expect(grantRewardParcel(createRun(), reward)).toMatchObject({ ok: false, code: 'not-procedural' })
    const run = proceduralRun(seedOf(32))
    expect(grantRewardParcel({ ...run, over: true }, reward)).toMatchObject({ ok: false, code: 'run-complete' })
    expect(grantRewardParcel({ ...run, phase: 'battle' }, reward)).toMatchObject({ ok: false, code: 'wrong-phase' })
    expect(grantRewardParcel(run, reward)).toMatchObject({ ok: false, code: 'parcel-overlap' })
    expect(grantRewardParcel(craft(landOf(10, 10)), { ...reward, x: 12, y: 0 })).toMatchObject({ ok: false, code: 'insufficient-attachment' })
    expect(grantRewardParcel(run, { ...reward, x: 500, y: 500 })).toMatchObject({ ok: false, code: 'insufficient-attachment' })
  })
})

describe('terrain-aware construction', () => {
  const land = landOf(24, 14, { '1,1': 'w', '1,4': 'r', '5,1': 'f', '6,1': 'f', '5,2': 'f', '6,2': 'f' })
  const run = craft(land)

  it('refuses water, rock and unowned ground and asks forest to be cleared first', () => {
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: 0, y: 0 }, 'terrain-blocked')
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: 0, y: 3 }, 'terrain-blocked')
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: 5, y: 1 }, 'needs-clearing')
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: -2, y: 0 }, 'not-owned')
    rejected(run, { type: 'placeBuilding', kind: 'wall', x: 23, y: 13 }, 'not-owned')
    const ok = must(executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: 3, y: 12 }))
    expect(ok.city.buildings).toHaveLength(2)
  })

  it('applies the same rules to moves and upgrades', () => {
    const placed = must(executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: 3, y: 12 }))
    const wall = placed.city.buildings.find((building) => building.kind === 'wall')!
    rejected(placed, { type: 'moveBuilding', buildingId: wall.id, x: 0, y: 0, rot: 0 }, 'terrain-blocked')
    rejected(placed, { type: 'moveBuilding', buildingId: wall.id, x: 5, y: 1, rot: 0 }, 'needs-clearing')
    rejected(placed, { type: 'moveBuilding', buildingId: wall.id, x: 22, y: 13, rot: 0 }, 'not-owned')
  })

  it('reads building eligibility from configuration', () => {
    const picky = craft(landOf(24, 14, { '0,0': 'e', '1,0': 'e', '2,0': 'e', '3,0': 'e', '0,1': 'e', '1,1': 'e', '2,1': 'e', '3,1': 'e', '0,2': 'e', '1,2': 'e', '2,2': 'e', '3,2': 'e', '0,3': 'e', '1,3': 'e', '2,3': 'e', '3,3': 'e' }), [], {}, (config) => {
      ;(config as { constructionRules?: unknown }).constructionRules = { farm: { allowedTerrain: ['fertile'] } }
    })
    rejected(picky, { type: 'placeBuilding', kind: 'farm', x: 4, y: 4 }, 'terrain-not-allowed')
    must(executeCommand(picky, { type: 'placeBuilding', kind: 'farm', x: 0, y: 0 }))
  })

  it('checks the output tile of a military building', () => {
    const closed = craft(landOf(24, 14, { '4,3': 'w' }))
    rejected(closed, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, facing: 0 }, 'output-impassable')
    rejected(closed, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, facing: 3 }, 'output-out-of-bounds')
    const open = must(executeCommand(closed, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, facing: 1 }))
    const barracks = open.city.buildings.find((building) => building.kind === 'barracks')!
    rejected(open, { type: 'setOutputDirection', buildingId: barracks.id, facing: 0 }, 'output-impassable')
    rejected(open, { type: 'setOutputDirection', buildingId: barracks.id, facing: 3 }, 'output-out-of-bounds')
    const forestOutput = craft(landOf(24, 14, { '4,3': 'f' }))
    must(executeCommand(forestOutput, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, facing: 0 }))
  })
})

describe('forest clearing', () => {
  const land = landOf(24, 14, { '5,1': 'f', '6,1': 'f', '5,2': 'f', '6,2': 'f' })
  const run = craft(land)

  it('charges the configured cost, turns the tile to grass and allows building', () => {
    const cleared = must(executeCommand(run, { type: 'clearTerrain', x: 5, y: 1 }))
    expect(cleared.city.gold).toBe(run.city.gold - 10)
    const grass = ownedTiles(cleared.city.territory).filter((tile) => tile.terrain === 'grass')
    expect(grass.some((tile) => tile.x === 5 && tile.y === 1)).toBe(true)
    expect(ownedTiles(run.city.territory).find((tile) => tile.x === 5 && tile.y === 1)!.terrain).toBe('forest')
    expect(cleared.city.territory.parcels[0]!.status).toBe('committed')
    expect(cleared.city.nextId).toBe(run.city.nextId)
    rejected(cleared, { type: 'placeBuilding', kind: 'wall', x: 5, y: 1 }, 'needs-clearing')
    let all = cleared
    for (const [x, y] of [[6, 1], [5, 2], [6, 2]] as const) all = must(executeCommand(all, { type: 'clearTerrain', x, y }))
    must(executeCommand(all, { type: 'placeBuilding', kind: 'wall', x: 5, y: 1 }))
  })

  it('refuses a repeat, an unaffordable, a non-forest and an unowned clearing without a change', () => {
    const cleared = must(executeCommand(run, { type: 'clearTerrain', x: 5, y: 1 }))
    rejected(cleared, { type: 'clearTerrain', x: 5, y: 1 }, 'not-clearable')
    rejected(run, { type: 'clearTerrain', x: 0, y: 0 }, 'not-clearable')
    rejected(run, { type: 'clearTerrain', x: 99, y: 99 }, 'not-owned')
    rejected({ ...run, city: { ...run.city, gold: 9 } }, { type: 'clearTerrain', x: 5, y: 1 }, 'insufficient-gold')
    rejected(run, { type: 'clearTerrain', x: 1.5, y: 0 }, 'invalid-coordinate')
  })

  it('refuses to clear a tile that a building needs as forest', () => {
    const woodland = craft(land, [], {}, (config) => {
      ;(config as { constructionRules?: unknown }).constructionRules = { wall: { allowedTerrain: ['forest'] } }
    })
    const placed = must(executeCommand(woodland, { type: 'placeBuilding', kind: 'wall', x: 5, y: 1 }))
    rejected(placed, { type: 'clearTerrain', x: 5, y: 1 }, 'building-conflict')
  })
})

describe('repositioning keeps buildings legal', () => {
  const base = landOf(20, 14)
  const strip = offerOf('offer-strip', 2, 6)

  function withStrip(): RunState {
    const run = craft(base, [strip])
    return must(executeCommand(run, { type: 'buyParcel', offerId: 'offer-strip', x: 20, y: 0, rot: 0, expectedPrice: quoteFor(run, 'offer-strip') }))
  }

  it('moves a parcel nothing stands on', () => {
    const bought = withStrip()
    expect(bought.city.gold).toBeLessThan(400)
    const moved = must(executeCommand(bought, { type: 'repositionParcel', parcelId: 'offer-strip', x: 20, y: 6, rot: 0 }))
    expect(moved.city.territory.parcels[1]!.y).toBe(6)
    expect(moved.city.gold).toBe(bought.city.gold)
  })

  it('refuses a move that strands a building or its output tile', () => {
    const bought = withStrip()
    const barracks = must(executeCommand(bought, { type: 'placeBuilding', kind: 'barracks', x: 16, y: 0, facing: 0 }))
    rejected(barracks, { type: 'repositionParcel', parcelId: 'offer-strip', x: 20, y: 6, rot: 0 }, 'building-conflict')
    const wall = must(executeCommand(bought, { type: 'placeBuilding', kind: 'wall', x: 20, y: 0 }))
    rejected(wall, { type: 'repositionParcel', parcelId: 'offer-strip', x: 20, y: 2, rot: 0 }, 'building-conflict')
    expect(buildingCheck(wall.city, wall.rules)(wall.city.territory, wall.city.territory)).toEqual({ ok: true })
  })
})

function quoteFor(run: RunState, offerId: string): number {
  const pricing = run.rules.territory.procedural!.pricing
  const quote = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, pricing).find((entry) => entry.offerId === offerId)!
  return quote.price!
}

describe('the combat guard', () => {
  it('stops procedural runs at every simulation entry point', () => {
    const run = proceduralRun(seedOf(32))
    const rival = rivalForWins(0)
    expect(battleModeSupported(run.rules, run.city)).toBe(false)
    expect(() => assertBattleSupported(run.rules, run.city)).toThrow(UnsupportedBattleModeError)
    expect(() => resolveSiege(run.city, rival, { duration: 1, rules: run.rules })).toThrow(UnsupportedBattleModeError)
    rejected(must(executeCommand(run, { type: 'commitCity' })), { type: 'beginBattle', recordId: null }, 'unsupported-mode')
  })

  it('stops a legacy ruleset that is given a city on non-square land', () => {
    const legacy = createRun()
    const odd: RunState['city'] = { ...legacy.city, territory: landOf(10, 10) }
    expect(battleModeSupported(legacy.rules, odd)).toBe(false)
    expect(battleModeSupported(legacy.rules, legacy.city)).toBe(true)
    expect(isLegacySquare(legacySquareTerritory(30), 30)).toBe(true)
  })

  it('refuses to settle a procedural battle result', () => {
    const run = proceduralRun(seedOf(32))
    rejected(run, { type: 'applyBattleResult', fight: fightResult('win', 10), battleId: 'x' }, 'unsupported-mode')
    expect(applyFightResult(run, fightResult('win', run.city.gold)).phase).toBeDefined()
  })
})
