import { ConfigValidationError } from '../config/errors'
import type { GameConfig } from '../config/types'
import { validateConfig } from '../config/validate'
import { cellsFor, boundsOf, lockAllBuildings } from './placement'
import { requireBuilding } from './catalog'
import { catalogueShop } from './shop'
import { DEFAULT_RUN_SEED, formatSeed, parseSeedState } from './rng'
import { prepareRules, shippedRules, type SimRules } from './rules'
import type { FightResult, RunState } from './types'

export type CreateRunOptions = {
  /** Validated by this function. Omitted means the live shipped table, read now. */
  config?: GameConfig
  /** Canonical `mulberry32-1:<uint32>` seed. Omitted means `DEFAULT_RUN_SEED`. */
  seed?: string
}

export function createRun(options?: CreateRunOptions): RunState {
  const rules = rulesFor(options?.config)
  const seed = formatSeed(parseSeedState(options?.seed ?? DEFAULT_RUN_SEED))
  const cells = cellsFor('keep', rules.keepOriginX, rules.keepOriginY, 0, rules)
  const box = boundsOf(cells)
  return {
    city: {
      gold: rules.startGold,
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
    shop: catalogueShop(rules),
    rules,
    seed,
  }
}

/** Lock city buildings for a new build phase. Rules and seed stay on the run. */
export function beginBuildPhase(run: RunState): RunState {
  return {
    ...run,
    city: lockAllBuildings(run.city),
    shop: catalogueShop(run.rules),
  }
}

export function settleFight(run: RunState, fight: FightResult): RunState {
  const rules = run.rules
  const destroyed = new Set(fight.playerDestroyedIds)
  const buildings = run.city.buildings.map((building) => {
    if (!requireBuilding(rules, building.kind).scars) return building
    if (destroyed.has(building.id)) return { ...building, scarred: true }
    if (building.scarred) return { ...building, scarred: false }
    return building
  })
  const wins = run.wins + (fight.outcome === 'win' ? 1 : 0)
  const losses = run.losses + (fight.outcome === 'loss' ? 1 : 0)
  let endReason: RunState['endReason'] = null
  if (losses >= rules.lossesToEnd) endReason = 'loss-cap'
  else if (wins >= rules.winsToEnd) endReason = 'win-cap'
  const city = {
    ...run.city,
    buildings,
    gold: fight.playerEndGold + rules.stipend + fight.loot,
  }
  return beginBuildPhase({
    city,
    wins,
    losses,
    round: run.round + 1,
    over: endReason !== null,
    endReason,
    shop: run.shop,
    rules,
    seed: run.seed,
  })
}

function rulesFor(config: GameConfig | undefined): SimRules {
  if (!config) return shippedRules()
  const issues = validateConfig(config)
  if (issues.length > 0) throw new ConfigValidationError(issues)
  return prepareRules(config)
}
