import { balance } from '../balance'
import type { GameConfig } from '../config/types'
import { cellsFor, boundsOf, lockAllBuildings } from './placement'
import { requireBuilding } from './catalog'
import { catalogueShop } from './shop'
import { DEFAULT_RUN_SEED, formatSeed, parseSeedState } from './rng'
import { prepareRules, type SimRules } from './rules'
import type { FightResult, RunState } from './types'

export type CreateRunOptions = {
  /**
   * Validated and copied by this function. Omitted means the live shipped table, read now.
   * Later edits to the object passed here do not change the run.
   */
  config?: GameConfig
  /** Canonical `mulberry32-1:<uint32>` seed. Omitted means `DEFAULT_RUN_SEED`. */
  seed?: string
  /** Distinguishes two runs that share a seed. Omitted means the canonical seed. */
  runKey?: string
}

export function createRun(options?: CreateRunOptions): RunState {
  const rules = rulesFor(options?.config)
  const seed = formatSeed(parseSeedState(options?.seed ?? DEFAULT_RUN_SEED))
  const runKey = options?.runKey ?? seed
  if (!isRunKey(runKey)) throw new Error('Run key must be a non-empty string without control characters.')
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
    runKey,
    phase: 'build',
    commitment: null,
  }
}

/** Lock city buildings and open the build phase. Rules and seed stay on the run. */
export function beginBuildPhase(run: RunState): RunState {
  return {
    ...run,
    city: lockAllBuildings(run.city),
    shop: catalogueShop(run.rules),
    phase: 'build',
    commitment: null,
  }
}

function isRunKey(value: string): boolean {
  return value.length > 0 && value.length <= 200 && !/[\u0000-\u001f]/.test(value)
}

/**
 * Gold, scars, and the win/loss record from one fight.
 * Does not lock buildings and does not change `phase`.
 * `settleFight` is this plus `beginBuildPhase`.
 */
export function applyFightResult(run: RunState, fight: FightResult): RunState {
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
  return {
    ...run,
    wins,
    losses,
    round: run.round + 1,
    over: endReason !== null,
    endReason,
    city: {
      ...run.city,
      buildings,
      gold: fight.playerEndGold + rules.stipend + fight.loot,
    },
  }
}

export function settleFight(run: RunState, fight: FightResult): RunState {
  return beginBuildPhase(applyFightResult(run, fight))
}

function rulesFor(config: GameConfig | undefined): SimRules {
  return prepareRules(config ?? balance)
}
