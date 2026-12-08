import { describe, expect, it } from 'vitest'
import { balance, type BuildingKind, type Facing } from '../balance'
import { cellsFor, cellsOverlap, inBoundsCells } from './placement'
import { BENCH_SCENARIOS, buildCity } from './bench/scenarios'
import { MAP_W, observeSiege, resolveSiege } from './fight'
import type { Cell, City, FightFrame, FightOutcome, FightResult, UnitMark } from './types'

/**
 * Side swap is the mirror: the city passed as the enemy is placed on the
 * reflected half. A win becomes a loss, and the frames follow.
 * The generator is a fixed LCG, not a combat tie-break.
 */

const PAIR_COUNT = 100
const ROOT = 0x3d560b

type Spot = { kind: BuildingKind; id: string; x: number; y: number; facing?: Facing }

const MILITARY: { kind: BuildingKind; facing: true }[] = [
  { kind: 'barracks', facing: true },
  { kind: 'archery', facing: true },
  { kind: 'stables', facing: true },
  { kind: 'raiderCamp', facing: true },
  { kind: 'workshop', facing: true },
]

const SUPPORT: { kind: BuildingKind; facing: false }[] = [
  { kind: 'tower', facing: false },
  { kind: 'wall', facing: false },
  { kind: 'farm', facing: false },
  { kind: 'market', facing: false },
  { kind: 'temple', facing: false },
]

function makeRng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}

function keep(id: string): Spot {
  return { kind: 'keep', id, x: balance.keepOrigin.x, y: balance.keepOrigin.y }
}

function spotCells(spot: Spot): Cell[] {
  return cellsFor(spot.kind, spot.x, spot.y, 0)
}

function findSpot(rng: () => number, taken: readonly Spot[], kind: BuildingKind, facing: Facing, id: string): Spot | null {
  const spec = balance.buildings[kind]
  const limitX = balance.grid - spec.w
  const limitY = balance.grid - spec.h
  const trySpot = (x: number, y: number): Spot | null => {
    const spot = { kind, id, x, y, facing }
    const cells = spotCells(spot)
    if (!inBoundsCells(cells)) return null
    for (const other of taken) {
      if (cellsOverlap(cells, spotCells(other))) return null
    }
    return spot
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const found = trySpot(rng() % (limitX + 1), rng() % (limitY + 1))
    if (found) return found
  }
  for (let y = 0; y <= limitY; y++) {
    for (let x = 0; x <= limitX; x++) {
      const found = trySpot(x, y)
      if (found) return found
    }
  }
  return null
}

function buildSide(
  rng: () => number,
  prefix: string,
  kinds: { kind: BuildingKind; facing: boolean; face: Facing }[],
  gold: number,
): City {
  const spots: Spot[] = [keep(`${prefix}-keep`)]
  for (let index = 0; index < kinds.length; index++) {
    const entry = kinds[index]!
    const spot = findSpot(rng, spots, entry.kind, entry.facing ? entry.face : 0, `${prefix}-${entry.kind}-${index}`)
    if (!spot) throw new Error(`${prefix} could not place ${entry.kind}`)
    spots.push(spot)
  }
  return buildCity(gold, spots)
}

function pairing(index: number): { player: City; enemy: City } {
  const rng = makeRng(ROOT + index * 9973)
  const faceA = (index % 4) as Facing
  const faceB = ((index + 1) % 4) as Facing
  const militaryA = MILITARY[index % MILITARY.length]!
  const militaryB = MILITARY[(index + 1) % MILITARY.length]!
  const extraA = MILITARY[(index + 2) % MILITARY.length]!
  const supportA = SUPPORT[index % SUPPORT.length]!
  const supportB = SUPPORT[(index + 2) % SUPPORT.length]!
  const wallA = SUPPORT[1]!
  const farmB = SUPPORT[2]!
  const player = buildSide(
    rng,
    'a',
    [
      { ...militaryA, face: faceA },
      { ...supportA, face: faceA },
      { ...extraA, face: faceA },
      { ...wallA, face: 0 },
    ],
    80 + (index % 5) * 40,
  )
  const enemy = buildSide(
    rng,
    'b',
    [
      { ...militaryB, face: faceB },
      { ...supportB, face: faceB },
      { kind: 'tower', facing: false, face: 0 },
      { ...farmB, face: 0 },
    ],
    60 + (index % 4) * 50,
  )
  return { player, enemy }
}

function invert(outcome: FightOutcome): FightOutcome {
  if (outcome === 'win') return 'loss'
  if (outcome === 'loss') return 'win'
  return 'draw'
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false
  }
  return true
}

function outcomeGap(forward: { result: FightResult; endGold: [number, number] }, swapped: { result: FightResult; endGold: [number, number] }): string[] {
  const gaps: string[] = []
  const left = forward.result
  const right = swapped.result
  if (right.outcome !== invert(left.outcome)) gaps.push(`outcome ${left.outcome} vs ${right.outcome}`)
  if (right.duration !== left.duration) gaps.push(`duration ${left.duration} vs ${right.duration}`)
  if (right.endReason !== left.endReason) gaps.push(`end ${left.endReason} vs ${right.endReason}`)
  if (right.playerKeepDestroyedAt !== left.enemyKeepDestroyedAt) {
    gaps.push(`keep A ${left.playerKeepDestroyedAt} vs ${right.enemyKeepDestroyedAt}`)
  }
  if (right.enemyKeepDestroyedAt !== left.playerKeepDestroyedAt) {
    gaps.push(`keep B ${left.enemyKeepDestroyedAt} vs ${right.playerKeepDestroyedAt}`)
  }
  if (right.playerSpawned !== left.enemySpawned || right.enemySpawned !== left.playerSpawned) {
    gaps.push(`spawns ${left.playerSpawned}/${left.enemySpawned} vs ${right.enemySpawned}/${right.playerSpawned}`)
  }
  if (!sameIds(right.playerDestroyedIds, left.enemyDestroyedIds) || !sameIds(right.enemyDestroyedIds, left.playerDestroyedIds)) {
    gaps.push(
      `destroyed [${left.playerDestroyedIds}] / [${left.enemyDestroyedIds}] vs [${right.enemyDestroyedIds}] / [${right.playerDestroyedIds}]`,
    )
  }
  if (swapped.endGold[0] !== forward.endGold[1] || swapped.endGold[1] !== forward.endGold[0]) {
    gaps.push(`gold ${forward.endGold.join(',')} vs ${swapped.endGold.join(',')}`)
  }
  return gaps
}

function mirrorCenter(x: number): number {
  return MAP_W - x
}

function unitKey(unit: UnitMark, mirrored: boolean): string {
  const x = mirrored ? mirrorCenter(unit.x) : unit.x
  const targetX = mirrored ? mirrorCenter(unit.targetX) : unit.targetX
  return [unit.kind, x.toFixed(4), unit.y.toFixed(4), unit.hp.toFixed(4), unit.intent, targetX.toFixed(3), unit.targetY.toFixed(3), unit.target].join('|')
}

function counts(units: readonly UnitMark[], mirrored: boolean): Map<string, number> {
  const map = new Map<string, number>()
  for (const unit of units) {
    const key = unitKey(unit, mirrored)
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
}

function frameGap(forward: FightFrame, swapped: FightFrame): string | null {
  if (forward.player.hp.join(',') !== swapped.enemy.hp.join(',')) return 'city A building hp'
  if (forward.enemy.hp.join(',') !== swapped.player.hp.join(',')) return 'city B building hp'
  const aForward = counts(forward.player.units, false)
  const aSwapped = counts(swapped.enemy.units, true)
  for (const [key, count] of aForward) {
    if (aSwapped.get(key) !== count) return `city A unit ${key}`
  }
  const bForward = counts(forward.enemy.units, true)
  const bSwapped = counts(swapped.player.units, false)
  for (const [key, count] of bForward) {
    if (bSwapped.get(key) !== count) return `city B unit ${key}`
  }
  return null
}

function firstFrameGap(player: City, enemy: City, duration?: number): string {
  const forward = resolveSiege(player, enemy, { replay: true, duration })
  const swapped = resolveSiege(enemy, player, { replay: true, duration })
  const limit = Math.min(forward.frames.length, swapped.frames.length)
  for (let index = 0; index < limit; index++) {
    const gap = frameGap(forward.frames[index]!, swapped.frames[index]!)
    if (gap) return `frame ${index} t=${forward.frames[index]!.t}: ${gap}`
  }
  if (forward.frames.length !== swapped.frames.length) {
    return `frame count ${forward.frames.length} vs ${swapped.frames.length}`
  }
  return 'frames matched'
}

function settle(player: City, enemy: City, duration?: number) {
  const forward = observeSiege(player, enemy, { audit: true, duration })
  const swapped = observeSiege(enemy, player, { audit: true, duration })
  return {
    forward: { result: forward.result, endGold: forward.observation.endGold },
    swapped: { result: swapped.result, endGold: swapped.observation.endGold },
  }
}

describe('benchmark side swap', () => {
  it('inverts every benchmark scenario', { timeout: 180_000 }, () => {
    const failures: string[] = []
    for (const scenario of BENCH_SCENARIOS) {
      const { forward, swapped } = settle(scenario.player, scenario.enemy)
      const gaps = outcomeGap(forward, swapped)
      if (gaps.length > 0) {
        const where = firstFrameGap(scenario.player, scenario.enemy)
        failures.push(`${scenario.id}: ${gaps.join('; ')} | ${where}`)
      }
    }
    expect(failures).toEqual([])
  })
})

describe('seeded asymmetric side swap', () => {
  it('inverts 100 fixed-seed city pairs and audits movement', { timeout: 180_000 }, () => {
    const failures: string[] = []
    for (let index = 0; index < PAIR_COUNT; index++) {
      const { player, enemy } = pairing(index)
      const layout = (city: City) => city.buildings.map((building) => `${building.kind}@${building.x},${building.y},f${building.facing}`).join('|')
      expect(layout(player), `pairing ${index} is symmetric`).not.toEqual(layout(enemy))
      const military = [...player.buildings, ...enemy.buildings].some((building) =>
        MILITARY.some((entry) => entry.kind === building.kind),
      )
      expect(military, `pairing ${index} has no military`).toBe(true)
      const { forward, swapped } = settle(player, enemy)
      const gaps = outcomeGap(forward, swapped)
      if (gaps.length > 0) {
        const where = firstFrameGap(player, enemy)
        failures.push(`pair ${index}: ${gaps.join('; ')} | ${where}`)
        if (failures.length >= 5) break
      } else if (index % 10 === 0) {
        const where = firstFrameGap(player, enemy)
        if (where !== 'frames matched') failures.push(`pair ${index} frames: ${where}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('repeats the first pairing', () => {
    const { player, enemy } = pairing(0)
    const once = resolveSiege(player, enemy, { audit: true })
    const twice = resolveSiege(player, enemy, { audit: true })
    const { frames: _one, ...left } = once
    const { frames: _two, ...right } = twice
    expect(left).toEqual(right)
  })
})
