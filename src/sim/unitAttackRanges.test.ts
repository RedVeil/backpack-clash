import { describe, expect, it } from 'vitest'
import { UNIT_ATTACK_RANGES_COMBAT_RULES } from '../config'
import { fixtureCity, grassConfig, placeFixture, prepared } from './bench/terrainScenarios'
import { assertBattleMirror } from './bench/terrainSymmetry'
import { canMeleeStrikeFootprints } from '../battlefield/attack'
import type { UnitKind, UnitOrder, UnitRole } from '../balance'
import {
  applyPlansForRegression,
  createPreparedTargetingGrid,
  nearestStrikeableFoeForRegression,
  observePreparedSiege,
  planEngageForRegression,
  resolvePreparedSiege,
} from './fight'
import { prepareRules } from './rules'
import type { TerrainKind } from '../territory'

function attackRangeGrassConfig(separation = 2, minHeight = 14) {
  const config = grassConfig(separation, minHeight)
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected procedural battle settings.')
  return {
    ...config,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES },
    },
  }
}

function duelBattle(
  leftKind: 'barracks' | 'archery',
  rightKind: 'barracks' | 'archery',
  gap = 2,
  leftTerrain?: (x: number, y: number) => TerrainKind,
) {
  const config = attackRangeGrassConfig(gap, 14)
  config.buildings.archery = { ...config.buildings.archery!, interval: 0.5 }
  config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.5 }
  const rules = prepareRules(config)
  const left = fixtureCity(12, 14, leftTerrain)
  const right = fixtureCity(13, 14)
  placeFixture(left, rules, 'keep', 0, 4)
  placeFixture(right, rules, 'keep', 0, 4)
  placeFixture(left, rules, leftKind === 'archery' ? 'archery' : 'barracks', 7, 4)
  placeFixture(right, rules, rightKind === 'archery' ? 'archery' : 'barracks', 7, 4)
  return { rules, battle: prepared(left, right, rules) }
}

describe('procedural unit attack ranges', () => {
  it('keeps legacy procedural combat rules unchanged', () => {
    const config = grassConfig(2, 14)
    const rules = prepareRules(config)
    expect(rules.territory.procedural?.battlefield.combatRules).not.toBe(UNIT_ATTACK_RANGES_COMBAT_RULES)
    const left = fixtureCity(12, 14)
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    const legacy = observePreparedSiege(prepared(left, right, rules), { duration: 3, replay: true }).result
    expect(legacy.frames.length).toBeGreaterThan(0)
  })

  it('records attack flashes on replay under the versioned rules', () => {
    const { battle } = duelBattle('archery', 'barracks', 4)
    const result = resolvePreparedSiege(battle, { duration: 8, replay: true })
    const withAttacks = result.frames.some(
      (frame) => (frame.player.attacks?.length ?? 0) + (frame.enemy.attacks?.length ?? 0) > 0,
    )
    expect(withAttacks).toBe(true)
  })

  it('applies ranged damage without closing to legacy melee distance', () => {
    const { rules, battle } = duelBattle('archery', 'barracks', 6)
    const guardHp = rules.config.units.guard.hp
    const result = resolvePreparedSiege(battle, { duration: 12, replay: true })
    const guardHps = result.frames.flatMap((frame) =>
      frame.enemy.units.filter((unit) => unit.kind === 'guard').map((unit) => unit.hp))
    expect(guardHps.length).toBeGreaterThan(0)
    expect(Math.min(...guardHps)).toBeLessThan(guardHp)
    expect(result.frames.some((frame) => frame.player.attacks?.some((attack) => attack.kind === 'ranged'))).toBe(true)
  })

  it('respects forest obstruction for ranged shots in either side order', () => {
    const { rules, battle } = duelBattle('archery', 'barracks', 4, (x, y) => (x === 11 && y === 4 ? 'forest' : 'grass'))
    const damaged = (fight: ReturnType<typeof resolvePreparedSiege>) => {
      const unit = fight.frames.flatMap((frame) => frame.enemy.units).find((entry) => entry.kind === 'guard')
      return unit !== undefined && unit.hp < rules.config.units.guard.hp
    }
    const first = resolvePreparedSiege(battle, { duration: 5 })
    const swapped = resolvePreparedSiege(
      prepared(battle.cities[1], battle.cities[0], rules),
      { duration: 5 },
    )
    expect(damaged(first)).toBe(false)
    expect(damaged(swapped)).toBe(false)
  })

  it('mirrors unit combat under side swap', () => {
    const { battle } = duelBattle('archery', 'barracks', 4)
    assertBattleMirror(battle, 'unit attack ranges duel', 8)
  })

  it('uses acquisition range wider than attack range before dealing ranged damage', () => {
    const { rules, battle } = duelBattle('archery', 'barracks', 6)
    const archer = rules.config.units.archer!
    expect(archer.acquisitionRange!).toBeGreaterThan(archer.attackRange!)
    const result = resolvePreparedSiege(battle, { duration: 4, replay: true })
    const early = result.frames.slice(0, 20)
    const pursuing = early.some(
      (frame) => frame.player.units.some((unit) => unit.kind === 'archer' && unit.intent === 'engage'),
    )
    const strikingLater = result.frames.some(
      (frame) => frame.player.attacks?.some((attack) => attack.kind === 'ranged'),
    )
    expect(pursuing).toBe(true)
    expect(strikingLater).toBe(true)
  })

  it('blocks ranged unit fire through rock in either side order', () => {
    const damaged = (fight: ReturnType<typeof resolvePreparedSiege>, rules: ReturnType<typeof prepareRules>) => {
      const hp = rules.config.units.guard.hp
      return fight.frames.flatMap((frame) => frame.enemy.units).some((unit) => unit.kind === 'guard' && unit.hp < hp)
    }
    const { rules: rockRules, battle: rockBattle } = duelBattle(
      'archery',
      'barracks',
      4,
      (x, y) => (x === 11 && y === 4 ? 'rock' : 'grass'),
    )
    expect(damaged(resolvePreparedSiege(rockBattle, { duration: 8 }), rockRules)).toBe(false)
    const swapped = prepared(rockBattle.cities[1], rockBattle.cities[0], rockRules)
    expect(damaged(resolvePreparedSiege(swapped, { duration: 8 }), rockRules)).toBe(false)
  })

  it('supports extended melee across a vacant tile and blocks enemy intermediates', () => {
    const open = {
      blocksTile: () => false,
      enemyOnIntermediate: () => false,
    }
    expect(
      canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 2, open),
    ).toBe(true)
    expect(
      canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 1, open),
    ).toBe(false)
    const blocked = {
      blocksTile: () => false,
      enemyOnIntermediate: (x: number, y: number) => x === 1 && y === 0,
    }
    expect(
      canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 2, blocked),
    ).toBe(false)
  })

  it('keeps hunt acquisition local while still closing on distant foes over time', () => {
    const config = attackRangeGrassConfig(6, 14)
    config.units.archer = { ...config.units.archer!, order: 'hunt', acquisitionRange: 4, attackRange: 4 }
    const rules = prepareRules(config)
    expect(rules.config.units.archer!.acquisitionRange).toBe(4)
    const left = fixtureCity(12, 14)
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    placeFixture(left, rules, 'archery', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 4)
    const result = resolvePreparedSiege(prepared(left, right, rules), { duration: 20, replay: true })
    const guardHp = rules.config.units.guard.hp
    const damagedLater = result.frames
      .slice(15)
      .flatMap((frame) => frame.enemy.units)
      .some((unit) => unit.kind === 'guard' && unit.hp < guardHp)
    const damagedImmediately = result.frames
      .slice(0, 3)
      .flatMap((frame) => frame.enemy.units)
      .some((unit) => unit.kind === 'guard' && unit.hp < guardHp)
    expect(damagedLater).toBe(true)
    expect(damagedImmediately).toBe(false)
  })

  it('picks the farther visible guard for hunt strikes, not a nearer obstructed guard', () => {
    const config = attackRangeGrassConfig(4, 12)
    config.units.archer = { ...config.units.archer!, attackRange: 6, acquisitionRange: 8 }
    const rules = prepareRules(config)
    const archerSpec = rules.config.units.archer!
    const guardSpec = rules.config.units.guard
    const left = fixtureCity(12, 12)
    const right = fixtureCity(13, 12)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    const battle = prepared(left, right, rules)
    const grid = createPreparedTargetingGrid(battle)
    grid.buildings.push({
      id: 'los-block',
      kind: 'wall',
      side: 1,
      cells: [{ x: 16, y: 7 }],
      centerX: 16.5,
      centerY: 7.5,
      towerSight: null,
      isWall: true,
      output: null,
      facing: 0,
      scarred: false,
      range: 0,
      damage: 0,
      interval: 0,
      hp: 100,
      alive: true,
      cooldown: 0,
      spawnCharge: 0,
      spawnQueue: 0,
      counted: false,
    })
    grid.occ[16 + 7 * grid.geometry.width] = grid.buildings.length
    const archer = {
      side: 0 as const,
      kind: 'archer' as UnitKind,
      role: 'ranged' as UnitRole,
      order: 'hunt' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: archerSpec.attackRange!,
      acquisitionRange: archerSpec.acquisitionRange!,
      attackKind: 'ranged' as const,
      cell: { x: 8, y: 6 },
      x: 8.5,
      y: 6.5,
      hp: archerSpec.hp,
      cooldown: 0,
      speed: archerSpec.speed,
      damage: archerSpec.damage,
      interval: archerSpec.interval,
      moveAcc: 0,
    }
    const near = {
      side: 1 as const,
      kind: 'guard' as UnitKind,
      role: 'hq' as UnitRole,
      order: 'smash' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 1,
      acquisitionRange: 3,
      attackKind: 'melee' as const,
      cell: { x: 17, y: 7 },
      x: 17.5,
      y: 7.5,
      hp: guardSpec.hp,
      cooldown: 0,
      speed: guardSpec.speed,
      damage: guardSpec.damage,
      interval: guardSpec.interval,
      moveAcc: 0,
    }
    const far = { ...near, cell: { x: 14, y: 6 }, x: 14.5, y: 6.5 }
    grid.units.push(archer, near, far)
    grid.unitOcc.fill(0)
    grid.units.forEach((unit, index) => {
      if (unit.hp <= 0) return
      grid.unitOcc[unit.cell.y * grid.geometry.width + unit.cell.x] = index + 1
    })
    expect(nearestStrikeableFoeForRegression(grid, archer)).toBe(far)
    const plan = planEngageForRegression(grid, archer)
    expect(plan?.strikeUnit).toBe(far)
    applyPlansForRegression(grid, plan ? [plan] : [])
    expect(far.hp).toBeLessThan(guardSpec.hp)
    expect(near.hp).toBe(guardSpec.hp)
  })

  it('lets a hunt archer damage a farther visible guard instead of a nearer obstructed one', () => {
    const config = attackRangeGrassConfig(2, 14)
    config.units.archer = { ...config.units.archer!, order: 'hunt' }
    config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.4 }
    const rules = prepareRules(config)
    const left = fixtureCity(12, 14, (x, y) => (x === 10 && y === 4 ? 'rock' : 'grass'))
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    placeFixture(left, rules, 'archery', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 7)
    const guardHp = rules.config.units.guard.hp
    const result = resolvePreparedSiege(prepared(left, right, rules), { duration: 12, replay: true })
    const guards = result.frames.flatMap((frame) => frame.enemy.units.filter((u) => u.kind === 'guard'))
    expect(guards.some((u) => u.hp < guardHp)).toBe(true)
    expect(result.frames.some((frame) => frame.player.attacks?.some((a) => a.kind === 'ranged'))).toBe(true)
  })

  it('chooses a visible alternative when the nearest foe is obstructed', () => {
    const config = attackRangeGrassConfig(2, 14)
    config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.4 }
    const rules = prepareRules(config)
    const left = fixtureCity(12, 14, (x, y) => (x === 10 && y === 4 ? 'rock' : 'grass'))
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    placeFixture(left, rules, 'archery', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 7)
    const result = resolvePreparedSiege(prepared(left, right, rules), { duration: 10, replay: true })
    const damagedGuards = result.frames.flatMap((frame) => frame.enemy.units.filter((u) => u.kind === 'guard'))
    expect(damagedGuards.some((u) => u.hp < rules.config.units.guard.hp)).toBe(true)
  })

  it('mirrors equal-distance ranged building target ties', () => {
    const config = attackRangeGrassConfig(4, 14)
    const wall = config.buildings.wall!
    config.buildings.wall = {
      ...wall,
      shape: 'cells',
      cells: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }],
    }
    delete (config.buildings.wall as { w?: number }).w
    delete (config.buildings.wall as { h?: number }).h
    config.buildings.archery = { ...config.buildings.archery!, interval: 0.4 }
    const rules = prepareRules(config)
    const left = fixtureCity(12, 14)
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    placeFixture(left, rules, 'archery', 6, 5)
    placeFixture(right, rules, 'wall', 8, 4)
    const battle = prepared(left, right, rules)
    assertBattleMirror(battle, 'equal-distance wall strike', 12)
    const dmg = resolvePreparedSiege(battle, { duration: 12, replay: true })
    expect(dmg.frames.some((frame) => (frame.player.attacks?.length ?? 0) > 0)).toBe(true)
  })

  it('allows catapult siege damage without melee contact slots', () => {
    const config = attackRangeGrassConfig(4, 14)
    config.buildings.workshop = { ...config.buildings.workshop!, interval: 0.5 }
    const rules = prepareRules(config)
    const attacker = fixtureCity(12, 14)
    const defender = fixtureCity(13, 14)
    placeFixture(attacker, rules, 'keep', 0, 4)
    placeFixture(defender, rules, 'keep', 0, 4)
    const farmId = placeFixture(defender, rules, 'farm', 9, 4)
    placeFixture(attacker, rules, 'catapultWorks', 6, 4)
    const battle = prepared(attacker, defender, rules)
    const farmHp = rules.config.buildings.farm.hp
    const farmIndex = defender.buildings.findIndex((building) => building.id === farmId)
    expect(farmIndex).toBeGreaterThanOrEqual(0)
    const result = resolvePreparedSiege(battle, { duration: 40, replay: false })
    const damagedFarm = result.frames.some((frame) => frame.enemy.hp[farmIndex]! < farmHp)
    expect(damagedFarm || result.enemyDestroyedIds.includes(farmId)).toBe(true)
  })
})