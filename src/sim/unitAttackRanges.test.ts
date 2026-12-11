import { describe, expect, it } from 'vitest'
import { applyCompactUnitAttackRanges, UNIT_ATTACK_RANGES_COMBAT_RULES } from '../config'
import {
  canMeleeStrikeFootprints,
  minSquaredCellDistance,
  squaredAttackRangeLimit,
  withinRangedAttackDistance,
} from '../battlefield/attack'
import { fixtureCity, grassConfig, placeFixture, prepared } from './bench/terrainScenarios'
import { assertBattleMirror } from './bench/terrainSymmetry'
import type { UnitKind, UnitOrder, UnitRole } from '../balance'
import {
  applyPlansForRegression,
  canStrikeEnemyUnitForRegression,
  createPreparedTargetingGrid,
  nearestStrikeableFoeForRegression,
  observePreparedSiege,
  planEngageForRegression,
  resolvePreparedSiege,
} from './fight'
import { prepareRules } from './rules'
import type { TerrainKind } from '../territory'
import { canonicalEqual } from '../snapshot'

function attackRangeGrassConfig(separation = 2, minHeight = 14) {
  const config = grassConfig(separation, minHeight)
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected procedural battle settings.')
  const withRanges = applyCompactUnitAttackRanges({
    ...config,
    territory: {
      ...territory,
      battlefield: { ...territory.battlefield, combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES },
    },
  })
  return {
    ...withRanges,
    units: { ...withRanges.units },
    buildings: { ...withRanges.buildings },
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

  it('blocks ranged strikes through forest and rock on explicit field positions', () => {
    const blockY = 5
    const archerX = 8
    const guardX = 12
    const blockX = 10
    const assertTerrainBlocks = (terrain: 'forest' | 'rock') => {
      const config = attackRangeGrassConfig(4, 10)
      const rules = prepareRules(config)
      const left = fixtureCity(12, 10, (x, y) => (x === blockX && y === blockY ? terrain : 'grass'))
      const right = fixtureCity(13, 10)
      placeFixture(left, rules, 'keep', 0, 4)
      placeFixture(right, rules, 'keep', 0, 4)
      const grid = createPreparedTargetingGrid(prepared(left, right, rules))
      const archerSpec = rules.config.units.archer!
      const guardSpec = rules.config.units.guard
      const archer = {
        side: 0 as const,
        kind: 'archer' as UnitKind,
        role: 'ranged' as UnitRole,
        order: 'smash' as UnitOrder,
        peelToUnits: true,
        attackBuildings: true,
        attackRange: archerSpec.attackRange!,
        acquisitionRange: archerSpec.acquisitionRange!,
        attackKind: 'ranged' as const,
        cell: { x: archerX, y: blockY },
        x: archerX + 0.5,
        y: blockY + 0.5,
        hp: archerSpec.hp,
        cooldown: 0,
        speed: archerSpec.speed,
        damage: archerSpec.damage,
        interval: archerSpec.interval,
        moveAcc: 0,
      }
      const guard = {
        side: 1 as const,
        kind: 'guard' as UnitKind,
        role: 'hq' as UnitRole,
        order: 'smash' as UnitOrder,
        peelToUnits: true,
        attackBuildings: true,
        attackRange: 1,
        acquisitionRange: 3,
        attackKind: 'melee' as const,
        cell: { x: guardX, y: blockY },
        x: guardX + 0.5,
        y: blockY + 0.5,
        hp: guardSpec.hp,
        cooldown: 0,
        speed: guardSpec.speed,
        damage: guardSpec.damage,
        interval: guardSpec.interval,
        moveAcc: 0,
      }
      grid.units.push(archer, guard)
      grid.unitOcc.fill(0)
      grid.units.forEach((unit, index) => {
        grid.unitOcc[unit.cell.y * grid.geometry.width + unit.cell.x] = index + 1
      })
      expect(withinRangedAttackDistance([archer.cell], [guard.cell], archer.attackRange)).toBe(true)
      expect(canStrikeEnemyUnitForRegression(grid, archer, guard)).toBe(false)
      expect(planEngageForRegression(grid, archer)?.strikeUnit).not.toBe(guard)
    }
    assertTerrainBlocks('forest')
    assertTerrainBlocks('rock')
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

  it('supports extended melee across a vacant tile and blocks enemy intermediates', () => {
    const open = {
      blocksTile: () => false,
      enemyOnIntermediate: () => false,
    }
    expect(canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 2, open)).toBe(true)
    expect(canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 1, open)).toBe(false)
    const blockedByEnemy = {
      blocksTile: () => false,
      enemyOnIntermediate: (x: number, y: number) => x === 1 && y === 0,
    }
    expect(canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 2, blockedByEnemy)).toBe(false)
    const blockedByTerrain = {
      blocksTile: (x: number, y: number) => x === 1 && y === 0,
      enemyOnIntermediate: () => false,
    }
    expect(canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 2, blockedByTerrain)).toBe(false)
  })

  it('produces identical outcomes on repeated headless resolves', () => {
    const { battle } = duelBattle('archery', 'barracks', 4)
    const a = resolvePreparedSiege(battle, { duration: 10 })
    const b = resolvePreparedSiege(battle, { duration: 10 })
    expect(canonicalEqual(a, b)).toBe(true)
  })

  it('keeps hunt acquisition local while still closing on distant foes over time', () => {
    const config = attackRangeGrassConfig(6, 14)
    config.units.archer = { ...config.units.archer!, order: 'hunt', acquisitionRange: 5, attackRange: 4 }
    const rules = prepareRules(config)
    expect(rules.config.units.archer!.acquisitionRange).toBe(5)
    const archer = rules.config.units.archer!
    expect(archer.acquisitionRange!).toBeGreaterThan(archer.attackRange!)
    const left = fixtureCity(12, 14)
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    placeFixture(left, rules, 'archery', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 4)
    const guardHp = rules.config.units.guard.hp
    const result = resolvePreparedSiege(prepared(left, right, rules), { duration: 20, replay: true })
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
    const attackRange = 6
    const config = attackRangeGrassConfig(4, 12)
    config.units.archer = { ...config.units.archer!, attackRange, acquisitionRange: 8 }
    const rules = prepareRules(config)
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
      cells: [{ x: 10, y: 6 }],
      centerX: 10.5,
      centerY: 6.5,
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
    grid.occ[10 + 6 * grid.geometry.width] = grid.buildings.length
    const archer = {
      side: 0 as const,
      kind: 'archer' as UnitKind,
      role: 'ranged' as UnitRole,
      order: 'hunt' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange,
      acquisitionRange: 8,
      attackKind: 'ranged' as const,
      cell: { x: 8, y: 6 },
      x: 8.5,
      y: 6.5,
      hp: rules.config.units.archer!.hp,
      cooldown: 0,
      speed: rules.config.units.archer!.speed,
      damage: rules.config.units.archer!.damage,
      interval: rules.config.units.archer!.interval,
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
      cell: { x: 11, y: 6 },
      x: 11.5,
      y: 6.5,
      hp: guardSpec.hp,
      cooldown: 0,
      speed: guardSpec.speed,
      damage: guardSpec.damage,
      interval: guardSpec.interval,
      moveAcc: 0,
    }
    const far = { ...near, cell: { x: 12, y: 8 }, x: 12.5, y: 8.5 }
    const nearDist = Math.hypot(archer.x - near.x, archer.y - near.y)
    const farDist = Math.hypot(archer.x - far.x, archer.y - far.y)
    const rangeLimit = squaredAttackRangeLimit(attackRange)
    expect(nearDist).toBeLessThan(farDist)
    expect(minSquaredCellDistance([archer.cell], [near.cell])).toBeLessThanOrEqual(rangeLimit)
    expect(minSquaredCellDistance([archer.cell], [far.cell])).toBeLessThanOrEqual(rangeLimit)
    expect(withinRangedAttackDistance([archer.cell], [near.cell], attackRange)).toBe(true)
    expect(withinRangedAttackDistance([archer.cell], [far.cell], attackRange)).toBe(true)
    grid.units.push(archer, near, far)
    grid.unitOcc.fill(0)
    grid.units.forEach((unit, index) => {
      if (unit.hp <= 0) return
      grid.unitOcc[unit.cell.y * grid.geometry.width + unit.cell.x] = index + 1
    })
    expect(canStrikeEnemyUnitForRegression(grid, archer, near)).toBe(false)
    expect(canStrikeEnemyUnitForRegression(grid, archer, far)).toBe(true)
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
    const result = resolvePreparedSiege(battle, { duration: 14, replay: true })
    const farmHps = result.frames.map((frame) => frame.enemy.hp[farmIndex] ?? farmHp)
    expect(Math.min(...farmHps)).toBeLessThan(farmHp)
  })
})