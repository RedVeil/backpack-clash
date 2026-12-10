import { buyParcel, grantRewardParcel as grantParcel, priceForTerritory, repositionNewParcel, rerollOffers } from '../market'
import type { MarketRejection } from '../market/types'
import { parcelTiles } from '../territory'
import type { ParcelTile, Rotation } from '../territory'
import { clearTerrain } from '../terrain/clearing'
import { buildingCheck, buildingsStayLegal, marketRoot, parcelGenerator } from './land'
import { buyTile, type BuyTileCommand } from './tileLand'
import { territoryIndex } from './landCheck'
import type { Cell, RunState } from './types'

export type BuyParcelCommand = {
  type: 'buyParcel'
  offerId: string
  x: number
  y: number
  rot: Rotation
  /** The price the caller was shown. A different current price rejects the purchase. */
  expectedPrice: number
}

export type RepositionParcelCommand = {
  type: 'repositionParcel'
  parcelId: string
  x: number
  y: number
  rot: Rotation
}

export type ClearTerrainCommand = {
  type: 'clearTerrain'
  x: number
  y: number
}

export type RerollLandMarketCommand = { type: 'rerollLandMarket' }

export type LandCommand = BuyParcelCommand | RepositionParcelCommand | ClearTerrainCommand | RerollLandMarketCommand | BuyTileCommand

/** Codes only the land commands produce. The full set is in docs/architecture/COMMANDS.md. */
export type LandRejectionCode =
  | 'not-procedural'
  | 'not-full-map'
  | 'neutral-tile'
  | 'already-owned'
  | 'not-adjacent'
  | 'unknown-offer'
  | 'offer-unavailable'
  | 'stale-price'
  | 'invalid-price'
  | 'building-conflict'
  | 'parcel-overlap'
  | 'territory-disconnected'
  | 'insufficient-attachment'
  | 'territory-limit'
  | 'invalid-parcel'
  | 'unknown-parcel'
  | 'committed-parcel'
  | 'not-owned'
  | 'not-clearable'
  | 'reroll-disabled'
  | 'no-legal-offers'

type SharedCode = 'insufficient-gold' | 'invalid-coordinate' | 'invalid-rotation' | 'invalid-config'

export type LandCode = LandRejectionCode | SharedCode

export type LandQuote = { goldDelta: number | null; footprint: readonly Cell[] | null }

export type LandOutcome =
  | { ok: true; run: RunState; quote: LandQuote }
  | { ok: false; code: LandCode; message: string; quote: LandQuote }

export function isLandCommand(command: { type: string }): command is LandCommand {
  return command.type === 'buyTile' || command.type === 'buyParcel' || command.type === 'repositionParcel' || command.type === 'clearTerrain' || command.type === 'rerollLandMarket'
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function isRotation(value: unknown): value is Rotation {
  return value === 0 || value === 1 || value === 2 || value === 3
}

/** Shape of the parameters, before any state is read. */
export function landParameterIssue(command: LandCommand): { code: LandCode; message: string } | null {
  if (command.type === 'rerollLandMarket') return null
  if (command.type === 'buyParcel' && typeof command.offerId !== 'string') {
    return { code: 'unknown-offer', message: 'An offer id is required.' }
  }
  if (command.type === 'repositionParcel' && typeof command.parcelId !== 'string') {
    return { code: 'unknown-parcel', message: 'A parcel id is required.' }
  }
  if (!isInteger(command.x) || !isInteger(command.y)) return { code: 'invalid-coordinate', message: 'Coordinates must be integers.' }
  if ((command.type === 'buyParcel' || command.type === 'repositionParcel') && !isRotation(command.rot)) {
    return { code: 'invalid-rotation', message: 'Rotation must be 0, 1, 2, or 3.' }
  }
  if ((command.type === 'buyParcel' || command.type === 'buyTile') && (!isInteger(command.expectedPrice) || command.expectedPrice < 0)) {
    return { code: 'invalid-price', message: 'The expected price must be a non-negative integer.' }
  }
  return null
}

function mapRejection(rejection: MarketRejection): LandCode {
  switch (rejection.code) {
    case 'invalid-config':
    case 'invalid-pricing':
    case 'invalid-price':
    case 'invalid-gold':
    case 'invalid-limits':
      return 'invalid-config'
    case 'unknown-offer':
    case 'offer-unavailable':
    case 'stale-price':
    case 'insufficient-gold':
    case 'building-conflict':
    case 'reroll-disabled':
    case 'no-legal-offers':
    case 'invalid-coordinate':
    case 'invalid-rotation':
    case 'unknown-parcel':
    case 'committed-parcel':
      return rejection.code
    case 'overlap':
      return 'parcel-overlap'
    case 'insufficient-attachment':
      return 'insufficient-attachment'
    case 'disconnected':
    case 'enclosed-hole':
    case 'row-gap':
    case 'column-gap':
    case 'parcel-disconnected':
      return 'territory-disconnected'
    case 'max-width':
    case 'max-height':
    case 'tile-limit':
      return 'territory-limit'
    default:
      return 'invalid-parcel'
  }
}

/**
 * Evaluate and, when legal, apply one land command to a run in its build phase.
 * Phase and run-over checks belong to the caller. Nothing here draws random
 * numbers except a reroll, which derives its stream from the seed and the refresh
 * count, so a rejected command leaves every later draw unchanged. A rejection
 * carries no run: the caller keeps the one it passed in.
 */
export function runLandCommand(run: RunState, command: LandCommand): LandOutcome {
  const procedural = run.rules.territory.procedural
  if (!procedural) {
    return { ok: false, code: 'not-procedural', message: 'Land commands need procedural territory mode.', quote: { goldDelta: null, footprint: null } }
  }
  if (command.type === 'buyTile') return buyTile(run, command)
  if (procedural.fullMap && command.type !== 'clearTerrain') {
    return { ok: false, code: 'not-procedural', message: 'Parcel commands are unavailable on a complete map.', quote: { goldDelta: null, footprint: null } }
  }
  switch (command.type) {
    case 'buyParcel':
      return buy(run, command)
    case 'repositionParcel':
      return reposition(run, command)
    case 'clearTerrain':
      return clear(run, command)
    case 'rerollLandMarket':
      return reroll(run)
  }
}

function context(run: RunState) {
  return {
    market: run.market.state,
    territory: run.city.territory,
    gold: run.city.gold,
    limits: run.rules.territory.limits,
  }
}

function placedCells(tiles: Parameters<typeof parcelTiles>[0]['tiles'], x: number, y: number, rot: Rotation): Cell[] {
  return parcelTiles({ tiles, x, y, rot }).map((tile) => ({ x: tile.x, y: tile.y }))
}

function buy(run: RunState, command: BuyParcelCommand): LandOutcome {
  const pricing = run.rules.territory.procedural!.pricing
  const offer = run.market.state.offers.find((entry) => entry.id === command.offerId)
  const priced = offer ? priceForTerritory(offer.tiles, run.city.territory, pricing) : null
  const quote: LandQuote = {
    goldDelta: priced?.ok ? -priced.price : null,
    footprint: offer ? placedCells(offer.tiles, command.x, command.y, command.rot) : null,
  }
  const result = buyParcel({
    ...context(run),
    offerId: command.offerId,
    placement: { x: command.x, y: command.y, rot: command.rot },
    pricing,
    expectedPrice: command.expectedPrice,
    buildings: buildingCheck(run.city, run.rules),
  })
  if (!result.ok) return { ok: false, code: mapRejection(result), message: result.message, quote }
  return {
    ok: true,
    quote,
    run: {
      ...run,
      city: { ...run.city, gold: result.gold, territory: result.territory },
      market: { ...run.market, state: result.market },
    },
  }
}

function reposition(run: RunState, command: RepositionParcelCommand): LandOutcome {
  const parcel = run.city.territory.parcels.find((entry) => entry.id === command.parcelId)
  const quote: LandQuote = {
    goldDelta: 0,
    footprint: parcel ? placedCells(parcel.tiles, command.x, command.y, command.rot) : null,
  }
  const result = repositionNewParcel({
    ...context(run),
    parcelId: command.parcelId,
    placement: { x: command.x, y: command.y, rot: command.rot },
    buildings: buildingCheck(run.city, run.rules),
  })
  if (!result.ok) return { ok: false, code: mapRejection(result), message: result.message, quote }
  return { ok: true, quote, run: { ...run, city: { ...run.city, territory: result.territory } } }
}

function clear(run: RunState, command: ClearTerrainCommand): LandOutcome {
  const cleared = clearTerrain(run.city.territory, command.x, command.y, run.rules.territory.terrain, territoryIndex(run.city.territory))
  const footprint = [{ x: command.x, y: command.y }]
  if (!cleared.ok) {
    const code: LandCode =
      cleared.code === 'not-owned' ? 'not-owned' : cleared.code === 'not-clearable' ? 'not-clearable' : cleared.code === 'invalid-coordinate' ? 'invalid-coordinate' : 'invalid-config'
    return { ok: false, code, message: cleared.message, quote: { goldDelta: null, footprint } }
  }
  const quote: LandQuote = { goldDelta: -cleared.cost, footprint }
  if (run.city.gold < cleared.cost) {
    return { ok: false, code: 'insufficient-gold', message: `Clearing costs ${cleared.cost}; only ${run.city.gold} gold is available.`, quote }
  }
  const legal = buildingsStayLegal(run.city.buildings, cleared.territory, run.rules)
  if (!legal.ok) return { ok: false, code: 'building-conflict', message: legal.message, quote }
  return {
    ok: true,
    quote,
    run: { ...run, city: { ...run.city, gold: run.city.gold - cleared.cost, territory: cleared.territory } },
  }
}

function reroll(run: RunState): LandOutcome {
  const procedural = run.rules.territory.procedural!
  const cost = procedural.market.reroll?.cost ?? null
  const quote: LandQuote = { goldDelta: cost === null ? null : -cost, footprint: null }
  const result = rerollOffers({
    ...context(run),
    rng: marketRoot(run.seed),
    config: procedural.market,
    generate: parcelGenerator(run.rules),
  })
  if (!result.ok) return { ok: false, code: mapRejection(result), message: result.message, quote }
  return {
    ok: true,
    quote,
    run: { ...run, city: { ...run.city, gold: result.gold }, market: { ...run.market, state: result.market } },
  }
}

export type RewardParcel = {
  tiles: readonly ParcelTile[]
  x: number
  y: number
  rot: Rotation
}

export type RewardResult =
  | { ok: true; run: RunState; parcelId: string }
  | { ok: false; code: LandCode | 'wrong-phase' | 'run-complete'; message: string }

/**
 * Trusted lifecycle operation, not a player command: grants a free parcel, for a
 * future reward system. The parcel joins as `new` at the given place, counts toward
 * later prices and must leave every building legal. Allowed while the run is
 * building or settled. A rejection returns no run, so the caller keeps its own.
 */
export function grantRewardParcel(run: RunState, reward: RewardParcel): RewardResult {
  if (!run.rules.territory.procedural || run.rules.territory.procedural.fullMap) {
    return { ok: false, code: 'not-procedural', message: 'Land rewards need procedural territory mode.' }
  }
  if (run.over) return { ok: false, code: 'run-complete', message: 'The run is over.' }
  if (run.phase !== 'build' && run.phase !== 'settled') {
    return { ok: false, code: 'wrong-phase', message: `A land reward is not available during ${run.phase}.` }
  }
  const parcelId = `reward-${run.city.territory.parcels.length}`
  const granted = grantParcel({
    ...context(run),
    parcel: { id: parcelId, tiles: reward.tiles, x: reward.x, y: reward.y, rot: reward.rot, status: 'new' },
    buildings: buildingCheck(run.city, run.rules),
  })
  if (!granted.ok) return { ok: false, code: mapRejection(granted), message: granted.message }
  return { ok: true, parcelId, run: { ...run, city: { ...run.city, territory: granted.territory } } }
}
