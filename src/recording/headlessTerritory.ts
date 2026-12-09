import { configFingerprint, loadConfig, proceduralDevelopmentConfig, smallStartDevelopmentConfig } from '../config'
import { evaluateOffers } from '../market'
import { createMemoryDatabase, openMemoryLibrary, parseLibraryJson, serializeLibraryFile } from '../persistence/index'
import { executeCommand, type GameplayCommand, type RejectionCode } from '../sim/commands'
import { constructionBlock } from '../sim/landCheck'
import { cellsFor } from '../sim/placement'
import type { BuildingKind } from '../balance'
import { createRun } from '../sim/run'
import type { Cell, RunState } from '../sim/types'
import { canonicalEqual, contentFingerprint, legacyGridOf, readAvailableTerritory, validateSnapshotTerritory } from '../snapshot/index'
import { enumeratePlacements, ownedTiles, tileCount, validateTerritory } from '../territory'
import type { OwnedTile, Territory } from '../territory'
import { BattleRecorder } from './recorder'
import type { Clock } from './clock'

export type TerritoryScenarioOptions = {
  seed: string
  runKey?: string
  /** `integration` is the 320 tile fixture and the default; `small-start` is the 48..64 tile constrained configuration. */
  profile?: 'integration' | 'small-start'
}

export type TerritoryScenarioStep = { step: string; detail: Record<string, unknown> }

export type TerritoryScenarioReport = {
  seed: string
  configFingerprint: string
  contentId: string
  startingTiles: number
  finalTiles: number
  steps: TerritoryScenarioStep[]
}

const SCENARIO_GOLD = 400
const WALL = 'wall'

/**
 * The integrated territory scenario: procedural run, starting territory,
 * headquarters, land market, purchase, repricing, repositioning, forest clearing,
 * terrain-aware construction, rejections, commitment, snapshot, export, import
 * and exact reconstruction. It uses the real modules end to end, headless, and
 * records no battle: a procedural run has no combat until E02.5.
 *
 * Every choice below is a deterministic scan over the generated land, so the same
 * seed gives the same report. A seed whose land has no forest tile with a clear
 * 2x2 neighbourhood, no water or no rock fails with a message naming the gap.
 */
export async function playTerritoryScenario(options: TerritoryScenarioOptions): Promise<TerritoryScenarioReport> {
  const steps: TerritoryScenarioStep[] = []
  const log = (step: string, detail: Record<string, unknown> = {}) => steps.push({ step, detail })

  const build = options.profile === 'small-start' ? smallStartDevelopmentConfig : proceduralDevelopmentConfig
  const doc = loadConfig(build({ startGold: SCENARIO_GOLD, offerCount: 4 }))
  let run = createRun({ config: doc.config, seed: options.seed, runKey: options.runKey ?? 'scenario' })

  // 1-3. Run, territory, headquarters.
  const start = run.city.territory
  expect(validateTerritory(start, run.rules.territory.limits).ok, 'starting territory is legal')
  const keep = run.city.buildings[0]!
  expect(keep.kind === 'keep' && !constructionBlock(start, 'keep', keep.cells, run.rules), 'headquarters stands on owned buildable land')
  log('create-run', { tiles: tileCount(start), parcels: start.parcels.length, keep: { x: keep.x, y: keep.y, rot: keep.rot } })

  // 4. Market.
  const procedural = run.rules.territory.procedural!
  const offers = evaluateOffers(run.market.state, start, run.rules.territory.limits, procedural.pricing)
  const chosen = offers.find((offer) => offer.state === 'placeable' && offer.price !== null)
  expect(chosen !== undefined, 'the market offers a placeable parcel')
  log('market', { offers: offers.map((offer) => [offer.offerId, offer.state, offer.price]) })

  // 5. Buy a parcel at its first legal placement, one that touches a 2x2 buildable block the
  // headquarters leaves free, so that step 8 has a building to protect.
  const purchase = pickPurchase(run)
  run = take(run, { type: 'buyParcel', offerId: purchase.offerId, ...purchase.placement, expectedPrice: purchase.price }, log, 'buy-parcel')
  expect(run.city.gold === SCENARIO_GOLD - purchase.price, 'the purchase charged the quoted price')
  expect(run.city.territory.parcels.at(-1)?.id === purchase.offerId, 'the parcel keeps its offer id and acquisition order')

  // 6. Remaining offers are repriced against the larger territory.
  const repriced = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
  const before = new Map(offers.map((offer) => [offer.offerId, offer.price]))
  const comparable = repriced.filter((offer) => offer.price !== null && before.get(offer.offerId) != null)
  expect(
    comparable.length > 0 && comparable.every((offer) => offer.price! >= before.get(offer.offerId)!),
    'remaining offers cost at least as much after an expansion',
  )
  log('reprice', { prices: repriced.map((offer) => [offer.offerId, offer.state, offer.price]) })

  // 7. Reposition the new parcel (free) to another legal spot that keeps the building site.
  const parcelId = purchase.offerId
  const moveTo = anotherPlacement(run, parcelId, purchase.placement)
  run = take(run, { type: 'repositionParcel', parcelId, ...moveTo }, log, 'reposition-parcel')
  const goldAfterMove = run.city.gold
  expect(goldAfterMove === SCENARIO_GOLD - purchase.price, 'repositioning is free')

  // 8. A building that straddles the new parcel makes moving it illegal. A committed parcel never moves.
  // The shipped wall is 2×2 and can straddle. The compact wall is 1×1, so that configuration uses a farm.
  const spanning = cellsFor(WALL, 0, 0, 0, run.rules).length > 1 ? WALL : 'farm'
  const site = findBuildingSite(run, spanning, (tile) => tile.parcelId === parcelId, true)
  expect(site !== null, 'the new parcel has a legal building site that also touches the old land')
  run = take(run, { type: 'placeBuilding', kind: spanning, x: site!.x, y: site!.y }, log, 'place-on-new-parcel')
  const awayTo = anotherPlacement(run, parcelId, moveTo, { ignoreBuildings: true })
  run = refuse(run, { type: 'repositionParcel', parcelId, ...awayTo }, 'building-conflict', log, 'reject-invalidating-reposition')
  run = refuse(run, { type: 'repositionParcel', parcelId: run.city.territory.parcels[0]!.id, x: 0, y: 0, rot: 0 }, 'committed-parcel', log, 'reject-committed-reposition')

  // 9-10. Clear a forest tile with gold, then build on it.
  const tiles = ownedTiles(run.city.territory)
  const forest = findForestSite(run, tiles)
  expect(forest !== null, 'the land has a forest tile with a buildable 2x2 neighbourhood')
  const goldBeforeClear = run.city.gold
  run = refuse(run, { type: 'placeBuilding', kind: WALL, x: forest!.site.x, y: forest!.site.y }, 'needs-clearing', log, 'reject-forest-before-clearing')
  run = take(run, { type: 'clearTerrain', x: forest!.tile.x, y: forest!.tile.y }, log, 'clear-forest')
  const clearing = run.rules.territory.terrain.forest.clearing
  expect(clearing.clearable && run.city.gold === goldBeforeClear - clearing.cost, 'clearing charged the configured cost')
  expect(ownedTiles(run.city.territory).find((tile) => tile.x === forest!.tile.x && tile.y === forest!.tile.y)?.terrain === 'grass', 'the tile is grass')
  run = refuse(run, { type: 'clearTerrain', x: forest!.tile.x, y: forest!.tile.y }, 'not-clearable', log, 'reject-second-clearing')
  run = take(run, { type: 'placeBuilding', kind: WALL, x: forest!.site.x, y: forest!.site.y }, log, 'build-on-cleared-tile')

  // 11. Water, rock and unowned land refuse construction.
  const fresh = ownedTiles(run.city.territory)
  const water = fresh.find((tile) => tile.terrain === 'water')
  const rock = fresh.find((tile) => tile.terrain === 'rock')
  const terrainCounts = fresh.reduce<Record<string, number>>((counts, tile) => {
    counts[tile.terrain] = (counts[tile.terrain] ?? 0) + 1
    return counts
  }, {})
  expect(water !== undefined && rock !== undefined, `the land has water and rock (seed ${options.seed}, ${JSON.stringify(terrainCounts)})`)
  run = refuse(run, { type: 'placeBuilding', kind: WALL, x: water!.x, y: water!.y }, 'terrain-blocked', log, 'reject-water')
  run = refuse(run, { type: 'placeBuilding', kind: WALL, x: rock!.x, y: rock!.y }, 'terrain-blocked', log, 'reject-rock')
  const outside = outsideCorner(run.city.territory)
  run = refuse(run, { type: 'placeBuilding', kind: WALL, x: outside.x, y: outside.y }, 'not-owned', log, 'reject-unowned')

  // 12. Invalid or unaffordable purchases.
  const quotes = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
  const quote = quotes.find((offer) => offer.state === 'placeable' && offer.price !== null)
  expect(quote !== undefined, 'an offer is still placeable after the purchase')
  const open = run.market.state.offers.find((offer) => offer.id === quote!.offerId)!
  const placement = quote!.placements[0]!
  const price = quote!.price!
  run = refuse(run, { type: 'buyParcel', offerId: open.id, ...placement, expectedPrice: price + 1 }, 'stale-price', log, 'reject-stale-price')
  run = refuse(run, { type: 'buyParcel', offerId: purchase.offerId, ...placement, expectedPrice: price }, 'offer-unavailable', log, 'reject-duplicate-purchase')
  run = refuse(run, { type: 'buyParcel', offerId: 'offer-missing', ...placement, expectedPrice: price }, 'unknown-offer', log, 'reject-unknown-offer')
  const landed = ownedTiles(run.city.territory)[0]!
  const corner = open.tiles[0]!
  run = refuse(run, { type: 'buyParcel', offerId: open.id, x: landed.x - corner.x, y: landed.y - corner.y, rot: 0, expectedPrice: price }, 'parcel-overlap', log, 'reject-overlapping-purchase')
  const broke: RunState = { ...run, city: { ...run.city, gold: price - 1 } }
  refuse(broke, { type: 'buyParcel', offerId: open.id, ...placement, expectedPrice: price }, 'insufficient-gold', log, 'reject-unaffordable-purchase')

  // 13. Commit the city. Every parcel locks, and no battle can start.
  run = take(run, { type: 'commitCity' }, log, 'commit-city')
  expect(run.city.territory.parcels.every((parcel) => parcel.status === 'committed'), 'all parcels are committed')
  run = refuse(run, { type: 'beginBattle', recordId: null }, 'unsupported-mode', log, 'reject-battle')
  const committedTerritory = run.city.territory

  // 14. Capture and persist a territory-aware snapshot. No battle is recorded.
  const database = createMemoryDatabase()
  const library = openMemoryLibrary(database)
  const copy = openMemoryLibrary(createMemoryDatabase())
  try {
    const recorder = new BattleRecorder(library, scenarioClock(), {
      appVersion: '0.0.1',
      rulesVersion: 'prototype-0.3',
      balanceConfig: run.rules.config,
    })
    const recorded = await recorder.recordCity({
      capture: null,
      player: { city: run.city, round: run.round, wins: run.wins, losses: run.losses, origin: { type: 'human' }, runId: run.runKey },
    })
    if (!recorded.ok) throw recorded.error
    const contentId = recorded.capture.occurrence.contentId
    expect(contentId === contentFingerprint(recorded.capture.content), 'the occurrence cites its content')
    log('persist', { contentId, schemaVersion: recorded.capture.content.schemaVersion })

    // 15-16. Export, import and rebuild the exact territory.
    const exported = await library.exportLibrary({ appVersion: '0.0.1', exportedAt: '2026-12-09T00:00:00Z' })
    expect(exported.battles.length === 0, 'the export holds no battle')
    const text = serializeLibraryFile(exported)
    await copy.importLibrary(parseLibraryJson(text), { storedAt: '2026-12-09T00:00:00Z' })
    const restored = await copy.getContent(contentId)
    expect(restored !== null, 'the imported library has the city')
    const stored = restored!
    if (stored.schemaVersion !== 2) throw new Error('A new snapshot must be schema 2.')
    expect(validateSnapshotTerritory(stored.territory).ok, 'the stored territory is legal')
    const read = readAvailableTerritory(stored, legacyGridOf(run.rules.config))
    expect(!read.approximate && read.source === 'stored', 'the territory is read exactly from the record')
    expectEqual(read.territory, committedTerritory, 'the rebuilt territory equals the original')
    const reexported = serializeLibraryFile(await copy.exportLibrary({ appVersion: '0.0.1', exportedAt: '2026-12-09T00:00:00Z' }))
    expect(reexported === text, 'export, import and export again gives the same file')
    log('round-trip', { tiles: tileCount(read.territory), parcels: read.territory.parcels.length })

    return {
      seed: run.seed,
      configFingerprint: configFingerprint(doc),
      contentId,
      startingTiles: tileCount(start),
      finalTiles: tileCount(read.territory),
      steps,
    }
  } finally {
    await library.close()
    await copy.close()
  }
}

function take(run: RunState, command: GameplayCommand, log: (step: string, detail?: Record<string, unknown>) => unknown, step: string): RunState {
  const result = executeCommand(run, command)
  if (!result.ok) throw new Error(`${step}: ${command.type} was rejected with ${result.code}: ${result.message}`)
  log(step, { type: command.type, gold: result.run.city.gold, goldDelta: result.preview.goldDelta })
  return result.run
}

/** Expect a rejection. The returned run is the same reference that was passed in. */
function refuse(
  run: RunState,
  command: GameplayCommand,
  code: RejectionCode,
  log: (step: string, detail?: Record<string, unknown>) => unknown,
  step: string,
): RunState {
  const result = executeCommand(run, command)
  if (result.ok) throw new Error(`${step}: ${command.type} was accepted but expected ${code}.`)
  if (result.code !== code) throw new Error(`${step}: ${command.type} was rejected with ${result.code}, expected ${code}.`)
  if (result.run !== run) throw new Error(`${step}: a rejection must return the original run.`)
  log(step, { type: command.type, code })
  return run
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Scenario check failed: ${message}.`)
}

function expectEqual(actual: unknown, expected: unknown, message: string): void {
  if (!canonicalEqual(actual, expected)) throw new Error(`Scenario check failed: ${message}.`)
}

function scenarioClock(): Clock {
  let next = 0
  return {
    newId: () => `scenario-${++next}`,
    now: () => '2026-12-09T00:00:00Z',
  }
}

type Anchor = { x: number; y: number; rot: 0 | 1 | 2 | 3 }

/** First offer and placement for which a 2x2 buildable block straddles the new parcel and the old land. */
function pickPurchase(run: RunState): { offerId: string; price: number; placement: Anchor } {
  const procedural = run.rules.territory.procedural!
  const evaluated = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, procedural.pricing)
  for (const offer of evaluated) {
    if (offer.state !== 'placeable' || offer.price === null) continue
    for (const placement of offer.placements) {
      const trial = executeCommand(run, { type: 'buyParcel', offerId: offer.offerId, ...placement, expectedPrice: offer.price })
      if (!trial.ok) continue
      const site = findBuildingSite(trial.run, spanningKind(trial.run), (tile) => tile.parcelId === offer.offerId, true)
      if (site) return { offerId: offer.offerId, price: offer.price, placement }
    }
  }
  throw new Error('Scenario check failed: no purchase gives a buildable 2x2 site that straddles the new parcel.')
}

/** A different legal placement of an already bought parcel that keeps the straddling site, when one exists. */
function anotherPlacement(run: RunState, parcelId: string, current: Anchor, options: { ignoreBuildings?: boolean } = {}): Anchor {
  const parcel = run.city.territory.parcels.find((entry) => entry.id === parcelId)!
  const without: Territory = { ...run.city.territory, parcels: run.city.territory.parcels.filter((entry) => entry.id !== parcelId) }
  const options2 = enumeratePlacements(without, parcel.tiles, run.rules.territory.limits).filter(
    (placement) => placement.x !== current.x || placement.y !== current.y || placement.rot !== current.rot,
  )
  for (const placement of options2) {
    const trial = executeCommand(run, { type: 'repositionParcel', parcelId, ...placement })
    if (options.ignoreBuildings) {
      if (!trial.ok && trial.code === 'building-conflict') return placement
      continue
    }
    if (trial.ok && findBuildingSite(trial.run, spanningKind(trial.run), (tile) => tile.parcelId === parcelId, true)) return placement
  }
  throw new Error('Scenario check failed: the parcel has no other legal placement for this step.')
}

function spanningKind(run: RunState): string {
  return cellsFor(WALL, 0, 0, 0, run.rules).length > 1 ? WALL : 'farm'
}

/** Local cells of `kind` at the origin. The search tries each of them as the tile that satisfies `want`. */
function localFootprint(run: RunState, kind: string): Cell[] {
  return cellsFor(kind as BuildingKind, 0, 0, 0, run.rules)
}

/**
 * Origin of a legal footprint of `kind` that covers a tile matching `want`.
 * `straddle` also requires a tile that does not match, so a 1×1 cannot qualify.
 */
function findBuildingSite(run: RunState, kind: string, want: (tile: OwnedTile) => boolean, straddle = false): Cell | null {
  const local = localFootprint(run, kind)
  const tiles = ownedTiles(run.city.territory)
  const byKey = new Map(tiles.map((tile) => [`${tile.x},${tile.y}`, tile]))
  const taken = new Set(run.city.buildings.flatMap((building) => building.cells.map((cell) => `${cell.x},${cell.y}`)))
  for (const tile of tiles) {
    for (const anchor of local) {
      const x = tile.x - anchor.x
      const y = tile.y - anchor.y
      const cells = local.map((cell) => ({ x: x + cell.x, y: y + cell.y }))
      if (cells.some((cell) => taken.has(`${cell.x},${cell.y}`))) continue
      if (constructionBlock(run.city.territory, kind, cells, run.rules)) continue
      const owners = cells.map((cell) => byKey.get(`${cell.x},${cell.y}`)!)
      if (owners.some((owner) => owner === undefined)) continue
      if (!owners.some(want)) continue
      if (straddle && owners.every(want)) continue
      return { x, y }
    }
  }
  return null
}

/** The first forest tile (row-major) whose wall footprint is buildable once that tile is grass. */
function findForestSite(run: RunState, tiles: readonly OwnedTile[]): { tile: OwnedTile; site: Cell } | null {
  const local = localFootprint(run, WALL)
  const byKey = new Map(tiles.map((tile) => [`${tile.x},${tile.y}`, tile]))
  const taken = new Set(run.city.buildings.flatMap((building) => building.cells.map((cell) => `${cell.x},${cell.y}`)))
  const buildable = new Set(run.rules.territory.buildableTerrains)
  for (const tile of tiles) {
    if (tile.terrain !== 'forest') continue
    for (const anchor of local) {
      const x = tile.x - anchor.x
      const y = tile.y - anchor.y
      const cells = local.map((cell) => ({ x: x + cell.x, y: y + cell.y }))
      const fine = cells.every((cell) => {
        const owned = byKey.get(`${cell.x},${cell.y}`)
        if (!owned || taken.has(`${cell.x},${cell.y}`)) return false
        return (cell.x === tile.x && cell.y === tile.y) || buildable.has(owned.terrain)
      })
      if (fine) return { tile, site: { x, y } }
    }
  }
  return null
}

function outsideCorner(territory: Territory): Cell {
  const tiles = ownedTiles(territory)
  const minX = Math.min(...tiles.map((tile) => tile.x))
  const minY = Math.min(...tiles.map((tile) => tile.y))
  return { x: minX - 3, y: minY - 3 }
}
