import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { cloneConfig, loadConfig } from '../config'
import { buildingTooltip } from '../game/buildingInfo'
import { prepareRules, shippedRules, type SimRules } from './rules'
import { RIVAL_COUNT, rivalBudget, rivalForWins } from '../content/rivals'
import { ecoPulseGold } from './economy'
import { facingIssue, outputCell } from './facing'
import { resolveSiege } from './fight'
import { makeBuilding, placeBuilding } from './placement'
import { createRun, settleFight } from './run'
import type { City, FightResult, PlacedBuilding } from './types'
import { upgradeBuilding } from './upgrade'
import { ENEMY_CITY_ORIGIN, mirrorCityX, worldBuilding } from './world'
import { legacySquareTerritory } from '../territory/legacy'

function keep(id = 'keep-1'): PlacedBuilding {
  return makeBuilding('keep', id, balance.keepOrigin.x, balance.keepOrigin.y)
}

function city(buildings: PlacedBuilding[], gold = 100): City {
  return { gold, buildings, nextId: 500, territory: legacySquareTerritory(30) }
}

function barracksBatchRules(count: number): SimRules {
  const draft = cloneConfig(loadConfig(balance))
  draft.buildings.barracks.spawnCount = count
  return prepareRules(draft)
}

function scripted(outcome: FightResult['outcome'], extra: Partial<FightResult> = {}): FightResult {
  return {
    outcome,
    endReason: 'armies-gone',
    duration: 1,
    playerKeepDestroyedAt: outcome === 'loss' ? 1 : null,
    enemyKeepDestroyedAt: outcome === 'win' ? 1 : null,
    loot: 0,
    playerEndGold: 40,
    playerSpawned: 0,
    enemySpawned: 0,
    playerDestroyedIds: [],
    enemyDestroyedIds: [],
    frames: [],
    ...extra,
  }
}

describe('economy and run', () => {
  it('scars cut eco pulse yield by 25% at the same interval', () => {
    const full = makeBuilding('farm', 'farm-1', 0, 0)
    const scarred = makeBuilding('farm', 'farm-1', 0, 0, 0, { scarred: true })
    expect(ecoPulseGold(full)).toBe(6)
    expect(ecoPulseGold(scarred)).toBe(4)
  })

  it('settle adds stipend and raid loot onto fight leftover gold', () => {
    const run = createRun()
    const next = settleFight(
      { ...run, city: { ...run.city, gold: 99 } },
      scripted('win', { playerEndGold: 50, loot: 8 }),
    )
    expect(next.city.gold).toBe(50 + balance.stipend + 8)
  })

  it('scarred buildings clear after a fight they survive', () => {
    const run = createRun()
    const farm = makeBuilding('farm', 'farm-1', 0, 0, 0, { scarred: true })
    const withFarm = {
      ...run,
      city: { ...run.city, buildings: [...run.city.buildings, farm], gold: 40 },
    }
    const next = settleFight(withFarm, scripted('win', { playerEndGold: 40, playerDestroyedIds: [] }))
    expect(next.city.buildings.find((b) => b.id === 'farm-1')?.scarred).toBe(false)
  })
})

describe('upgrades and facing', () => {
  it('specializes a farm into plantation for gold', () => {
    const run = createRun()
    const placed = placeBuilding(run.city, 'farm', 0, 0)
    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    const farm = placed.city.buildings.find((b) => b.kind === 'farm')!
    const upgraded = upgradeBuilding(placed.city, farm.id, 'plantation')
    expect(upgraded?.buildings.some((b) => b.kind === 'plantation')).toBe(true)
  })

  it('rejects facing into another building', () => {
    const barracks = makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 })
    // Barracks is 4x6; east output lands around x=4, y=2–3.
    const wall = makeBuilding('wall', 'w1', 4, 2)
    const town = city([keep(), barracks, wall])
    expect(facingIssue(town, barracks, 0)).toBe('occupied')
    expect(facingIssue(town, barracks, 1)).toBeNull()
  })
})

describe('siege clocks', () => {
  it('spawns units during the fight from barracks', () => {
    const player = city(
      [keep(), makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 })],
      80,
    )
    const enemy = city([keep('keep-e')], 80)
    const fight = resolveSiege(player, enemy, { duration: 12, replay: false })
    expect(fight.playerSpawned).toBeGreaterThan(0)
  })

  it('earns gold from farms during the fight', () => {
    const player = city([keep(), makeBuilding('farm', 'f1', 0, 0)], 10)
    const enemy = city([keep('keep-e')], 10)
    const fight = resolveSiege(player, enemy, { duration: 20, replay: false })
    expect(fight.playerEndGold).toBeGreaterThan(10)
  })

  it('does not spawn when gold cannot cover upkeep', () => {
    const player = city(
      [keep(), makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 })],
      0,
    )
    const enemy = city([keep('keep-e')], 0)
    const fight = resolveSiege(player, enemy, { duration: 10, replay: false })
    expect(fight.playerSpawned).toBe(0)
  })

  it('files a spawn group out of one door for one upkeep payment', () => {
    const rules = barracksBatchRules(3)
    const player = city(
      [keep(), makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 })],
      80,
    )
    const enemy = city([keep('keep-e')], 80)
    const fight = resolveSiege(player, enemy, { duration: 5, replay: false, rules })
    expect(fight.playerSpawned).toBe(3)
    expect(fight.playerEndGold).toBe(78)
  })

  it('does not spend gold or spawn when the output tile is blocked', () => {
    const rules = barracksBatchRules(3)
    const barracks = makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 })
    const door = outputCell(barracks)
    expect(door).not.toBeNull()
    if (!door) return
    const wall = makeBuilding('wall', 'block', door.x, door.y)
    const player = city([keep(), barracks, wall], 80)
    const enemy = city([keep('keep-e')], 80)
    const fight = resolveSiege(player, enemy, { duration: 5, replay: false, rules })
    expect(fight.playerSpawned).toBe(0)
    expect(fight.playerEndGold).toBe(80)
  })

  it('describes a default barracks as one guard per pulse', () => {
    expect(buildingTooltip(shippedRules(), 'barracks')).toContain('Spawns 1× Guard / 3s')
  })

  it('has opposing units meet within engage range', () => {
    const player = city(
      [
        keep(),
        makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 }),
        makeBuilding('barracks', 'b2', 0, 8, 0, { facing: 0 }),
      ],
      200,
    )
    const enemy = city(
      [
        keep('keep-e'),
        makeBuilding('barracks', 'eb1', 0, 0, 0, { facing: 0 }),
        makeBuilding('barracks', 'eb2', 0, 8, 0, { facing: 0 }),
      ],
      200,
    )
    const fight = resolveSiege(player, enemy, { duration: 40, replay: true })
    expect(fight.playerSpawned).toBeGreaterThan(0)
    expect(fight.enemySpawned).toBeGreaterThan(0)
    const mid = fight.frames.find((frame) =>
      frame.player.units.some((unit) =>
        frame.enemy.units.some(
          (foe) => Math.hypot(unit.x - foe.x, unit.y - foe.y) <= balance.fight.engageRange,
        ),
      ),
    )
    expect(mid).toBeTruthy()
  })

  it('never stacks two living same-side units on one tile', () => {
    const player = city(
      [
        keep(),
        makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 }),
        makeBuilding('barracks', 'b2', 0, 8, 0, { facing: 0 }),
        makeBuilding('barracks', 'b3', 0, 16, 0, { facing: 0 }),
      ],
      300,
    )
    const enemy = city([keep('keep-e')], 50)
    const fight = resolveSiege(player, enemy, { duration: 25, replay: true })
    for (const frame of fight.frames) {
      const keys = frame.player.units.map(
        (unit) => `${Math.floor(unit.x)},${Math.floor(unit.y)}`,
      )
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  it('drops unit hp when opposing armies clash', () => {
    const player = city(
      [
        keep(),
        makeBuilding('barracks', 'b1', 0, 4, 0, { facing: 0 }),
        makeBuilding('barracks', 'b2', 0, 12, 0, { facing: 0 }),
      ],
      250,
    )
    const enemy = city(
      [
        keep('keep-e'),
        makeBuilding('barracks', 'eb1', 0, 4, 0, { facing: 0 }),
        makeBuilding('barracks', 'eb2', 0, 12, 0, { facing: 0 }),
      ],
      250,
    )
    const fight = resolveSiege(player, enemy, { duration: 45, replay: true })
    const full = balance.units.guard.hp
    const damaged = fight.frames.some(
      (frame) =>
        frame.player.units.some((unit) => unit.hp < full) ||
        frame.enemy.units.some((unit) => unit.hp < full),
    )
    expect(damaged).toBe(true)
  })

  it('assigns unique perimeter tiles while assaulting the keep', () => {
    const player = city(
      [
        keep(),
        makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 }),
        makeBuilding('barracks', 'b2', 0, 8, 0, { facing: 0 }),
        makeBuilding('barracks', 'b3', 0, 16, 0, { facing: 0 }),
      ],
      400,
    )
    const enemy = city([keep('keep-e')], 20)
    const fight = resolveSiege(player, enemy, { duration: 50, replay: true })
    const assaultFrames = fight.frames.filter((frame) => frame.player.units.length >= 2)
    expect(assaultFrames.length).toBeGreaterThan(0)
    let sawUniqueRing = false
    for (const frame of assaultFrames) {
      const nearKeep = frame.player.units.filter((unit) => {
        const x = Math.floor(unit.x)
        return x >= ENEMY_CITY_ORIGIN
      })
      if (nearKeep.length < 2) continue
      const keys = nearKeep.map((unit) => `${Math.floor(unit.x)},${Math.floor(unit.y)}`)
      if (new Set(keys).size === keys.length) {
        sawUniqueRing = true
        break
      }
    }
    expect(sawUniqueRing).toBe(true)
  })

  it('does not engage enemies through walls; assaults the wall instead', () => {
    // Front of enemy city after mirror (high local x faces the lane).
    const frontX = balance.grid - balance.buildings.wall.w
    const barrier: PlacedBuilding[] = []
    for (let y = 0; y < balance.grid; y += balance.buildings.wall.h) {
      barrier.push(makeBuilding('wall', `w-${y}`, frontX, y))
    }
    const player = city(
      [keep(), makeBuilding('barracks', 'b1', 0, 8, 0, { facing: 0 })],
      200,
    )
    const enemy = city(
      [keep('keep-e'), makeBuilding('barracks', 'eb1', 0, 8, 0, { facing: 0 }), ...barrier],
      200,
    )
    const fight = resolveSiege(player, enemy, { duration: 30, replay: true })
    expect(fight.playerSpawned).toBeGreaterThan(0)
    const wallHp = balance.buildings.wall.hp
    const wallHurt = fight.frames.some((frame) =>
      enemy.buildings.some(
        (building, idx) => building.kind === 'wall' && frame.enemy.hp[idx]! < wallHp,
      ),
    )
    expect(wallHurt).toBe(true)
    const early = fight.frames.filter((frame) => frame.t < 8)
    const crossedMelee = early.some((frame) =>
      frame.player.units.some((unit) =>
        frame.enemy.units.some(
          (foe) => Math.abs(Math.floor(unit.x) - Math.floor(foe.x)) + Math.abs(Math.floor(unit.y) - Math.floor(foe.y)) === 1,
        ),
      ),
    )
    expect(crossedMelee).toBe(false)
  })

  it('does not path smash units through friendly walls', () => {
    const barrier: PlacedBuilding[] = []
    for (let y = 0; y < balance.grid; y += balance.buildings.wall.h) {
      barrier.push(makeBuilding('wall', `w-${y}`, 18, y))
    }
    const player = city(
      [keep(), makeBuilding('barracks', 'b1', 0, 8, 0, { facing: 0 }), ...barrier],
      120,
    )
    const enemy = city([keep('keep-e')], 80)
    const fight = resolveSiege(player, enemy, { duration: 12, replay: true })
    const wallHp = balance.buildings.wall.hp
    const ownWallHurt = fight.frames.some((frame) =>
      player.buildings.some(
        (building, idx) => building.kind === 'wall' && frame.player.hp[idx]! < wallHp,
      ),
    )
    expect(ownWallHurt).toBe(false)
  })

  it('records a keep march for a guard with no enemies nearby', () => {
    const player = city(
      [keep(), makeBuilding('barracks', 'b1', 0, 0, 0, { facing: 0 })],
      80,
    )
    const enemyKeep = keep('keep-e')
    const enemy = city([enemyKeep], 80)
    const fight = resolveSiege(player, enemy, { duration: 8, replay: true })
    const frame = fight.frames.find((entry) => entry.player.units.some((unit) => unit.hp > 0))
    expect(frame).toBeTruthy()
    const unit = frame!.player.units.find((entry) => entry.hp > 0)!
    expect(unit.intent).toBe('march')
    expect(unit.target).toBe('City Center')
    expect(unit.pathTiles).toBeGreaterThan(3)
    const goal = worldBuilding(1, enemyKeep, shippedRules().geometry)
    expect(unit.targetX).toBeCloseTo(goal.x + goal.w / 2)
    expect(unit.targetY).toBeCloseTo(goal.y + goal.h / 2)
    const at = unit.pathAt + (unit.pathTiles - 1) * 2
    const tileX = frame!.player.path[at]!
    const tileY = frame!.player.path[at + 1]!
    expect(goal.cells.some((cell) => cell.x === tileX && cell.y === tileY)).toBe(true)
  })

  it('sends a raider along the raid field toward a farm', () => {
    const player = city(
      [keep(), makeBuilding('raiderCamp', 'r1', 0, 0, 0, { facing: 0 })],
      80,
    )
    const enemy = city([keep('keep-e'), makeBuilding('farm', 'farm-e', 0, 20)], 80)
    const fight = resolveSiege(player, enemy, { duration: 8, replay: true })
    const frame = fight.frames.find((entry) =>
      entry.player.units.some((unit) => unit.kind === 'raider' && unit.hp > 0),
    )
    expect(frame).toBeTruthy()
    const raider = frame!.player.units.find((unit) => unit.kind === 'raider' && unit.hp > 0)!
    expect(raider.intent).toBe('march')
    expect(raider.target).toBe('Farm')
    expect(raider.pathTiles).toBeGreaterThan(3)
  })

  it('switches the recorded target to a foe inside engage range', () => {
    const player = city(
      [
        keep(),
        makeBuilding('barracks', 'b1', 0, 4, 0, { facing: 0 }),
        makeBuilding('barracks', 'b2', 0, 12, 0, { facing: 0 }),
      ],
      250,
    )
    const enemy = city(
      [
        keep('keep-e'),
        makeBuilding('barracks', 'eb1', 0, 4, 0, { facing: 0 }),
        makeBuilding('barracks', 'eb2', 0, 12, 0, { facing: 0 }),
      ],
      250,
    )
    const fight = resolveSiege(player, enemy, { duration: 40, replay: true })
    const engaged = fight.frames.find((frame) =>
      frame.player.units.some(
        (unit) =>
          unit.intent === 'engage' &&
          unit.target === 'Guard' &&
          frame.enemy.units.some(
            (foe) =>
              Math.hypot(unit.targetX - foe.x, unit.targetY - foe.y) < 0.01 &&
              Math.hypot(unit.x - foe.x, unit.y - foe.y) <= balance.fight.engageRange,
          ),
      ),
    )
    expect(engaged).toBeTruthy()
    const overreached = fight.frames.some((frame) =>
      frame.player.units.some(
        (unit) =>
          unit.kind === 'guard' &&
          unit.intent === 'engage' &&
          frame.enemy.units.every(
            (foe) => Math.hypot(unit.x - foe.x, unit.y - foe.y) > balance.fight.engageRange,
          ),
      ),
    )
    expect(overreached).toBe(false)
  })

  it('lets an archer engage past the short aggro and inside the ranged ring', () => {
    const player = city(
      [keep(), makeBuilding('archery', 'a1', 0, 16, 0, { facing: 0 })],
      80,
    )
    const enemy = city(
      [keep('keep-e'), makeBuilding('barracks', 'eb1', 0, 16, 0, { facing: 0 })],
      80,
    )
    const fight = resolveSiege(player, enemy, { duration: 30, replay: true })
    const far = fight.frames.find((frame) =>
      frame.player.units.some(
        (unit) =>
          unit.kind === 'archer' &&
          unit.intent === 'engage' &&
          frame.enemy.units.some((foe) => {
            const distance = Math.hypot(unit.x - foe.x, unit.y - foe.y)
            return (
              distance > balance.fight.engageRange &&
              distance <= balance.fight.rangedEngageRange &&
              Math.hypot(unit.targetX - foe.x, unit.targetY - foe.y) < 0.01
            )
          }),
      ),
    )
    expect(far).toBeTruthy()
  })

  it('mirrors enemy city onto the far side of the lane', () => {
    expect(mirrorCityX(0, shippedRules().geometry)).toBe(ENEMY_CITY_ORIGIN + balance.grid - 1)
  })

  it('builds rivals within budget', () => {
    for (let i = 0; i < RIVAL_COUNT; i++) {
      const rival = rivalForWins(i)
      expect(rival.buildings.some((b) => b.kind === 'keep')).toBe(true)
      expect(rivalBudget(i)).toBeGreaterThan(0)
    }
  })
})
