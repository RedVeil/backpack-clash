import type { UnitAttackKind, UnitOrder } from '../../balance'
import type { Battlefield } from '../../battlefield'
import type { RangedTerrainRules } from '../../battlefield/ranged'
import type { NavigationMaskLayers } from '../../battlefield/navigation'
import type { TerrainKind } from '../../territory'
import type { TerrainTable } from '../../terrain'

export type SandCombatCell = { readonly x: number; readonly y: number }

export type SandCombatUnit = {
  readonly id: number
  readonly side: 0 | 1
  readonly order: UnitOrder
  readonly kind: string
  readonly peelToUnits: boolean
  readonly attackBuildings: boolean
  readonly attackRange: number
  readonly acquisitionRange: number
  readonly attackKind: UnitAttackKind
  readonly cell: SandCombatCell
  readonly hp: number
  readonly cooldown: number
  readonly speed: number
  readonly damage: number
  readonly interval: number
  readonly moveAcc: number
}

export type SandCombatBuilding = {
  readonly id: string
  readonly side: 0 | 1
  readonly kind: string
  readonly alive: boolean
  readonly cells: readonly SandCombatCell[]
  readonly lootTarget: boolean
  readonly isWall: boolean
}

export type LaneObjectiveCell = {
  readonly unitId?: number
  readonly buildingId?: string
  readonly x: number
  readonly y: number
}

/** Shared per-tick enemy footprint snapshot for lane-objective scans. */
export type LaneObjectiveIndex = {
  readonly units: readonly { readonly unitId: number; readonly x: number; readonly y: number }[]
  readonly buildingCells: readonly { readonly buildingId: string; readonly x: number; readonly y: number }[]
}

/** Inclusive battlefield rows of one army's opposing headquarters. */
export type SandHqBand = {
  readonly minRow: number
  readonly maxRow: number
}

export type SandCombatField = {
  readonly width: number
  readonly height: number
  readonly tick: number
  readonly tickDt: number
  readonly masks: NavigationMaskLayers
  readonly battlefield: Battlefield
  readonly table: TerrainTable
  readonly rangedTerrain: RangedTerrainRules
  readonly terrainAt: (index: number) => TerrainKind | undefined
  /** Departure cost of the occupied cell. Infinity when the tile cannot be left. */
  readonly departureCost: (index: number) => number
  /** True when that side's strict forward route is missing. */
  readonly forwardRouteMissing: readonly [boolean, boolean]
  readonly debug: boolean
  /** Per-unit trace records. Headless fights omit them. */
  readonly recordTraces?: boolean
  /**
   * 1 is E06.1d. 2 adds local building fallback and HQ-band movement.
   * 3 gates HQ attraction to the enemy town and preserves open-field lanes.
   * Omitted means 1 so direct callers keep the recorded rules.
   */
  readonly revision?: 1 | 2 | 3
  /** Index 0 is the band side 0 advances toward. Fixed for the battle. */
  readonly hqBands?: readonly [SandHqBand | null, SandHqBand | null]
}

export type SandUnitMemory = {
  prevX: number
  prevY: number
  hasPrev: boolean
  pursuitKey: string | null
  failStreak: number
  /** Target key -> first tick when the target may be considered again. */
  quietUntil: Map<string, number>
  /** Cell the target occupied when it was deprioritized, so a move clears the quiet. */
  quietCell: Map<string, string>
  /** Approach class when the target was quieted. Recovery requires this to improve. */
  quietAccess: Map<string, 'open' | 'temporary' | 'persistent'>
  repeatedFailures: boolean
  excluded: boolean
  behavior: string
  /** Successful advance or fallback steps. Spaces HQ-band corrections. */
  ordinarySteps: number
}

export type SandMemory = Map<number, SandUnitMemory>

export type SandTickCounters = {
  successfulSteps: number
  rejectedIntentions: number
  stationaryBlockers: number
  contestedDestinations: number
  alternativeMovements: number
  dependencyLinks: number
  resolverPasses: number
  occupancySafeguardActivations: number
  atomicExecutionFailures: number
  targetDeprioritizations: number
  trappedExcluded: number
  aggroMs: number
  movementMs: number
}

export type SandDebugCandidate = { readonly x: number; readonly y: number; readonly rank: number }

export type SandDebugUnit = {
  readonly id: number
  readonly side: 0 | 1
  readonly x: number
  readonly y: number
  readonly behavior: string
  readonly aggroX: number
  readonly aggroY: number
  readonly hasAggro: boolean
  readonly acquisitionRange: number
  readonly attackRange: number
  readonly candidates: readonly SandDebugCandidate[]
  readonly moved: boolean
  readonly acceptedX: number
  readonly acceptedY: number
  readonly repeatedFailures: boolean
  readonly excluded: boolean
  readonly centerward: boolean
  readonly buildingFallback: boolean
  readonly bypass: 'up' | 'down' | 'none'
  /** Inclusive opposing HQ rows. -1 when that army has no band. */
  readonly bandMin: number
  readonly bandMax: number
  readonly battlefieldRegion?: 'own-town' | 'neutral' | 'enemy-town'
  readonly hqAttractionEligible?: boolean
  readonly laneMin?: number
  readonly laneMax?: number
  readonly laneObjectiveSuppresses?: boolean
}

export type SandStrike = {
  readonly attackerId: number
  readonly damage: number
  readonly kind: UnitAttackKind
  readonly fromX: number
  readonly fromY: number
  readonly toX: number
  readonly toY: number
  readonly unitId?: number
  readonly buildingId?: string
}

export type SandCombatTickResult = {
  readonly moveAcc: ReadonlyMap<number, number>
  readonly positions: ReadonlyMap<number, SandCombatCell>
  readonly cooldowns: ReadonlyMap<number, number>
  readonly strikes: readonly SandStrike[]
  readonly executionFailed: boolean
  readonly executionFailure: string | null
  readonly counters: SandTickCounters
  readonly debugUnits: readonly SandDebugUnit[] | null
  readonly traces: ReadonlyMap<number, { intent: 'march' | 'engage' | 'assault'; target: string; targetX: number; targetY: number; tiles: number[] }>
  readonly behaviors: ReadonlyMap<number, string>
}

export function emptySandCounters(): SandTickCounters {
  return {
    successfulSteps: 0,
    rejectedIntentions: 0,
    stationaryBlockers: 0,
    contestedDestinations: 0,
    alternativeMovements: 0,
    dependencyLinks: 0,
    resolverPasses: 0,
    occupancySafeguardActivations: 0,
    atomicExecutionFailures: 0,
    targetDeprioritizations: 0,
    trappedExcluded: 0,
    aggroMs: 0,
    movementMs: 0,
  }
}

export function blankMemory(): SandUnitMemory {
  return {
    prevX: 0,
    prevY: 0,
    hasPrev: false,
    pursuitKey: null,
    failStreak: 0,
    quietUntil: new Map(),
    quietCell: new Map(),
    quietAccess: new Map(),
    repeatedFailures: false,
    excluded: false,
    behavior: 'advance',
    ordinarySteps: 0,
  }
}
