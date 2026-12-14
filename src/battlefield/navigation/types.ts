import type { BattlefieldSide } from '../geometry'

/** No valid forward opening exists in the searched lateral direction. */
export const NO_OPENING_DISTANCE = -1

export type NavigationBuilding = Readonly<{
  side: BattlefieldSide
  /** Row-major world indices occupied by the building footprint. */
  cells: Iterable<number>
  alive?: boolean
}>

export type SideNavigationDiagnostics = Readonly<{
  /** Some navigable tile on the starting edge can reach the forward frontier. */
  forwardRouteExists: boolean
  /** Navigable tiles on the side's starting edge (player: west, enemy: east). */
  startEdgeNavigable: number
  /** Navigable tiles on the forward frontier reached by reverse directional pass. */
  forwardFrontierReachable: number
  /** Navigable tiles that fail forward directional reachability. */
  directionalExclusionCount: number
}>

export type NavigationDiagnostics = Readonly<{
  bySide: readonly [SideNavigationDiagnostics, SideNavigationDiagnostics]
  /** Physically open tiles excluded by general strategic rules. */
  generalStrategicExclusionCount: number
  /** Enclosed pockets not connected to the map border through open terrain. */
  enclosedPocketCount: number
}>

export type SideNavigationLayer = Readonly<{
  /** General navigable minus friendly building occupancy (enemy buildings ignored for preprocessing). */
  navigable: Uint8Array
  /** Strategically unusable for this side beyond physical and general rules. */
  strategicExclusion: Uint8Array
  /** Forward and lateral advancement can continue toward this side's forward frontier. */
  advancePermitted: Uint8Array
  /** Lateral steps along a column to the nearest forward-opening cell above; `NO_OPENING_DISTANCE` when none. */
  openingDistanceUp: Int16Array
  /** Same below the cell. */
  openingDistanceDown: Int16Array
}>

export type NavigationMaskLayers = Readonly<{
  revision: number
  width: number
  height: number
  /** Rock, water and other terrain that blocks movement. */
  physicalBlocked: Uint8Array
  /** Physically open but excluded from the general strategic mask. */
  generalStrategicExclusion: Uint8Array
  /** Physical open tiles that remain strategically usable in both directions. */
  generalNavigable: Uint8Array
  sides: readonly [SideNavigationLayer, SideNavigationLayer]
  diagnostics: NavigationDiagnostics
}>