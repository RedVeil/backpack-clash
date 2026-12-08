import { describe, expect, it } from 'vitest'
import { balance, type BuildingKind, type Facing } from '../balance'
import { scenarioById, buildCity } from './bench/scenarios'
import { MAP_W, mirroredSightMismatch, resolveSiege } from './fight'
import type { City, FightFrame, UnitMark } from './types'

/**
 * One mechanism per fight. Each mirrored city must stay spatially mirrored,
 * and the movement invariants run on every tick.
 */

function keep(id = 'keep') {
  return { kind: 'keep' as const, id, x: balance.keepOrigin.x, y: balance.keepOrigin.y }
}

function mirrored(
  gold: number,
  spots: { kind: BuildingKind; id: string; x: number; y: number; facing?: Facing }[],
): { player: City; enemy: City } {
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

function expectMirrored(player: City, enemy: City, duration?: number) {
  const first = resolveSiege(player, enemy, { replay: true, audit: true, duration })
  const second = resolveSiege(player, enemy, { replay: true, audit: true, duration })
  expect(first.outcome).toBe('draw')
  expect(first.playerSpawned).toBe(first.enemySpawned)
  expect(first.playerKeepDestroyedAt).toBe(first.enemyKeepDestroyedAt)
  expect(second.frames).toEqual(first.frames)
  for (let index = 0; index < first.frames.length; index++) {
    const mismatch = frameMismatch(first.frames[index]!)
    expect(mismatch, `frame ${index} t=${first.frames[index]!.t}`).toBeNull()
  }
  return first
}

function maxStillStreak(frames: readonly FightFrame[]): { streak: number; key: string } {
  const active = new Map<string, number>()
  let best = { streak: 0, key: '' }
  for (const frame of frames) {
    const present = new Set<string>()
    const sides = [
      ['p', frame.player.units],
      ['e', frame.enemy.units],
    ] as const
    for (const [side, units] of sides) {
      for (const unit of units) {
        if (unit.hp <= 0) continue
        if (unit.intent !== 'march' && unit.intent !== 'assault') continue
        const key = `${side}:${unit.kind}:${unit.intent}:${unit.x.toFixed(2)},${unit.y.toFixed(2)}`
        present.add(key)
        const streak = (active.get(key) ?? 0) + 1
        active.set(key, streak)
        if (streak > best.streak) best = { streak, key }
      }
    }
    for (const key of active.keys()) {
      if (!present.has(key)) active.delete(key)
    }
  }
  return best
}

describe('order diagnostics', () => {
  it('fires mirrored towers on the same ticks', () => {
    const cities = mirrored(160, [
      { kind: 'barracks', id: 'b', x: 0, y: 12, facing: 0 },
      { kind: 'tower', id: 't', x: 20, y: 10 },
    ])
    const result = expectMirrored(cities.player, cities.enemy, 40)
    let simultaneous = 0
    for (let index = 1; index < result.frames.length; index++) {
      const prev = result.frames[index - 1]!
      const frame = result.frames[index]!
      const playerDrop = hpSum(prev.player.units) - hpSum(frame.player.units)
      const enemyDrop = hpSum(prev.enemy.units) - hpSum(frame.enemy.units)
      if (playerDrop > 0 && enemyDrop > 0 && Math.abs(playerDrop - enemyDrop) < 1e-6) simultaneous += 1
    }
    expect(simultaneous).toBeGreaterThan(0)
  })

  it('keeps equal-distance unit targets mirrored', () => {
    const cities = mirrored(160, [
      { kind: 'archery', id: 'low', x: 0, y: 0, facing: 0 },
      { kind: 'archery', id: 'high', x: 0, y: 18, facing: 0 },
    ])
    const result = expectMirrored(cities.player, cities.enemy, 25)
    expect(result.playerSpawned).toBeGreaterThan(1)
  })

  it('keeps equal-distance tower targets mirrored', () => {
    const cities = mirrored(200, [
      { kind: 'barracks', id: 'low', x: 0, y: 0, facing: 0 },
      { kind: 'barracks', id: 'high', x: 0, y: 18, facing: 0 },
      { kind: 'tower', id: 't', x: 20, y: 12 },
    ])
    const result = expectMirrored(cities.player, cities.enemy, 30)
    expect(result.playerSpawned).toBeGreaterThan(1)
  })

  it('spawns and shoots on a shared tower and barracks tick', () => {
    const cities = mirrored(120, [
      { kind: 'barracks', id: 'b', x: 0, y: 12, facing: 0 },
      { kind: 'tower', id: 't', x: 18, y: 8 },
    ])
    const result = expectMirrored(cities.player, cities.enemy, 12)
    const frame = result.frames[120]
    expect(frame?.t).toBeCloseTo(6)
    expect(frameMismatch(frame!)).toBeNull()
    expect(result.playerSpawned).toBeGreaterThan(0)
  })

  it('assigns contested attack slots without stacking rams', () => {
    const cities = mirrored(400, [
      { kind: 'workshop', id: 'low', x: 0, y: 0, facing: 0 },
      { kind: 'workshop', id: 'high', x: 0, y: 16, facing: 0 },
    ])
    const result = expectMirrored(cities.player, cities.enemy, 45)
    expect(result.playerSpawned).toBeGreaterThan(1)
  })

  it('resolves contested tiles deterministically and exchanges head-on rams', () => {
    const cities = mirrored(400, [{ kind: 'workshop', id: 'w', x: 0, y: 12, facing: 0 }])
    const first = expectMirrored(cities.player, cities.enemy, 40)
    let crossed = false
    for (const frame of first.frames) {
      if (frame.player.units.some((unit) => unit.kind === 'ram' && unit.x > MAP_W / 2)) crossed = true
    }
    expect(crossed).toBe(true)
    const gate = scenarioById('congestion-gate')
    const gateRun = resolveSiege(gate.player, gate.enemy, { replay: true, audit: true, duration: 15 })
    const gateAgain = resolveSiege(gate.player, gate.enemy, { replay: true, audit: true, duration: 15 })
    expect(gateAgain.frames).toEqual(gateRun.frames)
  })

  it('blocks a mirrored ray exactly when the original ray is blocked', () => {
    const open = mirrored(0, [])
    expect(mirroredSightMismatch(open.player, open.enemy)).toBeNull()
    const walled = mirrored(0, [
      { kind: 'wall', id: 'w1', x: 14, y: 12 },
      { kind: 'wall', id: 'w2', x: 14, y: 16 },
      { kind: 'wall', id: 'w3', x: 18, y: 14 },
    ])
    expect(mirroredSightMismatch(walled.player, walled.enemy)).toBeNull()
    const archers = mirrored(80, [
      { kind: 'archery', id: 'a', x: 0, y: 12, facing: 0 },
      { kind: 'wall', id: 'w', x: 16, y: 14 },
    ])
    expectMirrored(archers.player, archers.enemy, 20)
  })
})

describe('equal-progress stalls', () => {
  it('keeps an open field moving and lets a packed gate stand', () => {
    const open = mirrored(80, [{ kind: 'barracks', id: 'b', x: 0, y: 12, facing: 0 }])
    const openFight = resolveSiege(open.player, open.enemy, { replay: true, audit: true, duration: 20 })
    const gate = scenarioById('congestion-gate')
    const gateFight = resolveSiege(gate.player, gate.enemy, { replay: true, audit: true, duration: 20 })
    const openStall = maxStillStreak(openFight.frames)
    const gateStall = maxStillStreak(gateFight.frames)
    expect(openStall.streak).toBeLessThan(40)
    expect(gateStall.streak).toBeGreaterThan(openStall.streak)
  })
})

function hpSum(units: readonly UnitMark[]): number {
  let sum = 0
  for (const unit of units) {
    if (unit.hp > 0) sum += unit.hp
  }
  return sum
}
