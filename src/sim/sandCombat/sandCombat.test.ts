import { describe, expect, it } from 'vitest'
import { balance, type UnitKind } from '../../balance'
import { assemblePainted } from '../../battlefield/navigation/devFixtures'
import { generateNavigationMasks, type NavigationBuilding } from '../../battlefield/navigation'
import { PROVISIONAL_FOREST_POLICY } from '../../battlefield/ranged'
import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import type { Battlefield } from '../../battlefield'
import type { TerrainKind } from '../../territory'
import { SAND_MOVEMENT_COMBAT_RULES } from '../../config/battlefieldRules'
import { fixtureCity, grassConfig, placeFixture, prepared } from '../bench/terrainScenarios'
import { observePreparedSiege, resolvePreparedSiege } from '../fight'
import { prepareRules } from '../rules'
import { SAND_TARGET_FAIL_THRESHOLD, SAND_TARGET_QUIET_TICKS } from './constants'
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
    config.territory.battlefield.combatRules = SAND_MOVEMENT_COMBAT_RULES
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
})
