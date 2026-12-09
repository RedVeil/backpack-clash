import { balance } from '../balance'
import { loadConfig } from '../config'
import { isPlainObject } from '../snapshot/canonical'
import type { GameConfig } from '../config/types'
import { prepareTerritoryRules, type TerritoryRules } from '../config/territoryRules'

/**
 * Parameters that are real rules and are not schema 1 fields.
 * Putting them in the document would change `fingerprintBalance`.
 * They stay here until an owner accepts that fingerprint change.
 */
export const ZERO_COST_MOVE_BASIS = 20
export const RIVAL_FIGHT_GOLD_FLOOR = 40
export const RIVAL_FIGHT_GOLD_FRACTION = 0.5

/**
 * Lane size derived from one config. Neighbor tables may be shared when the
 * width and height match. Traversal costs are not part of this object.
 */
export type LaneGeometry = {
  readonly grid: number
  readonly neutral: number
  readonly laneW: number
  readonly laneH: number
  readonly enemyCityOrigin: number
  readonly towerNeutralReach: number
  readonly playerTowerMaxX: number
  readonly enemyTowerMinX: number
}

/**
 * One battle or run's rules. `config` is a frozen copy owned by this object.
 * Scalars are copied from that copy so the tick loop does not walk the document.
 */
export type SimRules = {
  readonly config: GameConfig
  /** Prepared once from the document. Legacy documents get rules derived from `grid`. */
  readonly territory: TerritoryRules
  /** Legacy lane and its square-city settings. Procedural geometry is prepared per matchup. */
  readonly geometry: LaneGeometry
  readonly tick: number
  readonly duration: number
  readonly meleeRange: number
  readonly engageRange: number
  readonly rangedEngageRange: number
  readonly smashBreakCost: number
  readonly avoidBreakCost: number
  readonly scarYield: number
  readonly unitSize: number
  readonly startGold: number
  readonly stipend: number
  readonly winsToEnd: number
  readonly lossesToEnd: number
  readonly moveFeeFraction: number
  readonly keepOriginX: number
  readonly keepOriginY: number
}

export function laneGeometry(config: GameConfig): LaneGeometry {
  const grid = config.grid
  const neutral = config.fight.neutralTiles
  const enemyCityOrigin = grid + neutral
  const towerNeutralReach = config.fight.towerNeutralReach
  return {
    grid,
    neutral,
    laneW: grid + neutral + grid,
    laneH: grid,
    enemyCityOrigin,
    towerNeutralReach,
    playerTowerMaxX: grid + towerNeutralReach,
    enemyTowerMinX: enemyCityOrigin - towerNeutralReach,
  }
}

/**
 * Validate once, deep-copy, and freeze. The caller's object is not retained.
 * Do not call this from the tick loop. A run and a public battle entry call it once.
 */
export function prepareRules(config: GameConfig): SimRules {
  const owned = loadConfig(config).config
  const fight = owned.fight
  return Object.freeze({
    config: owned,
    territory: prepareTerritoryRules(owned),
    geometry: Object.freeze(laneGeometry(owned)),
    tick: fight.tick,
    duration: fight.duration,
    meleeRange: fight.meleeRange,
    engageRange: fight.engageRange,
    rangedEngageRange: fight.rangedEngageRange,
    smashBreakCost: fight.smashBreakCost,
    avoidBreakCost: fight.avoidBreakCost,
    scarYield: owned.scarYield,
    unitSize: fight.unitSize,
    startGold: owned.startGold,
    stipend: owned.stipend,
    winsToEnd: owned.winsToEnd,
    lossesToEnd: owned.lossesToEnd,
    moveFeeFraction: owned.shop.moveFeeFraction,
    keepOriginX: owned.keepOrigin.x,
    keepOriginY: owned.keepOrigin.y,
  })
}

/**
 * The live shipped table, copied and frozen at this call. Not cached.
 * Public entry points use this when the caller omits rules.
 * Simulation internals take the `SimRules` those entry points pass in.
 */
export function shippedRules(): SimRules {
  return prepareRules(balance)
}

export function asGameConfig(value: unknown): GameConfig {
  if (!isPlainObject(value) || !isPlainObject(value.buildings) || !isPlainObject(value.fight) || !isPlainObject(value.units)) {
    throw new Error('Battle configuration is missing.')
  }
  return value as GameConfig
}
