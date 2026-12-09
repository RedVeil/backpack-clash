import { describe, expect, it } from 'vitest'
import { compactDevelopmentConfig, loadConfig } from '../config'
import { legacySquareTerritory } from '../territory/legacy'
import { buildingOutput } from './facing'
import { computeKeepFlowFields, observeSiege, resolveSiege } from './fight'
import { cellsOverlap, makeBuilding } from './placement'
import { prepareRules } from './rules'
import type { Cell, City, FightFrame, FightOutcome, FightResult, PlacedBuilding, UnitMark } from './types'
import { mirrorCityX, worldCells } from './world'

/**
 * Compact catalogue on the legacy square. The shipped regression references
 * stay on the rectangular catalogue and are not part of this file.
 */

const rules = prepareRules(loadConfig(compactDevelopmentConfig()).config)

function keep(id: string): PlacedBuilding {
  return makeBuilding('keep', id, rules.keepOriginX, rules.keepOriginY, 0, { locked: true }, rules)
}

function place(kind: 'barracks' | 'workshop' | 'tower', id: string, x: number, y: number, rot: 0 | 1 | 2 | 3): PlacedBuilding {
  return makeBuilding(kind, id, x, y, rot, { locked: true }, rules)
}

/** An origin whose occupied cells and authored door all lie on the city, clear of the keep. */
function placeClear(kind: 'barracks' | 'workshop' | 'tower', id: string, rot: 0 | 1 | 2 | 3): PlacedBuilding {
  const headquarters = keep('probe')
  const grid = rules.config.grid
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const building = place(kind, id, x, y, rot)
      const output = buildingOutput(building, rules)
      const covered = output ? [...building.cells, output] : building.cells
      const inside = covered.every((cell) => cell.x >= 0 && cell.y >= 0 && cell.x < grid && cell.y < grid)
      if (!inside || cellsOverlap(building.cells, headquarters.cells)) continue
      return building
    }
  }
  throw new Error(`${kind} rot ${rot} has no in-bounds site`)
}

function cityOf(buildings: readonly PlacedBuilding[]): City {
  for (let i = 0; i < buildings.length; i++) {
    for (let j = i + 1; j < buildings.length; j++) {
      if (cellsOverlap(buildings[i]!.cells, buildings[j]!.cells)) {
        throw new Error(`${buildings[i]!.id} overlaps ${buildings[j]!.id}`)
      }
    }
  }
  return {
    gold: 400,
    buildings: [...buildings],
    nextId: buildings.length + 1,
    territory: legacySquareTerritory(rules.config.grid),
  }
}

function copyAt(building: PlacedBuilding, id: string): PlacedBuilding {
  return makeBuilding(building.kind, id, building.x, building.y, building.rot, { locked: true }, rules)
}

function mirrored(spots: readonly PlacedBuilding[]): { player: City; enemy: City } {
  return {
    player: cityOf([keep('keep-p'), ...spots]),
    enemy: cityOf([keep('keep-e'), ...spots.map((spot) => copyAt(spot, spot.id))]),
  }
}

function mirrorPoint(x: number): number {
  return rules.geometry.laneW - x
}

function unitKey(unit: UnitMark, mirroredSide: boolean): string {
  const x = mirroredSide ? mirrorPoint(unit.x) : unit.x
  const targetX = mirroredSide ? mirrorPoint(unit.targetX) : unit.targetX
  return [unit.kind, x.toFixed(4), unit.y.toFixed(4), unit.hp.toFixed(4), unit.intent, targetX.toFixed(4), unit.targetY.toFixed(4), unit.target].join('|')
}

function counts(units: readonly UnitMark[], mirroredSide: boolean): Map<string, number> {
  const map = new Map<string, number>()
  for (const unit of units) map.set(unitKey(unit, mirroredSide), (map.get(unitKey(unit, mirroredSide)) ?? 0) + 1)
  return map
}

function frameMismatch(frame: FightFrame): string | null {
  if (frame.player.hp.join(',') !== frame.enemy.hp.join(',')) return `hp ${frame.player.hp.join(',')} vs ${frame.enemy.hp.join(',')}`
  const left = counts(frame.player.units, false)
  const right = counts(frame.enemy.units, true)
  for (const [key, count] of left) {
    if (right.get(key) !== count) return `player ${key} x${count} vs enemy x${right.get(key) ?? 0}`
  }
  for (const key of right.keys()) {
    if (!left.has(key)) return `enemy ${key} has no player mirror`
  }
  return null
}

function expectMirrored(player: City, enemy: City, duration: number): FightResult {
  const fight = resolveSiege(player, enemy, { replay: true, duration, rules })
  expect(fight.playerSpawned).toBeGreaterThan(0)
  expect(fight.outcome).toBe('draw')
  expect(fight.playerSpawned).toBe(fight.enemySpawned)
  for (let index = 0; index < fight.frames.length; index++) {
    expect(frameMismatch(fight.frames[index]!), `frame ${index}`).toBeNull()
  }
  expectNoStandingOnOccupied(fight, player, enemy)
  return fight
}

function laneIndex(x: number, y: number): number {
  return y * rules.geometry.laneW + x
}

function expectOpenCorners(player: City, enemy: City, building: PlacedBuilding) {
  const view = computeKeepFlowFields(
    player,
    enemy,
    player.buildings.map(() => 1),
    enemy.buildings.map(() => 1),
    rules,
  )
  const blocked = (x: number, y: number) => view.nextX[0]![laneIndex(x, y)]! < 0
  for (const cell of building.cells) expect(blocked(cell.x, cell.y), `occupied ${cell.x},${cell.y}`).toBe(true)
  for (let y = building.y; y < building.y + building.h; y++) {
    for (let x = building.x; x < building.x + building.w; x++) {
      if (building.cells.some((cell) => cell.x === x && cell.y === y)) continue
      expect(blocked(x, y), `empty corner ${x},${y}`).toBe(false)
    }
  }
}

function occupiedLane(buildings: readonly PlacedBuilding[], hp: readonly number[], side: 0 | 1): Set<string> {
  const blocked = new Set<string>()
  buildings.forEach((building, index) => {
    if ((hp[index] ?? 0) <= 0) return
    for (const cell of worldCells(side, building.cells, rules.geometry)) blocked.add(`${cell.x},${cell.y}`)
  })
  return blocked
}

function expectNoStandingOnOccupied(fight: FightResult, player: City, enemy: City) {
  for (const frame of fight.frames) {
    const sides = [
      { units: frame.player.units, hp: frame.player.hp, buildings: player.buildings, side: 0 as const },
      { units: frame.enemy.units, hp: frame.enemy.hp, buildings: enemy.buildings, side: 1 as const },
    ]
    for (const side of sides) {
      const blocked = occupiedLane(side.buildings, side.hp, side.side)
      for (const unit of side.units) {
        const tile = `${Math.floor(unit.x)},${Math.floor(unit.y)}`
        expect(blocked.has(tile), `${unit.kind} on ${tile}`).toBe(false)
      }
    }
  }
}

function centroid(cells: readonly Cell[]): { x: number; y: number } {
  let x = 0
  let y = 0
  for (const cell of cells) {
    x += cell.x + 0.5
    y += cell.y + 0.5
  }
  return { x: x / cells.length, y: y / cells.length }
}

function boxCenter(cells: readonly Cell[]): { x: number; y: number } {
  const minX = Math.min(...cells.map((cell) => cell.x))
  const minY = Math.min(...cells.map((cell) => cell.y))
  const maxX = Math.max(...cells.map((cell) => cell.x))
  const maxY = Math.max(...cells.map((cell) => cell.y))
  return { x: (minX + maxX + 1) / 2, y: (minY + maxY + 1) / 2 }
}

function expectSpawn(fight: FightResult, building: PlacedBuilding) {
  const output = buildingOutput(building, rules)
  expect(output).not.toBeNull()
  const playerUnit = fight.frames.find((frame) => frame.player.units.length > 0)?.player.units[0]
  const enemyUnit = fight.frames.find((frame) => frame.enemy.units.length > 0)?.enemy.units[0]
  expect(Math.floor(playerUnit!.x)).toBe(output!.x)
  expect(Math.floor(playerUnit!.y)).toBe(output!.y)
  expect(Math.floor(enemyUnit!.x)).toBe(mirrorCityX(output!.x, rules.geometry))
  expect(Math.floor(enemyUnit!.y)).toBe(output!.y)
}

function invert(outcome: FightOutcome): FightOutcome {
  if (outcome === 'win') return 'loss'
  if (outcome === 'loss') return 'win'
  return 'draw'
}

describe('irregular footprints on the compact legacy square', () => {
  it('mirrors every rotation of an L barracks, including the authored door', () => {
    for (const rot of [0, 1, 2, 3] as const) {
      const barracks = placeClear('barracks', 'b', rot)
      const cities = mirrored([barracks])
      const fight = expectMirrored(cities.player, cities.enemy, 4)
      expectSpawn(fight, barracks)
    }
  })

  it('mirrors a T workshop at two authored orientations', () => {
    for (const rot of [0, 2] as const) {
      const workshop = placeClear('workshop', 'w', rot)
      const cities = mirrored([workshop])
      const fight = expectMirrored(cities.player, cities.enemy, 8)
      expectSpawn(fight, workshop)
    }
  })

  it('keeps empty corners of an L and a cross open, and blocks the occupied cells', () => {
    const barracks = place('barracks', 'b', 0, 0, 0)
    const tower = place('tower', 't', 20, 10, 0)
    const cities = mirrored([barracks, tower])
    expectMirrored(cities.player, cities.enemy, 6)
    expectOpenCorners(cities.player, cities.enemy, barracks)
    expectOpenCorners(cities.player, cities.enemy, tower)
    expect(barracks.cells.length).toBeLessThan(barracks.w * barracks.h)
    expect(tower.cells.length).toBeLessThan(tower.w * tower.h)
  })

  it('aims marks at the occupied-cell centroid when that differs from the box centre', { timeout: 20_000 }, () => {
    const barracks = place('barracks', 'b', 24, 4, 1)
    const workshop = place('workshop', 'w', 24, 16, 0)
    const center = centroid(barracks.cells)
    const box = { x: barracks.x + barracks.w / 2, y: barracks.y + barracks.h / 2 }
    expect(Math.hypot(center.x - box.x, center.y - box.y)).toBeGreaterThan(0.2)
    const cities = mirrored([barracks, workshop])
    const fight = expectMirrored(cities.player, cities.enemy, 25)
    let aimed = 0
    for (const frame of fight.frames) {
      const sides = [
        { units: frame.player.units, foes: cities.enemy.buildings, side: 1 as const },
        { units: frame.enemy.units, foes: cities.player.buildings, side: 0 as const },
      ]
      for (const side of sides) {
        for (const unit of side.units) {
          if (unit.intent !== 'assault' && unit.intent !== 'march') continue
          for (const building of side.foes) {
            if (building.cells.length === building.w * building.h) continue
            const world = worldCells(side.side, building.cells, rules.geometry)
            const at = centroid(world)
            const mid = boxCenter(world)
            const fromCenter = Math.hypot(unit.targetX - at.x, unit.targetY - at.y)
            if (fromCenter > 1e-4) continue
            expect(Math.hypot(unit.targetX - mid.x, unit.targetY - mid.y), building.kind).toBeGreaterThan(0.2)
            aimed += 1
          }
        }
      }
    }
    expect(aimed).toBeGreaterThan(0)
  })

  it('inverts the fight when an L city and a T city swap sides', () => {
    const player = cityOf([keep('keep-p'), place('barracks', 'b', 0, 0, 1), place('tower', 'tp', 18, 14, 0)])
    const enemy = cityOf([keep('keep-e'), place('workshop', 'w', 0, 12, 2), place('tower', 'te', 16, 20, 0)])
    const forward = observeSiege(player, enemy, { replay: true, duration: 8, rules })
    const swapped = observeSiege(enemy, player, { replay: true, duration: 8, rules })
    expect(swapped.result.outcome).toBe(invert(forward.result.outcome))
    expect(swapped.result.playerSpawned).toBe(forward.result.enemySpawned)
    expect(swapped.result.enemySpawned).toBe(forward.result.playerSpawned)
    expect(swapped.result.playerDestroyedIds).toEqual(forward.result.enemyDestroyedIds)
    expect(swapped.result.enemyDestroyedIds).toEqual(forward.result.playerDestroyedIds)
    expect(swapped.observation.endGold).toEqual([forward.observation.endGold[1], forward.observation.endGold[0]])
    const limit = Math.min(forward.result.frames.length, swapped.result.frames.length)
    for (let index = 0; index < limit; index++) {
      const left = forward.result.frames[index]!
      const right = swapped.result.frames[index]!
      expect(counts(left.player.units, false)).toEqual(counts(right.enemy.units, true))
      expect(counts(left.enemy.units, true)).toEqual(counts(right.player.units, false))
    }
    expect(forward.result.frames).toHaveLength(swapped.result.frames.length)
  })
})
