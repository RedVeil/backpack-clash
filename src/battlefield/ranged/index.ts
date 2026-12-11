import { rangedBlocks, type RangedRole, type TerrainTable } from '../../terrain'
import type { TerrainKind } from '../../territory'
import type { Coord } from '../../territory'
import type { Battlefield } from '../assembly'
import type { BattlefieldSide } from '../geometry'
import { rangedFootprintEndpoints } from './footprint'
import { traverseRangedTiles, type RangedEndpoint, type RangedRay, type RangedTileRole } from './traversal'

export * from './traversal'
export * from './footprint'

/** Explicit opt-in for development and tests, pending owner approval. */
export const PROVISIONAL_FOREST_POLICY = 'provisional-exact-origin'

export type RangedTerrainRules = Readonly<{
  table: TerrainTable
  forestPolicy: typeof PROVISIONAL_FOREST_POLICY
}>

export type RangedBuildingIdentity = Readonly<{ side: BattlefieldSide; id: string }>
export type RangedBuilding = RangedBuildingIdentity & Readonly<{ isWall: boolean; alive: boolean }>
/** Return the occupant of the exact world cell, including its current liveness. */
export type RangedBuildingOccupancy = (index: number) => RangedBuilding | null | undefined

export type RangedBuildingRules = Readonly<{
  buildingAt: RangedBuildingOccupancy
  shooterSide: BattlefieldSide
  shootOverFriendlyWalls?: boolean
  originBuilding?: RangedBuildingIdentity
  targetBuilding?: RangedBuildingIdentity
}>

export type RangedEligibility =
  | Readonly<{ eligible: true }>
  | Readonly<{ eligible: false; reason: 'invalid-origin' | 'invalid-target' }>
  | Readonly<{ eligible: false; reason: 'terrain'; index: number; role: RangedRole; terrain: TerrainKind }>
  | Readonly<{ eligible: false; reason: 'building'; index: number; role: RangedTileRole; building: RangedBuildingIdentity }>

const CLEAR: RangedEligibility = Object.freeze({ eligible: true })

function blockedTerrainRole(table: TerrainTable, kind: TerrainKind, role: RangedTileRole): RangedRole | undefined {
  if (role === 'both') {
    if (rangedBlocks(table, kind, 'origin')) return 'origin'
    if (rangedBlocks(table, kind, 'target')) return 'target'
  } else if (rangedBlocks(table, kind, role)) return role
  return undefined
}

function isBuilding(building: RangedBuilding, other: RangedBuildingIdentity | undefined): boolean {
  return building.side === other?.side && building.id === other.id
}

function checkSight(
  battlefield: Battlefield,
  ray: RangedRay,
  terrainRules?: RangedTerrainRules,
  buildingRules?: RangedBuildingRules,
): RangedEligibility {
  const table = terrainRules?.table
  let obstruction: RangedEligibility = CLEAR
  const result = traverseRangedTiles(battlefield, ray, (index, role) => {
    if (table) {
      // Traversal emits only in-bounds indices from this battlefield.
      const terrain = battlefield.terrainAtIndex(index)!
      const blockedRole = blockedTerrainRole(table, terrain, role)
      if (blockedRole) {
        obstruction = { eligible: false, reason: 'terrain', index, role: blockedRole, terrain }
        return false
      }
    }

    if (buildingRules) {
      const building = buildingRules.buildingAt(index)
      if (building?.alive &&
          !isBuilding(building, buildingRules.originBuilding) &&
          !isBuilding(building, buildingRules.targetBuilding) &&
          !(building.isWall && buildingRules.shootOverFriendlyWalls && building.side === buildingRules.shooterSide)) {
        obstruction = {
          eligible: false, reason: 'building', index, role, building: { side: building.side, id: building.id },
        }
        return false
      }
    }
  })
  if (result === 'invalid-origin' || result === 'invalid-target') return { eligible: false, reason: result }
  return obstruction
}

export function checkRangedTerrain(battlefield: Battlefield, ray: RangedRay, rules: RangedTerrainRules): RangedEligibility {
  return checkSight(battlefield, ray, rules)
}

export function checkRangedBuildings(battlefield: Battlefield, ray: RangedRay, rules: RangedBuildingRules): RangedEligibility {
  return checkSight(battlefield, ray, undefined, rules)
}

/** Checks sight only. Candidate selection, range and damage belong to combat. */
export function checkRangedEligibility(
  battlefield: Battlefield,
  ray: RangedRay,
  terrainRules: RangedTerrainRules,
  buildingRules: RangedBuildingRules,
): RangedEligibility {
  return checkSight(battlefield, ray, terrainRules, buildingRules)
}

/** First visible occupied cell of a live target. The caller owns range eligibility. */
export function findRangedBuildingTarget(
  battlefield: Battlefield,
  origin: RangedEndpoint,
  building: RangedBuildingIdentity & Readonly<{ alive: boolean; cells: readonly Readonly<Coord>[] }>,
  terrainRules: RangedTerrainRules,
  buildingRules: RangedBuildingRules,
): RangedEndpoint | undefined {
  if (!building.alive) return undefined
  const rules = { ...buildingRules, targetBuilding: building }
  return rangedFootprintEndpoints(building.cells, building.side).find(target =>
    checkRangedEligibility(battlefield, { origin, target }, terrainRules, rules).eligible)
}

/** Visible occupied cell that is also within inclusive squared Euclidean attack range. */
export function findRangedBuildingTargetInRange(
  battlefield: Battlefield,
  origin: RangedEndpoint,
  building: RangedBuildingIdentity & Readonly<{ alive: boolean; cells: readonly Readonly<Coord>[] }>,
  attackRange: number,
  terrainRules: RangedTerrainRules,
  buildingRules: RangedBuildingRules,
): RangedEndpoint | undefined {
  if (!building.alive || !origin.cell) return undefined
  const maxSq = attackRange * attackRange
  const rules = { ...buildingRules, targetBuilding: building }
  return rangedFootprintEndpoints(building.cells, building.side).find((target) => {
    const cell = target.cell
    if (!cell) return false
    const dx = cell.x - origin.cell!.x
    const dy = cell.y - origin.cell!.y
    if (dx * dx + dy * dy > maxSq) return false
    return checkRangedEligibility(battlefield, { origin, target }, terrainRules, rules).eligible
  })
}
