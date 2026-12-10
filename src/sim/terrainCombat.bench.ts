import { expect, it } from 'vitest'
import { createProceduralRival } from '../content/proceduralRivals'
import { isTraversable } from '../terrain'
import { fixtureCity, grassConfig, placeFixture, prepared, rangedStressBattle, terrainConfig, type ProceduralBattle } from './bench/terrainScenarios'
import { observePreparedSiege } from './fight'
import { formatSeed } from './rng'
import { prepareRules } from './rules'
import type { FightFrame } from './types'

function startingBattle() {
  const rules = prepareRules(terrainConfig())
  for (let i = 0; i < 40; i++) {
    const left = createProceduralRival('military', formatSeed(i), rules)
    const right = createProceduralRival('mixed', formatSeed(i + 100), rules)
    if (left.ok && right.ok) return prepared(left.city, right.city, rules, formatSeed(i + 200))
  }
  throw new Error('No seeded starting matchup')
}

function expandedBattle(obstacles: boolean) {
  const config = terrainConfig()
  if (obstacles) config.territory.battlefield.minHeight = 46
  const rules = prepareRules(config)
  const w = obstacles ? 52 : 18
  const h = obstacles ? 46 : 15
  const city = (width: number) => {
    const result = fixtureCity(width, h, (x, y) => {
      if (!obstacles || y < 12 || x % 7 === 0) return 'grass'
      return x % 7 <= 2 ? 'rock' : x % 7 <= 4 ? 'water' : 'forest'
    })
    const split = Math.floor(width / 2)
    const [parcel] = result.territory.parcels
    const start = parcel!.tiles.filter(tile => tile.x < split)
    const expansion = parcel!.tiles.filter(tile => tile.x >= split).map(tile => ({ ...tile, x: tile.x - split }))
    result.territory = {
      startingTileCount: start.length,
      parcels: [
        { ...parcel!, tiles: start },
        { ...parcel!, id: 'expanded', x: split, tiles: expansion },
      ],
    }
    placeFixture(result, rules, 'keep', 1, 3)
    placeFixture(result, rules, 'barracks', width - 6, 2)
    placeFixture(result, rules, 'workshop', width - 7, 7, {}, 3)
    placeFixture(result, rules, 'farm', width - 2, 2)
    placeFixture(result, rules, 'tower', width - 3, 6)
    return result
  }
  return prepared(city(w), city(w - 3), rules)
}

function frontlineBattle(destruction: boolean, defendingTowers = false) {
  const config = grassConfig(9, 15)
  config.units.guard = {
    ...config.units.guard, peelToUnits: !destruction, order: destruction ? 'siege' : 'smash',
  }
  if (destruction) {
    config.buildings.farm = { ...config.buildings.farm, hp: 10 }
    config.buildings.wall = { ...config.buildings.wall, hp: 10 }
    config.buildings.keep = { ...config.buildings.keep, hp: 8000 }
  }
  if (defendingTowers) config.buildings.tower = { ...config.buildings.tower, hp: 15 }
  const rules = prepareRules(config)
  const city = (attacking: boolean) => {
    const result = fixtureCity(18, 15, (x, y) => x === 15 && y % 4 !== 1 && !destruction ? 'rock' : 'grass')
    placeFixture(result, rules, 'keep', 0, 5)
    for (let y = 0; y <= 12; y += 3) {
      if (attacking || !destruction) {
        placeFixture(result, rules, destruction ? 'barracks' : 'guardhouse', 5, y)
        placeFixture(result, rules, 'barracks', 9, y)
      }
      if (destruction && !attacking) {
        placeFixture(result, rules, 'farm', 14, y)
        placeFixture(result, rules, 'wall', 17, y)
        placeFixture(result, rules, 'wall', 12, y)
      }
    }
    if (defendingTowers && !attacking) {
      placeFixture(result, rules, 'tower', 12, 1)
      placeFixture(result, rules, 'tower', 12, 10)
    }
    return result
  }
  const left = city(true)
  const right = city(false)
  if (destruction) left.gold = 400
  else {
    right.buildings.pop()
    right.gold = 550
  }
  return prepared(left, right, rules)
}

const setups = [
  ['starting', startingBattle],
  ['expanded', () => expandedBattle(false)],
  ['obstacle-heavy', () => expandedBattle(true)],
  ['congestion', () => frontlineBattle(false)],
  ['destruction', () => frontlineBattle(true)],
  ['destruction-towers', () => frontlineBattle(true, true)],
  ['ranged-forest', () => rangedStressBattle(formatSeed(821), 'forest')],
  ['ranged-rock', () => rangedStressBattle(formatSeed(864), 'rock')],
] as const

function percentile(values: number[], fraction: number) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]!
}

function slotSample(battle: ProceduralBattle, frames: FightFrame[]) {
  const { width, height, battlefield, rules, buildings } = battle
  const counts = { assignments: 0, remoteAssignments: 0, unreachable: 0, detours: 0, nonDescendingSteps: 0 }
  const size = width * height
  const terrain = Array.from({ length: size }, (_, i) => isTraversable(rules.territory.terrain, battlefield.terrainAtIndex(i)!))
  for (let tick = 0; tick < frames.length - 1; tick += 10) {
    const frame = frames[tick]!
    const following = frames[tick + 1]!
    const sides = [frame.player, frame.enemy] as const
    const occupied = new Set<number>()
    for (const side of [0, 1] as const) {
      buildings[side].forEach((building, index) => {
        if (sides[side].hp[index]! <= 0) return
        for (const cell of building.cells) occupied.add(cell.y * width + cell.x)
      })
    }
    for (const side of [0, 1] as const) {
      const current = sides[side]
      const next = side === 0 ? following.player : following.enemy
      const sameUnits = current.units.length === next.units.length && current.units.every(unit => unit.hp > 0)
      for (const [unitIndex, unit] of current.units.entries()) {
        if (unit.hp <= 0 || unit.intent !== 'assault' || unit.pathTiles !== 1) continue
        const x = Math.floor(unit.x), y = Math.floor(unit.y)
        const tx = current.path[unit.pathAt]!, ty = current.path[unit.pathAt + 1]!
        const lowerBound = Math.abs(x - tx) + Math.abs(y - ty)
        counts.assignments++
        if (lowerBound === 0) continue
        counts.remoteAssignments++
        const distances = new Int32Array(size).fill(-1)
        const goal = ty * width + tx
        distances[goal] = 0
        const todo = [goal]
        for (let i = 0; i < todo.length; i++) {
          const at = todo[i]!
          const col = at % width
          for (const neighbor of [col > 0 ? at - 1 : -1, col < width - 1 ? at + 1 : -1, at - width, at + width]) {
            if (!terrain[neighbor] || occupied.has(neighbor) || distances[neighbor] !== -1) continue
            distances[neighbor] = distances[at]! + 1
            todo.push(neighbor)
          }
        }
        const distance = distances[y * width + x]!
        if (distance < 0) counts.unreachable++
        if (distance > lowerBound) counts.detours++
        const nextUnit = sameUnits ? next.units[unitIndex] : undefined
        if (distance <= 0 || !nextUnit || nextUnit.intent !== 'assault' || nextUnit.pathTiles !== 1 ||
          next.path[nextUnit.pathAt] !== tx || next.path[nextUnit.pathAt + 1] !== ty) continue
        const nx = Math.floor(nextUnit.x), ny = Math.floor(nextUnit.y)
        if (nx === x && ny === y) continue
        if (distances[ny * width + nx]! >= distance) counts.nonDescendingSteps++
      }
    }
  }
  return counts
}

it.skipIf(import.meta.env.MODE !== 'terrain-combat-bench')('profiles whole prepared battles and sampled slot assignments', async () => {
  const runtime = process as typeof process & { memoryUsage(): { heapUsed: number; arrayBuffers: number } }
  const collect = (globalThis as { gc?: () => void }).gc
  if (!collect) throw new Error('Run the benchmark with node --expose-gc')
  for (const [id, setup] of setups) {
    const battle = setup()
    const run = () => {
      const { observation, result } = observePreparedSiege(battle)
      return { ...observation.meter, deaths: observation.deaths.length, spawned: result.playerSpawned + result.enemySpawned }
    }
    for (let i = 0; i < 3; i++) run()
    const heap: number[] = []
    const buffers: number[] = []
    const retainedHeap: number[] = []
    const retainedBuffers: number[] = []
    const measures = []
    for (let i = 0; i < 7; i++) {
      collect()
      const before = runtime.memoryUsage()
      const row = run()
      const after = runtime.memoryUsage()
      collect()
      await new Promise(resolve => setTimeout(resolve, 0))
      collect()
      const settled = runtime.memoryUsage()
      heap.push(after.heapUsed - before.heapUsed)
      buffers.push(after.arrayBuffers - before.arrayBuffers)
      retainedHeap.push(settled.heapUsed - before.heapUsed)
      retainedBuffers.push(settled.arrayBuffers - before.arrayBuffers)
      measures.push(row)
    }
    const { ticks, deaths, spawned, topologyRevision, flow, ranged, targetingCalls } = measures[0]!
    const field = Object.fromEntries(Object.entries(flow).map(([kind, row]) => [
      kind, { builds: row.calls, hitRate: Number((100 * row.hits / (row.hits + row.calls || 1)).toFixed(2)) },
    ]))
    const replay = observePreparedSiege(battle, { replay: true, audit: true })
    const p = (values: number[], fraction = 0.5) => Number(percentile(values, fraction).toFixed(2))
    const { candidates, losCalls, shots, frontageRejected, rangeRejected, preferenceRejected } = ranged
    console.log(JSON.stringify({
      id, world: `${battle.width}×${battle.height}`, ticks, deaths, spawned, topologyRevision, field,
      wholeMs: [p(measures.map(row => row.totalMs)), p(measures.map(row => row.totalMs), 0.95)],
      replayMs: Number(replay.observation.meter.totalMs.toFixed(2)),
      flowMs: p(measures.map(row => Object.values(row.flow).reduce((ms, entry) => ms + entry.ms, 0))),
      cacheMs: p(measures.map(row => row.cacheCheckMs)),
      movementMs: p(measures.map(row => row.movementMs)),
      attackSlotsMs: p(measures.map(row => row.attackSlotsMs)),
      targetingCalls,
      targetingMs: p(measures.map(row => row.targetingMs)),
      ranged: {
        ...ranged,
        targetingMs: p(measures.map(row => row.ranged.targetingMs)),
        losMs: p(measures.map(row => row.ranged.losMs)),
        losBattlePct: p(measures.map(row => 100 * row.ranged.losMs / row.totalMs)),
        earlyRejectPct: p([100 * (frontageRejected + rangeRejected + preferenceRejected) / (candidates || 1)]),
      },
      heapKiB: p(heap.map(bytes => bytes / 1024)),
      bufferKiB: p(buffers.map(bytes => bytes / 1024)),
      retainedHeapKiB: p(retainedHeap.map(bytes => bytes / 1024)),
      retainedBufferKiB: p(retainedBuffers.map(bytes => bytes / 1024)),
      slotSample: slotSample(battle, replay.result.frames),
    }))
    expect(ticks).toBeGreaterThan(0)
    expect(flow.rush.calls).toBe(2 * topologyRevision)
    expect(flow.siege.calls).toBe(2 * topologyRevision)
    if (id === 'destruction') expect(deaths).toBeGreaterThanOrEqual(10)
    if (id === 'destruction-towers') {
      expect(deaths).toBeGreaterThanOrEqual(10)
      expect(ranged.buildingBlocked).toBeGreaterThan(0)
      expect(shots).toBeGreaterThan(0)
    }
    if (id === 'ranged-forest' || id === 'ranged-rock') {
      expect(spawned).toBeGreaterThan(20)
      expect(losCalls).toBeGreaterThan(shots)
      expect(shots).toBeGreaterThan(0)
      expect(ranged.terrainBlocked).toBeGreaterThan(0)
      expect(ranged.invalidEndpoints).toBe(0)
    }
  }
}, 120_000)
