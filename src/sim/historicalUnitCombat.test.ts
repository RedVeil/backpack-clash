import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { loadConfig, serializeConfig, deserializeConfig } from '../config'
import { grassConfig, fixtureCity, placeFixture, prepared } from './bench/terrainScenarios'
import { observePreparedSiege } from './fight'
import { prepareRules } from './rules'
import { fingerprintBalance } from '../snapshot'

function historicalCatalogue() {
  const doc = structuredClone(balance)
  for (const id of Object.keys(doc.units)) {
    const unit = doc.units[id as keyof typeof doc.units] as Record<string, unknown>
    delete unit.attackRange
    delete unit.acquisitionRange
    delete unit.attackKind
  }
  return doc
}

describe('historical unit configuration compatibility', () => {
  it('round-trips a stored catalogue without injecting attack fields', () => {
    const sealed = loadConfig(historicalCatalogue())
    const text = serializeConfig(sealed)
    const again = deserializeConfig(text)
    expect(fingerprintBalance(again.config)).toBe(fingerprintBalance(sealed.config))
    for (const id of Object.keys(again.config.units)) {
      const unit = again.config.units[id]!
      expect(Object.prototype.hasOwnProperty.call(unit, 'attackKind')).toBe(false)
    }
  })

  it('runs procedural v1 combat with legacy peel radii from role defaults', () => {
    const base = grassConfig(2, 14)
    const config = { ...base, units: loadConfig(historicalCatalogue()).config.units }
    const rules = prepareRules(config)
    expect(rules.engageRange).toBeGreaterThan(0)
    const left = fixtureCity(12, 14)
    const right = fixtureCity(13, 14)
    placeFixture(left, rules, 'keep', 0, 4)
    placeFixture(right, rules, 'keep', 0, 4)
    placeFixture(left, rules, 'barracks', 7, 4)
    placeFixture(right, rules, 'barracks', 7, 4)
    const { result } = observePreparedSiege(prepared(left, right, rules), { duration: 6, replay: true })
    expect(result.frames.length).toBeGreaterThan(0)
    expect(result.frames.every((frame) => !frame.player.attacks?.length)).toBe(true)
  })
})