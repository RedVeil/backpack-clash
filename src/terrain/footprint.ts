import { TERRAIN_KINDS } from '../territory'
import type { Coord, OccupancyIndex, TerrainKind } from '../territory'
import type { TerrainTable } from './types'

/** Terrain make-up of a footprint. Unowned cells count in `total` and `unowned` only. */
export type FootprintProfile = {
  counts: Record<TerrainKind, number>
  unowned: number
  total: number
}

/** One index lookup per cell; the territory is never rebuilt. */
export function footprintProfile(index: OccupancyIndex, cells: readonly Coord[]): FootprintProfile {
  const counts = {} as Record<TerrainKind, number>
  for (const k of TERRAIN_KINDS) counts[k] = 0
  let unowned = 0
  for (const c of cells) {
    const tile = index.tileAt(c.x, c.y)
    if (tile) counts[tile.terrain]++
    else unowned++
  }
  return { counts, unowned, total: cells.length }
}

export function terrainTileCount(profile: FootprintProfile, kind: TerrainKind): number {
  return profile.counts[kind]
}

/** Share of the footprint (0 to 1) covered by the terrain; 0 for an empty footprint. */
export function terrainProportion(profile: FootprintProfile, kind: TerrainKind): number {
  return profile.total === 0 ? 0 : profile.counts[kind] / profile.total
}

export function terrainProportions(profile: FootprintProfile): Record<TerrainKind, number> {
  const out = {} as Record<TerrainKind, number>
  for (const k of TERRAIN_KINDS) out[k] = terrainProportion(profile, k)
  return out
}

/**
 * Extra food production as a fraction (0.25 means +25%): the sum over terrain
 * of coverage share times that terrain's full-coverage `foodBonus`. A
 * footprint 25% fertile gets 25% of the configured fertile bonus. The caller
 * decides which buildings are eligible.
 */
export function foodProductionBonus(table: TerrainTable, profile: FootprintProfile): number {
  let bonus = 0
  for (const k of TERRAIN_KINDS) bonus += terrainProportion(profile, k) * table[k].foodBonus
  return bonus
}

/** At least one threshold is required. Both given means both must hold. */
export type MineralRequirement = { minTiles?: number; minProportion?: number }

export type MineralEligibility = { eligible: boolean; tiles: number; proportion: number }

export function mineralEligibility(profile: FootprintProfile, req: MineralRequirement): MineralEligibility {
  const tiles = profile.counts.mineral
  const proportion = terrainProportion(profile, 'mineral')
  const eligible =
    (req.minTiles === undefined || tiles >= req.minTiles) &&
    (req.minProportion === undefined || proportion >= req.minProportion)
  return { eligible, tiles, proportion }
}

/** Reason a mineral requirement is unusable, or `null`. */
export function mineralRequirementProblem(req: unknown): string | null {
  if (typeof req !== 'object' || req === null) return 'minerals must be an object'
  const r = req as MineralRequirement
  if (r.minTiles === undefined && r.minProportion === undefined) return 'minerals needs minTiles or minProportion'
  if (r.minTiles !== undefined && !(Number.isSafeInteger(r.minTiles) && r.minTiles >= 1))
    return 'minTiles must be an integer >= 1'
  if (r.minProportion !== undefined && !(Number.isFinite(r.minProportion) && r.minProportion > 0 && r.minProportion <= 1))
    return 'minProportion must be a finite number in (0, 1]'
  return null
}
