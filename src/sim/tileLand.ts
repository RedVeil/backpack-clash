import { isPurchaseFrontier, mapIndex, mapTileAt, replaceMapCode } from '../territory/fullMap'
import type { LandOutcome } from './landCommands'
import type { RunState } from './types'

export type BuyTileCommand = { type: 'buyTile'; x: number; y: number; expectedPrice: number }

export function landPrice(run: Pick<RunState, 'freeLandUnlocks'> & {
  city: Pick<RunState['city'], 'territory'>
  rules: RunState['rules']
}) {
  const acquired = run.city.territory.map!.acquired
  const { basePrice, priceIncreaseInterval, priceIncreaseAmount } = run.rules.territory.procedural!.fullMap!.pricing
  const freeUnlocks = run.freeLandUnlocks ?? 0
  return {
    acquired,
    freeUnlocks,
    price: freeUnlocks ? 0 : basePrice + Math.floor(acquired / priceIncreaseInterval) * priceIncreaseAmount,
    remaining: priceIncreaseInterval - acquired % priceIncreaseInterval,
  }
}

export function buyTile(run: RunState, command: BuyTileCommand): LandOutcome {
  const map = run.city.territory.map
  if (!map || !run.rules.territory.procedural?.fullMap) {
    return { ok: false, code: 'not-full-map', message: 'Tile purchases require a complete map.', quote: { footprint: null, goldDelta: null } }
  }
  const cell = { x: command.x, y: command.y }
  const tile = mapTileAt(map, cell)
  const { price, freeUnlocks } = landPrice(run)
  const quote = { footprint: [cell], goldDelta: -price || 0 }
  if (!tile) return { ok: false, code: 'invalid-coordinate', message: 'Choose a tile on the map.', quote }
  if (tile.state === 'neutral') return { ok: false, code: 'neutral-tile', message: 'Neutral territory cannot be purchased.', quote }
  if (tile.state === 'owned') return { ok: false, code: 'already-owned', message: 'You already own this tile.', quote }
  if (!isPurchaseFrontier(map, cell)) {
    return { ok: false, code: 'not-adjacent', message: 'Choose a locked tile that shares an edge with owned land.', quote }
  }
  if (price !== command.expectedPrice) {
    return { ok: false, code: 'stale-price', message: `The tile now costs ${price} gold. Try the purchase again.`, quote }
  }
  if (run.city.gold < price) return { ok: false, code: 'insufficient-gold', message: `This tile costs ${price} gold.`, quote }
  const ownership = replaceMapCode(map.ownership, mapIndex(map.width, map.height, cell)!, '2')
  const territory = { ...run.city.territory, map: Object.freeze({ ...map, ownership, acquired: map.acquired + 1 }) }
  return {
    ok: true, quote,
    run: {
      ...run,
      city: { ...run.city, gold: run.city.gold - price, territory },
      ...(freeUnlocks ? { freeLandUnlocks: freeUnlocks - 1 } : {}),
    },
  }
}

/** Trusted reward hook. The next eligible tile selections redeem the credits through buyTile. */
export function grantLandUnlocks(run: RunState): RunState {
  const count = run.rules.territory.procedural?.fullMap?.freeUnlocksPerReward ?? 0
  if (!count || !run.city.territory.map || run.over || (run.phase !== 'build' && run.phase !== 'settled')) return run
  const unowned = run.city.territory.map.ownership.length - run.city.territory.startingTileCount - run.city.territory.map.acquired
  return { ...run, freeLandUnlocks: Math.min(unowned, (run.freeLandUnlocks ?? 0) + count) }
}
