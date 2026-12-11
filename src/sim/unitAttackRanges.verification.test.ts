import { describe, expect, it } from 'vitest'
import { canonicalJson } from '../snapshot/canonical'
import { sha256Hex } from '../snapshot/hash'
import { buildGrassCombatScenario, GRASS_COMBAT_SCENARIOS } from './bench/unitAttackGrassScenarios'
import {
  createPreparedTargetingGrid,
  nearestStrikeableFoeForRegression,
  observePreparedSiege,
  resetTargetingCacheForRegression,
  resolvePreparedSiege,
} from './fight'
import { prepareRules } from './rules'
import type { FightResult } from './types'
import { versionedGrassConfig } from './bench/unitAttackGrassScenarios'
import { fixtureCity, placeFixture, prepared } from './bench/terrainScenarios'
import type { UnitKind, UnitOrder, UnitRole } from '../balance'

function withoutFrames(result: FightResult): Omit<FightResult, 'frames'> {
  const { frames: _frames, ...rest } = result
  return rest
}

function combatOutcomeDigest(field: ReturnType<typeof buildGrassCombatScenario>, duration: number): string {
  const result = resolvePreparedSiege(field, { duration, replay: true })
  return sha256Hex(
    canonicalJson({
      outcome: result.outcome,
      endReason: result.endReason,
      duration: result.duration,
      frameCount: result.frames.length,
      frames: result.frames.map((frame) => ({
        player: {
          hp: frame.player.hp,
          units: frame.player.units.map((unit) => ({ kind: unit.kind, hp: unit.hp })),
        },
        enemy: {
          hp: frame.enemy.hp,
          units: frame.enemy.units.map((unit) => ({ kind: unit.kind, hp: unit.hp })),
        },
      })),
    }),
  )
}

function duelField() {
  const config = versionedGrassConfig(4, 16)
  config.buildings.archery = { ...config.buildings.archery!, interval: 0.5 }
  config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.5 }
  const rules = prepareRules(config)
  const left = fixtureCity(12, 16)
  const right = fixtureCity(13, 16)
  placeFixture(left, rules, 'keep', 0, 6)
  placeFixture(right, rules, 'keep', 0, 6)
  placeFixture(left, rules, 'archery', 7, 6)
  placeFixture(right, rules, 'barracks', 7, 6)
  return prepared(left, right, rules)
}

describe('unit attack ranges verification', () => {
  it('matches pre-optimization combat outcomes on fixed grass fixtures', () => {
    expect(combatOutcomeDigest(duelField(), 12)).toBe(
      'a15fbdc38dc9e910324db36ee42f9dd335b15df02ec01bd3effb409145c01380',
    )
    const congestion = GRASS_COMBAT_SCENARIOS.find((row) => row.id === 'grass-congestion-heavy')
    if (!congestion) throw new Error('missing congestion scenario')
    expect(combatOutcomeDigest(buildGrassCombatScenario(congestion), 25)).toBe(
      '621bab534ce7feeea895b5c211e42ead010dd30d0af3c9364c53cb7c6b7c2a2f',
    )
  })

  it('matches headless and replay-enabled combat outcomes', () => {
    const field = duelField()
    const headless = observePreparedSiege(field, { duration: 10, replay: false })
    const replay = observePreparedSiege(field, { duration: 10, replay: true })
    expect(withoutFrames(headless.result)).toEqual(withoutFrames(replay.result))
    expect(headless.result.frames.length).toBe(0)
    expect(replay.result.frames.length).toBeGreaterThan(0)
  })

  it('invalidates strikeable-foe cache when occupancy or liveness changes', () => {
    const config = versionedGrassConfig(4, 12)
    const rules = prepareRules(config)
    const left = fixtureCity(12, 12)
    const right = fixtureCity(13, 12)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    const battle = prepared(left, right, rules)
    const grid = createPreparedTargetingGrid(battle)
    const pikemanSpec = rules.config.units.pikeman!
    const guardSpec = rules.config.units.guard
    const pikeman = {
      side: 0 as const,
      kind: 'pikeman' as UnitKind,
      role: 'antiCav' as UnitRole,
      order: 'smash' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 2,
      acquisitionRange: 3,
      attackKind: 'melee' as const,
      cell: { x: 4, y: 6 },
      x: 4.5,
      y: 6.5,
      hp: pikemanSpec.hp,
      cooldown: 0,
      speed: pikemanSpec.speed,
      damage: pikemanSpec.damage,
      interval: pikemanSpec.interval,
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
      cell: { x: 5, y: 6 },
      x: 5.5,
      y: 6.5,
      hp: guardSpec.hp,
      cooldown: 0,
      speed: guardSpec.speed,
      damage: guardSpec.damage,
      interval: guardSpec.interval,
      moveAcc: 0,
    }
    const far = { ...near, cell: { x: 6, y: 6 }, x: 6.5 }
    grid.units.push(pikeman, near, far)
    grid.unitOcc.fill(0)
    grid.units.forEach((unit, index) => {
      if (unit.hp <= 0) return
      grid.unitOcc[unit.cell.y * grid.geometry.width + unit.cell.x] = index + 1
    })
    expect(nearestStrikeableFoeForRegression(grid, pikeman)).toBe(near)
    expect(nearestStrikeableFoeForRegression(grid, pikeman)).toBe(near)
    near.hp = 0
    resetTargetingCacheForRegression(grid)
    expect(nearestStrikeableFoeForRegression(grid, pikeman)).toBe(far)
    far.cell = { x: 10, y: 6 }
    far.x = 10.5
    grid.unitOcc[6 + 6 * grid.geometry.width] = 0
    grid.unitOcc[10 + 6 * grid.geometry.width] = 3
    resetTargetingCacheForRegression(grid)
    expect(nearestStrikeableFoeForRegression(grid, pikeman)).toBeNull()
  })
})