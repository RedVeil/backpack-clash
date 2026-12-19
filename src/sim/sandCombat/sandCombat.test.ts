import { describe, expect, it } from 'vitest'
import { balance, type UnitKind } from '../../balance'
import { assemblePainted } from '../../battlefield/navigation/devFixtures'
import { generateNavigationMasks, type NavigationBuilding } from '../../battlefield/navigation'
import { PROVISIONAL_FOREST_POLICY } from '../../battlefield/ranged'
import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import type { Battlefield } from '../../battlefield'
import type { TerrainKind } from '../../territory'
import {
  SAND_MOVEMENT_COMBAT_RULES,
  SAND_MOVEMENT_COMBAT_RULES_V2,
  SAND_MOVEMENT_COMBAT_RULES_V3,
} from '../../config/battlefieldRules'
import { sandMovementDevelopmentConfig } from '../../config/proceduralDev'
import { fixtureCity, grassConfig, placeFixture, prepared } from '../bench/terrainScenarios'
import { observePreparedSiege, resolvePreparedSiege } from '../fight'
import { prepareRules } from '../rules'
import { SAND_HQ_CENTERWARD_INTERVAL, SAND_LANE_HALF_WIDTH, SAND_TARGET_FAIL_THRESHOLD, SAND_TARGET_QUIET_TICKS } from './constants'
import { opposingHqBands } from './hqBand'
import { stepSandCombat } from './step'
import { blankMemory, type SandCombatBuilding, type SandCombatCell, type SandCombatField, type SandCombatUnit, type SandMemory } from './types'

const TICK = 0.05
const RANGED = { table: PROVISIONAL_TERRAIN_TABLE, forestPolicy: PROVISIONAL_FOREST_POLICY } as const

function mapOf(
  paint: (x: number, y: number) => TerrainKind,
  player = 8,
  height = 7,
  enemy = 8,
  neutral = 2,
): Battlefield {
  return assemblePainted(player, height, enemy, neutral, (x, y) => paint(x, y))
}

function grass(): Battlefield {
  return mapOf(() => 'grass')
}

function indexOf(map: Battlefield, cell: SandCombatCell): number {
  const index = map.indexOf(cell)
  if (index === undefined) throw new Error(`Missing cell ${cell.x},${cell.y}`)
  return index
}

function masksFor(map: Battlefield, buildings: readonly NavigationBuilding[] = []) {
  return generateNavigationMasks(map, PROVISIONAL_TERRAIN_TABLE, buildings, 1, [])
}

function fieldFor(
  map: Battlefield,
  buildings: readonly NavigationBuilding[] = [],
  tick = 0,
  missing: [boolean, boolean] = [false, false],
): SandCombatField {
  return {
    width: map.width,
    height: map.height,
    tick,
    tickDt: TICK,
    masks: masksFor(map, buildings),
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
    forwardRouteMissing: missing,
    debug: false,
  }
}

function fighter(
  kind: UnitKind,
  id: number,
  side: 0 | 1,
  cell: SandCombatCell,
  patch: Partial<SandCombatUnit> = {},
): SandCombatUnit {
  const spec = balance.units[kind]
  return {
    id,
    side,
    order: spec.order,
    kind,
    peelToUnits: spec.peelToUnits,
    attackBuildings: spec.attackBuildings,
    attackRange: spec.attackRange,
    acquisitionRange: spec.acquisitionRange,
    attackKind: spec.attackKind,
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

function building(
  id: string,
  side: 0 | 1,
  cells: readonly SandCombatCell[],
  patch: Partial<SandCombatBuilding> = {},
): SandCombatBuilding {
  return { id, side, kind: 'wall', alive: true, cells, lootTarget: false, isWall: true, ...patch }
}

function nav(map: Battlefield, built: SandCombatBuilding): NavigationBuilding {
  return { side: built.side, alive: built.alive, cells: built.cells.map((cell) => indexOf(map, cell)) }
}

function fresh(): SandMemory {
  return new Map()
}

function step(
  memory: SandMemory,
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[] = [],
) {
  const result = stepSandCombat(memory, field, units, buildings)
  const next = units.map((unit) => ({
    ...unit,
    cell: result.positions.get(unit.id) ?? unit.cell,
    moveAcc: result.moveAcc.get(unit.id) ?? unit.moveAcc,
    cooldown: result.cooldowns.get(unit.id) ?? unit.cooldown,
  }))
  return { result, units: next }
}

function cellsOf(units: readonly SandCombatUnit[]): string[] {
  return units.map((unit) => `${unit.cell.x},${unit.cell.y}`)
}

function expectDistinct(units: readonly SandCombatUnit[]) {
  const cells = cellsOf(units.filter((unit) => unit.hp > 0))
  expect(new Set(cells).size).toBe(cells.length)
}

describe('sand combat movement', () => {
  it('advances each army in its own direction on an open field', () => {
    const map = grass()
    const field = fieldFor(map)
    const memory = fresh()
    const first = step(memory, field, [
      fighter('guard', 1, 0, { x: 2, y: 3 }),
      fighter('guard', 2, 1, { x: 14, y: 3 }),
    ])
    expect(first.units[0]!.cell).toEqual({ x: 3, y: 3 })
    expect(first.units[1]!.cell).toEqual({ x: 13, y: 3 })
    expect(first.result.counters.successfulSteps).toBe(2)
    expect(first.result.counters.occupancySafeguardActivations).toBe(0)
    expect(first.result.executionFailed).toBe(false)
  })

  it('moves a chain forward for both armies in one tick', () => {
    const map = grass()
    const field = fieldFor(map)
    const player = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 1, y: 2 }),
      fighter('guard', 2, 0, { x: 2, y: 2 }),
      fighter('guard', 3, 0, { x: 3, y: 2 }),
    ])
    expect(cellsOf(player.units)).toEqual(['2,2', '3,2', '4,2'])
    expectDistinct(player.units)
    const enemy = step(fresh(), field, [
      fighter('guard', 4, 1, { x: 12, y: 4 }),
      fighter('guard', 5, 1, { x: 13, y: 4 }),
      fighter('guard', 6, 1, { x: 14, y: 4 }),
    ])
    expect(cellsOf(enemy.units)).toEqual(['11,4', '12,4', '13,4'])
    expectDistinct(enemy.units)
    expect(player.result.counters.dependencyLinks).toBeGreaterThan(0)
    expect(player.result.counters.alternativeMovements).toBe(0)
    expect(enemy.result.counters.dependencyLinks).toBeGreaterThan(0)
    expect(enemy.result.counters.alternativeMovements).toBe(0)
  })

  it('sidesteps a stationary front occupant instead of overlapping it', () => {
    const map = grass()
    const field = fieldFor(map)
    const moved = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 3, y: 3 }),
      fighter('guard', 2, 1, { x: 4, y: 3 }),
      fighter('guard', 3, 0, { x: 2, y: 3 }),
    ])
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 3 })
    expect(moved.units[1]!.cell).toEqual({ x: 4, y: 3 })
    expect(moved.units[2]!.cell).not.toEqual({ x: 2, y: 3 })
    expect(moved.units[2]!.cell).not.toEqual({ x: 3, y: 3 })
    expectDistinct(moved.units)
    expect(moved.result.counters.alternativeMovements).toBeGreaterThan(0)
  })

  it('gives the right-hand unit the contested tile and keeps the loser in melee range', () => {
    const map = grass()
    const field = fieldFor(map)
    const moved = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 2, y: 3 }),
      fighter('guard', 2, 1, { x: 4, y: 3 }),
    ])
    expect(moved.units[1]!.cell).toEqual({ x: 3, y: 3 })
    expect(moved.units[0]!.cell).toEqual({ x: 2, y: 3 })
    expect(moved.result.counters.occupancySafeguardActivations).toBe(0)
    expectDistinct(moved.units)
  })

  it('charges on grass until the departure cost is covered and waits longer in forest', () => {
    const map = mapOf((x, y) => (x === 2 && y === 3 ? 'forest' : 'grass'))
    const field = fieldFor(map)
    const grassUnit = fighter('guard', 1, 0, { x: 1, y: 3 }, { moveAcc: 0 })
    const forestUnit = fighter('guard', 2, 0, { x: 2, y: 3 }, { moveAcc: 0.6 })
    const readyGrass = fighter('guard', 3, 0, { x: 4, y: 3 }, { moveAcc: 0.6 })
    const moved = step(fresh(), field, [grassUnit, forestUnit, readyGrass])
    expect(moved.units[0]!.cell).toEqual({ x: 1, y: 3 })
    expect(moved.units[0]!.moveAcc).toBeCloseTo(grassUnit.speed * TICK)
    expect(moved.result.behaviors.get(1)).toContain('charging')
    expect(moved.units[1]!.cell).toEqual({ x: 2, y: 3 })
    expect(moved.units[2]!.cell).toEqual({ x: 5, y: 3 })
    expect(moved.units[2]!.moveAcc).toBeCloseTo(0.6 + readyGrass.speed * TICK - 1)
  })

  it('does not immediately reverse an advance step', () => {
    const map = grass()
    const memory = fresh()
    let units = [fighter('guard', 1, 0, { x: 2, y: 3 })]
    const seen: string[] = []
    for (let tick = 0; tick < 4; tick++) {
      const moved = step(memory, fieldFor(map, [], tick), units)
      seen.push(`${moved.units[0]!.cell.x},${moved.units[0]!.cell.y}`)
      units = moved.units
    }
    expect(seen).toEqual(['3,3', '4,3', '5,3', '6,3'])
  })

  it('repeats the same steps for the same seed and memory', () => {
    const map = grass()
    const units = [
      fighter('guard', 1, 0, { x: 2, y: 2 }),
      fighter('guard', 2, 1, { x: 8, y: 4 }),
      fighter('archer', 3, 0, { x: 3, y: 4 }),
    ]
    const a = step(fresh(), fieldFor(map, [], 2), units)
    const b = step(fresh(), fieldFor(map, [], 2), units)
    expect(cellsOf(a.units)).toEqual(cellsOf(b.units))
    expect(a.result.counters.successfulSteps).toBe(b.result.counters.successfulSteps)
    expect([...a.result.behaviors.entries()]).toEqual([...b.result.behaviors.entries()])
  })
})

describe('sand combat navigation', () => {
  it('walks around a friendly building and does not enter it', () => {
    const map = grass()
    const wall = building('p-wall', 0, [{ x: 4, y: 3 }, { x: 5, y: 3 }])
    const field = fieldFor(map, [nav(map, wall)])
    const moved = step(fresh(), field, [fighter('guard', 1, 0, { x: 3, y: 3 })], [wall])
    expect(moved.units[0]!.cell.x).toBe(3)
    expect(moved.units[0]!.cell.y).not.toBe(3)
    expect(wall.cells.some((cell) => cell.x === moved.units[0]!.cell.x && cell.y === moved.units[0]!.cell.y)).toBe(false)
  })

  it('does not enter rock or water', () => {
    const map = mapOf((x, y) => {
      if (x === 4 && y === 3) return 'rock'
      if (x === 4 && y === 2) return 'water'
      return 'grass'
    })
    const field = fieldFor(map)
    const moved = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 3, y: 3 }),
      fighter('guard', 2, 0, { x: 3, y: 2 }),
    ])
    expect(moved.units[0]!.cell).not.toEqual({ x: 4, y: 3 })
    expect(moved.units[1]!.cell).not.toEqual({ x: 4, y: 2 })
    expect(map.terrainAtIndex(indexOf(map, moved.units[0]!.cell))).not.toBe('rock')
    expect(map.terrainAtIndex(indexOf(map, moved.units[1]!.cell))).not.toBe('water')
  })

  it('laterals toward the nearest forward opening and does not treat a dead end as a distance', () => {
    const map = mapOf((x, y) => (x === 4 && y > 0 ? 'rock' : 'grass'), 6, 6, 6, 2)
    const field = fieldFor(map)
    const moved = step(fresh(), field, [fighter('guard', 1, 0, { x: 3, y: 5 })])
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 4 })
    const boxed = mapOf((x, y) => {
      if (x === 4 && y === 3) return 'rock'
      if (y === 2 && x === 3) return 'rock'
      if (y === 4 && x === 3) return 'rock'
      return 'grass'
    })
    const boxedField = fieldFor(boxed)
    expect(boxedField.masks.sides[0].advancePermitted[indexOf(boxed, { x: 3, y: 3 })]).toBe(0)
    const stuck = step(fresh(), boxedField, [fighter('guard', 1, 0, { x: 3, y: 3 })])
    expect(stuck.result.behaviors.get(1)).toBe('escape')
    expect(stuck.units[0]!.cell).toEqual({ x: 2, y: 3 })
    expect(boxed.terrainAtIndex(indexOf(boxed, stuck.units[0]!.cell))).toBe('grass')
  })

  it('approaches an enemy building without entering it, then crosses after it is destroyed', () => {
    const map = grass()
    const fort = building('e-fort', 1, [{ x: 6, y: 3 }])
    let units = [fighter('guard', 1, 0, { x: 3, y: 3 }, { cooldown: 30 })]
    const memory = fresh()
    let built = [fort]
    for (let tick = 0; tick < 4; tick++) {
      const moved = step(memory, fieldFor(map, built.map((item) => nav(map, item)), tick), units, built)
      units = moved.units
      expect(units[0]!.cell).not.toEqual({ x: 6, y: 3 })
    }
    expect(units[0]!.cell.x).toBeGreaterThan(3)
    built = [{ ...fort, alive: false }]
    const opened = step(memory, fieldFor(map, built.map((item) => nav(map, item)), 4), units, built)
    expect(opened.units[0]!.cell.x).toBeGreaterThan(units[0]!.cell.x)
  })

  it('regenerates once and opens every route cleared by buildings destroyed together', () => {
    const map = grass()
    const left = building('a', 1, [{ x: 5, y: 2 }])
    const right = building('b', 1, [{ x: 5, y: 4 }])
    const blocked = [left, right]
    const before = step(fresh(), fieldFor(map, blocked.map((item) => nav(map, item))), [
      fighter('guard', 1, 0, { x: 4, y: 2 }, { cooldown: 30 }),
      fighter('guard', 2, 0, { x: 4, y: 4 }, { cooldown: 30 }),
    ], blocked)
    expect(before.units[0]!.cell).not.toEqual({ x: 5, y: 2 })
    expect(before.units[1]!.cell).not.toEqual({ x: 5, y: 4 })
    const cleared = blocked.map((item) => ({ ...item, alive: false }))
    const after = step(fresh(), fieldFor(map, cleared.map((item) => nav(map, item))), before.units, cleared)
    expect(after.units[0]!.cell).toEqual({ x: 5, y: 2 })
    expect(after.units[1]!.cell).toEqual({ x: 5, y: 4 })
  })

  it('lets a unit leave an excluded spawn cell without entering rock', () => {
    const map = mapOf((x, y) => (x === 2 && y === 3 ? 'rock' : 'grass'))
    const house = building('spawn-block', 0, [{ x: 3, y: 2 }])
    const field = fieldFor(map, [nav(map, house)])
    const origin = { x: 3, y: 2 }
    expect(field.masks.sides[0].advancePermitted[indexOf(map, origin)]).toBe(0)
    const moved = step(fresh(), field, [fighter('guard', 1, 0, origin)], [house])
    expect(moved.result.behaviors.get(1)).toBe('escape')
    expect(moved.units[0]!.cell).not.toEqual(origin)
    expect(moved.units[0]!.cell).not.toEqual({ x: 2, y: 3 })
    expect(field.masks.sides[0].advancePermitted[indexOf(map, moved.units[0]!.cell)]).toBe(1)
  })
})

describe('sand combat aggro', () => {
  it('does not acquire a melee target behind a wall, rock, or water', () => {
    const wallMap = grass()
    const wall = building('wall', 1, [{ x: 5, y: 3 }])
    const atWall = step(fresh(), fieldFor(wallMap, [nav(wallMap, wall)]), [
      fighter('guard', 1, 0, { x: 4, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 6, y: 3 }),
    ], [wall])
    expect(atWall.result.strikes.some((strike) => strike.attackerId === 1 && strike.buildingId === 'wall')).toBe(true)
    expect(atWall.result.strikes.some((strike) => strike.unitId === 2)).toBe(false)
    expect(atWall.units[0]!.cell.x).toBeLessThanOrEqual(4)

    const rock = mapOf((x, y) => (x === 5 && y === 3 ? 'rock' : 'grass'))
    const atRock = step(fresh(), fieldFor(rock), [
      fighter('guard', 1, 0, { x: 4, y: 3 }),
      fighter('guard', 2, 1, { x: 6, y: 3 }),
    ])
    expect(atRock.result.behaviors.get(1)).not.toBe('aggro')
    expect(atRock.result.behaviors.get(1)).not.toBe('attack')

    const water = mapOf((x, y) => (x === 5 && y === 3 ? 'water' : 'grass'))
    const atWater = step(fresh(), fieldFor(water), [
      fighter('guard', 1, 0, { x: 4, y: 3 }),
      fighter('guard', 2, 1, { x: 6, y: 3 }),
    ])
    expect(atWater.result.behaviors.get(1)).not.toBe('aggro')
    expect(atWater.result.behaviors.get(1)).not.toBe('attack')
  })

  it('acquires a ranged target across water and not through forest', () => {
    const map = mapOf((x, y) => {
      if (x === 5 && y === 2) return 'water'
      if (x === 5 && y === 4) return 'forest'
      return 'grass'
    })
    const acrossWater = step(fresh(), fieldFor(map), [
      fighter('archer', 1, 0, { x: 3, y: 2 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 7, y: 2 }),
    ])
    expect(acrossWater.result.strikes.some((strike) => strike.attackerId === 1 && strike.unitId === 2)).toBe(true)
    const behindForest = step(fresh(), fieldFor(map), [
      fighter('archer', 3, 0, { x: 3, y: 4 }, { cooldown: 0.01 }),
      fighter('guard', 4, 1, { x: 7, y: 4 }),
    ])
    expect(behindForest.result.strikes).toHaveLength(0)
    expect(behindForest.result.behaviors.get(3)).not.toBe('aggro')
  })

  it('turns toward a lateral target and toward an enemy behind the unit', () => {
    const map = grass()
    const field = fieldFor(map)
    const lateral = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 4, y: 3 }),
      fighter('guard', 2, 1, { x: 4, y: 5 }),
    ])
    expect(lateral.units[0]!.cell).toEqual({ x: 4, y: 4 })
    const behind = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 6, y: 3 }),
      fighter('guard', 2, 1, { x: 4, y: 3 }),
    ])
    expect(behind.units[0]!.cell.x).toBeLessThan(6)
  })

  it('prefers an accessible target over one whose approach is blocked', () => {
    const map = mapOf((x, y) => (x === 4 && y === 1 ? 'rock' : 'grass'))
    const field = fieldFor(map)
    const moved = step(fresh(), field, [
      fighter('archer', 1, 0, { x: 2, y: 1 }, { cooldown: 30 }),
      fighter('guard', 2, 1, { x: 6, y: 1 }),
      fighter('guard', 3, 1, { x: 2, y: 6 }),
    ])
    expect(moved.result.behaviors.get(1)).toBe('aggro')
    const trace = moved.result.traces.get(1)
    expect(trace?.targetY).toBe(6)
    expect(moved.units[0]!.cell.y).toBeGreaterThan(1)
  })

  it('keeps a temporarily blocked target, then steps once the ally leaves', () => {
    const map = grass()
    const field = fieldFor(map)
    const memory = fresh()
    const first = step(memory, field, [
      fighter('guard', 1, 0, { x: 2, y: 3 }, { cooldown: 30 }),
      fighter('guard', 2, 0, { x: 3, y: 3 }, { cooldown: 30, moveAcc: 0, speed: 0 }),
      fighter('guard', 3, 1, { x: 5, y: 3 }, { moveAcc: 0, speed: 0 }),
    ])
    expect(first.result.behaviors.get(1)).toBe('aggro')
    expect(first.units[0]!.cell).not.toEqual({ x: 3, y: 3 })
    expect(first.result.traces.get(1)?.target).toBe('guard')
    const second = step(memory, fieldFor(map, [], 1), [
      { ...first.units[0]!, moveAcc: 10 },
      fighter('guard', 3, 1, { x: 5, y: 3 }, { moveAcc: 0, speed: 0 }),
    ])
    const before = Math.max(Math.abs(first.units[0]!.cell.x - 5), Math.abs(first.units[0]!.cell.y - 3))
    const after = Math.max(Math.abs(second.units[0]!.cell.x - 5), Math.abs(second.units[0]!.cell.y - 3))
    expect(after).toBeLessThan(before)
  })

  it('treats a cardinal step toward a diagonal target as progress and closes to melee', () => {
    const map = grass()
    const memory = fresh()
    const enemy = fighter('guard', 2, 1, { x: 4, y: 4 }, { moveAcc: 0, speed: 0, cooldown: 30 })
    let pursuer = fighter('guard', 1, 0, { x: 2, y: 2 }, { cooldown: 30 })
    const seen: string[] = [`${pursuer.cell.x},${pursuer.cell.y}`]
    for (let tick = 0; tick < 4 && Math.abs(pursuer.cell.x - 4) + Math.abs(pursuer.cell.y - 4) > 1; tick++) {
      const moved = step(memory, fieldFor(map, [], tick), [pursuer, enemy])
      expect(moved.result.counters.targetDeprioritizations).toBe(0)
      expect(moved.result.behaviors.get(1)).toBe('aggro')
      const next = moved.units[0]!
      const before = (pursuer.cell.x - 4) ** 2 + (pursuer.cell.y - 4) ** 2
      const after = (next.cell.x - 4) ** 2 + (next.cell.y - 4) ** 2
      expect(after).toBeLessThan(before)
      pursuer = { ...next, moveAcc: 10 }
      seen.push(`${pursuer.cell.x},${pursuer.cell.y}`)
    }
    expect(seen[1]).toBe('3,2')
    expect(Math.abs(pursuer.cell.x - 4) + Math.abs(pursuer.cell.y - 4)).toBe(1)
    const strike = step(memory, fieldFor(map, [], 4), [
      { ...pursuer, cooldown: 0.01, moveAcc: 10 },
      enemy,
    ])
    expect(strike.result.behaviors.get(1)).toBe('attack')
    expect(strike.units[0]!.cell).toEqual(pursuer.cell)
    expect(strike.result.strikes.some((hit) => hit.attackerId === 1 && hit.unitId === 2)).toBe(true)
  })

  it('steps into melee beside a diagonal enemy instead of advancing past blocked laterals', () => {
    const map = grass()
    const moved = step(fresh(), fieldFor(map), [
      fighter('guard', 1, 0, { x: 4, y: 2 }, { cooldown: 30 }),
      fighter('guard', 2, 0, { x: 4, y: 1 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
      fighter('guard', 3, 0, { x: 4, y: 3 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
      fighter('guard', 4, 1, { x: 3, y: 3 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(moved.result.behaviors.get(1)).toBe('aggro')
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 2 })
    expect(moved.result.counters.targetDeprioritizations).toBe(0)
    const strike = step(fresh(), fieldFor(map, [], 1), [
      { ...moved.units[0]!, cooldown: 0.01, moveAcc: 10 },
      moved.units[3]!,
    ])
    expect(strike.result.strikes.some((hit) => hit.attackerId === 1 && hit.unitId === 4)).toBe(true)
    expect(strike.units[0]!.cell).toEqual({ x: 3, y: 2 })
  })

  it('strikes an adjacent building before chasing a unit that still needs a step', () => {
    const map = grass()
    const wall = building('wall', 1, [{ x: 4, y: 3 }])
    const moved = step(fresh(), fieldFor(map, [nav(map, wall)]), [
      fighter('guard', 1, 0, { x: 3, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 3, y: 5 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ], [wall])
    expect(moved.result.behaviors.get(1)).toBe('attack')
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 3 })
    expect(moved.result.strikes.some((strike) => strike.buildingId === 'wall')).toBe(true)
    expect(moved.result.strikes.some((strike) => strike.unitId === 2)).toBe(false)
  })

  it('recovers a blocked target when an open step appears, and keeps a quiet target that was already open', () => {
    const map = mapOf((x, y) => {
      if (x === 1 && y === 3) return 'rock'
      if (x === 2 && (y === 2 || y === 4)) return 'rock'
      return 'grass'
    })
    const memory = fresh()
    const blocker = fighter('guard', 2, 0, { x: 3, y: 3 }, { moveAcc: 0, speed: 0, cooldown: 30 })
    const enemy = fighter('guard', 3, 1, { x: 5, y: 3 }, { moveAcc: 0, speed: 0 })
    let pursuer = fighter('guard', 1, 0, { x: 2, y: 3 }, { cooldown: 30 })
    for (let tick = 0; tick < SAND_TARGET_FAIL_THRESHOLD; tick++) {
      const moved = step(memory, fieldFor(map, [], tick), [pursuer, blocker, enemy])
      pursuer = { ...moved.units[0]!, moveAcc: 10 }
    }
    const opened = step(memory, fieldFor(map, [], SAND_TARGET_FAIL_THRESHOLD), [
      { ...pursuer, moveAcc: 10 },
      enemy,
    ])
    expect(opened.result.behaviors.get(1)).toBe('aggro')
    expect(opened.units[0]!.cell).toEqual({ x: 3, y: 3 })

    const held = fresh()
    const row = blankMemory()
    row.quietUntil.set('u:3', 100)
    row.quietCell.set('u:3', '5,3')
    row.quietAccess.set('u:3', 'open')
    held.set(1, row)
    const still = step(held, fieldFor(grass()), [
      fighter('guard', 1, 0, { x: 2, y: 3 }, { cooldown: 30 }),
      fighter('guard', 3, 1, { x: 5, y: 3 }, { moveAcc: 0, speed: 0 }),
    ])
    expect(still.result.behaviors.get(1)).toBe('advance')
    expect(row.quietUntil.has('u:3')).toBe(true)
  })

  it('drops quiet entries for dead targets and memory for units that are gone', () => {
    const memory = fresh()
    const row = blankMemory()
    row.quietUntil.set('u:99', 100)
    row.quietCell.set('u:99', '1,1')
    row.quietAccess.set('u:99', 'temporary')
    row.quietUntil.set('b:gone', 100)
    row.quietCell.set('b:gone', '4,3')
    row.quietAccess.set('b:gone', 'persistent')
    memory.set(1, row)
    memory.set(50, blankMemory())
    step(memory, fieldFor(grass()), [fighter('guard', 1, 0, { x: 2, y: 3 })])
    expect(memory.has(50)).toBe(false)
    expect(row.quietUntil.has('u:99')).toBe(false)
    expect(row.quietUntil.has('b:gone')).toBe(false)
    expect(row.quietCell.size).toBe(0)
    expect(row.quietAccess.size).toBe(0)
  })

  it('aims a building strike at a cell that can actually be hit', () => {
    const map = grass()
    const wall = building('wall', 1, [{ x: 3, y: 4 }, { x: 2, y: 5 }])
    const moved = step(fresh(), fieldFor(map, [nav(map, wall)]), [
      fighter('pikeman', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 }),
    ], [wall])
    expect(moved.result.behaviors.get(1)).toBe('attack')
    expect(moved.units[0]!.cell).toEqual({ x: 2, y: 3 })
    expect(moved.result.strikes).toEqual([
      expect.objectContaining({ attackerId: 1, buildingId: 'wall', toX: 2.5, toY: 5.5 }),
    ])
  })

  it('does not treat a building past the map edge as the forward blocker', () => {
    const map = mapOf(() => 'grass', 2, 4, 1, 0)
    const wrapped = building('wrapped', 1, [{ x: 0, y: 2 }])
    const nearer = building('near', 1, [{ x: 2, y: 3 }])
    expect(map.width).toBe(3)
    const moved = step(fresh(), fieldFor(map, [nav(map, wrapped), nav(map, nearer)]), [
      fighter('guard', 1, 0, { x: 2, y: 1 }, { cooldown: 30 }),
    ], [wrapped, nearer])
    expect(moved.result.traces.get(1)?.target).toBe('wall')
    expect(moved.result.traces.get(1)?.targetX).toBe(2)
    expect(moved.units[0]!.cell).toEqual({ x: 2, y: 2 })
  })

  it('deprioritizes a pursuit that makes no progress, then restores it when the approach opens', () => {
    const map = mapOf((x, y) => {
      if (x === 1 && y === 3) return 'rock'
      if (x === 2 && (y === 2 || y === 4)) return 'rock'
      return 'grass'
    })
    const memory = fresh()
    const blocker = fighter('guard', 2, 0, { x: 3, y: 3 }, { moveAcc: 0, speed: 0, cooldown: 30 })
    const enemy = fighter('guard', 3, 1, { x: 5, y: 3 }, { moveAcc: 0, speed: 0 })
    let pursuer = fighter('guard', 1, 0, { x: 2, y: 3 }, { cooldown: 30 })
    let quiet = 0
    for (let tick = 0; tick < SAND_TARGET_FAIL_THRESHOLD; tick++) {
      const moved = step(memory, fieldFor(map, [], tick), [pursuer, blocker, enemy])
      pursuer = { ...moved.units[0]!, moveAcc: 10 }
      quiet += moved.result.counters.targetDeprioritizations
    }
    expect(quiet).toBe(1)
    expect(pursuer.cell).toEqual({ x: 2, y: 3 })
    const paused = step(memory, fieldFor(map, [], SAND_TARGET_FAIL_THRESHOLD), [
      { ...pursuer, moveAcc: 10 },
      blocker,
      enemy,
    ])
    expect(paused.result.behaviors.get(1)).toBe('advance')
    const restored = step(memory, fieldFor(map, [], SAND_TARGET_FAIL_THRESHOLD + SAND_TARGET_QUIET_TICKS), [
      fighter('guard', 1, 0, { x: 2, y: 3 }, { cooldown: 30 }),
      enemy,
    ])
    expect(restored.result.behaviors.get(1)).toBe('aggro')
    expect(restored.units[0]!.cell).toEqual({ x: 3, y: 3 })
  })
})

describe('sand combat attacks', () => {
  it('holds a standard melee engagement and an extended melee engagement', () => {
    const map = grass()
    const field = fieldFor(map)
    const melee = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 4, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 5, y: 3 }, { cooldown: 0.01 }),
    ])
    expect(melee.units[0]!.cell).toEqual({ x: 4, y: 3 })
    expect(melee.units[1]!.cell).toEqual({ x: 5, y: 3 })
    expect(melee.result.strikes.map((strike) => strike.attackerId).sort()).toEqual([1, 2])
    const pike = step(fresh(), field, [
      fighter('pikeman', 1, 0, { x: 4, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 6, y: 3 }, { cooldown: 30 }),
    ])
    expect(pike.units[0]!.cell).toEqual({ x: 4, y: 3 })
    expect(pike.result.strikes).toHaveLength(1)
    expect(pike.result.behaviors.get(1)).toBe('attack')
  })

  it('fires ranged shots from behind a friendly and respects ranged line of sight', () => {
    const open = grass()
    const behind = step(fresh(), fieldFor(open), [
      fighter('guard', 1, 0, { x: 4, y: 3 }),
      fighter('archer', 2, 0, { x: 3, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 3, 1, { x: 6, y: 3 }, { moveAcc: 0, speed: 0 }),
    ])
    expect(behind.result.strikes.some((strike) => strike.attackerId === 2 && strike.kind === 'ranged')).toBe(true)
    expect(behind.units[1]!.cell).toEqual({ x: 3, y: 3 })
    const forest = mapOf((x, y) => (x === 5 && y === 3 ? 'forest' : 'grass'))
    const blocked = step(fresh(), fieldFor(forest), [
      fighter('archer', 1, 0, { x: 3, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 7, y: 3 }),
    ])
    expect(blocked.result.strikes).toHaveLength(0)
  })

  it('sends siege into a building and lets smash strike the structure blocking it', () => {
    const map = grass()
    const fort = building('fort', 1, [{ x: 6, y: 3 }, { x: 7, y: 3 }], { kind: 'wall', isWall: true })
    const ram = step(fresh(), fieldFor(map, [nav(map, fort)]), [
      fighter('ram', 1, 0, { x: 4, y: 3 }, { cooldown: 30 }),
      fighter('guard', 2, 1, { x: 4, y: 5 }),
    ], [fort])
    expect(ram.result.traces.get(1)?.intent).toBe('assault')
    expect(ram.units[0]!.cell.x).toBeGreaterThan(4)
    const smash = step(fresh(), fieldFor(map, [nav(map, fort)]), [
      fighter('guard', 1, 0, { x: 5, y: 3 }, { cooldown: 0.01 }),
    ], [fort])
    expect(smash.result.strikes.some((strike) => strike.buildingId === 'fort')).toBe(true)
    expect(smash.units[0]!.cell).toEqual({ x: 5, y: 3 })
  })

  it('emits both melee strikes before either hit point changes and keeps cooldown while the target remains', () => {
    const map = grass()
    const field = fieldFor(map)
    const fought = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 4, y: 3 }, { hp: 10, damage: 10, cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 5, y: 3 }, { hp: 10, damage: 10, cooldown: 0.01 }),
    ])
    expect(fought.result.strikes).toHaveLength(2)
    expect(fought.units[0]!.hp).toBe(10)
    expect(fought.units[1]!.hp).toBe(10)
    const waiting = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 4, y: 3 }, { cooldown: 1 }),
      fighter('guard', 2, 1, { x: 5, y: 3 }, { cooldown: 1 }),
    ])
    expect(waiting.result.strikes).toHaveLength(0)
    expect(waiting.units[0]!.cooldown).toBeCloseTo(1 - TICK)
    expect(waiting.units[0]!.cell).toEqual({ x: 4, y: 3 })
  })

  it('keeps raid on an economic building ahead of a nearby unit', () => {
    const map = grass()
    const farm = building('farm', 1, [{ x: 6, y: 2 }], { kind: 'farm', isWall: false, lootTarget: true })
    const shed = building('shed', 1, [{ x: 6, y: 4 }], { kind: 'wall', isWall: true, lootTarget: false })
    const moved = step(fresh(), fieldFor(map, [nav(map, farm), nav(map, shed)]), [
      fighter('raider', 1, 0, { x: 4, y: 2 }, { cooldown: 30 }),
    ], [farm, shed])
    expect(moved.result.traces.get(1)?.target).toBe('farm')
  })
})

describe('sand combat fight integration', () => {
  function battle(rules = prepareRules(sandConfig())) {
    const player = fixtureCity(12, 12)
    const enemy = fixtureCity(10, 10, undefined, { x: -7, y: -4 })
    placeFixture(player, rules, 'keep', 6, 0)
    placeFixture(player, rules, 'barracks', 0, 3)
    placeFixture(enemy, rules, 'keep', -6, -2)
    placeFixture(enemy, rules, 'barracks', 0, 1)
    return prepared(player, enemy, rules, 'mulberry32-1:815')
  }

  function sandConfig() {
    const config = grassConfig(8, 12)
    config.territory.battlefield.combatRules = SAND_MOVEMENT_COMBAT_RULES_V3
    return config
  }

  it('runs the procedural fight on sand rules and leaves historical flow fights unchanged', () => {
    const sand = observePreparedSiege(battle(), { duration: 6, audit: true, replay: true })
    expect(sand.observation.sand).toBeDefined()
    expect(sand.observation.sand!.successfulSteps).toBeGreaterThan(0)
    expect(sand.observation.sand!.occupancySafeguardActivations).toBe(0)
    expect(sand.observation.sand!.atomicExecutionFailures).toBe(0)
    const flow = observePreparedSiege(battle(prepareRules(grassConfig(8, 12))), { duration: 6, audit: true })
    expect(flow.observation.sand).toBeUndefined()
  })

  it('matches headless and replay outcomes and repeats a sand battle', () => {
    const field = battle()
    const headless = resolvePreparedSiege(field, { duration: 6, audit: true })
    const replay = resolvePreparedSiege(field, { duration: 6, audit: true, replay: true })
    const again = resolvePreparedSiege(field, { duration: 6, audit: true, replay: true })
    expect(headless.frames).toEqual([])
    expect(replay.frames.length).toBeGreaterThan(1)
    expect(headless.outcome).toBe(replay.outcome)
    expect(headless.endReason).toBe(replay.endReason)
    expect(headless.playerSpawned).toBe(replay.playerSpawned)
    expect(headless.enemySpawned).toBe(replay.enemySpawned)
    expect(headless.playerDestroyedIds).toEqual(replay.playerDestroyedIds)
    expect(headless.enemyDestroyedIds).toEqual(replay.enemyDestroyedIds)
    expect(headless.loot).toBe(replay.loot)
    expect(headless.playerEndGold).toBe(replay.playerEndGold)
    expect(replay.frames.map((frame) => frame.player.units.map((unit) => [unit.kind, unit.x, unit.y]))).toEqual(
      again.frames.map((frame) => frame.player.units.map((unit) => [unit.kind, unit.x, unit.y])),
    )
  })

  it('regenerates navigation masks when a building is destroyed', () => {
    const config = sandConfig()
    config.buildings.wall = { ...config.buildings.wall, hp: 1 }
    config.units.guard = { ...config.units.guard, damage: 50, interval: 0.05 }
    const rules = prepareRules(config)
    const player = fixtureCity(12, 12)
    const enemy = fixtureCity(10, 10, undefined, { x: -7, y: -4 })
    placeFixture(player, rules, 'keep', 6, 0)
    placeFixture(player, rules, 'barracks', 0, 3)
    placeFixture(enemy, rules, 'keep', -6, -2)
    placeFixture(enemy, rules, 'wall', -7, 2)
    const seen = observePreparedSiege(prepared(player, enemy, rules, 'mulberry32-1:815'), { duration: 8, audit: true })
    expect(seen.observation.sand!.maskRegenerations).toBeGreaterThan(0)
    expect(seen.result.enemyDestroyedIds.length).toBeGreaterThan(0)
  })

  it('uses sand-movement v3 for the procedural-play development config', () => {
    const config = sandMovementDevelopmentConfig()
    if (config.territory?.mode !== 'procedural' || !config.territory.battlefield) throw new Error('Expected procedural battlefield')
    expect(config.territory.battlefield.combatRules).toBe(SAND_MOVEMENT_COMBAT_RULES_V3)
  })

  it('keeps recorded v1 battles on the previous rules id', () => {
    const config = sandConfig()
    config.territory.battlefield.combatRules = SAND_MOVEMENT_COMBAT_RULES
    const rules = prepareRules(config)
    const player = fixtureCity(12, 12)
    const enemy = fixtureCity(10, 10, undefined, { x: -7, y: -4 })
    placeFixture(player, rules, 'keep', 6, 0)
    placeFixture(player, rules, 'barracks', 0, 3)
    placeFixture(enemy, rules, 'keep', -6, -2)
    placeFixture(enemy, rules, 'barracks', 0, 1)
    const seen = observePreparedSiege(prepared(player, enemy, rules, 'mulberry32-1:815'), { duration: 4, audit: true })
    expect(rules.territory.procedural?.battlefield.combatRules).toBe(SAND_MOVEMENT_COMBAT_RULES)
    expect(seen.observation.sand!.occupancySafeguardActivations).toBe(0)
    expect(seen.observation.sand!.atomicExecutionFailures).toBe(0)
  })

  it('keeps recorded v2 battles on the E06.1e.1 rules id', () => {
    const config = sandConfig()
    config.territory.battlefield.combatRules = SAND_MOVEMENT_COMBAT_RULES_V2
    const rules = prepareRules(config)
    expect(rules.territory.procedural?.battlefield.combatRules).toBe(SAND_MOVEMENT_COMBAT_RULES_V2)
    const map = mapOf(() => 'grass', 10, 16, 10, 2)
    const field = corrected(fieldFor(map), [{ minRow: 8, maxRow: 10 }, { minRow: 8, maxRow: 10 }])
    const lanes = march(field, [fighter('guard', 1, 0, { x: 1, y: 0 })], [], 12)
    expect(lanes.units[0]!.cell.y).toBeGreaterThan(0)
  })

  it('runs archer, cavalry, and melee armies without occupancy failures', () => {
    for (const kind of ['archery', 'lightCavalry', 'barracks'] as const) {
      const config = sandConfig()
      config.buildings[kind] = { ...config.buildings[kind]!, interval: 0.4, spawnCount: 1 }
      const rules = prepareRules(config)
      const player = fixtureCity(12, 12)
      const enemy = fixtureCity(10, 10, undefined, { x: -7, y: -4 })
      placeFixture(player, rules, 'keep', 6, 0)
      placeFixture(player, rules, kind, 0, 3)
      placeFixture(enemy, rules, 'keep', -6, -2)
      placeFixture(enemy, rules, kind, 0, 1)
      const field = prepared(player, enemy, rules, 'mulberry32-1:815')
      const first = observePreparedSiege(field, { duration: 8, audit: true })
      const second = observePreparedSiege(field, { duration: 8, audit: true })
      expect(first.observation.sand!.successfulSteps, kind).toBeGreaterThan(0)
      expect(first.observation.sand!.occupancySafeguardActivations, kind).toBe(0)
      expect(first.observation.sand!.atomicExecutionFailures, kind).toBe(0)
      expect(first.result.outcome).toBe(second.result.outcome)
      expect(first.result.playerSpawned).toBe(second.result.playerSpawned)
      expect(first.result.playerEndGold).toBe(second.result.playerEndGold)
    }
  })
})

function corrected(
  field: SandCombatField,
  bands: SandCombatField['hqBands'] = [null, null],
): SandCombatField {
  return { ...field, revision: 2, hqBands: bands }
}

function laneAware(
  field: SandCombatField,
  bands: SandCombatField['hqBands'] = [{ minRow: 6, maxRow: 7 }, { minRow: 6, maxRow: 7 }],
): SandCombatField {
  return { ...field, revision: 3, hqBands: bands }
}

function march(
  field: SandCombatField,
  units: readonly SandCombatUnit[],
  buildings: readonly SandCombatBuilding[] = [],
  ticks = 1,
) {
  const memory = fresh()
  let current = units.map((unit) => ({ ...unit }))
  const trace: string[][] = [cellsOf(current)]
  let last!: ReturnType<typeof step>
  for (let tick = 0; tick < ticks; tick++) {
    last = step(memory, { ...field, tick }, current, buildings)
    expect(last.result.executionFailed).toBe(false)
    expect(last.result.counters.occupancySafeguardActivations).toBe(0)
    expect(last.result.counters.atomicExecutionFailures).toBe(0)
    current = last.units.map((unit) => ({ ...unit, moveAcc: 10 }))
    trace.push(cellsOf(current))
  }
  return { ...last, trace, memory }
}

describe('sand combat building fallback', () => {
  it('lets an archer attack a building when no enemy units remain', () => {
    const map = grass()
    const wall = building('wall', 1, [{ x: 5, y: 3 }])
    const moved = step(fresh(), corrected(fieldFor(map, [nav(map, wall)]), [{ minRow: 3, maxRow: 3 }, null]), [
      fighter('archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 }),
    ], [wall])
    expect(moved.result.behaviors.get(1)).toBe('attack')
    expect(moved.result.strikes.some((strike) => strike.buildingId === 'wall')).toBe(true)
    expect(moved.units[0]!.cell).toEqual({ x: 2, y: 3 })
  })

  it('lets an archer attack a nearby building while a distant or blocked enemy still exists', () => {
    const map = mapOf(() => 'grass', 8, 12, 8, 2)
    const wall = building('wall', 1, [{ x: 5, y: 3 }])
    const distant = step(fresh(), corrected(fieldFor(map, [nav(map, wall)])), [
      fighter('archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 16, y: 3 }, { moveAcc: 0, speed: 0 }),
    ], [wall])
    expect(distant.result.strikes.some((strike) => strike.buildingId === 'wall')).toBe(true)
    expect(distant.result.strikes.some((strike) => strike.unitId === 2)).toBe(false)

    const blockedMap = mapOf((x, y) => (x === 6 && y === 3 ? 'rock' : 'grass'), 8, 12, 8, 2)
    const side = building('side', 1, [{ x: 4, y: 5 }])
    const blocked = step(fresh(), corrected(fieldFor(blockedMap, [nav(blockedMap, side)])), [
      fighter('archer', 1, 0, { x: 3, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 9, y: 3 }, { moveAcc: 0, speed: 0 }),
    ], [side])
    expect(blocked.result.strikes.some((strike) => strike.unitId === 2)).toBe(false)
    expect(blocked.result.strikes.some((strike) => strike.buildingId === 'side') || blocked.result.behaviors.get(1) === 'aggro').toBe(true)
    expect(blocked.result.traces.get(1)?.target).toBe('wall')
  })

  it('lets cavalry acquire a building that is not on the forward cell', () => {
    const map = grass()
    const wall = building('wall', 1, [{ x: 3, y: 5 }])
    const moved = step(fresh(), corrected(fieldFor(map, [nav(map, wall)])), [
      fighter('lightCav', 1, 0, { x: 3, y: 3 }, { cooldown: 30 }),
    ], [wall])
    expect(moved.result.behaviors.get(1)).toBe('aggro')
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 4 })
    expect(moved.result.traces.get(1)?.intent).toBe('assault')
  })

  it('acquires an eligible building behind the unit', () => {
    const map = mapOf(() => 'grass', 8, 10, 8, 2)
    const wall = building('wall', 1, [{ x: 2, y: 3 }])
    const moved = step(fresh(), corrected(fieldFor(map, [nav(map, wall)])), [
      fighter('archer', 1, 0, { x: 8, y: 3 }, { cooldown: 30 }),
    ], [wall])
    expect(moved.result.behaviors.get(1)).toBe('aggro')
    expect(moved.units[0]!.cell.x).toBeLessThan(8)
    expect(moved.result.traces.get(1)?.target).toBe('wall')
  })

  it('lets a raider fall back to a non-economic building', () => {
    const map = grass()
    const wall = building('wall', 1, [{ x: 6, y: 3 }], { kind: 'wall', isWall: true, lootTarget: false })
    const moved = step(fresh(), corrected(fieldFor(map, [nav(map, wall)])), [
      fighter('raider', 1, 0, { x: 4, y: 3 }, { cooldown: 30 }),
    ], [wall])
    expect(moved.result.traces.get(1)?.target).toBe('wall')
    expect(moved.result.behaviors.get(1)).toBe('aggro')
  })

  it('keeps an immediately attackable building ahead of a unit that still needs a step', () => {
    const map = mapOf(() => 'grass', 8, 12, 8, 2)
    const wall = building('wall', 1, [{ x: 4, y: 3 }])
    const field = {
      ...corrected(fieldFor(map, [nav(map, wall)]), [{ minRow: 2, maxRow: 4 }, null]),
      debug: true,
    }
    const moved = step(fresh(), field, [
      fighter('archer', 1, 0, { x: 3, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 3, y: 9 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ], [wall])
    expect(moved.result.behaviors.get(1)).toBe('attack')
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 3 })
    expect(moved.result.strikes.some((strike) => strike.buildingId === 'wall')).toBe(true)
    expect(moved.result.strikes.some((strike) => strike.unitId === 2)).toBe(false)
    expect(moved.result.debugUnits?.[0]).toMatchObject({
      buildingFallback: true,
      centerward: false,
      bandMin: 2,
      bandMax: 4,
    })
  })

  it('still refuses buildings a unit cannot attack and shots without line of sight', () => {
    const map = grass()
    const wall = building('wall', 1, [{ x: 5, y: 3 }])
    const unable = step(fresh(), corrected(fieldFor(map, [nav(map, wall)])), [
      fighter('archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01, attackBuildings: false }),
    ], [wall])
    expect(unable.result.strikes).toHaveLength(0)
    expect(unable.result.behaviors.get(1)).toBe('advance')

    const forest = mapOf((x, y) => (x === 4 && y === 3 ? 'forest' : 'grass'))
    const hidden = building('hidden', 1, [{ x: 6, y: 3 }])
    const missed = step(fresh(), corrected(fieldFor(forest, [nav(forest, hidden)])), [
      fighter('archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 }),
    ], [hidden])
    expect(missed.result.strikes).toHaveLength(0)
    expect(missed.result.behaviors.get(1)).not.toBe('attack')

    const ram = step(fresh(), corrected(fieldFor(map)), [
      fighter('ram', 1, 0, { x: 4, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 5, y: 3 }, { moveAcc: 0, speed: 0 }),
    ])
    expect(ram.result.strikes).toHaveLength(0)
    expect(ram.result.behaviors.get(1)).not.toBe('attack')
    expect(ram.result.behaviors.get(1)).not.toBe('aggro')
  })

  it('keeps v1 hunt from switching to buildings while any enemy unit is alive', () => {
    const map = mapOf(() => 'grass', 8, 12, 8, 2)
    const wall = building('wall', 1, [{ x: 5, y: 3 }])
    const moved = step(fresh(), fieldFor(map, [nav(map, wall)]), [
      fighter('archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 }),
      fighter('guard', 2, 1, { x: 16, y: 3 }, { moveAcc: 0, speed: 0 }),
    ], [wall])
    expect(moved.result.strikes).toHaveLength(0)
    expect(moved.result.behaviors.get(1)).toBe('advance')
  })
})

describe('sand combat HQ movement', () => {
  function gap(rows: number[], column: number, height = 14) {
    const blocked = new Set(rows)
    return mapOf((x, y) => (x === column && blocked.has(y) ? 'rock' : 'grass'), 8, height, 8, 2)
  }

  it('prefers the equal opening closer to the opposing HQ and does not always go down', () => {
    const map = gap([4, 5, 6], 4)
    const field = fieldFor(map)
    const index = indexOf(map, { x: 3, y: 5 })
    expect(field.masks.sides[0].openingDistanceUp[index]).toBe(2)
    expect(field.masks.sides[0].openingDistanceDown[index]).toBe(2)
    const legacy = step(fresh(), field, [fighter('guard', 1, 0, { x: 3, y: 5 })])
    expect(legacy.units[0]!.cell).toEqual({ x: 3, y: 6 })

    const towardKeep = corrected(field, [{ minRow: 0, maxRow: 1 }, { minRow: 0, maxRow: 1 }])
    const up = step(fresh(), towardKeep, [fighter('guard', 4, 0, { x: 3, y: 5 })])
    expect(up.units[0]!.cell).toEqual({ x: 3, y: 4 })
    expect(up.result.debugUnits).toBeNull()

    const tied = corrected(field, [{ minRow: 4, maxRow: 6 }, { minRow: 4, maxRow: 6 }])
    const choices = [2, 3, 4, 5, 6, 7].map((id) => step(fresh(), { ...tied, debug: true }, [
      fighter('guard', id, 0, { x: 3, y: 5 }),
    ]).units[0]!.cell.y)
    expect(choices.some((y) => y < 5)).toBe(true)
    expect(choices.some((y) => y > 5)).toBe(true)
    expect(choices.filter((y) => y > 5).length).toBeLessThan(choices.length)
  })

  it('uses the same opening preference for both armies and keeps the shorter bypass', () => {
    const map = mapOf((x, y) => ((x === 4 || x === 13) && y >= 4 && y <= 6 ? 'rock' : 'grass'), 8, 14, 8, 2)
    const bands = [{ minRow: 0, maxRow: 1 }, { minRow: 0, maxRow: 1 }] as const
    const moved = step(fresh(), corrected(fieldFor(map), bands), [
      fighter('guard', 1, 0, { x: 3, y: 5 }),
      fighter('guard', 2, 1, { x: 15, y: 5 }),
    ])
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 4 })
    expect(moved.units[1]!.cell).toEqual({ x: 15, y: 4 })

    const longer = gap([5, 6, 7], 4, 16)
    const longField = fieldFor(longer)
    const at = indexOf(longer, { x: 3, y: 5 })
    expect(longField.masks.sides[0].openingDistanceUp[at]).toBe(1)
    expect(longField.masks.sides[0].openingDistanceDown[at]).toBeGreaterThan(1)
    const shorter = step(fresh(), corrected(longField, [{ minRow: 12, maxRow: 13 }, null]), [
      fighter('guard', 1, 0, { x: 3, y: 5 }),
    ])
    expect(shorter.units[0]!.cell).toEqual({ x: 3, y: 4 })
  })

  it('draws units outside an off-center HQ band toward that band and leaves units inside it', () => {
    const map = mapOf(() => 'grass', 10, 16, 10, 2)
    const high = { minRow: 1, maxRow: 2 }
    const outside = march(corrected(fieldFor(map), [high, high]), [
      fighter('guard', 3, 0, { x: 2, y: 6 }),
    ], [], 8)
    expect(outside.units[0]!.cell.y).toBeLessThan(6)
    expect(outside.units[0]!.cell.x).toBeGreaterThan(2)
    expect(outside.trace[1]).toEqual(['2,5'])

    const wide = { minRow: 8, maxRow: 10 }
    const joined = march(corrected(fieldFor(map), [wide, wide]), [
      fighter('guard', 1, 0, { x: 1, y: 0 }),
    ], [], 24)
    expect(joined.units[0]!.cell.y).toBeGreaterThanOrEqual(wide.minRow)
    expect(joined.units[0]!.cell.y).toBeLessThanOrEqual(wide.maxRow)
    expect(joined.units[0]!.cell.x).toBeGreaterThan(8)

    const inside = march(corrected(fieldFor(map), [wide, wide]), [
      fighter('guard', 1, 0, { x: 1, y: 9 }),
    ], [], 6)
    expect(inside.units[0]!.cell.y).toBe(9)
    expect(inside.units[0]!.cell.x).toBe(7)
    expect(SAND_HQ_CENTERWARD_INTERVAL).toBe(3)
  })

  it('returns toward the band after a bypass without stepping back into a blocked row', () => {
    const map = mapOf((x, y) => (x === 3 && y >= 4 && y <= 7 ? 'rock' : 'grass'), 8, 16, 8, 2)
    const field = corrected(fieldFor(map), [{ minRow: 1, maxRow: 2 }, null])
    const moved = march(field, [fighter('guard', 2, 0, { x: 2, y: 6 })], [], 18)
    expect(moved.trace[1]).toEqual(['2,7'])
    const rows = moved.trace.map((cells) => Number(cells[0]!.split(',')[1]))
    const deepest = Math.max(...rows)
    expect(deepest).toBeGreaterThan(6)
    expect(moved.units[0]!.cell.y).toBeLessThan(deepest)
    expect(moved.units[0]!.cell.x).toBeGreaterThan(2)
    let passed = false
    for (const cells of moved.trace) {
      const x = Number(cells[0]!.split(',')[0])
      if (passed) expect(x).toBeGreaterThan(2)
      if (x > 2) passed = true
    }
  })

  it('does not let a congested or illegal centerward step block forward movement, and aggro wins', () => {
    const map = mapOf((x, y) => (x === 3 && y === 2 ? 'rock' : 'grass'), 8, 16, 8, 2)
    const band = [{ minRow: 12, maxRow: 13 }, null] as const
    const blocked = march(corrected(fieldFor(map), band), [
      fighter('guard', 3, 0, { x: 2, y: 1 }),
    ], [], 6)
    expect(blocked.trace[1]).toEqual(['3,1'])
    expect(blocked.trace.some((cells) => cells[0] === '3,2')).toBe(false)
    expect(blocked.units[0]!.cell.x).toBeGreaterThan(5)
    const xs = blocked.trace.map((cells) => Number(cells[0]!.split(',')[0]))
    expect(xs.every((x, index) => index === 0 || x >= xs[index - 1]!)).toBe(true)

    const open = mapOf(() => 'grass', 8, 16, 8, 2)
    const crowded = step(fresh(), { ...corrected(fieldFor(open), band), debug: true }, [
      fighter('guard', 3, 0, { x: 2, y: 1 }),
      fighter('guard', 9, 0, { x: 2, y: 2 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(crowded.units[0]!.cell).toEqual({ x: 3, y: 1 })
    expect(crowded.units[1]!.cell).toEqual({ x: 2, y: 2 })
    expect(crowded.result.debugUnits?.find((unit) => unit.id === 3)?.centerward).toBe(false)
    expect(crowded.result.debugUnits?.find((unit) => unit.id === 3)?.bypass).not.toBe('none')

    const chase = step(fresh(), corrected(fieldFor(open), [{ minRow: 1, maxRow: 2 }, null]), [
      fighter('guard', 3, 0, { x: 4, y: 8 }, { cooldown: 30 }),
      fighter('guard', 4, 1, { x: 4, y: 10 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(chase.result.behaviors.get(3)).toBe('aggro')
    expect(chase.units[0]!.cell.y).toBeGreaterThan(8)
  })

  it('places the preferred band on the opposing keep footprint', () => {
    const keep = building('keep', 1, [{ x: 12, y: 2 }, { x: 13, y: 2 }, { x: 12, y: 4 }, { x: 13, y: 4 }], { kind: 'keep', isWall: false })
    const own = building('home', 0, [{ x: 1, y: 9 }, { x: 2, y: 10 }], { kind: 'keep', isWall: false })
    expect(opposingHqBands([keep, own])).toEqual([
      { minRow: 2, maxRow: 4 },
      { minRow: 9, maxRow: 10 },
    ])
  })

  it('repeats an identical correction', () => {
    const map = mapOf(() => 'grass', 10, 16, 10, 2)
    const field = corrected(fieldFor(map), [{ minRow: 8, maxRow: 10 }, { minRow: 8, maxRow: 10 }])
    const start = [fighter('guard', 1, 0, { x: 1, y: 0 }), fighter('guard', 2, 1, { x: 20, y: 14 })]
    const a = march(field, start, [], 12)
    const b = march(field, start, [], 12)
    expect(a.trace).toEqual(b.trace)
  })
})

describe('sand combat deployment lanes and conditional HQ attraction', () => {
  const bands = [{ minRow: 6, maxRow: 7 }, { minRow: 6, maxRow: 7 }] as const

  it('keeps upper and lower deployment lanes on open terrain through own city and neutral', () => {
    const map = mapOf(() => 'grass', 8, 14, 8, 2)
    const field = laneAware(fieldFor(map), bands)
    expect(SAND_LANE_HALF_WIDTH).toBe(2)
    for (const y of [1, 6, 12]) {
      const moved = march(field, [fighter('guard', y, 0, { x: 1, y })], [], 8)
      expect(moved.units[0]!.cell.y).toBe(y)
      expect(moved.units[0]!.cell.x).toBe(9)
    }
  })

  it('does not center units toward the HQ inside their own city or neutral territory', () => {
    const map = mapOf(() => 'grass', 8, 14, 8, 2)
    const field = laneAware(fieldFor(map), bands)
    const own = march(field, [fighter('guard', 3, 0, { x: 2, y: 1 })], [], 5)
    expect(own.units[0]!.cell.x).toBeLessThanOrEqual(7)
    expect(own.units[0]!.cell.y).toBe(1)
    const neutral = step(fresh(), { ...field, debug: true, tick: 0 }, [
      fighter('guard', 3, 0, { x: 8, y: 12 }),
    ])
    expect(neutral.units[0]!.cell).toEqual({ x: 9, y: 12 })
    expect(neutral.result.debugUnits?.[0]).toMatchObject({
      battlefieldRegion: 'neutral',
      hqAttractionEligible: false,
      centerward: false,
    })
  })

  it('delays centerward correction while a lane objective remains ahead in the enemy town', () => {
    const map = mapOf(() => 'grass', 8, 14, 8, 2)
    const wall = building('wall', 1, [{ x: 14, y: 6 }])
    const field = laneAware(fieldFor(map, [nav(map, wall)]), bands)
    const held = march(field, [fighter('guard', 3, 0, { x: 11, y: 5 })], [wall], 12)
    expect(held.units[0]!.cell.y).toBe(5)
    expect(held.units[0]!.cell.x).toBeGreaterThan(11)
  })

  it('enables centerward correction after the last lane building is gone', () => {
    const map = mapOf(() => 'grass', 8, 14, 8, 2)
    let wall = building('wall', 1, [{ x: 14, y: 6 }], { kind: 'wall', isWall: true })
    const field = laneAware(fieldFor(map, [nav(map, wall)]), bands)
    const blocked = march(field, [fighter('guard', 3, 0, { x: 12, y: 5 })], [wall], 10)
    expect(blocked.units[0]!.cell.y).toBe(5)
    wall = { ...wall, alive: false }
    const cleared = march({ ...field, masks: masksFor(map, []) }, [blocked.units[0]!], [wall], 12)
    expect(cleared.units[0]!.cell.y).toBeGreaterThan(1)
  })

  it('counts footprint cells outside the lane band and ignores non-attackable or rear objectives', () => {
    const map = mapOf(() => 'grass', 8, 14, 8, 2)
    const wide = building('wide', 1, [{ x: 14, y: 4 }, { x: 14, y: 5 }, { x: 14, y: 6 }])
    const field = laneAware(fieldFor(map, [nav(map, wide)]), bands)
    const held = march(field, [fighter('guard', 3, 0, { x: 11, y: 3 })], [wide], 10)
    expect(held.units[0]!.cell.y).toBe(3)

    const rear = building('rear', 1, [{ x: 10, y: 6 }])
    const rearField = laneAware(fieldFor(map, [nav(map, rear)]), bands)
    const free = step(fresh(), { ...rearField, debug: true, tick: 4 }, [
      fighter('guard', 3, 0, { x: 13, y: 1 }),
    ], [rear])
    expect(free.result.debugUnits?.[0]?.laneObjectiveSuppresses).toBe(false)
    expect(free.result.debugUnits?.[0]?.hqAttractionEligible).toBe(true)

    const ramField = laneAware(fieldFor(map), bands)
    const ramStep = step(fresh(), { ...ramField, debug: true, tick: 2 }, [
      fighter('ram', 3, 0, { x: 12, y: 1 }),
      fighter('guard', 4, 1, { x: 17, y: 2 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(ramStep.result.debugUnits?.[0]?.laneObjectiveSuppresses).toBe(false)
  })

  it('reacts when enemy units enter or leave the lane and lets aggro override HQ attraction', () => {
    const map = mapOf(() => 'grass', 8, 14, 8, 2)
    const field = laneAware(fieldFor(map), bands)
    const entering = step(fresh(), { ...field, debug: true, tick: 0 }, [
      fighter('guard', 3, 0, { x: 12, y: 1 }),
      fighter('guard', 4, 1, { x: 17, y: 2 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(entering.result.debugUnits?.find((unit) => unit.id === 3)?.laneObjectiveSuppresses).toBe(true)

    const leaving = step(fresh(), { ...field, debug: true, tick: 0 }, [
      fighter('guard', 3, 0, { x: 12, y: 1 }),
      fighter('guard', 5, 1, { x: 14, y: 10 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(leaving.result.debugUnits?.find((unit) => unit.id === 3)?.laneObjectiveSuppresses).toBe(false)

    const chase = step(fresh(), field, [
      fighter('guard', 3, 0, { x: 12, y: 1 }),
      fighter('guard', 6, 1, { x: 13, y: 3 }, { moveAcc: 0, speed: 0, cooldown: 30 }),
    ])
    expect(chase.result.behaviors.get(3)).toBe('aggro')
    expect(chase.units[0]!.cell.y).toBeGreaterThan(1)
  })

  it('applies the same lane preservation to both armies without HQ bypass bias outside the enemy town', () => {
    const map = gapMap()
    const field = laneAware(fieldFor(map), [{ minRow: 1, maxRow: 2 }, { minRow: 1, maxRow: 2 }])
    const moved = step(fresh(), field, [
      fighter('guard', 1, 0, { x: 3, y: 5 }),
      fighter('guard', 2, 1, { x: 5, y: 5 }),
    ])
    expect(moved.units[0]!.cell).toEqual({ x: 3, y: 6 })
    expect(moved.units[1]!.cell).toEqual({ x: 5, y: 4 })
  })
})

function gapMap() {
  const blocked = new Set([4, 5, 6])
  return mapOf((x, y) => (x === 4 && blocked.has(y) ? 'rock' : 'grass'), 8, 14, 8, 2)
}
