import { expect, it } from 'vitest'
import { reflectCell } from '../battlefield'
import { formatSeed } from './rng'
import { assertBattleMirror } from './bench/terrainSymmetry'
import { fixtureCity, placeFixture, prepared, terrainConfig } from './bench/terrainScenarios'
import { PROCEDURAL_COMBAT_RULES } from '../config/battlefieldRules'
import { prepareRules, type SimRules } from './rules'

const scenarios = [
  'unequal', 'irregular', 'expanded', 'identical', 'forest', 'rock-water',
  'walls', 'congestion', 'destruction', 'towers',
] as const

type Scenario = typeof scenarios[number]

function rulesFor(scenario: Scenario) {
  const config = terrainConfig()
  const battlefield = config.territory.battlefield
  config.territory.battlefield = { ...battlefield, combatRules: PROCEDURAL_COMBAT_RULES }
  const neutral = battlefield.neutral
  if (scenario === 'forest') {
    config.territory.battlefield.neutral = {
      ...neutral, terrain: { ...neutral.terrain, forest: { weight: 80, minFraction: 0.35, maxFraction: 0.65 } },
    }
  }
  if (scenario === 'congestion' || scenario === 'towers') {
    config.territory.battlefield.separation = { min: 3, max: 6 }
    config.fight = { ...config.fight, towerNeutralReach: 9 }
  }
  if (scenario === 'destruction') {
    config.units.guard = { ...config.units.guard, order: 'siege', peelToUnits: false }
    config.buildings.wall = { ...config.buildings.wall, hp: 10 }
    config.buildings.farm = { ...config.buildings.farm, hp: 10 }
  }
  return prepareRules(config)
}

function cityFor(scenario: Scenario, rules: SimRules, seed: number, opponent: boolean) {
  const width = 12 + seed % 4 + (opponent ? 2 : 0)
  const height = 11 + Math.floor(seed / 4) % 4 + (opponent ? 0 : 1)
  const origin = { x: opponent ? -9 : -3, y: -2 }
  const city = fixtureCity(width, height, (x, y) => {
    if (scenario === 'rock-water' && x === width - 1 && y % 3 !== 1) return y % 2 === 0 ? 'rock' : 'water'
    if (scenario === 'forest' && x === width - 1 && y % 3 !== 0) return 'forest'
    if (scenario === 'congestion' && x === width - 1 && y !== 4 && y !== 8) return 'rock'
    return 'grass'
  }, origin)
  const [parcel] = city.territory.parcels
  if (scenario === 'irregular') {
    const tiles = parcel.tiles.filter(({ x, y }) => y > 1 || x < width - 3)
    city.territory = { startingTileCount: tiles.length, parcels: [{ ...parcel, tiles }] }
  }
  if (scenario === 'expanded') {
    const added = parcel.tiles.filter(({ x }) => x < 2)
    const start = parcel.tiles.filter(({ x }) => x >= 2).map(tile => ({ ...tile, x: tile.x - 2 }))
    city.territory = { startingTileCount: start.length, parcels: [
      { ...parcel, x: origin.x + 2, tiles: start }, { ...parcel, id: 'western-parcel', tiles: added },
    ] }
  }
  const put = (kind: Parameters<typeof placeFixture>[2], x: number, y: number, rot: 0 | 1 | 2 | 3 = 0) =>
    placeFixture(city, rules, kind, origin.x + x, origin.y + y, {}, rot)
  put('keep', 1, 3)
  if (scenario !== 'destruction' || !opponent) put('barracks', width - 5, 3)
  if (scenario === 'congestion') put('workshop', width - 6, 7)
  if (scenario === 'towers') put('tower', width - 4, 7)
  if (scenario === 'walls' || scenario === 'destruction') {
    for (const y of [3, 5, 7]) put('wall', width - 2, y)
  }
  if (scenario === 'destruction' && opponent) put('farm', width - 5, 4)
  city.gold = 42 + seed % 31 + (opponent ? 24 : 0)
  return city
}

for (const [group, scenario] of scenarios.entries()) {
  it(`reflects 50 complete ${scenario} fights in both side orders`, () => {
    const rules = rulesFor(scenario)
    let asymmetricNeutral = 0
    let destroyed = 0
    let shots = 0
    let spawned = 0
    for (let i = 0; i < 50; i++) {
      const state = group * 1000 + i
      const left = cityFor(scenario, rules, state, false)
      const right = scenario === 'identical' ? left : cityFor(scenario, rules, state, true)
      const seed = formatSeed(state)
      const battle = prepared(left, right, rules, seed)
      const { battlefield, width } = battle
      const { x, w, h } = battlefield.neutral
      for (let y = 0; y < h; y++) {
        const mismatch = Array.from({ length: w }, (_, col) => col + x).some(col =>
          battlefield.terrainAtIndex(y * width + col) !== battlefield.terrainAtIndex(y * width + reflectCell(col, width)))
        if (mismatch) { asymmetricNeutral++; break }
      }
      const { fwd, observation } = assertBattleMirror(battle, `${scenario}/${seed}`)
      destroyed += observation.deaths.length
      shots += observation.meter.ranged.shots
      spawned += fwd.playerSpawned + fwd.enemySpawned
    }
    expect(spawned).toBeGreaterThan(0)
    if (scenario === 'destruction') expect(destroyed).toBeGreaterThan(0)
    if (scenario === 'towers') expect(shots).toBeGreaterThan(0)
    if (scenario === 'identical') expect(asymmetricNeutral).toBe(0)
    else expect(asymmetricNeutral).toBeGreaterThan(0)
    console.log(JSON.stringify({ scenario, pairs: 50, asymmetricNeutral, spawned, destroyed, shots }))
  }, 120_000)
}
