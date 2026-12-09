import { buildOccupancyIndex } from '../territory'
import type { Coord, OccupancyIndex, Territory } from '../territory'
import type { ConstructionRequirements } from '../terrain/construction'
import { checkConstruction } from '../terrain/construction'
import { isTraversable } from '../terrain/movement'
import type { SimRules } from './rules'
import type { Cell } from './types'

const territoryIndexes = new WeakMap<Territory, OccupancyIndex>()

/**
 * Occupancy lookup for a territory, built once per territory object. A territory
 * is never edited in place, so the cached index cannot go stale; an edit makes a
 * new object and a new index.
 */
export function territoryIndex(territory: Territory): OccupancyIndex {
  let index = territoryIndexes.get(territory)
  if (!index) {
    index = buildOccupancyIndex(territory)
    territoryIndexes.set(territory, index)
  }
  return index
}

export type LandBlockCode = 'not-owned' | 'terrain-blocked' | 'needs-clearing' | 'terrain-not-allowed'

export type LandBlock = { code: LandBlockCode; message: string; at?: Coord }

const NO_REQUIREMENTS: ConstructionRequirements = {}

function requirementsFor(rules: SimRules, kind: string): ConstructionRequirements {
  return rules.territory.construction[kind] ?? NO_REQUIREMENTS
}

/**
 * Whether `cells` may carry a building of `kind` on this land. Every cell must be
 * owned. Terrain rules come from the table and the per-kind overrides in the
 * configuration; nothing here names a terrain or a building.
 */
export function constructionBlock(territory: Territory, kind: string, cells: readonly Cell[], rules: SimRules): LandBlock | null {
  const check = checkConstruction(territoryIndex(territory), cells, rules.territory.terrain, requirementsFor(rules, kind))
  if (check.ok) return null
  if (check.code === 'not-owned') return { code: 'not-owned', message: check.message, at: check.at }
  if (check.code === 'terrain-blocked') {
    const code: LandBlockCode =
      check.reason === 'requires-clearing' ? 'needs-clearing' : check.reason === 'not-allowed' ? 'terrain-not-allowed' : 'terrain-blocked'
    return { code, message: check.message, at: check.at }
  }
  return { code: 'terrain-not-allowed', message: check.message, at: check.at }
}

export type OutputLandIssue = 'unowned' | 'impassable'

/** Provisional rule: a unit leaves a military building onto land that is owned and walkable. */
export function outputLandIssue(territory: Territory, probe: Cell, rules: SimRules): OutputLandIssue | null {
  const tile = territoryIndex(territory).tileAt(probe.x, probe.y)
  if (!tile) return 'unowned'
  return isTraversable(rules.territory.terrain, tile.terrain) ? null : 'impassable'
}
