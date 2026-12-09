import { describe, expect, it } from 'vitest'
import { compactDevelopmentConfig, loadConfig } from '../config'
import { legacySquareTerritory } from '../territory/legacy'
import { buildingOutput } from './facing'
import { computeKeepFlowFields, resolveSiege } from './fight'
import { makeBuilding } from './placement'
import { prepareRules, shippedRules } from './rules'
import type { City, PlacedBuilding } from './types'
import { mirrorCityX } from './world'

function city(buildings: PlacedBuilding[], gold = 80): City {
  return { gold, buildings, nextId: 20, territory: legacySquareTerritory(30) }
}

describe('combat uses occupied cells', () => {
  it('blocks occupied cells, lets flow through an empty corner, and frees exactly those cells when the building is destroyed', () => {
    const cells = [
      { x: 20, y: 20 },
      { x: 20, y: 21 },
      { x: 20, y: 22 },
      { x: 21, y: 22 },
    ]
    const irregular: PlacedBuilding = {
      id: 'l',
      kind: 'wall',
      x: 20,
      y: 20,
      w: 2,
      h: 3,
      rot: 0,
      facing: 0,
      cells,
      scarred: false,
      locked: true,
    }
    const player = city([makeBuilding('keep', 'keep-1', 6, 6), irregular])
    const enemy = city([makeBuilding('keep', 'keep-e', 6, 6)])
    const width = shippedRules().geometry.laneW
    const at = (view: ReturnType<typeof computeKeepFlowFields>, x: number, y: number) => {
      const index = y * width + x
      return view.nextX[0][index]!
    }
    const alive = computeKeepFlowFields(player, enemy, [], [])
    for (const cell of cells) expect(at(alive, cell.x, cell.y), `${cell.x},${cell.y}`).toBe(-1)
    expect(at(alive, 21, 20)).toBeGreaterThanOrEqual(0)
    expect(at(alive, 21, 21)).toBeGreaterThanOrEqual(0)
    const into = { x: alive.nextX[0][20 * width + 21]!, y: alive.nextY[0][20 * width + 21]! }
    expect(cells.some((cell) => cell.x === into.x && cell.y === into.y)).toBe(false)

    const destroyed = computeKeepFlowFields(player, enemy, [800, 0], [])
    for (const cell of cells) expect(at(destroyed, cell.x, cell.y), `${cell.x},${cell.y} freed`).toBeGreaterThanOrEqual(0)
    expect(at(destroyed, 6, 6)).toBe(-1)
    expect(at(destroyed, 21, 20)).toBeGreaterThanOrEqual(0)
  })

  it('spawns on the authored output and mirrors that tile for the enemy', () => {
    const rules = prepareRules(loadConfig(compactDevelopmentConfig()).config)
    const playerBarracks = makeBuilding('barracks', 'b1', 0, 0, 0, {}, rules)
    const enemyBarracks = makeBuilding('barracks', 'b2', 0, 0, 0, {}, rules)
    const output = buildingOutput(playerBarracks, rules)
    expect(output).toEqual({ x: 2, y: 2 })
    const fight = resolveSiege(
      city([makeBuilding('keep', 'keep-1', 6, 6, 0, {}, rules), playerBarracks]),
      city([makeBuilding('keep', 'keep-e', 6, 6, 0, {}, rules), enemyBarracks]),
      { duration: 4, replay: true, rules },
    )
    expect(fight.playerSpawned).toBeGreaterThan(0)
    expect(fight.enemySpawned).toBeGreaterThan(0)
    const playerUnit = fight.frames.find((frame) => frame.player.units.length > 0)?.player.units[0]
    const enemyUnit = fight.frames.find((frame) => frame.enemy.units.length > 0)?.enemy.units[0]
    expect(playerUnit).toBeDefined()
    expect(enemyUnit).toBeDefined()
    expect(Math.floor(playerUnit!.x)).toBe(2)
    expect(Math.floor(playerUnit!.y)).toBe(2)
    expect(Math.floor(enemyUnit!.x)).toBe(mirrorCityX(2, rules.geometry))
    expect(Math.floor(enemyUnit!.y)).toBe(2)
  })
})
