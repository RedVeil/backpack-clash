import { balance } from '../balance'
import { cellsFor, boundsOf, lockAllBuildings } from './placement'
import { catalogueShop } from './shop'
import type { FightResult, RunState } from './types'

export function createRun(): RunState {
  const cells = cellsFor('keep', balance.keepOrigin.x, balance.keepOrigin.y, 0)
  const box = boundsOf(cells)
  return {
    city: {
      gold: balance.startGold,
      nextId: 2,
      buildings: [
        {
          id: 'keep-1',
          kind: 'keep',
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          rot: 0,
          facing: 0,
          cells,
          scarred: false,
          locked: true,
        },
      ],
    },
    wins: 0,
    losses: 0,
    round: 1,
    over: false,
    endReason: null,
    shop: catalogueShop(),
  }
}

/** Lock city buildings for a new build phase. */
export function beginBuildPhase(run: RunState): RunState {
  return {
    ...run,
    city: lockAllBuildings(run.city),
    shop: catalogueShop(),
  }
}

export function settleFight(run: RunState, fight: FightResult): RunState {
  const destroyed = new Set(fight.playerDestroyedIds)
  const buildings = run.city.buildings.map((building) => {
    if (!balance.buildings[building.kind].scars) return building
    if (destroyed.has(building.id)) return { ...building, scarred: true }
    if (building.scarred) return { ...building, scarred: false }
    return building
  })
  const wins = run.wins + (fight.outcome === 'win' ? 1 : 0)
  const losses = run.losses + (fight.outcome === 'loss' ? 1 : 0)
  let endReason: RunState['endReason'] = null
  if (losses >= balance.lossesToEnd) endReason = 'loss-cap'
  else if (wins >= balance.winsToEnd) endReason = 'win-cap'
  const city = {
    ...run.city,
    buildings,
    gold: fight.playerEndGold + balance.stipend + fight.loot,
  }
  return beginBuildPhase({
    city,
    wins,
    losses,
    round: run.round + 1,
    over: endReason !== null,
    endReason,
    shop: run.shop,
  })
}
