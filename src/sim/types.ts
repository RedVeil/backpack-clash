import type { BuildingKind, Facing, ShopKind, UnitKind } from '../balance'
import type { MarketState } from '../market/types'
import type { Territory } from '../territory/types'
import type { ProceduralBattle } from './battlePreparation'
import type { SimRules } from './rules'

/** What a unit is trying to do on this frame. */
export type UnitIntent = 'march' | 'engage' | 'assault'

export type Cell = { x: number; y: number }

export type PlacedBuilding = {
  id: string
  kind: BuildingKind
  x: number
  y: number
  w: number
  h: number
  rot: 0 | 1 | 2 | 3
  facing: Facing
  cells: Cell[]
  scarred: boolean
  locked: boolean
}

export type City = {
  gold: number
  buildings: PlacedBuilding[]
  nextId: number
  /**
   * The land this city stands on. Parcels are the only record of owned tiles;
   * lookups are derived from them. Legacy cities own one committed square.
   * Treated as immutable: every edit makes a new `Territory`.
   */
  territory: Territory
}

/**
 * Land market of a run. Empty and never changed in legacy mode.
 * `refreshedRound` is the round whose build phase produced the current offers,
 * so opening that phase twice does not refresh twice.
 */
export type LandMarket = {
  state: MarketState
  refreshedRound: number | null
}

export type ShopState = {
  kinds: ShopKind[]
}

export type RunEnd = 'win-cap' | 'loss-cap'

/**
 * Where a run is in the round.
 * `build` accepts city edits. `committed` is locked for recording.
 * `battle` is waiting for one settlement. `settled` has applied that result
 * and is waiting for the next build phase. `over` is separate: a finished
 * run can sit in `build` with edits refused.
 */
export type GameplayPhase = 'build' | 'committed' | 'battle' | 'settled'

/**
 * One committed round. `id` is determined by the run key, seed, and round.
 * `recordId` is the snapshot battle id, and it stays null until that recording succeeds.
 */
export type BattleCommitment = {
  id: string
  round: number
  seed: string
  recordId: string | null
  /** Present on a recorded procedural commitment until settlement. */
  procedural?: { readonly prepared: ProceduralBattle; readonly fight: FightResult; readonly recordId: string }
}

export type RunState = {
  city: City
  wins: number
  losses: number
  round: number
  over: boolean
  endReason: RunEnd | null
  shop: ShopState
  /** Rules this run was created with. Battles and the UI read this object. */
  rules: SimRules
  /** Canonical RNG seed. Battle seeds are derived from it. Combat does not draw it yet. */
  seed: string
  /** Distinguishes runs that share a seed. The scene passes its run id. */
  runKey: string
  phase: GameplayPhase
  /** Land offers. Randomness is derived from `seed` and the refresh count; no stream state is stored. */
  market: LandMarket
  freeLandUnlocks?: number
  /** Set by `commitCity`. Cleared when the next build phase opens. */
  commitment: BattleCommitment | null
}

export type UnitMark = {
  x: number
  y: number
  hp: number
  kind: UnitKind
  intent: UnitIntent
  /** Building or unit name this mark is aimed at. Empty when the route stops short. */
  target: string
  targetX: number
  targetY: number
  /** First index in the parent frame's `path` buffer. */
  pathAt: number
  /** Tile count. Each tile is two Int16 values, x then y. */
  pathTiles: number
}

export type UnitAttackVisual = Readonly<{
  fromX: number
  fromY: number
  toX: number
  toY: number
  kind: 'melee' | 'ranged'
}>

export type GridFrame = {
  hp: number[]
  /** 0..1 production/attack clock progress toward the next pulse. */
  cycle: number[]
  units: UnitMark[]
  /**
   * Packed tile coordinates for march and assault waypoints.
   * One buffer per side so a long fight does not allocate a path array per unit.
   */
  path: Int16Array
  /** Present when E06.1 unit attack-range combat recorded strikes on this frame. */
  attacks?: readonly UnitAttackVisual[]
}

export type FightFrame = {
  t: number
  player: GridFrame
  enemy: GridFrame
  /** Present only when sand-movement debug recording is enabled. */
  sand?: readonly SandFrameUnit[]
}

export type SandFrameUnit = {
  readonly id: number
  readonly side: 0 | 1
  readonly x: number
  readonly y: number
  readonly behavior: string
  readonly hasAggro: boolean
  readonly aggroX: number
  readonly aggroY: number
  readonly acquisitionRange: number
  readonly attackRange: number
  readonly candidates: readonly { readonly x: number; readonly y: number; readonly rank: number }[]
  readonly moved: boolean
  readonly repeatedFailures: boolean
  readonly excluded: boolean
  readonly centerward: boolean
  readonly buildingFallback: boolean
  readonly bypass: 'up' | 'down' | 'none'
  readonly bandMin: number
  readonly bandMax: number
  readonly battlefieldRegion?: 'own-town' | 'neutral' | 'enemy-town'
  readonly hqAttractionEligible?: boolean
  readonly laneMin?: number
  readonly laneMax?: number
  readonly laneObjectiveSuppresses?: boolean
}

export type FightOutcome = 'win' | 'loss' | 'draw'

export type FightEnd = 'keeps' | 'armies-gone' | 'timeout'

export type FightResult = {
  outcome: FightOutcome
  endReason: FightEnd
  duration: number
  playerKeepDestroyedAt: number | null
  enemyKeepDestroyedAt: number | null
  /** Raid loot from destroyed enemy loot-buildings. */
  loot: number
  /** Player gold after in-fight eco / upkeep (before stipend + loot). */
  playerEndGold: number
  playerSpawned: number
  enemySpawned: number
  playerDestroyedIds: string[]
  enemyDestroyedIds: string[]
  frames: FightFrame[]
}
