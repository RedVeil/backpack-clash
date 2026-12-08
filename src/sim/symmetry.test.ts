import { describe, expect, it } from 'vitest'
import { balance, type BuildingKind, type Facing } from '../balance'
import { scenarioById, buildCity } from './bench/scenarios'
import { MAP_W, computeKeepFlowFields, observeSiege, resolveSiege } from './fight'
import type { City, FightFrame, UnitMark } from './types'

/**
 * Symmetry contract:
 * - A mirrored city has no player-side or enemy-side advantage.
 * - Swapping the two participants inverts the result, because the enemy city
 *   is already placed as the horizontal mirror.
 * - Both keeps falling on the same tick is a draw.
 * - The same inputs replay to the same result. Nothing here is randomized.
 * Frame alignment is exact spatial symmetry. A draw with equal totals is only
 * outcome symmetry, and the tests ask for the stricter one where they can.
 */

function keep(id = 'keep') {
  return { kind: 'keep' as const, id, x: balance.keepOrigin.x, y: balance.keepOrigin.y }
}

function mirrored(gold: number, spots: { kind: BuildingKind; id: string; x: number; y: number; facing?: Facing }[]): {
  player: City
  enemy: City
} {
  const spotsWithKeep = [keep(), ...spots]
  return { player: buildCity(gold, spotsWithKeep), enemy: buildCity(gold, spotsWithKeep) }
}

function mirrorCenter(x: number): number {
  return MAP_W - x
}

function unitKey(unit: UnitMark, mirrored: boolean): string {
  const x = mirrored ? mirrorCenter(unit.x) : unit.x
  const targetX = mirrored ? mirrorCenter(unit.targetX) : unit.targetX
  return [
    unit.kind,
    x.toFixed(4),
    unit.y.toFixed(4),
    unit.hp.toFixed(4),
    unit.intent,
    targetX.toFixed(3),
    unit.targetY.toFixed(3),
    unit.target,
  ].join('|')
}

function counts(units: readonly UnitMark[], mirrored: boolean): Map<string, number> {
  const map = new Map<string, number>()
  for (const unit of units) {
    const key = unitKey(unit, mirrored)
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
}

function frameMismatch(frame: FightFrame): string | null {
  if (frame.player.hp.join(',') !== frame.enemy.hp.join(',')) {
    return `building hp ${frame.player.hp.join(',')} vs ${frame.enemy.hp.join(',')}`
  }
  const left = counts(frame.player.units, false)
  const right = counts(frame.enemy.units, true)
  for (const [key, count] of left) {
    if (right.get(key) !== count) return `player unit ${key} x${count} vs enemy x${right.get(key) ?? 0}`
  }
  for (const key of right.keys()) {
    if (!left.has(key)) return `enemy unit ${key} has no player mirror`
  }
  return null
}

function expectMirroredFight(player: City, enemy: City, duration?: number) {
  const first = resolveSiege(player, enemy, { replay: true, duration })
  const second = resolveSiege(player, enemy, { replay: true, duration })
  expect(first.outcome).toBe('draw')
  expect(first.playerSpawned).toBe(first.enemySpawned)
  expect(first.playerKeepDestroyedAt).toBe(first.enemyKeepDestroyedAt)
  expect(first.playerDestroyedIds).toEqual(first.enemyDestroyedIds)
  for (let index = 0; index < first.frames.length; index++) {
    const mismatch = frameMismatch(first.frames[index]!)
    expect(mismatch, `frame ${index} t=${first.frames[index]!.t}`).toBeNull()
  }
  expect(second.frames).toEqual(first.frames)
  return first
}

function expectFlowMirror(player: City, enemy: City) {
  const view = computeKeepFlowFields(
    player,
    enemy,
    player.buildings.map(() => 1),
    enemy.buildings.map(() => 1),
  )
  for (let y = 0; y < balance.grid; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const index = y * MAP_W + x
      const mirror = y * MAP_W + (MAP_W - 1 - x)
      const px = view.nextX[0][index]!
      const py = view.nextY[0][index]!
      const ex = view.nextX[1][mirror]!
      const ey = view.nextY[1][mirror]!
      const expectedX = px < 0 ? -1 : MAP_W - 1 - px
      expect({ x, y, ex, ey }, `flow ${x},${y}`).toEqual({ x, y, ex: expectedX, ey: py })
    }
  }
}

const wallGap = [0, 2, 4, 6, 8, 10, 16, 18, 20, 22, 24, 26, 28].map((y) => ({
  kind: 'wall' as const,
  id: `wall-${y}`,
  x: 22,
  y,
}))

describe('mirrored cities', () => {
  it('draws the benchmark barracks mirror on every frame, including the old divergence', () => {
    const scenario = scenarioById('symmetry-barracks')
    const result = expectMirroredFight(scenario.player, scenario.enemy)
    const frame = result.frames[125]
    expect(frame?.t).toBeCloseTo(6.25)
    expect(frameMismatch(frame!)).toBeNull()
    expect(result.endReason).toBe('timeout')
    expect(result.playerKeepDestroyedAt).toBeNull()
  })

  it('draws the benchmark congestion mirror on every frame', { timeout: 30_000 }, () => {
    const scenario = scenarioById('congestion-gate')
    const result = expectMirroredFight(scenario.player, scenario.enemy)
    const frame = result.frames[125]
    expect(frame?.t).toBeCloseTo(6.25)
    expect(frameMismatch(frame!)).toBeNull()
    expect(result.endReason).toBe('timeout')
  })

  it('draws a one-tile wall gap', () => {
    const cities = mirrored(200, [{ kind: 'barracks', id: 'b', x: 0, y: 12, facing: 0 }, ...wallGap])
    expectMirroredFight(cities.player, cities.enemy)
  })

  it('draws melee guards and ranged archers', () => {
    const guards = mirrored(80, [{ kind: 'barracks', id: 'b', x: 0, y: 0, facing: 0 }])
    const archers = mirrored(80, [{ kind: 'archery', id: 'a', x: 0, y: 12, facing: 0 }])
    expectMirroredFight(guards.player, guards.enemy)
    expectMirroredFight(archers.player, archers.enemy)
  })

  it('draws towers facing mirrored guards', () => {
    const cities = mirrored(80, [
      { kind: 'barracks', id: 'b', x: 0, y: 12, facing: 0 },
      { kind: 'tower', id: 't', x: 20, y: 10 },
    ])
    expectMirroredFight(cities.player, cities.enemy)
  })

  it('draws each military order', () => {
    const orders: { kind: BuildingKind; id: string }[] = [
      { kind: 'barracks', id: 'smash' },
      { kind: 'archery', id: 'hunt' },
      { kind: 'stables', id: 'rush' },
      { kind: 'raiderCamp', id: 'loot' },
      { kind: 'workshop', id: 'siege' },
    ]
    for (const order of orders) {
      const cities = mirrored(120, [{ kind: order.kind, id: order.id, x: 0, y: 12, facing: 0 }])
      const result = expectMirroredFight(cities.player, cities.enemy)
      expect(result.playerSpawned, order.id).toBeGreaterThan(0)
    }
  })

  it('draws a mixed army', () => {
    const cities = mirrored(400, [
      { kind: 'barracks', id: 'b', x: 0, y: 0, facing: 0 },
      { kind: 'archery', id: 'a', x: 0, y: 12, facing: 0 },
      { kind: 'stables', id: 's', x: 0, y: 20, facing: 0 },
      { kind: 'workshop', id: 'w', x: 16, y: 0, facing: 0 },
      { kind: 'raiderCamp', id: 'r', x: 16, y: 20, facing: 0 },
      { kind: 'tower', id: 't', x: 22, y: 8 },
    ])
    expectMirroredFight(cities.player, cities.enemy)
  })

  it('mirrors north, south, and west doors', () => {
    const facings: { name: string; facing: Facing; x: number; y: number }[] = [
      { name: 'south', facing: 1, x: 10, y: 16 },
      { name: 'west', facing: 2, x: 18, y: 12 },
      { name: 'north', facing: 3, x: 10, y: 16 },
    ]
    for (const entry of facings) {
      const cities = mirrored(80, [{ kind: 'barracks', id: 'b', x: entry.x, y: entry.y, facing: entry.facing }])
      expectFlowMirror(cities.player, cities.enemy)
      const result = expectMirroredFight(cities.player, cities.enemy)
      expect(result.playerSpawned, entry.name).toBeGreaterThan(0)
    }
  })

  it('destroys both keeps on the same tick when mirrored rams can finish the siege', () => {
    const cities = mirrored(400, [{ kind: 'workshop', id: 'w', x: 0, y: 12, facing: 0 }])
    const result = expectMirroredFight(cities.player, cities.enemy, 120)
    expect(result.endReason).toBe('keeps')
    expect(result.playerKeepDestroyedAt).not.toBeNull()
    expect(result.playerKeepDestroyedAt).toBe(result.enemyKeepDestroyedAt)
    expect(result.outcome).toBe('draw')
  })
})

describe('side swap', () => {
  it('inverts an asymmetric battle, including frames', () => {
    const player = buildCity(40, [keep('p-keep'), { kind: 'barracks', id: 'p-barracks', x: 0, y: 0, facing: 0 }])
    const enemy = buildCity(100, [
      keep('e-keep'),
      { kind: 'barracks', id: 'e-barracks', x: 0, y: 18, facing: 0 },
      { kind: 'farm', id: 'e-farm', x: 18, y: 20 },
      { kind: 'tower', id: 'e-tower', x: 18, y: 4 },
    ])
    const forward = observeSiege(player, enemy, { replay: true })
    const swapped = observeSiege(enemy, player, { replay: true })
    expect(forward.result.outcome).not.toBe('draw')
    expect(swapped.result.outcome).toBe(forward.result.outcome === 'win' ? 'loss' : 'win')
    expect(swapped.result.duration).toBe(forward.result.duration)
    expect(swapped.result.endReason).toBe(forward.result.endReason)
    expect(swapped.result.playerKeepDestroyedAt).toBe(forward.result.enemyKeepDestroyedAt)
    expect(swapped.result.enemyKeepDestroyedAt).toBe(forward.result.playerKeepDestroyedAt)
    expect(swapped.result.playerSpawned).toBe(forward.result.enemySpawned)
    expect(swapped.result.enemySpawned).toBe(forward.result.playerSpawned)
    expect(swapped.observation.endGold[0]).toBe(forward.observation.endGold[1])
    expect(swapped.observation.endGold[1]).toBe(forward.observation.endGold[0])
    expect(swapped.result.frames.length).toBe(forward.result.frames.length)
    for (let index = 0; index < forward.result.frames.length; index++) {
      const left = forward.result.frames[index]!
      const right = swapped.result.frames[index]!
      expect(left.player.hp.join(','), `hp ${index}`).toBe(right.enemy.hp.join(','))
      expect(left.enemy.hp.join(','), `hp ${index}`).toBe(right.player.hp.join(','))
      expect(counts(left.player.units, false)).toEqual(counts(right.enemy.units, true))
      expect(counts(left.enemy.units, true)).toEqual(counts(right.player.units, false))
    }
  })
})

describe('determinism', () => {
  it('repeats a mirrored fight without replay', () => {
    const scenario = scenarioById('symmetry-barracks')
    const runs = [1, 2, 3].map(() => resolveSiege(scenario.player, scenario.enemy))
    for (const run of runs) {
      const { frames: _frames, ...rest } = run
      const { frames: _again, ...expected } = runs[0]!
      expect(rest).toEqual(expected)
    }
  })
})
