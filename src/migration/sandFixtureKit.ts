import type { Battlefield } from '../battlefield'
import { assemblePainted } from '../battlefield/navigation/devFixtures'
import { generateNavigationMasks, ordinaryAdvancePermitted, type NavigationBuilding } from '../battlefield/navigation'
import { PROVISIONAL_FOREST_POLICY } from '../battlefield/ranged'
import type { TerrainKind } from '../territory'
import type { SimRules } from '../sim/rules'
import { planCandidates } from '../sim/sandCombat/candidates'
import { cellIndex } from '../sim/sandCombat/geometry'
import { buildLaneObjectiveIndex } from '../sim/sandCombat/laneObjectives'
import { selectAim } from '../sim/sandCombat/targets'
import { stepSandCombat } from '../sim/sandCombat/step'
import {
  blankMemory,
  type SandCombatBuilding,
  type SandCombatCell,
  type SandCombatField,
  type SandCombatUnit,
  type SandMemory,
  type SandUnitMemory,
} from '../sim/sandCombat/types'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain'
const TICK = 0.05
const RANGED = { table: PROVISIONAL_TERRAIN_TABLE, forestPolicy: PROVISIONAL_FOREST_POLICY } as const

export type PaintedLayout = Readonly<{
  playerWidth: number
  mapHeight: number
  enemyWidth: number
  neutralWidth: number
}>

export type SandScenarioPortableInput = {
  readonly paintedLayout?: PaintedLayout
  readonly simulation: {
    readonly tickDt: number
    readonly tick: number
    readonly durationTicks: number | null
    readonly combatRules: string
    readonly combatRevision: number
    readonly forwardRouteMissing: readonly [boolean, boolean]
    readonly debug?: boolean
  }
  readonly battlefield: {
    readonly width: number
    readonly height: number
    readonly cells: readonly {
      readonly x: number
      readonly y: number
      readonly terrain: string
      readonly region: string
      readonly owner: number | null
      readonly city: number | null
    }[]
  }
  readonly navigation: ReturnType<typeof serializeMasksForFixture>
  readonly hqBands: readonly unknown[]
  readonly units: readonly SandCombatUnit[]
  readonly buildings: readonly SandCombatBuilding[]
  readonly memory: ReturnType<typeof serializeSandMemory>
  readonly movementPlanning: ReturnType<typeof movementPlanningSnapshot>
}

export function paintedMap(
  layout: PaintedLayout,
  paint: (x: number, y: number) => TerrainKind = () => 'grass',
): Battlefield {
  return assemblePainted(layout.playerWidth, layout.mapHeight, layout.enemyWidth, layout.neutralWidth, paint)
}

export function serializeBattlefieldCells(map: Battlefield) {
  const cells: {
    x: number
    y: number
    terrain: string
    region: string
    owner: number | null
    city: number | null
  }[] = []
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const cell = map.cellAt({ x, y })
      if (!cell) continue
      cells.push({
        x,
        y,
        terrain: cell.terrain,
        region: cell.region,
        owner: 'owner' in cell ? cell.owner : null,
        city: 'city' in cell ? cell.city : null,
      })
    }
  }
  return { width: map.width, height: map.height, cells }
}

export function serializeSandMemory(memory: SandMemory) {
  return [...memory.entries()]
    .sort(([left], [right]) => left - right)
    .map(([unitId, row]) => serializeUnitMemory(unitId, row))
}

export function deserializeSandMemory(serialized: ReturnType<typeof serializeSandMemory>): SandMemory {
  const memory: SandMemory = new Map()
  for (const row of serialized) {
    memory.set(row.unitId, {
      prevX: row.prevX,
      prevY: row.prevY,
      hasPrev: row.hasPrev,
      pursuitKey: row.pursuitKey,
      failStreak: row.failStreak,
      quietUntil: new Map(row.quietUntil as [string, number][]),
      quietCell: new Map(row.quietCell as [string, string][]),
      quietAccess: new Map(row.quietAccess as [string, 'open' | 'temporary' | 'persistent'][]),
      repeatedFailures: row.repeatedFailures,
      excluded: row.excluded,
      behavior: row.behavior,
      ordinarySteps: row.ordinarySteps,
    })
  }
  return memory
}

export function battlefieldFromScenarioCells(
  layout: PaintedLayout,
  cells: readonly { x: number; y: number; terrain: TerrainKind | string }[],
) {
  const terrainAt = new Map(cells.map((cell) => [`${cell.x},${cell.y}`, cell.terrain as TerrainKind]))
  return paintedMap(layout, (x, y) => terrainAt.get(`${x},${y}`) ?? 'grass')
}

function serializeUnitMemory(unitId: number, row: SandUnitMemory) {
  return {
    unitId,
    prevX: row.prevX,
    prevY: row.prevY,
    hasPrev: row.hasPrev,
    pursuitKey: row.pursuitKey,
    failStreak: row.failStreak,
    quietUntil: [...row.quietUntil.entries()],
    quietCell: [...row.quietCell.entries()],
    quietAccess: [...row.quietAccess.entries()],
    repeatedFailures: row.repeatedFailures,
    excluded: row.excluded,
    behavior: row.behavior,
    ordinarySteps: row.ordinarySteps,
  }
}

export function serializeMasksForFixture(masks: SandCombatField['masks']) {
  return {
    revision: masks.revision,
    width: masks.width,
    height: masks.height,
    physicalBlocked: masks.physicalBlocked,
    enclosed: masks.enclosed,
    generalStrategicExclusion: masks.generalStrategicExclusion,
    generalNavigable: masks.generalNavigable,
    sides: masks.sides.map((side) => ({
      navigable: side.navigable,
      friendlyBuildingBlocked: side.friendlyBuildingBlocked,
      directionalExclusion: side.directionalExclusion,
      advancePermitted: side.advancePermitted,
      openingDistanceUp: side.openingDistanceUp,
      openingDistanceDown: side.openingDistanceDown,
    })),
    diagnostics: masks.diagnostics,
  }
}

export function sandUnitFromRules(
  rules: SimRules,
  kind: string,
  id: number,
  side: 0 | 1,
  cell: SandCombatCell,
  patch: Partial<SandCombatUnit> = {},
): SandCombatUnit {
  const spec = rules.config.units[kind as keyof typeof rules.config.units]
  if (!spec) throw new Error(`Missing unit ${kind}.`)
  return {
    id,
    side,
    order: spec.order,
    kind,
    peelToUnits: spec.peelToUnits ?? false,
    attackBuildings: spec.attackBuildings ?? true,
    attackRange: spec.attackRange ?? 1,
    acquisitionRange: spec.acquisitionRange ?? 3,
    attackKind: spec.attackKind ?? 'melee',
    cell,
    hp: spec.hp,
    cooldown: spec.interval,
    speed: spec.speed,
    damage: spec.damage,
    interval: spec.interval,
    moveAcc: 10,
    ...patch,
  }
}

export function sandBuilding(
  id: string,
  side: 0 | 1,
  cells: readonly SandCombatCell[],
  patch: Partial<SandCombatBuilding> = {},
): SandCombatBuilding {
  return { id, side, kind: 'wall', alive: true, cells, lootTarget: false, isWall: true, ...patch }
}

export function navigationBuilding(
  map: { indexOf(cell: SandCombatCell): number | undefined },
  building: SandCombatBuilding,
): NavigationBuilding {
  return {
    side: building.side,
    alive: building.alive,
    cells: building.cells.map((cell) => {
      const index = map.indexOf(cell)
      if (index === undefined) throw new Error(`Missing cell ${cell.x},${cell.y}`)
      return index
    }),
  }
}

export function makeSandField(
  map: Battlefield,
  navBuildings: readonly NavigationBuilding[] = [],
  options: {
    revision?: 1 | 2 | 3
    hqBands?: SandCombatField['hqBands']
    tick?: number
    forwardRouteMissing?: [boolean, boolean]
    debug?: boolean
  } = {},
): SandCombatField {
  const revision = options.revision ?? 3
  return {
    width: map.width,
    height: map.height,
    tick: options.tick ?? 0,
    tickDt: TICK,
    masks: generateNavigationMasks(map, PROVISIONAL_TERRAIN_TABLE, navBuildings, 1, []),
    battlefield: map,
    table: PROVISIONAL_TERRAIN_TABLE,
    rangedTerrain: RANGED,
    terrainAt: (index) => map.terrainAtIndex(index),
    departureCost: (index) => {
      const terrain = map.terrainAtIndex(index)
      if (!terrain) return Number.POSITIVE_INFINITY
      const movement = PROVISIONAL_TERRAIN_TABLE[terrain].movement
      if (movement.blocksMovement || movement.speedModifier <= 0) return Number.POSITIVE_INFINITY
      return 1 / movement.speedModifier
    },
    forwardRouteMissing: options.forwardRouteMissing ?? [false, false],
    debug: options.debug ?? false,
    revision,
    hqBands: options.hqBands ?? [{ minRow: 6, maxRow: 7 }, { minRow: 6, maxRow: 7 }],
  }
}

function buildWorldForPlanning(
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
) {
  const cells = new Map<number, SandCombatCell>(units.filter((unit) => unit.hp > 0).map((unit) => [unit.id, unit.cell]))
  const unitAt = new Map<number, number>()
  const byId = new Map<number, SandCombatUnit>()
  for (const unit of units) {
    if (unit.hp <= 0) continue
    byId.set(unit.id, unit)
    const cell = cells.get(unit.id) ?? unit.cell
    unitAt.set(cellIndex(field.width, cell.x, cell.y), unit.id)
  }
  const buildingAt = new Map<number, SandCombatBuilding>()
  for (const building of buildings) {
    if (!building.alive) continue
    for (const cell of building.cells) {
      buildingAt.set(cellIndex(field.width, cell.x, cell.y), building)
    }
  }
  const worldBase = {
    field,
    units,
    buildings,
    byId,
    unitAt,
    buildingAt,
    advance: [
      ordinaryAdvancePermitted(field.masks, 0),
      ordinaryAdvancePermitted(field.masks, 1),
    ] as const,
    cells,
  }
  return (field.revision ?? 1) >= 3
    ? { ...worldBase, laneObjectives: buildLaneObjectiveIndex(worldBase) }
    : worldBase
}

export function movementPlanningSnapshot(
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
  memory: SandMemory,
) {
  const world = buildWorldForPlanning(field, units, buildings)
  return units.filter((unit) => unit.hp > 0).map((unit) => {
    const row = memory.get(unit.id) ?? blankMemory()
    const aim = selectAim(world, unit, row, false)
    const plan = planCandidates(world, unit, aim, row)
    const budgetGain = unit.speed * field.tickDt
    return {
      unitId: unit.id,
      moveAcc: unit.moveAcc,
      movementBudgetGainPerTick: budgetGain,
      rankedSteps: plan.steps,
      behavior: plan.behavior,
      aimKey: aim?.key ?? null,
      centerward: plan.centerward,
      buildingFallback: plan.buildingFallback,
      bypass: plan.bypass,
      battlefieldRegion: plan.battlefieldRegion ?? null,
      hqAttractionEligible: plan.hqAttractionEligible ?? null,
      laneMin: plan.laneMin ?? null,
      laneMax: plan.laneMax ?? null,
      laneObjectiveSuppresses: plan.laneObjectiveSuppresses ?? null,
    }
  })
}

export function exportSandScenarioInput(
  rules: SimRules,
  layout: PaintedLayout | null,
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
  memory: SandMemory,
  extra: { durationTicks?: number; combatRules: string } ,
) {
  return {
    simulation: {
      tickDt: field.tickDt,
      tick: field.tick,
      durationTicks: extra.durationTicks ?? null,
      combatRules: extra.combatRules,
      combatRevision: field.revision ?? 1,
      forwardRouteMissing: field.forwardRouteMissing,
      debug: field.debug,
    },
    ...(layout ? { paintedLayout: layout } : {}),
    battlefield: serializeBattlefieldCells(field.battlefield),
    navigation: serializeMasksForFixture(field.masks),
    hqBands: field.hqBands ?? [null, null],
    units,
    buildings,
    memory: serializeSandMemory(memory),
    movementPlanning: movementPlanningSnapshot(field, units, buildings, memory),
    configRef: {
      units: 'manifest.configDocument.units',
      buildings: 'manifest.configDocument.buildings',
      terrainTable: 'manifest.configDocument.territory.terrain',
      sandConstants: 'manifest.sandConstants',
      fight: 'manifest.fight',
    },
    rulesConfig: {
      tick: rules.tick,
      duration: rules.duration,
    },
  }
}

export function cloneSandMemory(memory: SandMemory): SandMemory {
  return deserializeSandMemory(serializeSandMemory(memory))
}

export function runSandMarch(
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
  ticks: number,
  memory: SandMemory = new Map(),
) {
  let current = units.map((unit) => ({ ...unit }))
  const trace: SandCombatCell[][] = [current.map((unit) => unit.cell)]
  for (let tick = 0; tick < ticks; tick++) {
    const stepped = stepSandCombat(memory, { ...field, tick: field.tick + tick }, current, buildings)
    if (stepped.executionFailed) throw new Error(stepped.executionFailure ?? 'Sand step failed.')
    current = current.map((unit) => ({
      ...unit,
      cell: stepped.positions.get(unit.id) ?? unit.cell,
      moveAcc: stepped.moveAcc.get(unit.id) ?? unit.moveAcc,
      cooldown: stepped.cooldowns.get(unit.id) ?? unit.cooldown,
    }))
    trace.push(current.map((unit) => unit.cell))
  }
  return { trace, memory, finalUnits: current }
}

export function runSandStep(
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[],
  memory: SandMemory = new Map(),
) {
  const stepped = stepSandCombat(memory, field, units, buildings)
  return stepped
}

export function gapLaneMap(): Battlefield {
  const blocked = new Set([4, 5, 6])
  return paintedMap(
    { playerWidth: 8, mapHeight: 14, enemyWidth: 8, neutralWidth: 2 },
    (x, y) => (x === 4 && blocked.has(y) ? 'rock' : 'grass'),
  )
}