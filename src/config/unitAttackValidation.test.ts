import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { UNIT_ATTACK_RANGES_COMBAT_RULES } from './battlefieldRules'
import { grassConfig } from '../sim/bench/terrainScenarios'
import { validateConfig, loadConfig, unitAttackRangesDevelopmentConfig } from './index'
import { fingerprintBalance } from '../snapshot'

function historicalBalance() {
  const doc = structuredClone(balance)
  for (const id of Object.keys(doc.units)) {
    const unit = doc.units[id as keyof typeof doc.units] as Record<string, unknown>
    delete unit.attackRange
    delete unit.acquisitionRange
    delete unit.attackKind
  }
  return doc
}

describe('unit attack field validation', () => {
  it('accepts historical unit entries that omit attack fields outside the versioned rules', () => {
    expect(validateConfig(historicalBalance())).toEqual([])
    const sealed = loadConfig(historicalBalance())
    expect(fingerprintBalance(sealed.config)).toBe(
      '84a8aacf3315a85ff84873115cb47c27ed8cd42170cb0834e3206e80dcb2d282',
    )
  })

  it('requires attack fields on every unit when the versioned combat rules are active', () => {
    const config = structuredClone(unitAttackRangesDevelopmentConfig())
    const guard = config.units.guard as Record<string, unknown>
    delete guard.attackRange
    const issues = validateConfig(config)
    expect(issues.some((issue) => issue.path === 'units.guard.attackRange')).toBe(true)
    if (config.territory?.mode !== 'procedural') throw new Error('Expected procedural territory.')
    expect(config.territory.battlefield?.combatRules).toBe(UNIT_ATTACK_RANGES_COMBAT_RULES)
  })

  it('rejects a partial attack-field set on one unit', () => {
    const doc = historicalBalance()
    ;(doc.units.guard as Record<string, unknown>).attackRange = 1
    expect(validateConfig(doc).some((issue) => issue.code === 'contradiction')).toBe(true)
  })

  it('does not require attack fields on grass procedural combat v1 configs', () => {
    const config = grassConfig(2, 14)
    expect(validateConfig(config)).toEqual([])
  })
})