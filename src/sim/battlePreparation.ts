import {
  assembleBattlefield, assembleFullMapBattlefield, localToWorldBuilding, localToWorldCell, localToWorldOutput, worldToLocalCell,
  type Battlefield, type BattlefieldRejection, type BattlefieldSide, type MilitaryOutput,
} from '../battlefield'
import {
  checkNeutralRoutes, generateNeutralTerrain, measureNeutralTerrain, NEUTRAL_TERRAIN_VERSION,
  type NeutralTerrainGenerationResult, type NeutralTerrainParams, type RouteDiagnostics,
} from '../battlefield/neutral'
import { MovementCostOverflowError, validateBattlefieldMovement } from '../battlefield/movement'
import { FULL_MAP_VERSION, FULL_MAP_VERSION_V2, type FullMapVersion } from '../territory/fullMap'
import {
  FULL_MAP_COMBAT_RULES,
  FULL_MAP_COMBAT_RULES_V2,
  FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES,
  SAND_MOVEMENT_COMBAT_RULES,
  SAND_MOVEMENT_COMBAT_RULES_V2,
  SAND_MOVEMENT_COMBAT_RULES_V3,
  UNIT_ATTACK_RANGES_COMBAT_RULES,
} from '../config/battlefieldRules'
import { isTraversable } from '../terrain'
import { coordKey, isLegacySquare, validateTerritory, type Rect } from '../territory'
import { randomInt } from '../territory/generate/random'
import { checkDeploymentRoutes, planPermanentEndpoints, type TacticalDeployment } from './battlePreparationRoutes'
import { proceduralCombatEnabled } from './battleMode'
import { isHeadquartersKind, isMilitaryKind } from './catalog'
import { resolvedOutput, type FacingIssue } from './facing'
import { constructionBlock, outputLandIssue } from './landCheck'
import { cellsFor } from './placement'
import { createRng, type Rng } from './rng'
import type { SimRules } from './rules'
import type { Cell, City } from './types'

export const BATTLEFIELD_STREAM_VERSION = 'battlefield:v1' as const
export const FULL_MAP_BATTLEFIELD_VERSION = 'battlefield:full-map-v1' as const
export const FULL_MAP_BATTLEFIELD_VERSION_V2 = 'battlefield:full-map-v2' as const

export function fullMapBattlefieldVersion(mapVersion: FullMapVersion): typeof FULL_MAP_BATTLEFIELD_VERSION | typeof FULL_MAP_BATTLEFIELD_VERSION_V2 {
  return mapVersion === FULL_MAP_VERSION_V2 ? FULL_MAP_BATTLEFIELD_VERSION_V2 : FULL_MAP_BATTLEFIELD_VERSION
}

export function fullMapVersionForCombatRules(rulesVersion: string): FullMapVersion {
  if (
    rulesVersion === FULL_MAP_COMBAT_RULES_V2
    || rulesVersion === FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES
    || rulesVersion === SAND_MOVEMENT_COMBAT_RULES
    || rulesVersion === SAND_MOVEMENT_COMBAT_RULES_V2
    || rulesVersion === SAND_MOVEMENT_COMBAT_RULES_V3
  ) {
    return FULL_MAP_VERSION_V2
  }
  if (rulesVersion === FULL_MAP_COMBAT_RULES || rulesVersion === UNIT_ATTACK_RANGES_COMBAT_RULES) {
    return FULL_MAP_VERSION
  }
  return FULL_MAP_VERSION
}

export type { TacticalDeployment } from './battlePreparationRoutes'

type BySide<T> = readonly [T, T]
type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T
type RouteFailure = Extract<ReturnType<typeof checkNeutralRoutes>, { ok: false }>
type NeutralSuccess = Extract<NeutralTerrainGenerationResult, { ok: true }>

export type BattleCity = DeepReadonly<City>

export type PreparedBuilding = Readonly<{
  id: string
  bounds: Readonly<Rect>
  cells: readonly Readonly<Cell>[]
  centroid: Readonly<Cell>
  output: MilitaryOutput | null
}>

export type DeploymentIssue = Readonly<{
  side: BattlefieldSide
  buildingId: string
  issue: FacingIssue
  localCell: Readonly<Cell> | null
  worldCell: Readonly<Cell> | null
}>

export type PreparedNeutralTerrain = Readonly<{
  version: typeof NEUTRAL_TERRAIN_VERSION | FullMapVersion
  seed: string
  params: NeutralTerrainParams
  attempts: number
  reservedTiles: number
  composition: NeutralSuccess['composition']
  connectivity: DeepReadonly<RouteDiagnostics>
  headquartersApproaches: BySide<Readonly<Cell>>
}>

type PreparedBattleBase = Readonly<{
  cities: BySide<BattleCity>
  rules: SimRules
  /** Canonical battle seed, before deriving preparation streams. */
  seed: string
  battlefield: Battlefield
  width: number
  height: number
  /** In the same order as each city's buildings. */
  buildings: BySide<readonly PreparedBuilding[]>
}>

export type PreparedBattle = PreparedBattleBase & (
  | Readonly<{ mode: 'legacy'; neutral: null; deployment: readonly DeploymentIssue[] }>
  | Readonly<{ mode: 'procedural'; neutral: PreparedNeutralTerrain; deployment: TacticalDeployment }>
)

export type ProceduralBattle = Extract<PreparedBattle, { mode: 'procedural' }>

export type BattlePreparationFailure = Readonly<{ ok: false; message: string }> & (
  | { readonly code: 'invalid-seed' | 'movement-cost-overflow' }
  | { readonly code: 'legacy-territory'; readonly side: BattlefieldSide }
  | { readonly code: 'assembly-failed'; readonly cause: BattlefieldRejection }
  | { readonly code: 'invalid-footprint'; readonly side: BattlefieldSide; readonly buildingId: string; readonly cell?: Readonly<Cell> }
  | { readonly code: 'invalid-headquarters'; readonly side: BattlefieldSide }
  | { readonly code: 'invalid-deployment'; readonly issues: readonly DeploymentIssue[] }
  | { readonly code: 'route-inspection-failed'; readonly cause: RouteFailure }
  | {
    readonly code: 'permanent-terrain-obstruction'
    readonly headquartersWithoutApproach?: readonly BattlefieldSide[]
    readonly connectivity?: DeepReadonly<RouteDiagnostics>
  }
  | {
    readonly code: 'neutral-generation-failed'
    readonly cause: DeepReadonly<Extract<NeutralTerrainGenerationResult, { ok: false }>>
  }
)

export type BattlePreparationResult =
  | Readonly<{ ok: true; context: PreparedBattle }>
  | BattlePreparationFailure

/** Inspect a matchup without starting combat or modifying either city. */
export function prepareBattle(player: BattleCity, opponent: BattleCity, rules: SimRules, seed: string): BattlePreparationResult {
  let rng: Rng
  try {
    rng = createRng(seed)
  } catch {
    return { ok: false, code: 'invalid-seed', message: 'A battle needs a mulberry32-1 seed with a uint32 state.' }
  }

  const cities = [player, opponent] as const
  const procedural = rules.territory.procedural?.battlefield
  if (!procedural) {
    for (const side of [0, 1] as const) {
      if (!isLegacySquare(cities[side].territory, rules.geometry.grid)) {
        return { ok: false, code: 'legacy-territory', side, message: 'Legacy preparation requires both legacy square territories.' }
      }
    }
  }

  const stream = rng.derive(BATTLEFIELD_STREAM_VERSION)
  const { geometry } = rules
  const params = procedural ? {
    neutralTiles: procedural.separation.min + randomInt(
      stream.derive('separation'), procedural.separation.max - procedural.separation.min + 1,
    ),
    minHeight: procedural.minHeight,
    maxWidth: procedural.maxWidth,
    maxHeight: procedural.maxHeight,
  } : {
    neutralTiles: geometry.neutral, minHeight: geometry.laneH,
    maxWidth: geometry.laneW, maxHeight: geometry.laneH,
  }
  const fixed = rules.territory.procedural?.fullMap
  const leftMap = player.territory.map
  const rightMap = opponent.territory.map
  if (fixed || leftMap || rightMap) {
    for (const side of [0, 1] as const) {
      const territory = cities[side].territory
      const map = territory.map
      const check = validateTerritory(territory, rules.territory.limits)
      if (!fixed || !map || !check.ok || map.width !== fixed.width || map.height !== fixed.height || map.neutralWidth !== fixed.neutralWidth) {
        const message = 'The city map does not match the configured complete-map rules.'
        return { ok: false, code: 'assembly-failed', cause: { ok: false, code: 'incompatible-maps', message }, message }
      }
    }
  }
  const assembled = leftMap && rightMap
    ? assembleFullMapBattlefield(leftMap, rightMap, params)
    : assembleBattlefield(player.territory, opponent.territory, params, proceduralCombatEnabled(rules) ? rules.territory.limits : undefined)
  if (!assembled.ok) return { ok: false, code: 'assembly-failed', cause: assembled, message: assembled.message }
  const { battlefield } = assembled
  const left = projectCity(player, 0, battlefield, rules)
  if (!left.ok) return left
  const right = projectCity(opponent, 1, battlefield, rules)
  if (!right.ok) return right

  const buildings = [left.buildings, right.buildings] as const
  const issues = [...left.issues, ...right.issues]
  function base(field: Battlefield): PreparedBattleBase {
    return {
      cities: structuredClone(cities), rules, seed: rng.seed, battlefield: field,
      width: field.width, height: field.height, buildings,
    }
  }

  if (!procedural) {
    return { ok: true, context: freezeData<PreparedBattle>({ ...base(battlefield), mode: 'legacy', neutral: null, deployment: issues }) }
  }
  if (issues.length) {
    return { ok: false, code: 'invalid-deployment', issues, message: 'One or more military outputs cannot spawn a unit.' }
  }

  const plan = planPermanentEndpoints(battlefield, rules.territory.terrain, [left, right])
  if (!plan.ok) {
    return {
      ok: false, code: 'permanent-terrain-obstruction', headquartersWithoutApproach: plan.sides,
      message: 'Permanent terrain cuts off every approach to a headquarters.',
    }
  }
  const neutralRng = stream.derive('neutral')
  const endpoints = { endpoints: plan.endpoints, headquartersRoutes: plan.headquartersRoutes }
  const requiredRoutes = procedural.neutral.minRoutes
  const checked = fixed ? checkNeutralRoutes(battlefield, rules.territory.terrain, requiredRoutes, endpoints) : null
  if (checked && !checked.ok) return { ok: false, code: 'route-inspection-failed', cause: checked, message: checked.message }
  if (checked && !checked.connectivity.viable) {
    return {
      ok: false, code: 'permanent-terrain-obstruction', connectivity: checked.connectivity,
      message: 'Permanent terrain prevents the required routes between cities or from military outputs.',
    }
  }
  const generated = checked
    ? { ok: true as const, battlefield, connectivity: checked.connectivity, attempts: 0, reservedTiles: 0,
      composition: measureNeutralTerrain(battlefield) }
    : generateNeutralTerrain(battlefield, neutralRng, procedural.neutral, rules.territory.terrain, endpoints)
  if (!generated.ok) {
    if (generated.code === 'owned-obstruction' || generated.code === 'protected-neutral-obstruction' ||
        generated.code === 'fixed-obstruction') {
      const connectivity = generated.connectivity
      const message = connectivity?.outputsWithoutHeadquartersRoute?.length
        ? 'Permanent terrain prevents one or more military outputs from reaching an opposing headquarters approach.'
        : generated.message
      return { ok: false, code: 'permanent-terrain-obstruction', message, connectivity }
    }
    return { ok: false, code: 'neutral-generation-failed', message: generated.message, cause: generated }
  }

  try {
    validateBattlefieldMovement(generated.battlefield, rules.territory.terrain, rules)
  } catch (error) {
    if (!(error instanceof MovementCostOverflowError)) throw error
    return { ok: false, code: error.code, message: error.message }
  }

  const deployment = checkDeploymentRoutes(
    generated.battlefield, rules.territory.terrain, procedural.neutral.minRoutes, [left, right],
  )
  if (!deployment.ok) return { ok: false, code: 'route-inspection-failed', cause: deployment, message: deployment.message }
  return {
    ok: true,
    context: freezeData<PreparedBattle>({
      ...base(generated.battlefield),
      mode: 'procedural',
      neutral: {
        version: fixed ? (leftMap?.version ?? FULL_MAP_VERSION) : NEUTRAL_TERRAIN_VERSION,
        seed: fixed ? rng.seed : neutralRng.seed, params: procedural.neutral,
        attempts: generated.attempts, reservedTiles: generated.reservedTiles,
        composition: generated.composition, connectivity: generated.connectivity,
        headquartersApproaches: plan.approaches,
      },
      deployment: deployment.diagnostics,
    }),
  }
}

function projectCity(city: BattleCity, side: BattlefieldSide, battlefield: Battlefield, rules: SimRules) {
  const region = battlefield.cities[side]
  const occupied = new Set<number>()
  const ids = new Set<string>()
  const buildings: PreparedBuilding[] = []
  const issues: DeploymentIssue[] = []
  let headquarters: PreparedBuilding | undefined

  function invalid(buildingId: string, message: string, cell?: Cell): BattlePreparationFailure {
    return { ok: false, code: 'invalid-footprint', side, buildingId, message, ...(cell ? { cell } : {}) }
  }

  for (const building of city.buildings) {
    const { id, kind, rot, facing, x, y, w, h } = building
    if (!Object.hasOwn(rules.config.buildings, kind) || ids.has(id) ||
        !Number.isInteger(rot) || rot < 0 || rot > 3 || !Number.isInteger(facing) || facing < 0 || facing > 3 ||
        !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
      return invalid(id, 'A building has an unknown kind, duplicate id, or invalid placement.')
    }
    ids.add(id)
    const expected = new Set(cellsFor(kind, x, y, rot, rules).map(cell => coordKey(cell.x, cell.y)))
    if (building.cells.length !== expected.size) return invalid(id, 'Occupied cells do not match the placed footprint.')
    for (const cell of building.cells) {
      if (!Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.y) || !expected.delete(coordKey(cell.x, cell.y))) {
        return invalid(id, 'Occupied cells do not match the placed footprint.')
      }
    }

    const world = localToWorldBuilding(region, building.cells)
    if (world.w !== w || world.h !== h) return invalid(id, 'Building bounds do not match the occupied cells.')
    for (const cell of world.cells) {
      const index = battlefield.indexOf(cell)
      if (index === undefined || battlefield.cellAt(cell)?.owner !== side || occupied.has(index)) {
        return invalid(id, 'A projected building cell is outside its owned land or overlaps another building.', cell)
      }
      occupied.add(index)
    }
    if (rules.territory.mode === 'procedural') {
      const block = constructionBlock(city.territory, kind, building.cells, rules)
      if (block) return invalid(id, block.message, block.at && localToWorldCell(region, block.at))
    }

    const centroid = world.cells.reduce((sum, cell) => ({
      x: sum.x + cell.x + 0.5, y: sum.y + cell.y + 0.5,
    }), { x: 0, y: 0 })
    centroid.x /= world.cells.length
    centroid.y /= world.cells.length
    const { cells, ...bounds } = world
    const localOutput = isMilitaryKind(rules, kind) ? resolvedOutput(building, rules) : null
    const projected = { id, cells, bounds, centroid, output: localToWorldOutput(region, localOutput) }
    if (isHeadquartersKind(kind)) {
      if (headquarters) return { ok: false, code: 'invalid-headquarters', side, message: 'A city must have exactly one headquarters.' } as const
      headquarters = projected
    }
    buildings.push(projected)
  }
  if (!headquarters) return { ok: false, code: 'invalid-headquarters', side, message: 'A city must have exactly one headquarters.' } as const

  for (let i = 0; i < buildings.length; i++) {
    const source = city.buildings[i]
    if (!isMilitaryKind(rules, source.kind)) continue
    const worldCell = buildings[i].output?.cell ?? null
    const localCell = worldCell ? worldToLocalCell(region, worldCell) : null
    const index = worldCell ? battlefield.indexOf(worldCell) : undefined
    let issue: FacingIssue | null
    if (rules.territory.mode === 'legacy') {
      // An out-of-city output can lie inside the legacy lane. Ready still checks city bounds.
      const { localBounds: box } = region
      issue = !localCell || localCell.x < box.x || localCell.x >= box.x + box.w ||
        localCell.y < box.y || localCell.y >= box.y + box.h ? 'bounds' : null
    } else {
      issue = !localCell || index === undefined ? 'bounds' : outputLandIssue(city.territory, localCell, rules)
    }
    if (!issue && index === undefined) issue = 'bounds'
    if (!issue && index !== undefined) {
      const terrain = battlefield.terrainAtIndex(index)!
      if (!isTraversable(rules.territory.terrain, terrain)) issue = 'impassable'
      else if (occupied.has(index)) issue = 'occupied'
    }
    if (issue) issues.push({ side, buildingId: source.id, issue, localCell, worldCell })
  }
  return { ok: true, buildings, headquarters, occupied, issues } as const
}

function freezeData<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeData(child)
    Object.freeze(value)
  }
  return value
}
