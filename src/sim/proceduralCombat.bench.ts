import { cpus } from 'node:os'
import { expect, it } from 'vitest'
import { PROCEDURAL_COMBAT_RULES } from '../config/battlefieldRules'
import { proceduralCombatDevelopmentConfig } from '../config'
import { createProceduralRival } from '../content/proceduralRivals'
import { prepareBattle } from './battlePreparation'
import { fixtureCity, placeFixture, terrainConfig } from './bench/terrainScenarios'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { formatSeed } from './rng'
import { prepareRules, type SimRules } from './rules'
import type { City } from './types'

const measure = <T>(work: () => T) => {
  const start = performance.now()
  const result = work()
  return { result, ms: performance.now() - start }
}

function distribution(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const p = (q: number) => Number(sorted[Math.ceil(sorted.length * q) - 1]!.toFixed(3))
  return { p50: p(0.5), p95: p(0.95), max: p(1) }
}

const activeRules = prepareRules(proceduralCombatDevelopmentConfig())
const custom = terrainConfig()
const expandedRules = prepareRules({
  ...custom,
  territory: { ...custom.territory, battlefield: { ...custom.territory.battlefield, combatRules: PROCEDURAL_COMBAT_RULES } },
})

type Scenario = { name: string; cities: readonly [City, City]; rules: SimRules }

function start(name: string, profile: 'economy' | 'mixed' | 'military', seeds: readonly [number, number]): Scenario {
  const cities = seeds.map(seed => {
    const fixture = createProceduralRival(profile, formatSeed(seed), activeRules)
    if (!fixture.ok) throw new Error(`${profile}/${seed}: ${fixture.message}`)
    return fixture.city
  })
  return { name, cities: [cities[0]!, cities[1]!], rules: activeRules }
}

function largeCity(width: number, height: number, style: 'compact' | 'military' | 'terrain' | 'defensive', offset = 0) {
  const city = fixtureCity(width, height, (x, y) => {
    if (style !== 'terrain' || x < 7 || y < 13 || x % 7 === 0) return 'grass'
    return x % 7 <= 2 ? 'rock' : x % 7 <= 4 ? 'water' : 'forest'
  }, { x: -3, y: offset })
  const [parcel] = city.territory.parcels
  const cut = Math.floor(width / 2)
  const start = parcel.tiles.filter(tile => tile.x < cut)
  const extra = parcel.tiles.filter(tile => tile.x >= cut).map(tile => ({ ...tile, x: tile.x - cut }))
  city.territory = { startingTileCount: start.length, parcels: [
    { ...parcel, tiles: start }, { ...parcel, id: 'expanded', x: parcel.x + cut, tiles: extra },
  ] }
  const put = (kind: Parameters<typeof placeFixture>[2], x: number, y: number) =>
    placeFixture(city, expandedRules, kind, x - 3, y + offset)
  put('keep', 0, 4)
  put('barracks', width - 7, 3)
  put('tower', width - 4, 7)
  put('farm', 4, 5)
  if (style === 'defensive' || style === 'military') {
    for (const y of [0, 4, 8]) {
      put('workshop', 5, y)
      put('barracks', 9, y)
      if (style === 'defensive') put('wall', width - 1, y + 1)
    }
  }
  city.gold = style === 'defensive' || style === 'military' ? 400 : 90
  return city
}

function measureField(scenario: Scenario, n: number) {
  const prepared = prepareBattle(...scenario.cities, scenario.rules, formatSeed(1000 + n))
  if (!prepared.ok) throw new Error(`${scenario.name}/${n}: ${prepared.code} ${prepared.message}`)
  if (prepared.context.mode !== 'procedural') throw new Error('Expected procedural combat.')
  return prepared.context
}

type Usage = { heapUsed: number; arrayBuffers: number; rss: number }
const runtime = process as typeof process & { memoryUsage(): Usage }
const mib = (value: number) => Number((value / 2 ** 20).toFixed(2))
const memory = () => {
  const { heapUsed, arrayBuffers, rss } = runtime.memoryUsage()
  return { heapMiB: mib(heapUsed), bufferMiB: mib(arrayBuffers), rssMiB: mib(rss) }
}

it.skipIf(import.meta.env.MODE !== 'procedural-combat-bench')('measures procedural combat and retention across 1,000 consecutive battles', async () => {
  const gc = (globalThis as { gc?: () => void }).gc
  if (!gc) throw new Error('Use npm run bench:procedural to expose garbage collection.')
  const early = start('small-start', 'mixed', [1, 2])
  const economy = start('economy', 'economy', [1, 2])
  const scenarios = [early, economy]
  for (const [name, width, height, style] of [
    ['expanded', 18, 15, 'compact'],
    ['defensive', 26, 19, 'defensive'],
    ['military', 34, 24, 'military'],
    ['terrain-heavy', 52, 46, 'terrain'],
  ] as const) {
    scenarios.push({ name, cities: [largeCity(width, height, style), largeCity(width - 2, height - 1, style, -2)], rules: expandedRules })
  }
  console.log(JSON.stringify({ node: process.version, v8: process.versions.v8, cpu: cpus()[0]?.model }))
  for (const scenario of scenarios) {
    const warm = measureField(scenario, 0)
    resolvePreparedSiege(warm)
    resolvePreparedSiege(warm, { replay: true })
    const samples: {
      prep: number; off: number; on: number; replay: number; ticks: number
      path: number; move: number; slots: number; los: number; pathsBuilt: number
    }[] = []
    const sizes = new Set<string>()
    for (let i = 1; i <= 11; i++) {
      const prep = measure(() => measureField(scenario, i))
      const field = prep.result
      sizes.add(`${field.width}×${field.height}`)
      const off = measure(() => resolvePreparedSiege(field))
      const on = measure(() => resolvePreparedSiege(field, { replay: true }))
      const { meter } = observePreparedSiege(field).observation
      expect(off.result.duration).toBe(on.result.duration)
      samples.push({
        prep: prep.ms, off: off.ms, on: on.ms, replay: on.ms - off.ms, ticks: meter.ticks,
        path: Object.values(meter.flow).reduce((ms, flow) => ms + flow.ms, 0),
        move: meter.movementMs, slots: meter.attackSlotsMs, los: meter.ranged.losMs,
        pathsBuilt: Object.values(meter.flow).reduce((count, flow) => count + flow.calls, 0),
      })
    }
    const dist = (key: keyof typeof samples[number]) => distribution(samples.map(sample => sample[key]))
    console.log(JSON.stringify({
      name: scenario.name, fieldSizes: [...sizes], ticks: dist('ticks'),
      prep: dist('prep'), off: dist('off'), on: dist('on'), replay: dist('replay'),
      path: dist('path'), move: dist('move'), slots: dist('slots'), los: dist('los'), pathsBuilt: dist('pathsBuilt'),
    }))
  }

  const varied = Array.from({ length: 28 }, (_, i): Scenario => ({
    name: 'retention', cities: [largeCity(14 + i % 7, 14 + Math.floor(i / 7), 'compact'), largeCity(13, 14, 'compact')],
    rules: expandedRules,
  }))
  const retainedSizes = new Set<string>()
  const ordered = [economy, early, early, varied[0]!, economy, early, varied[0]!, economy, early, scenarios[3]!]
  const usage = []
  gc()
  usage.push({ battles: 0, ...memory() })
  let replayRuns = 0
  for (let i = 0; i < 1000; i++) {
    const scenario = i % 10 === 3 || i % 10 === 6 ? varied[Math.floor(i / 10) % varied.length]! : ordered[i % 10]!
    const prepared = measureField(scenario, i + 50)
    retainedSizes.add(`${prepared.width}×${prepared.height}`)
    const replay = i % 10 === 1
    resolvePreparedSiege(prepared, { replay })
    replayRuns += Number(replay)
    if ((i + 1) % 100 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0))
      gc()
      usage.push({ battles: i + 1, ...memory() })
    }
  }
  expect(retainedSizes.size).toBeGreaterThan(20)
  console.log(JSON.stringify({ consecutive: 1000, replayRuns, distinctSizes: retainedSizes.size, usage }))
}, 360_000)
