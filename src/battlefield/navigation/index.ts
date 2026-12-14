import type { TerrainTable } from '../../terrain'
import type { Battlefield } from '../assembly'
import { generateNavigationMasks } from './generate'
import type { NavigationBuilding, NavigationMaskLayers } from './types'

export {
  NO_OPENING_DISTANCE, type NavigationBuilding, type NavigationDiagnostics,
  type NavigationMaskLayers, type SideNavigationDiagnostics, type SideNavigationLayer,
} from './types'
export { generateNavigationMasks } from './generate'
export {
  layerColor,
  navigationVisualizationCells,
  type NavigationVisualizationCell,
  type NavigationVisualizationLayer,
} from './visualization'

/**
 * Stateful wrapper for battle initialization and topology-driven regeneration.
 * Masks are always regenerated from the current battlefield and building snapshot;
 * nothing is accumulated from prior masks. Unit occupancy does not participate.
 */
export type NavigationMaskManager = Readonly<{
  battlefield: Battlefield
  table: TerrainTable
  revision: number
  /** Latest generated layers when present. */
  masks: NavigationMaskLayers | null
  /** Initial or replacement generation at battle start. */
  initialize(buildings: readonly NavigationBuilding[]): NavigationMaskLayers
  /** Regenerate from updated building occupancy at the supplied topology revision. */
  regenerate(buildings: readonly NavigationBuilding[], topologyRevision: number): NavigationMaskLayers
}>

export function createNavigationMaskManager(
  battlefield: Battlefield,
  table: TerrainTable,
): NavigationMaskManager {
  let revision = 0
  let masks: NavigationMaskLayers | null = null

  function publish(buildings: readonly NavigationBuilding[], nextRevision: number): NavigationMaskLayers {
    if (!Number.isInteger(nextRevision) || nextRevision < 0) {
      throw new RangeError('Topology revision must be a nonnegative integer.')
    }
    revision = nextRevision
    masks = generateNavigationMasks(battlefield, table, buildings, revision)
    return masks
  }

  return {
    battlefield,
    table,
    get revision() { return revision },
    get masks() { return masks },
    initialize(buildings) {
      return publish(buildings, 1)
    },
    regenerate(buildings, topologyRevision) {
      if (topologyRevision < revision) {
        throw new RangeError('Navigation mask regeneration requires a nondecreasing topology revision.')
      }
      return publish(buildings, topologyRevision)
    },
  }
}