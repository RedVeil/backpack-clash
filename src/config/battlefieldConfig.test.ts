import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { prepareRules } from '../sim/rules'
import { RULES_VERSION, SNAPSHOT_SCHEMA_VERSION } from '../snapshot'
import {
  PROVISIONAL_PROCEDURAL_BATTLEFIELD, cloneConfig, compactDevelopmentConfig, configFingerprint,
  deserializeConfig, loadConfig, proceduralDevelopmentConfig, serializeConfig, smallStartDevelopmentConfig, validateConfig,
  type EditableConfig, type ProceduralBattlefieldConfig,
} from './index'
import type { Editable } from './types'

describe('battlefield configuration', () => {
  it.each([
    [balance, 1, '7cfc439dde1141a920e650e37091775bf1abac40cffa6f15aef7ffd598738450'],
    [compactDevelopmentConfig(), 2, '8224d8808764381cad00ea4bc66dd18f8d21d860b1248470911cd84756d1e57d'],
    [proceduralDevelopmentConfig(), 2, '20cd37895027c3b342cb2b41df1295edef3cf7a394cf3f370471b7d7e756016c'],
    [smallStartDevelopmentConfig(), 2, '1333f4fb9d21d9c4efc2060da30a5a81af0c7a67a7681d4adae67455675f3f01'],
  ])('round-trips a historical document with its original schema and fingerprint', (input, version, fingerprint) => {
    const before = loadConfig(input)
    const text = serializeConfig(before)
    const after = deserializeConfig(text)
    expect(after.schemaVersion).toBe(version)
    expect(serializeConfig(after)).toBe(text)
    expect(configFingerprint(after)).toBe(fingerprint)
    const rules = prepareRules(after.config)
    expect(rules.config).toEqual(after.config)
    if (after.config.territory?.mode === 'procedural') {
      expect(rules.territory.procedural?.battlefield).toEqual(PROVISIONAL_PROCEDURAL_BATTLEFIELD)
    } else {
      expect(rules.territory.procedural).toBeNull()
    }
    expect(RULES_VERSION).toBe('prototype-0.3')
    expect(SNAPSHOT_SCHEMA_VERSION).toBe(2)
  })

  it('stores explicit settings in schema 2, hashes them and prepares an immutable copy', () => {
    const { base, draft, section } = draftBattlefield()
    section.separation = { min: 4, max: 6 }
    section.maxWidth = 49
    section.maxHeight = 26
    section.minHeight = 15
    section.neutral.cluster.minSize = 1
    section.neutral.maxAttempts = 3
    section.neutral.minRoutes = 3
    const doc = deserializeConfig(serializeConfig(loadConfig(draft)))
    expect(doc.schemaVersion).toBe(2)
    expect(configFingerprint(doc)).not.toBe(configFingerprint(base))
    const rules = prepareRules(doc.config)
    expect(rules.territory.procedural?.battlefield).toEqual(section)
    expect(Object.isFrozen(rules.territory.procedural?.battlefield.neutral.cluster)).toBe(true)
    section.neutral.maxAttempts = 4
    expect(rules.territory.procedural?.battlefield.neutral.maxAttempts).toBe(3)
  })

  it('rejects invalid dimensions, separation, composition, clustering, redundancy and attempt limits', () => {
    const { draft, section } = draftBattlefield()
    section.separation = { min: 9, max: 8 }
    section.maxWidth = 600
    section.maxHeight = 10
    section.minHeight = 11
    section.neutral.minRoutes = 11
    expect(validateConfig(draft)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'territory.battlefield.separation.min' }),
      expect.objectContaining({ path: 'territory.battlefield.maxWidth' }),
      expect.objectContaining({ path: 'territory.battlefield.minHeight' }),
      expect.objectContaining({ path: 'territory.battlefield.neutral.minRoutes', code: 'contradiction' }),
    ]))
    section.neutral.maxAttempts = 9
    expect(validateConfig(draft)).toContainEqual(expect.objectContaining({ message: expect.stringContaining('maxAttempts') }))
    section.neutral.maxAttempts = 8
    section.neutral.cluster.maxSize = 1
    expect(validateConfig(draft)).toContainEqual(expect.objectContaining({ message: expect.stringContaining('cluster') }))
    section.neutral.cluster.maxSize = 7
    section.neutral.terrain.grass.maxFraction = 0.1
    section.neutral.terrain.forest.maxFraction = 0.1
    expect(validateConfig(draft)).toContainEqual(expect.objectContaining({ message: expect.stringContaining('composition') }))
  })

  it('rejects misspellings and battlefield sections on legacy rules', () => {
    const { draft, section } = draftBattlefield()
    Object.assign(section.neutral.cluster, { minSzie: 2 })
    expect(validateConfig(draft)).toContainEqual(expect.objectContaining({
      code: 'unknown-field', path: 'territory.battlefield.neutral.cluster.minSzie',
    }))
    expect(validateConfig({ ...draft, territory: { mode: 'legacy', battlefield: section } })).toContainEqual(
      expect.objectContaining({ code: 'unknown-field', path: 'territory.battlefield' }),
    )
  })
})

function draftBattlefield() {
  const base = loadConfig(smallStartDevelopmentConfig())
  const draft: EditableConfig = cloneConfig(base)
  if (draft.territory?.mode !== 'procedural') throw new Error('Expected procedural config.')
  draft.territory.battlefield = structuredClone(PROVISIONAL_PROCEDURAL_BATTLEFIELD) as Editable<ProceduralBattlefieldConfig>
  return { base, draft, section: draft.territory.battlefield }
}
