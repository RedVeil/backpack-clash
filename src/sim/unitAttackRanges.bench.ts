import { expect, it } from 'vitest'
import { UNIT_ATTACK_RANGES_COMBAT_RULES } from '../config'
import { fixtureCity, grassConfig, placeFixture, prepared } from './bench/terrainScenarios'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { prepareRules } from './rules'

function mixedArmyBattle() {
  const config = grassConfig(4, 18)
  const territory = config.territory
  if (territory?.mode !== 'procedural' || !territory.battlefield) throw new Error('Expected procedural battle settings.')
  config.territory = {
    ...territory,
    battlefield: { ...territory.battlefield, combatRules: UNIT_ATTACK_RANGES_COMBAT_RULES },
  }
  config.buildings.archery = { ...config.buildings.archery!, interval: 0.5 }
  config.buildings.barracks = { ...config.buildings.barracks!, interval: 0.5 }
  config.buildings.catapultWorks = { ...config.buildings.catapultWorks!, interval: 0.8 }
  const rules = prepareRules(config)
  const left = fixtureCity(12, 18)
  const right = fixtureCity(13, 18)
  placeFixture(left, rules, 'keep', 0, 6)
  placeFixture(right, rules, 'keep', 0, 6)
  placeFixture(left, rules, 'archery', 7, 6)
  placeFixture(left, rules, 'catapultWorks', 7, 9)
  placeFixture(right, rules, 'barracks', 7, 6)
  placeFixture(right, rules, 'farm', 9, 6)
  return prepared(left, right, rules)
}

it.skipIf(import.meta.env.MODE !== 'bench')(
  'reports headless timing on a mixed ranged and siege fixture',
  { timeout: 120_000 },
  () => {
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
  },
)