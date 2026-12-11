import type { UnitOrder, UnitRole } from '../balance'
import { cellsFootprint, isSolidRectangle, sameFootprint, footprintIssues, outputIssue, rectFootprint } from '../geometry/footprint'
import type { Footprint } from '../geometry/footprint'
import { isPlainObject } from '../snapshot/canonical'
import type { ConfigIssue } from './errors'
import { CONFIG_LIMITS, FLOW_INT32_MAX, FLOW_UNREACHABLE, MAX_SIM_TICKS, OPEN_TILE_COST } from './limits'
import { territoryRequiresUnitAttackFields, unitAttackFieldsDeclared, unitAttackFieldsPartial } from './unitAttackValidation'
import { validateTerritorySection } from './validateTerritory'
import { HEADQUARTERS_KIND, WALL_KIND } from './version'

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]{0,63}$/

const ROOT_KEYS = [
  'buildings',
  'fight',
  'grid',
  'keepOrigin',
  'lossesToEnd',
  'scarYield',
  'shop',
  'startGold',
  'stipend',
  'territory',
  'units',
  'upgrades',
  'winsToEnd',
] as const

const FIGHT_KEYS = [
  'avoidBreakCost',
  'breakCost',
  'duration',
  'engageRange',
  'meleeRange',
  'neutralTiles',
  'rangedEngageRange',
  'smashBreakCost',
  'tick',
  'towerNeutralReach',
  'unitSize',
] as const

const BUILDING_KEYS = [
  'base',
  'cells',
  'cost',
  'damage',
  'goldPulse',
  'h',
  'hp',
  'interval',
  'label',
  'loot',
  'output',
  'range',
  'scars',
  'shape',
  'spawnCount',
  'spawns',
  'upkeep',
  'upgradeOf',
  'w',
] as const

const UNIT_KEYS = [
  'acquisitionRange',
  'attackBuildings',
  'attackKind',
  'attackRange',
  'damage',
  'hp',
  'interval',
  'label',
  'order',
  'peelToUnits',
  'role',
  'speed',
] as const

const UNIT_ATTACK_KIND_SET = { melee: true, ranged: true } as const

const UPGRADE_KEYS = ['cost', 'into'] as const

const UNIT_ROLE_SET = {
  antiCav: true,
  assault: true,
  hq: true,
  raid: true,
  ranged: true,
  siege: true,
} as const satisfies Record<UnitRole, true>
const UNIT_ORDER_SET = {
  hunt: true,
  loot: true,
  rush: true,
  siege: true,
  smash: true,
} as const satisfies Record<UnitOrder, true>
const UNIT_ROLES = Object.keys(UNIT_ROLE_SET) as (keyof typeof UNIT_ROLE_SET)[]
const UNIT_ORDERS = Object.keys(UNIT_ORDER_SET) as (keyof typeof UNIT_ORDER_SET)[]
const UNIT_ATTACK_KINDS = Object.keys(UNIT_ATTACK_KIND_SET) as (keyof typeof UNIT_ATTACK_KIND_SET)[]

type NumRule = {
  integer?: boolean
  min?: number
  max?: number
  exclusiveMin?: boolean
}

type Maybe<T> = { status: 'absent' | 'invalid' } | { status: 'ok'; value: T }

type ParsedBuilding = {
  id: string
  /** Bounding width and height, derived from the footprint. Null when the footprint is unusable. */
  w: number | null
  h: number | null
  /** The resolved footprint. Null when it is unusable. */
  footprint: Footprint | null
  hasOutput: boolean
  spawns: Maybe<string>
  range: Maybe<number>
  goldPulse: Maybe<number>
  damage: Maybe<number>
  upkeep: Maybe<number>
  interval: Maybe<number>
  spawnCount: Maybe<number>
  base: boolean | null
  upgradeOf: Maybe<string>
  hasSpawns: boolean
  hasRange: boolean
  hasGold: boolean
}

type ParsedUpgrade = {
  into: string
  cost: number
}

const absent: Maybe<never> = { status: 'absent' }

/**
 * Structural checks for a schema 1 body. An empty list means the value is valid.
 * The input is not mutated. Unknown fields are errors, so a typo is not ignored.
 */
export function validateConfig(value: unknown): readonly ConfigIssue[] {
  const issues: ConfigIssue[] = []
  if (!isPlainObject(value)) {
    issues.push({ code: 'type', path: '$', message: 'Configuration must be an object.' })
    return Object.freeze(issues)
  }
  rejectUnknown(value, ROOT_KEYS, issues)
  const grid = requireNumber(value, 'grid', issues, { integer: true, min: CONFIG_LIMITS.grid.min, max: CONFIG_LIMITS.grid.max })
  requireNumber(value, 'startGold', issues, { min: CONFIG_LIMITS.gold.min, max: CONFIG_LIMITS.gold.max })
  requireNumber(value, 'stipend', issues, { min: CONFIG_LIMITS.gold.min, max: CONFIG_LIMITS.gold.max })
  requireNumber(value, 'scarYield', issues, { min: CONFIG_LIMITS.fraction.min, max: CONFIG_LIMITS.fraction.max })
  requireNumber(value, 'winsToEnd', issues, { integer: true, min: CONFIG_LIMITS.caps.min, max: CONFIG_LIMITS.caps.max })
  requireNumber(value, 'lossesToEnd', issues, { integer: true, min: CONFIG_LIMITS.caps.min, max: CONFIG_LIMITS.caps.max })
  const origin = readOrigin(value, issues)
  readShop(value, issues)
  const fight = readFight(value, issues)
  const units = readUnits(value, issues, territoryRequiresUnitAttackFields(value.territory))
  const schema2 = Object.prototype.hasOwnProperty.call(value, 'territory')
  const buildings = readBuildings(value, issues, grid, schema2)
  const upgrades = readUpgrades(value, issues)
  if (Object.prototype.hasOwnProperty.call(value, 'territory')) validateTerritorySection(value.territory, buildings, issues)
  if (fight.breakCost !== null && fight.smash !== null && fight.breakCost !== fight.smash) {
    issues.push({
      code: 'contradiction',
      path: 'fight.breakCost',
      message: 'fight.breakCost must equal fight.smashBreakCost. breakCost is the unused alias of smashBreakCost.',
    })
  }
  if (grid !== null && fight.neutral !== null && fight.smash !== null && fight.avoid !== null) {
    checkFlowDistance(issues, grid, fight.neutral, fight.smash, fight.avoid)
  }
  if (fight.duration !== null && fight.tick !== null) checkTickCount(issues, fight.duration, fight.tick)
  relate(issues, grid, origin, units, buildings, upgrades)
  return Object.freeze(issues)
}

function relate(
  issues: ConfigIssue[],
  grid: number | null,
  origin: { x: number; y: number } | null,
  units: ReadonlySet<string> | null,
  buildings: ReadonlyMap<string, ParsedBuilding> | null,
  upgrades: ReadonlyMap<string, readonly ParsedUpgrade[]> | null,
): void {
  if (!buildings || !units || !upgrades) return
  const keep = buildings.get(HEADQUARTERS_KIND)
  if (keep && grid !== null && origin && keep.w !== null && keep.h !== null) {
    if (origin.x + keep.w > grid || origin.y + keep.h > grid) {
      issues.push({
        code: 'contradiction',
        path: 'keepOrigin',
        message: `keep at keepOrigin (${origin.x}, ${origin.y}) with footprint ${keep.w}×${keep.h} does not fit on a ${grid}×${grid} grid.`,
      })
    }
  }
  for (const [id, building] of buildings) {
    checkClass(issues, id, building, units)
    checkSpecialization(issues, id, building, buildings, upgrades)
  }
  const claimed = new Map<string, string>()
  for (const [base, options] of upgrades) {
    if (!buildings.has(base)) {
      issues.push({
        code: 'reference',
        path: `upgrades.${base}`,
        message: `upgrades.${base} refers to unknown building "${base}".`,
      })
    }
    const parent = buildings.get(base)
    const seen = new Set<string>()
    options.forEach((option, index) => {
      const path = `upgrades.${base}[${index}].into`
      if (seen.has(option.into)) {
        issues.push({
          code: 'duplicate',
          path,
          message: `${path} repeats specialization "${option.into}".`,
        })
      } else if (claimed.has(option.into)) {
        issues.push({
          code: 'duplicate',
          path,
          message: `${path} names "${option.into}", which is already an upgrade of ${claimed.get(option.into)}.`,
        })
      } else {
        claimed.set(option.into, base)
      }
      seen.add(option.into)
      if (option.into === HEADQUARTERS_KIND) {
        issues.push({
          code: 'contradiction',
          path,
          message: `${path} cannot specialize a building into ${HEADQUARTERS_KIND}.`,
        })
      }
      const target = buildings.get(option.into)
      if (!target) {
        issues.push({
          code: 'reference',
          path,
          message: `${path} refers to unknown building "${option.into}".`,
        })
        return
      }
      if (target.upgradeOf.status === 'ok' && target.upgradeOf.value !== base) {
        issues.push({
          code: 'contradiction',
          path,
          message: `${path} names "${option.into}", whose upgradeOf is "${target.upgradeOf.value}" rather than "${base}".`,
        })
      }
      if (target.upgradeOf.status === 'absent') {
        issues.push({
          code: 'contradiction',
          path,
          message: `${path} names "${option.into}", which does not set upgradeOf to "${base}".`,
        })
      }
      if (parent && parent.footprint && target.footprint && !sameFootprint(parent.footprint, target.footprint)) {
        issues.push({
          code: 'contradiction',
          path: `buildings.${option.into}`,
          message: footprintMismatch(option.into, target, base, parent),
        })
      }
    })
  }
}

function footprintText(building: ParsedBuilding): string {
  return `${building.w}×${building.h}`
}

function footprintMismatch(into: string, target: ParsedBuilding, base: string, parent: ParsedBuilding): string {
  const rects = target.footprint!.cells.length === target.w! * target.h! && parent.footprint!.cells.length === parent.w! * parent.h!
  const sizes = rects ? `footprint ${footprintText(target)} does not match ${base} footprint ${footprintText(parent)}` : `occupied cells or output do not match ${base}`
  return `buildings.${into} ${sizes}. Specializations keep the base footprint.`
}

function checkClass(issues: ConfigIssue[], id: string, building: ParsedBuilding, units: ReadonlySet<string>): void {
  const markers = Number(building.hasSpawns) + Number(building.hasRange) + Number(building.hasGold)
  if (markers > 1) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}`,
      message: `buildings.${id} sets more than one of spawns, range, and goldPulse. Those markers are mutually exclusive.`,
    })
  }
  if (building.hasOutput && !building.hasSpawns) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.output`,
      message: `buildings.${id}.output needs spawns. Only a military building has an output tile.`,
    })
  }
  if (
    building.hasSpawns &&
    !building.hasOutput &&
    building.footprint &&
    !isSolidRectangle(building.footprint)
  ) {
    issues.push({
      code: 'required',
      path: `buildings.${id}.output`,
      message: `buildings.${id}.output is required. An irregular military footprint has no midpoint to calculate.`,
    })
  }
  if (id === HEADQUARTERS_KIND && markers > 0) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}`,
      message: `buildings.${id} cannot produce units, pulse gold, or attack. It is only the headquarters.`,
    })
  }
  if (id === WALL_KIND && markers > 0) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}`,
      message: `buildings.${id} is the obstacle kind and cannot also be an economy, military, or tower building.`,
    })
  }
  if (building.spawnCount.status !== 'absent' && !building.hasSpawns) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.spawnCount`,
      message: `buildings.${id}.spawnCount is set without spawns. spawnCount is the military batch size.`,
    })
  }
  if (building.upkeep.status !== 'absent' && !building.hasSpawns) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.upkeep`,
      message: `buildings.${id}.upkeep is set without spawns. upkeep is the gold paid when a military pulse fires.`,
    })
  }
  if (building.damage.status !== 'absent' && !building.hasRange) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.damage`,
      message: `buildings.${id}.damage is set without range. Building damage is tower damage.`,
    })
  }
  if (building.spawns.status === 'ok' && !units.has(building.spawns.value)) {
    issues.push({
      code: 'reference',
      path: `buildings.${id}.spawns`,
      message: `buildings.${id}.spawns refers to unknown unit "${building.spawns.value}".`,
    })
  }
  if (markers !== 1) return
  if (building.hasSpawns && building.spawns.status === 'ok') {
    requireCompanion(issues, building.interval, `buildings.${id}.interval`, 'spawns')
    requireCompanion(issues, building.upkeep, `buildings.${id}.upkeep`, 'spawns')
  }
  if (building.hasRange && building.range.status === 'ok') {
    requireCompanion(issues, building.interval, `buildings.${id}.interval`, 'range')
    requireCompanion(issues, building.damage, `buildings.${id}.damage`, 'range')
  }
  if (building.hasGold && building.goldPulse.status === 'ok') {
    requireCompanion(issues, building.interval, `buildings.${id}.interval`, 'goldPulse')
  }
}

function requireCompanion<T>(issues: ConfigIssue[], field: Maybe<T>, path: string, marker: string): void {
  if (field.status === 'absent') {
    issues.push({
      code: 'required',
      path,
      message: `${path} is required when ${marker} is set.`,
    })
  }
}

function checkSpecialization(
  issues: ConfigIssue[],
  id: string,
  building: ParsedBuilding,
  buildings: ReadonlyMap<string, ParsedBuilding>,
  upgrades: ReadonlyMap<string, readonly ParsedUpgrade[]>,
): void {
  if (id === HEADQUARTERS_KIND && building.base === true) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.base`,
      message: `buildings.${id} cannot be a shop building. The run places the headquarters.`,
    })
  }
  if (building.upgradeOf.status !== 'ok') return
  const parentId = building.upgradeOf.value
  if (id === HEADQUARTERS_KIND) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.upgradeOf`,
      message: `buildings.${id} cannot be a specialization.`,
    })
  }
  if (building.base === true) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}`,
      message: `buildings.${id} cannot be a shop base and a specialization.`,
    })
  }
  if (parentId === id) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.upgradeOf`,
      message: `buildings.${id}.upgradeOf cannot name itself.`,
    })
  }
  if (!buildings.has(parentId)) {
    issues.push({
      code: 'reference',
      path: `buildings.${id}.upgradeOf`,
      message: `buildings.${id}.upgradeOf refers to unknown building "${parentId}".`,
    })
    return
  }
  const parent = buildings.get(parentId)
  if (parent && parent.upgradeOf.status === 'ok') {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.upgradeOf`,
      message: `buildings.${id}.upgradeOf chains through "${parentId}", which is itself a specialization. Schema 1 upgrades are one step.`,
    })
  }
  const listed = upgrades.get(parentId)?.some((option) => option.into === id) ?? false
  if (!listed) {
    issues.push({
      code: 'contradiction',
      path: `buildings.${id}.upgradeOf`,
      message: `buildings.${id}.upgradeOf is "${parentId}", but upgrades.${parentId} does not list it.`,
    })
  }
}

function readOrigin(record: Record<string, unknown>, issues: ConfigIssue[]): { x: number; y: number } | null {
  const value = requireObject(record, 'keepOrigin', issues)
  if (!value) return null
  rejectUnknown(value, ['x', 'y'], issues, 'keepOrigin')
  const x = requireNumber(value, 'x', issues, { integer: true, min: CONFIG_LIMITS.origin.min, max: CONFIG_LIMITS.origin.max }, 'keepOrigin')
  const y = requireNumber(value, 'y', issues, { integer: true, min: CONFIG_LIMITS.origin.min, max: CONFIG_LIMITS.origin.max }, 'keepOrigin')
  if (x === null || y === null) return null
  return { x, y }
}

function readShop(record: Record<string, unknown>, issues: ConfigIssue[]): void {
  const value = requireObject(record, 'shop', issues)
  if (!value) return
  rejectUnknown(value, ['moveFeeFraction'], issues, 'shop')
  requireNumber(
    value,
    'moveFeeFraction',
    issues,
    { min: CONFIG_LIMITS.fraction.min, max: CONFIG_LIMITS.fraction.max },
    'shop',
  )
}

type ParsedFight = {
  breakCost: number | null
  smash: number | null
  avoid: number | null
  tick: number | null
  duration: number | null
  neutral: number | null
}

function readFight(record: Record<string, unknown>, issues: ConfigIssue[]): ParsedFight {
  const empty: ParsedFight = { breakCost: null, smash: null, avoid: null, tick: null, duration: null, neutral: null }
  const value = requireObject(record, 'fight', issues)
  if (!value) return empty
  rejectUnknown(value, FIGHT_KEYS, issues, 'fight')
  const step = { integer: true, min: CONFIG_LIMITS.stepCost.min, max: CONFIG_LIMITS.stepCost.max }
  const distance = { exclusiveMin: true, min: CONFIG_LIMITS.distance.minExclusive, max: CONFIG_LIMITS.distance.max }
  requireNumber(
    value,
    'unitSize',
    issues,
    { exclusiveMin: true, min: CONFIG_LIMITS.unitSize.minExclusive, max: CONFIG_LIMITS.unitSize.max },
    'fight',
  )
  requireNumber(value, 'engageRange', issues, distance, 'fight')
  requireNumber(value, 'rangedEngageRange', issues, distance, 'fight')
  requireNumber(value, 'meleeRange', issues, distance, 'fight')
  requireNumber(value, 'towerNeutralReach', issues, { min: CONFIG_LIMITS.reach.min, max: CONFIG_LIMITS.reach.max }, 'fight')
  return {
    breakCost: requireNumber(value, 'breakCost', issues, step, 'fight'),
    smash: requireNumber(value, 'smashBreakCost', issues, step, 'fight'),
    avoid: requireNumber(value, 'avoidBreakCost', issues, step, 'fight'),
    tick: requireNumber(value, 'tick', issues, { exclusiveMin: true, min: CONFIG_LIMITS.tick.minExclusive }, 'fight'),
    duration: requireNumber(value, 'duration', issues, { exclusiveMin: true, min: CONFIG_LIMITS.duration.minExclusive }, 'fight'),
    neutral: requireNumber(
      value,
      'neutralTiles',
      issues,
      { integer: true, min: CONFIG_LIMITS.neutralTiles.min, max: CONFIG_LIMITS.neutralTiles.max },
      'fight',
    ),
  }
}

/**
 * Cells a path can cross on the lane, excluding one goal cell.
 * Width is city + neutral + city. Height is the city grid.
 */
export function lanePathSteps(grid: number, neutralTiles: number): number {
  return (grid + neutralTiles + grid) * grid - 1
}

/** Largest positive integer break cost whose worst-case path still fits. */
export function maxBreakCost(grid: number, neutralTiles: number): number {
  const steps = lanePathSteps(grid, neutralTiles)
  const sentinel = Math.floor((FLOW_UNREACHABLE - 1) / steps)
  const int32 = Math.floor(FLOW_INT32_MAX / steps)
  return Math.min(sentinel, int32)
}

/**
 * True when `steps` edges of `edge` sum to more than `limit`.
 * `limit` is the largest sum that is still representable.
 */
export function accumulatedExceeds(steps: number, edge: number, limit: number): boolean {
  if (edge > limit) return true
  if (steps <= 0) return false
  return steps > Math.floor(limit / edge)
}

function checkFlowDistance(
  issues: ConfigIssue[],
  grid: number,
  neutral: number,
  smash: number,
  avoid: number,
): void {
  const steps = lanePathSteps(grid, neutral)
  const edge = Math.max(OPEN_TILE_COST, smash, avoid)
  const exceedsSentinel = accumulatedExceeds(steps, edge, FLOW_UNREACHABLE - 1)
  const exceedsInt32 = accumulatedExceeds(steps, edge, FLOW_INT32_MAX)
  if (!exceedsSentinel && !exceedsInt32) return
  const path = avoid > smash ? 'fight.avoidBreakCost' : 'fight.smashBreakCost'
  const width = grid + neutral + grid
  issues.push({
    code: 'contradiction',
    path,
    message: `${path} of ${edge} can sum to more than a flow field can store over ${steps} steps on a ${width}×${grid} lane. Distances live in an Int32Array (at most ${FLOW_INT32_MAX}) and a distance of ${FLOW_UNREACHABLE} or more is unreachable.`,
  })
}

function checkTickCount(issues: ConfigIssue[], duration: number, tick: number): void {
  const ratio = duration / tick
  const ticks = Number.isFinite(ratio) ? Math.round(ratio) : Number.POSITIVE_INFINITY
  if (Number.isSafeInteger(ticks) && ticks >= 1 && ticks <= MAX_SIM_TICKS) return
  const shown = Number.isFinite(ticks) ? String(ticks) : 'a non-finite count'
  issues.push({
    code: 'contradiction',
    path: 'fight.duration',
    message: `fight.duration ${duration} and fight.tick ${tick} round to ${shown} ticks. The fight loop runs Math.round(duration / tick) iterations, from 1 to ${MAX_SIM_TICKS}.`,
  })
}

function readUnits(
  record: Record<string, unknown>,
  issues: ConfigIssue[],
  requireAttackFields: boolean,
): ReadonlySet<string> | null {
  const value = requireObject(record, 'units', issues)
  if (!value) return null
  const ids = new Set<string>()
  for (const id of Object.keys(value)) {
    const path = `units.${id}`
    if (!IDENTIFIER.test(id)) {
      issues.push({
        code: 'type',
        path,
        message: `${path} must use an identifier of letters and digits, starting with a letter.`,
      })
      continue
    }
    const spec = value[id]
    if (!isPlainObject(spec)) {
      issues.push({ code: 'type', path, message: `${path} must be an object.` })
      continue
    }
    ids.add(id)
    rejectUnknown(spec, UNIT_KEYS, issues, path)
    requireNumber(spec, 'hp', issues, { exclusiveMin: true, min: CONFIG_LIMITS.hp.minExclusive, max: CONFIG_LIMITS.hp.max }, path)
    requireNumber(spec, 'damage', issues, { min: CONFIG_LIMITS.stat.min, max: CONFIG_LIMITS.stat.max }, path)
    requireNumber(
      spec,
      'interval',
      issues,
      { exclusiveMin: true, min: CONFIG_LIMITS.interval.minExclusive, max: CONFIG_LIMITS.interval.max },
      path,
    )
    requireNumber(spec, 'speed', issues, { exclusiveMin: true, min: CONFIG_LIMITS.speed.minExclusive, max: CONFIG_LIMITS.speed.max }, path)
    requireEnum(spec, 'role', issues, UNIT_ROLES, path)
    requireEnum(spec, 'order', issues, UNIT_ORDERS, path)
    requireBoolean(spec, 'peelToUnits', issues, path)
    requireBoolean(spec, 'attackBuildings', issues, path)
    if (unitAttackFieldsPartial(spec)) {
      issues.push({
        code: 'contradiction',
        path,
        message: `${path} must declare attackKind, attackRange and acquisitionRange together or omit all three.`,
      })
    }
    const declareAttack = requireAttackFields || unitAttackFieldsDeclared(spec)
    if (declareAttack) {
      requireEnum(spec, 'attackKind', issues, UNIT_ATTACK_KINDS, path)
      requireNumber(
        spec,
        'attackRange',
        issues,
        { integer: true, min: CONFIG_LIMITS.reach.min + 1, max: CONFIG_LIMITS.distance.max },
        path,
      )
      requireNumber(
        spec,
        'acquisitionRange',
        issues,
        { exclusiveMin: true, min: CONFIG_LIMITS.distance.minExclusive, max: CONFIG_LIMITS.distance.max },
        path,
      )
    }
    requireLabel(spec, 'label', issues, path)
  }
  return ids
}

function readBuildings(
  record: Record<string, unknown>,
  issues: ConfigIssue[],
  grid: number | null,
  schema2: boolean,
): ReadonlyMap<string, ParsedBuilding> | null {
  const value = requireObject(record, 'buildings', issues)
  if (!value) return null
  if (!Object.prototype.hasOwnProperty.call(value, HEADQUARTERS_KIND)) {
    issues.push({
      code: 'required',
      path: `buildings.${HEADQUARTERS_KIND}`,
      message: `buildings.${HEADQUARTERS_KIND} is required.`,
    })
  }
  const buildings = new Map<string, ParsedBuilding>()
  for (const id of Object.keys(value)) {
    const path = `buildings.${id}`
    if (!IDENTIFIER.test(id)) {
      issues.push({
        code: 'type',
        path,
        message: `${path} must use an identifier of letters and digits, starting with a letter.`,
      })
      continue
    }
    const spec = value[id]
    if (!isPlainObject(spec)) {
      issues.push({ code: 'type', path, message: `${path} must be an object.` })
      continue
    }
    rejectUnknown(spec, BUILDING_KEYS, issues, path)
    const footprint = readFootprint(spec, issues, path, schema2)
    const w = footprint?.w ?? null
    const h = footprint?.h ?? null
    requireNumber(spec, 'cost', issues, { min: CONFIG_LIMITS.gold.min, max: CONFIG_LIMITS.gold.max }, path)
    requireNumber(spec, 'hp', issues, { exclusiveMin: true, min: CONFIG_LIMITS.hp.minExclusive, max: CONFIG_LIMITS.hp.max }, path)
    requireNumber(spec, 'loot', issues, { min: CONFIG_LIMITS.stat.min, max: CONFIG_LIMITS.stat.max }, path)
    requireBoolean(spec, 'scars', issues, path)
    requireLabel(spec, 'label', issues, path)
    const parsed = readBuildingExtras(spec, issues, path, id, footprint)
    buildings.set(id, parsed)
    if (grid !== null && w !== null && h !== null && (w > grid || h > grid)) {
      issues.push({
        code: 'contradiction',
        path,
        message: `${path} footprint ${w}×${h} does not fit on a grid of ${grid}.`,
      })
    }
  }
  return buildings
}

const EXPLICIT_ONLY_KEYS = ['cells', 'output'] as const

/**
 * Footprint of one building. `shape: "rect"` states `w` and `h`. `shape: "cells"` lists
 * the occupied local tiles and states no size, because the bounding size is derived.
 * Explicit footprints and authored outputs belong to schema 2 documents: a schema 1
 * body has none, and reading it never changes what it means.
 */
function readFootprint(spec: Record<string, unknown>, issues: ConfigIssue[], path: string, schema2: boolean): Footprint | null {
  const shapePath = `${path}.shape`
  if (!Object.prototype.hasOwnProperty.call(spec, 'shape')) {
    issues.push({ code: 'required', path: shapePath, message: `${shapePath} is required.` })
    return null
  }
  const explicit = spec.shape === 'cells'
  if (explicit && !schema2) {
    issues.push({
      code: 'type',
      path: shapePath,
      message: `${shapePath} must be "rect". Explicit cell footprints need a schema 2 document with a territory section.`,
    })
    return null
  }
  if (spec.shape !== 'rect' && !explicit) {
    issues.push({ code: 'type', path: shapePath, message: `${shapePath} must be "rect" or "cells".` })
    return null
  }
  if (!schema2) {
    for (const key of EXPLICIT_ONLY_KEYS) {
      if (Object.prototype.hasOwnProperty.call(spec, key)) {
        issues.push({
          code: 'unknown-field',
          path: `${path}.${key}`,
          message: `${path}.${key} needs a schema 2 document with a territory section.`,
        })
      }
    }
  }
  let footprint: Footprint | null = explicit ? readCells(spec, issues, path) : readRect(spec, issues, path)
  if (footprint && Object.prototype.hasOwnProperty.call(spec, 'output') && schema2) {
    footprint = readOutput(spec, footprint, issues, path)
  }
  return footprint
}

function readRect(spec: Record<string, unknown>, issues: ConfigIssue[], path: string): Footprint | null {
  const limit = { integer: true, min: CONFIG_LIMITS.footprint.min, max: CONFIG_LIMITS.footprint.max }
  const w = requireNumber(spec, 'w', issues, limit, path)
  const h = requireNumber(spec, 'h', issues, limit, path)
  if (Object.prototype.hasOwnProperty.call(spec, 'cells')) {
    issues.push({ code: 'contradiction', path: `${path}.cells`, message: `${path}.cells belongs to shape "cells". A rect states w and h.` })
  }
  return w === null || h === null ? null : rectFootprint(w, h)
}

function readCells(spec: Record<string, unknown>, issues: ConfigIssue[], path: string): Footprint | null {
  for (const key of ['w', 'h']) {
    if (Object.prototype.hasOwnProperty.call(spec, key)) {
      issues.push({
        code: 'contradiction',
        path: `${path}.${key}`,
        message: `${path}.${key} is derived from cells and cannot be stated for shape "cells".`,
      })
    }
  }
  const cellsPath = `${path}.cells`
  if (!Object.prototype.hasOwnProperty.call(spec, 'cells')) {
    issues.push({ code: 'required', path: cellsPath, message: `${cellsPath} is required.` })
    return null
  }
  const cells = spec.cells
  if (!Array.isArray(cells) || !isDense(cells)) {
    issues.push({ code: 'type', path: cellsPath, message: `${cellsPath} must be an array of {x, y} cells.` })
    return null
  }
  let shaped = true
  cells.forEach((cell, index) => {
    if (!isPlainObject(cell)) {
      shaped = false
      issues.push({ code: 'type', path: `${cellsPath}[${index}]`, message: `${cellsPath}[${index}] must be an object with x and y.` })
      return
    }
    rejectUnknown(cell, ['x', 'y'], issues, `${cellsPath}[${index}]`)
  })
  if (!shaped) return null
  const problem = footprintIssues(cells)[0]
  if (problem) {
    const code = problem.code === 'coordinate' ? 'integer' : problem.code === 'limit' ? 'range' : problem.code === 'duplicate' ? 'duplicate' : 'contradiction'
    issues.push({ code, path: cellsPath, message: `${cellsPath}: ${problem.message}` })
    return null
  }
  return cellsFootprint(cells as { x: number; y: number }[])
}

function readOutput(spec: Record<string, unknown>, footprint: Footprint, issues: ConfigIssue[], path: string): Footprint {
  const outputPath = `${path}.output`
  const output = spec.output
  if (!isPlainObject(output)) {
    issues.push({ code: 'type', path: outputPath, message: `${outputPath} must be an object with x, y and facing.` })
    return footprint
  }
  rejectUnknown(output, ['facing', 'x', 'y'], issues, outputPath)
  const problem = outputIssue(footprint.cells, output)
  if (problem) {
    issues.push({ code: 'contradiction', path: outputPath, message: `${outputPath}: ${problem.message}` })
    return footprint
  }
  const anchor = output as { x: number; y: number; facing: 0 | 1 | 2 | 3 }
  return cellsFootprint(footprint.cells, { x: anchor.x, y: anchor.y, facing: anchor.facing })
}

function readBuildingExtras(
  spec: Record<string, unknown>,
  issues: ConfigIssue[],
  path: string,
  id: string,
  footprint: Footprint | null,
): ParsedBuilding {
  const hasSpawns = Object.prototype.hasOwnProperty.call(spec, 'spawns')
  const hasRange = Object.prototype.hasOwnProperty.call(spec, 'range')
  const hasGold = Object.prototype.hasOwnProperty.call(spec, 'goldPulse')
  return {
    id,
    w: footprint?.w ?? null,
    h: footprint?.h ?? null,
    footprint,
    hasOutput: Object.prototype.hasOwnProperty.call(spec, 'output'),
    hasSpawns,
    hasRange,
    hasGold,
    spawns: hasSpawns ? readMaybeIdent(spec.spawns, `${path}.spawns`, issues) : absent,
    range: hasRange
      ? readMaybeNumber(spec.range, `${path}.range`, issues, {
          exclusiveMin: true,
          min: CONFIG_LIMITS.distance.minExclusive,
          max: CONFIG_LIMITS.distance.max,
        })
      : absent,
    goldPulse: hasGold
      ? readMaybeNumber(spec.goldPulse, `${path}.goldPulse`, issues, { min: CONFIG_LIMITS.stat.min, max: CONFIG_LIMITS.stat.max })
      : absent,
    damage: readOptionalNumber(spec, 'damage', path, issues, { min: CONFIG_LIMITS.stat.min, max: CONFIG_LIMITS.stat.max }),
    upkeep: readOptionalNumber(spec, 'upkeep', path, issues, { min: CONFIG_LIMITS.gold.min, max: CONFIG_LIMITS.gold.max }),
    interval: readOptionalNumber(spec, 'interval', path, issues, {
      exclusiveMin: true,
      min: CONFIG_LIMITS.interval.minExclusive,
      max: CONFIG_LIMITS.interval.max,
    }),
    spawnCount: readOptionalNumber(spec, 'spawnCount', path, issues, {
      integer: true,
      min: CONFIG_LIMITS.spawnCount.min,
      max: CONFIG_LIMITS.spawnCount.max,
    }),
    base: readOptionalBoolean(spec, 'base', path, issues),
    upgradeOf: Object.prototype.hasOwnProperty.call(spec, 'upgradeOf')
      ? readMaybeIdent(spec.upgradeOf, `${path}.upgradeOf`, issues)
      : absent,
  }
}

function readUpgrades(
  record: Record<string, unknown>,
  issues: ConfigIssue[],
): ReadonlyMap<string, readonly ParsedUpgrade[]> | null {
  const value = requireObject(record, 'upgrades', issues)
  if (!value) return null
  const upgrades = new Map<string, ParsedUpgrade[]>()
  for (const id of Object.keys(value)) {
    const path = `upgrades.${id}`
    if (!IDENTIFIER.test(id)) {
      issues.push({
        code: 'type',
        path,
        message: `${path} must use an identifier of letters and digits, starting with a letter.`,
      })
      continue
    }
    const rows = value[id]
    if (!Array.isArray(rows) || !isDense(rows)) {
      issues.push({ code: 'type', path, message: `${path} must be an array.` })
      continue
    }
    const parsed: ParsedUpgrade[] = []
    rows.forEach((row, index) => {
      const rowPath = `${path}[${index}]`
      if (!isPlainObject(row)) {
        issues.push({ code: 'type', path: rowPath, message: `${rowPath} must be an object.` })
        return
      }
      rejectUnknown(row, UPGRADE_KEYS, issues, rowPath)
      const into = requireIdent(row, 'into', issues, rowPath)
      const cost = requireNumber(row, 'cost', issues, { min: CONFIG_LIMITS.gold.min, max: CONFIG_LIMITS.gold.max }, rowPath)
      if (into === null || cost === null) return
      parsed.push({ into, cost })
    })
    upgrades.set(id, parsed)
  }
  return upgrades
}

function readOptionalNumber(
  record: Record<string, unknown>,
  key: string,
  parent: string,
  issues: ConfigIssue[],
  rule: NumRule,
): Maybe<number> {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return absent
  return readMaybeNumber(record[key], `${parent}.${key}`, issues, rule)
}

function readOptionalBoolean(
  record: Record<string, unknown>,
  key: string,
  parent: string,
  issues: ConfigIssue[],
): boolean | null {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return null
  const path = `${parent}.${key}`
  if (typeof record[key] !== 'boolean') {
    issues.push({ code: 'type', path, message: `${path} must be a boolean.` })
    return null
  }
  return record[key]
}

function readMaybeNumber(value: unknown, path: string, issues: ConfigIssue[], rule: NumRule): Maybe<number> {
  const parsed = readNumber(value, path, issues, rule)
  if (parsed === null) return { status: 'invalid' }
  return { status: 'ok', value: parsed }
}

function readMaybeIdent(value: unknown, path: string, issues: ConfigIssue[]): Maybe<string> {
  if (typeof value !== 'string') {
    issues.push({ code: 'type', path, message: `${path} must be a string.` })
    return { status: 'invalid' }
  }
  if (!IDENTIFIER.test(value)) {
    issues.push({
      code: 'type',
      path,
      message: `${path} must be an identifier of letters and digits, starting with a letter.`,
    })
    return { status: 'invalid' }
  }
  return { status: 'ok', value }
}

function requireObject(
  record: Record<string, unknown>,
  key: string,
  issues: ConfigIssue[],
): Record<string, unknown> | null {
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    issues.push({ code: 'required', path: key, message: `${key} is required.` })
    return null
  }
  const value = record[key]
  if (!isPlainObject(value)) {
    issues.push({ code: 'type', path: key, message: `${key} must be an object.` })
    return null
  }
  return value
}

function requireNumber(
  record: Record<string, unknown>,
  key: string,
  issues: ConfigIssue[],
  rule: NumRule,
  parent = '',
): number | null {
  const path = parent ? `${parent}.${key}` : key
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    issues.push({ code: 'required', path, message: `${path} is required.` })
    return null
  }
  return readNumber(record[key], path, issues, rule)
}

function readNumber(value: unknown, path: string, issues: ConfigIssue[], rule: NumRule): number | null {
  if (typeof value !== 'number') {
    issues.push({ code: 'type', path, message: `${path} must be a number.` })
    return null
  }
  if (!Number.isFinite(value)) {
    issues.push({ code: 'finite', path, message: `${path} must be a finite number.` })
    return null
  }
  let ok = true
  if (rule.integer && !Number.isSafeInteger(value)) {
    issues.push({ code: 'integer', path, message: `${path} must be an integer.` })
    ok = false
  }
  const tooLow = rule.min !== undefined && (rule.exclusiveMin ? value <= rule.min : value < rule.min)
  const tooHigh = rule.max !== undefined && value > rule.max
  if (tooLow || tooHigh) {
    issues.push({ code: 'range', path, message: rangeMessage(path, rule) })
    ok = false
  }
  return ok ? value : null
}

function rangeMessage(path: string, rule: NumRule): string {
  const low =
    rule.min === undefined ? null : rule.exclusiveMin ? `greater than ${rule.min}` : `at least ${rule.min}`
  const high = rule.max === undefined ? null : `at most ${rule.max}`
  if (low && high) return `${path} must be ${low} and ${high}.`
  if (low) return `${path} must be ${low}.`
  if (high) return `${path} must be ${high}.`
  return `${path} is out of range.`
}

function requireBoolean(record: Record<string, unknown>, key: string, issues: ConfigIssue[], parent: string): void {
  const path = `${parent}.${key}`
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    issues.push({ code: 'required', path, message: `${path} is required.` })
    return
  }
  if (typeof record[key] !== 'boolean') {
    issues.push({ code: 'type', path, message: `${path} must be a boolean.` })
  }
}

function requireLabel(record: Record<string, unknown>, key: string, issues: ConfigIssue[], parent: string): void {
  const path = `${parent}.${key}`
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    issues.push({ code: 'required', path, message: `${path} is required.` })
    return
  }
  const value = record[key]
  if (typeof value !== 'string') {
    issues.push({ code: 'type', path, message: `${path} must be a string.` })
    return
  }
  if (value.length < 1 || value.length > CONFIG_LIMITS.label) {
    issues.push({
      code: 'range',
      path,
      message: `${path} must be 1 to ${CONFIG_LIMITS.label} characters.`,
    })
  }
}

function requireEnum<T extends string>(
  record: Record<string, unknown>,
  key: string,
  issues: ConfigIssue[],
  allowed: readonly T[],
  parent: string,
): void {
  const path = `${parent}.${key}`
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    issues.push({ code: 'required', path, message: `${path} is required.` })
    return
  }
  const value = record[key]
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    issues.push({ code: 'type', path, message: `${path} must be one of ${allowed.join(', ')}.` })
  }
}

function requireIdent(
  record: Record<string, unknown>,
  key: string,
  issues: ConfigIssue[],
  parent: string,
): string | null {
  const path = `${parent}.${key}`
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    issues.push({ code: 'required', path, message: `${path} is required.` })
    return null
  }
  const parsed = readMaybeIdent(record[key], path, issues)
  return parsed.status === 'ok' ? parsed.value : null
}

function rejectUnknown(
  record: Record<string, unknown>,
  allowed: readonly string[],
  issues: ConfigIssue[],
  parent = '',
): void {
  for (const key of Object.keys(record)) {
    if (allowed.includes(key)) continue
    const path = parent ? `${parent}.${key}` : key
    issues.push({ code: 'unknown-field', path, message: `${path} is not part of the configuration schema.` })
  }
}

function isDense(value: readonly unknown[]): boolean {
  return value.every((_, index) => Object.prototype.hasOwnProperty.call(value, index))
}
