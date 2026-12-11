import { describe, expect, it } from 'vitest'
import { UNIT_ATTACK_RANGES_COMBAT_RULES, unitAttackRangesDevelopmentConfig } from '../config'
import { fixtureCity, grassConfig, placeFixture, prepared } from './bench/terrainScenarios'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { prepareRules } from './rules'

function mixedArmyBattle() {
  const config = unitAttackRangesDevelopmentConfig()
  config.buildings.archery = { ...config.buildings.archery!, interval: 0.5 }
  config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.5 }
  config.buildings.catapultWorks = { ...config.buildings.catapultWorks!, interval: 0.8 }
  const rules = prepareRules(config)
  expect(rules.territory.procedural?.battlefield.combatRules).toBe(UNIT_ATTACK_RANGES_COMBAT_RULES)
  const left = fixtureCity(12, 14)
  const right = fixtureCity(13, 14)
  placeFixture(left, rules, 'keep', 0, 4)
  placeFixture(right, rules, 'keep', 0, 4)
  placeFixture(left, rules, 'archery', 7, 3)
  placeFixture(left, rules, 'catapultWorks', 7, 6)
  placeFixture(right, rules, 'barracks', 7, 4)
  placeFixture(right, rules, 'farm', 9, 4)
  return prepared(left, right, rules)
}

describe.skipIf(import.meta.env.MODE !== 'bench')('unit attack ranges benchmark', { timeout: 120_000 }, () => {
  it('reports headless timing on a mixed ranged and siege fixture', () => {
    const field = mixedArmyBattle()
    const headless = performance.now()
    resolvePreparedSiege(field)
    const headlessMs = performance.now() - headless
    const replayStarted = performance.now()
    resolvePreparedSiege(field, { replay: true })
    const replayMs = performance.now() - replayStarted
    const { observation } = observePreparedSiege(field, { duration: 25, audit: true })
    const ticks = Math.round(25 / field.rules.tick)
    console.log(
      JSON.stringify({
        scenario: 'unit-attack-ranges-mixed',
        headlessMs,
        perTickMs: headlessMs / ticks,
        targetingMs: observation.meter.targetingMs,
        targetingCalls: observation.meter.targetingCalls,
        rangedLosMs: observation.meter.ranged?.losMs ?? 0,
        rangedLosCalls: observation.meter.ranged?.losCalls ?? 0,
        rangedShots: observation.meter.ranged?.shots ?? 0,
        replayMs,
      }),
    )
    expect(headlessMs).toBeGreaterThan(0)
  })
})