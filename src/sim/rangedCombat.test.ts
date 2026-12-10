import { describe, expect, it } from 'vitest'
import { checkRangedTerrain, PROVISIONAL_FOREST_POLICY } from '../battlefield/ranged'
import type { TerrainKind } from '../territory'
import { fixtureCity, grassConfig, placeFixture, prepared, type ProceduralBattle } from './bench/terrainScenarios'
import { observePreparedSiege } from './fight'
import { prepareRules } from './rules'

const uShape = [
  { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 },
  { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
]

type TowerFixture = {
  leftTerrain?: (x: number, y: number) => TerrainKind
  rightTerrain?: (x: number, y: number) => TerrainKind
  obstacle?: 'friendly-wall' | 'enemy-wall' | 'ordinary' | 'empty-corner'
  irregular?: boolean
  allowTowerOnForest?: boolean
  range?: number
  reach?: number
  gap?: number
}

function setTowerShape(config: ReturnType<typeof grassConfig>, irregular = false) {
  const shape = irregular ? { shape: 'cells', cells: uShape } as const : { shape: 'rect', w: 1, h: 1 } as const
  for (const kind of ['tower', 'archerTower', 'cannon', 'mortar'] as const) {
    const spec = config.buildings[kind]!
    if (spec.shape !== 'cells') throw new Error(`Expected compact ${kind} footprint`)
    const { cells: _cells, ...effects } = spec
    config.buildings[kind] = { ...effects, ...shape }
  }
}

function towerBattle(options: TowerFixture = {}) {
  const config = grassConfig(options.gap ?? 0, 12)
  if (options.allowTowerOnForest) {
    config.territory = { ...config.territory, constructionRules: { tower: { allowedTerrain: ['grass', 'forest'] } } }
  }
  config.fight = { ...config.fight, towerNeutralReach: options.reach ?? 5 }
  setTowerShape(config, options.irregular)
  config.buildings.tower = { ...config.buildings.tower, interval: config.buildings.barracks.interval, range: options.range ?? 8 }
  const rules = prepareRules(config)
  const left = fixtureCity(12, 12, options.leftTerrain)
  const right = fixtureCity(13, 12, options.rightTerrain)
  placeFixture(left, rules, 'keep', 0, 6)
  placeFixture(right, rules, 'keep', 0, 6)
  placeFixture(left, rules, 'tower', options.irregular ? 8 : 9, options.irregular ? 2 : 4)
  placeFixture(right, rules, 'barracks', 9, 2)
  if (options.obstacle === 'friendly-wall') placeFixture(left, rules, 'wall', 10, 4)
  if (options.obstacle === 'enemy-wall') placeFixture(right, rules, 'wall', 12, 4)
  if (options.obstacle === 'ordinary') placeFixture(left, rules, 'farm', 10, 3)
  if (options.obstacle === 'empty-corner') placeFixture(left, rules, 'academy', 7, 3)
  return { left, right, rules, battle: prepared(left, right, rules) }
}

function openingTowerPulse(battle: ProceduralBattle, side: 'player' | 'enemy' = 'enemy') {
  const duration = battle.rules.config.buildings.barracks.interval! + battle.rules.tick
  const { result, observation } = observePreparedSiege(battle, { duration, replay: true, audit: true })
  const unit = result.frames.find(frame => frame[side].units.length > 0)?.[side].units[0]
  expect(unit).toBeDefined()
  return { hp: unit!.hp, meter: observation.meter }
}

describe('prepared ordinary tower strikes', () => {
  it.each([
    ['grass', true], ['water', true], ['rock', false], ['forest', false],
  ] as const)('applies the terrain table to intermediate %s in either side order', (terrain, fires) => {
    const { left, right, rules, battle } = towerBattle({
      leftTerrain: (x, y) => x === 11 && y === 4 ? terrain : 'grass',
    })
    const hp = rules.config.units.guard.hp - (fires ? rules.config.buildings.tower.damage! : 0)
    expect(checkRangedTerrain(battle.battlefield, {
      origin: battle.buildings[0][1]!.centroid, target: { x: 13.5, y: 4.5, cell: { x: 13, y: 4 } },
    }, { table: rules.territory.terrain, forestPolicy: PROVISIONAL_FOREST_POLICY }).eligible).toBe(fires)
    expect(openingTowerPulse(battle).hp).toBe(hp)
    expect(openingTowerPulse(prepared(right, left, rules), 'player').hp).toBe(hp)
  })

  it.each(['origin only', 'consecutive', 'both endpoints'] as const)('checks exact-origin forest policy with %s', scenario => {
    const { left, right, rules, battle } = towerBattle({
      allowTowerOnForest: true,
      leftTerrain: (x, y) => y === 4 && (x === 9 || (x === 10 && scenario === 'consecutive')) ? 'forest' : 'grass',
      rightTerrain: (x, y) => x === 11 && y === 4 && scenario === 'both endpoints' ? 'forest' : 'grass',
    })
    const hp = rules.config.units.guard.hp - (scenario === 'origin only' ? rules.config.buildings.tower.damage! : 0)
    expect(openingTowerPulse(battle).hp).toBe(hp)
    expect(openingTowerPulse(prepared(right, left, rules), 'player').hp).toBe(hp)
  })

  it.each([
    ['friendly-wall', true], ['enemy-wall', false], ['ordinary', false], ['empty-corner', true],
  ] as const)('uses live footprint occupancy for %s in either side order', (obstacle, fires) => {
    const { left, right, rules, battle } = towerBattle({ obstacle })
    const hp = rules.config.units.guard.hp - (fires ? rules.config.buildings.tower.damage! : 0)
    expect(openingTowerPulse(battle).hp).toBe(hp)
    expect(openingTowerPulse(prepared(right, left, rules), 'player').hp).toBe(hp)
  })

  it('uses an occupied origin and clears its own intervening cells even with rock at the empty centroid', () => {
    const { left, right, rules, battle } = towerBattle({
      irregular: true, leftTerrain: (x, y) => x === 9 && y === 3 ? 'rock' : 'grass',
    })
    const tower = battle.buildings[0][1]!
    expect(tower.centroid.x).toBe(9.5)
    expect(Math.floor(tower.centroid.y)).toBe(3)
    expect(tower.cells).not.toContainEqual({ x: 9, y: 3 })
    const hp = rules.config.units.guard.hp - rules.config.buildings.tower.damage!
    expect(openingTowerPulse(battle).hp).toBe(hp)
    expect(openingTowerPulse(prepared(right, left, rules), 'player').hp).toBe(hp)
    // The LOS origin is exactly four tiles from the spawn, while the centroid is farther.
    expect(openingTowerPulse(towerBattle({ irregular: true, range: 4 }).battle).hp).toBe(rules.config.units.guard.hp)
  })

  it('checks the centroid radius and the reflected frontage before tracing any ray', () => {
    const far = towerBattle({ range: 3 })
    const atRadius = towerBattle({ range: 4 })
    const pastFrontage = towerBattle({ gap: 3, reach: 4 })
    for (const fixture of [far, pastFrontage]) {
      const { left, right, rules, battle } = fixture
      const result = openingTowerPulse(battle)
      expect(result.hp).toBe(rules.config.units.guard.hp)
      expect(result.meter.ranged.losCalls).toBe(0)
      expect(openingTowerPulse(prepared(right, left, rules), 'player').hp).toBe(result.hp)
    }
    expect(openingTowerPulse(atRadius.battle).hp).toBeLessThan(atRadius.rules.config.units.guard.hp)
  })

  it('rechecks the unit after it moves out of its forest spawn cell', () => {
    const coveredSpawn = towerBattle({ rightTerrain: (x, y) => x === 11 && y === 4 ? 'forest' : 'grass' })
    const { rules } = coveredSpawn
    expect(openingTowerPulse(coveredSpawn.battle).hp).toBe(rules.config.units.guard.hp)

    const config = grassConfig(0, 12)
    config.fight = { ...config.fight, towerNeutralReach: 5 }
    setTowerShape(config)
    config.buildings.tower = { ...config.buildings.tower, interval: 0.25 }
    config.buildings.barracks = { ...config.buildings.barracks, interval: 0.25 }
    const fastRules = prepareRules(config)
    const left = fixtureCity(12, 12)
    const right = fixtureCity(12, 12, (x, y) => x === 11 && y === 4 ? 'forest' : 'grass')
    placeFixture(left, fastRules, 'keep', 0, 4)
    placeFixture(right, fastRules, 'keep', 0, 6)
    placeFixture(left, fastRules, 'tower', 9, 4)
    placeFixture(right, fastRules, 'barracks', 9, 2)
    right.gold = config.buildings.barracks.upkeep!
    const run = observePreparedSiege(prepared(left, right, fastRules), { duration: 0.55, replay: true, audit: true })
    expect(run.result.frames.find(frame => frame.enemy.units.length)!.enemy.units[0]).toMatchObject({ x: 12.5, y: 4.5, hp: 55 })
    expect(run.result.frames.at(-1)!.enemy.units[0]).toMatchObject({ x: 11.5, y: 4.5, hp: 41 })
    expect(run.observation.meter.ranged).toMatchObject({ shots: 1, terrainBlocked: 1, invalidEndpoints: 0 })
  })

  it('shoots the next clear target and resolves equal ranges in reflected spatial order', () => {
    function run(obstructed: boolean, swap: boolean) {
      const config = grassConfig(0, 12)
      config.fight = { ...config.fight, towerNeutralReach: 5 }
      setTowerShape(config)
      config.buildings.tower = { ...config.buildings.tower, interval: config.buildings.barracks.interval }
      const rules = prepareRules(config)
      const a = fixtureCity(12, 12, (x, y) => obstructed && x === 11 && y === 3 ? 'rock' : 'grass')
      const b = fixtureCity(12, 12)
      placeFixture(a, rules, 'keep', 0, 6)
      placeFixture(a, rules, 'tower', 9, 4)
      placeFixture(b, rules, 'keep', 0, 6)
      placeFixture(b, rules, 'barracks', 9, 0)
      placeFixture(b, rules, 'barracks', 9, 4)
      const battle = swap ? prepared(b, a, rules) : prepared(a, b, rules)
      const side = swap ? 'player' : 'enemy'
      const { result } = observePreparedSiege(battle, { duration: 4, replay: true })
      return result.frames.find(frame => frame[side].units.length > 0)![side].units.map(unit => [unit.y, unit.hp])
    }
    for (const swap of [false, true]) {
      expect(run(false, swap)).toEqual([[2.5, 41], [6.5, 55]])
      expect(run(true, swap)).toEqual([[2.5, 55], [6.5, 41]])
    }
  })

  it('shoots through a demolished obstacle on a later pulse', () => {
    const config = grassConfig(0, 12)
    config.fight = { ...config.fight, towerNeutralReach: 5 }
    setTowerShape(config)
    config.buildings.tower = { ...config.buildings.tower, interval: 0.25 }
    config.buildings.barracks = { ...config.buildings.barracks, interval: 0.25 }
    config.buildings.archery = { ...config.buildings.archery, interval: 0.25 }
    config.buildings.academy = { ...config.buildings.academy, hp: 1 }
    config.units.archer = { ...config.units.archer, order: 'loot', peelToUnits: false, interval: 0.05 }
    config.units.guard = { ...config.units.guard, peelToUnits: false, speed: 0.1 }
    const rules = prepareRules(config)
    const a = fixtureCity(12, 12)
    const b = fixtureCity(14, 12)
    placeFixture(a, rules, 'keep', 0, 6)
    placeFixture(a, rules, 'tower', 8, 4)
    placeFixture(a, rules, 'archery', 9, 1)
    placeFixture(b, rules, 'keep', 0, 6)
    placeFixture(b, rules, 'barracks', 9, 2)
    const obstacle = placeFixture(b, rules, 'academy', 11, 4)
    const battle = prepared(a, b, rules)
    const { result, observation } = observePreparedSiege(battle, { duration: 1.5, replay: true, audit: true })
    const death = observation.deaths.find(entry => entry.id === obstacle)
    expect(death).toBeDefined()
    expect(observation.meter.ranged.buildingBlocked).toBeGreaterThan(0)
    const firstDamaged = result.frames.findIndex(frame => frame.enemy.units.some(unit => unit.hp < config.units.guard.hp))
    expect(firstDamaged).toBeGreaterThan(death!.tick)
  })
})

describe('prepared unit acquisition and melee', () => {
  it.each(['hunt', 'smash'] as const)('keeps %s acquisition and melee for ranged-role units around cover', order => {
    const config = grassConfig(0, 12)
    config.units.archer = { ...config.units.archer, order, interval: 0.05 }
    config.buildings.barracks = { ...config.buildings.barracks, spawns: 'archer', interval: 0.25 }
    const rules = prepareRules(config)
    const run = (gap: number) => {
      const a = fixtureCity(12, 12, (x, y) => x === 11 - gap && y === 4 ? 'forest' : 'grass')
      placeFixture(a, rules, 'keep', 0, 6)
      placeFixture(a, rules, 'barracks', 9 - gap, 2)
      // Endpoints lie on distinct forest cells close to the frontages.
      return observePreparedSiege(prepared(a, a, rules), { duration: 0.3, replay: true, audit: true })
        .result.frames.at(-1)!
    }
    for (const side of ['player', 'enemy'] as const) {
      expect(run(0)[side].units[0]).toMatchObject({ intent: 'engage', hp: config.units.archer.hp - config.units.archer.damage })
      expect(run(2)[side].units[0]).toMatchObject({ intent: 'engage', hp: config.units.archer.hp })
    }
  })
})
