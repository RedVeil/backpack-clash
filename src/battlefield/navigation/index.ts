import type { TerrainTable } from '../../terrain'
import type { Battlefield } from '../assembly'
import { generateNavigationMasks } from './generate'
import type { NavigationAdvanceMaskSide, NavigationBuilding, NavigationMaskLayers } from './types'

export {
  NO_OPENING_DISTANCE, type NavigationAdvanceMaskSide, type NavigationBuilding, type NavigationDiagnostics,
  type NavigationMaskLayers, type SideNavigationDiagnostics, type SideNavigationLayer,
} from './types'
export { forwardAdvanceReachable, generateNavigationMasks } from './generate'
export {
  layerColor,
  navigationVisualizationCells,
  terrainContextCells,
  type NavigationVisualizationCell,
  type NavigationVisualizationLayer,
} from './visualization'

/**
 * Mask E06.1c should consult for ordinary advancement during navigation preprocessing.
 * Physical movement must still treat enemy buildings as impassable outside this layer.
 */
export function ordinaryAdvancePermitted(
  masks: NavigationMaskLayers,
  side: NavigationAdvanceMaskSide,
): Uint8Array {
  return masks.sides[side].advancePermitted
}

export type NavigationMaskManager = Readonly<{
  battlefield: Battlefield
  table: TerrainTable
  revision: number
  masks: NavigationMaskLayers | null
  initialize(buildings: readonly NavigationBuilding[], spawnIndices?: readonly number[]): NavigationMaskLayers
  regenerate(
    buildings: readonly NavigationBuilding[],
    topologyRevision: number,
    spawnIndices?: readonly number[],
  ): NavigationMaskLayers
}>

export function createNavigationMaskManager(
  battlefield: Battlefield,
  table: TerrainTable,
): NavigationMaskManager {
  let revision = 0
  let masks: NavigationMaskLayers | null = null

  function publish(
    buildings: readonly NavigationBuilding[],
    nextRevision: number,
    spawnIndices: readonly number[],
  ): NavigationMaskLayers {
    if (!Number.isInteger(nextRevision) || nextRevision < 0) {
      throw new RangeError('Topology revision must be a nonnegative integer.')
    }
    revision = nextRevision
    masks = generateNavigationMasks(battlefield, table, buildings, revision, spawnIndices)
    return masks
  }

  return {
    battlefield,
    table,
    get revision() { return revision },
    get masks() { return masks },
    initialize(buildings, spawnIndices = []) {
      return publish(buildings, 1, spawnIndices)
    },
    regenerate(buildings, topologyRevision, spawnIndices = []) {
      if (topologyRevision < revision) {
        throw new RangeError('Navigation mask regeneration requires a nondecreasing topology revision.')
      }
      return publish(buildings, topologyRevision, spawnIndices)
    },
  }
}