import type { BattlefieldSide } from '../geometry'

/** No valid forward opening exists in the searched lateral direction. */
export const NO_OPENING_DISTANCE = -1

/**
 * Side-specific mask arrays for ordinary advancement during navigation preprocessing.
 * Physical movement elsewhere still treats all living buildings as blockers.
 */
export type NavigationAdvanceMaskSide = BattlefieldSide

export type NavigationBuilding = Readonly<{
  side: BattlefieldSide
  /** Row-major world indices occupied by the building footprint. */
  cells: Iterable<number>
  alive?: boolean
}>

export type SideNavigationDiagnostics = Readonly<{
  forwardRouteExists: boolean
  startEdgeNavigable: number
  forwardFrontierReachable: number
  directionalExclusionCount: number
  friendlyBuildingBlockedCount: number
  spawnExcludedCount: number
}>

export type NavigationDiagnostics = Readonly<{
  bySide: readonly [SideNavigationDiagnostics, SideNavigationDiagnostics]
  generalStrategicExclusionCount: number
  enclosedPocketCount: number
}>

export type SideNavigationLayer = Readonly<{
  /**
   * General navigable terrain minus friendly building occupancy for preprocessing.
   * Enemy buildings are ignored here but still block physical movement elsewhere.
   */
  navigable: Uint8Array
  /** Friendly building footprint blocked for this side's preprocessing mask. */
  friendlyBuildingBlocked: Uint8Array
  /**
   * Terrain-open and friendly-clear cells that fail forward/lateral reachability
   * toward this side's forward frontier (no backward steps).
   */
  directionalExclusion: Uint8Array
  /**
   * Final ordinary-advance authority for E06.1c navigation preprocessing on this side.
   * True when navigable and directionally reachable toward the forward frontier.
   */
  advancePermitted: Uint8Array
  openingDistanceUp: Int16Array
  openingDistanceDown: Int16Array
}>

export type NavigationMaskLayers = Readonly<{
  revision: number
  width: number
  height: number
  /** Rock, water and other terrain that blocks movement. Not affected by buildings. */
  physicalBlocked: Uint8Array
  /** Physically open but disconnected from the battlefield border. */
  enclosed: Uint8Array
  /**
   * Physically open (and border-connected) cells where neither march direction can
   * reach its forward frontier using forward and lateral steps only.
   */
  generalStrategicExclusion: Uint8Array
  /** Border-connected terrain usable for at least one march direction. */
  generalNavigable: Uint8Array
  sides: readonly [SideNavigationLayer, SideNavigationLayer]
  diagnostics: NavigationDiagnostics
}>