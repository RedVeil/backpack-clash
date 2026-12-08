import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { canonicalJson, fingerprintBalance } from '../snapshot'
import {
  cloneConfig,
  configFingerprint,
  CONFIG_SCHEMA_VERSION,
  deserializeConfig,
  economySettings,
  loadConfig,
  loadCurrentConfig,
  progressionSettings,
  serializeConfig,
  validateConfig,
  worldSettings,
  type ConfigIssue,
  type EditableConfig,
  ConfigValidationError,
} from './index'

function issue(issues: readonly ConfigIssue[], code: ConfigIssue['code'], path: string): ConfigIssue | undefined {
  return issues.find((entry) => entry.code === code && entry.path === path)
}

function expectIssue(issues: readonly ConfigIssue[], code: ConfigIssue['code'], path: string): void {
  expect(issue(issues, code, path)?.message.length).toBeGreaterThan(0)
}

function draft(): EditableConfig {
  return cloneConfig(loadCurrentConfig())
}

function capture(run: () => void): ConfigValidationError {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError)
    return error as ConfigValidationError
  }
  throw new Error('expected ConfigValidationError')
}

describe('configuration schema', () => {
  it('accepts the shipped balance object and does not freeze it', () => {
    expect(validateConfig(balance)).toEqual([])
    const doc = loadCurrentConfig()
    expect(doc.schemaVersion).toBe(CONFIG_SCHEMA_VERSION)
    expect(doc.schemaVersion).toBe(1)
    expect(Object.isFrozen(balance)).toBe(false)
    expect(Object.isFrozen(balance.buildings)).toBe(false)
    expect(Object.isFrozen(balance.buildings.barracks)).toBe(false)
    expect(balance.stipend).toBe(12)
    expect(balance.fight.breakCost).toBe(balance.fight.smashBreakCost)
  })

  it('seals an immutable clone whose canonical body matches balance', () => {
    const doc = loadCurrentConfig()
    expect(doc.config).not.toBe(balance)
    expect(doc.config.buildings.farm).not.toBe(balance.buildings.farm)
    expect(canonicalJson(doc.config)).toBe(canonicalJson(balance))
    expect(configFingerprint(doc)).toBe(fingerprintBalance(balance))
    expect(configFingerprint(doc)).toBe(fingerprintBalance(doc.config))
    expect(Object.isFrozen(doc)).toBe(true)
    expect(Object.isFrozen(doc.config)).toBe(true)
    expect(Object.isFrozen(doc.config.buildings)).toBe(true)
    expect(Object.isFrozen(doc.config.buildings.farm)).toBe(true)
    expect(Object.isFrozen(doc.config.units.guard)).toBe(true)
    expect(Object.isFrozen(doc.config.upgrades.farm)).toBe(true)
    expect(Object.isFrozen(doc.config.upgrades.farm[0])).toBe(true)
    expect(Object.isFrozen(doc.config.fight)).toBe(true)
    expect(() => {
      ;(doc.config as { stipend: number }).stipend = 1
    }).toThrow(TypeError)
    expect(doc.config.stipend).toBe(12)
  })

  it('round-trips the envelope and a bare balance document', () => {
    const doc = loadCurrentConfig()
    const text = serializeConfig(doc)
    const restored = deserializeConfig(text)
    expect(serializeConfig(restored)).toBe(text)
    expect(canonicalJson(restored.config)).toBe(canonicalJson(doc.config))
    expect(configFingerprint(restored)).toBe(configFingerprint(doc))
    expect(restored.config).not.toBe(doc.config)

    const bare = deserializeConfig(canonicalJson(balance))
    expect(bare.schemaVersion).toBe(1)
    expect(configFingerprint(bare)).toBe(fingerprintBalance(balance))
    expect(canonicalJson(bare.config)).toBe(canonicalJson(balance))

    const envelope = JSON.parse(text) as { schemaVersion: number; config: unknown }
    expect(envelope.schemaVersion).toBe(1)
    expect(fingerprintBalance(envelope)).not.toBe(configFingerprint(doc))
    expect(fingerprintBalance(envelope.config)).toBe(configFingerprint(doc))
  })

  it('keeps editable copies independent of the sealed document and of each other', () => {
    const sealed = loadCurrentConfig()
    const first = cloneConfig(sealed)
    const second = cloneConfig(sealed)
    expect(first).not.toBe(second)
    expect(first.buildings).not.toBe(second.buildings)
    expect(first.buildings.farm).not.toBe(second.buildings.farm)
    expect(first.upgrades.farm).not.toBe(second.upgrades.farm)
    expect(first.units).not.toBe(sealed.config.units)

    first.stipend = 40
    first.buildings.farm.hp = 10
    first.upgrades.farm.push({ into: 'plantation', cost: 1 })
    expect(second.stipend).toBe(12)
    expect(second.buildings.farm.hp).toBe(140)
    expect(second.upgrades.farm).toHaveLength(3)
    expect(sealed.config.stipend).toBe(12)
    expect(sealed.config.buildings.farm.hp).toBe(140)
    expect(sealed.config.upgrades.farm).toHaveLength(3)
    expect(balance.stipend).toBe(12)
    expect(balance.buildings.farm.hp).toBe(140)

    first.upgrades.farm.pop()
    const variant = loadConfig(first)
    expect(variant.config.stipend).toBe(40)
    expect(variant.config.buildings.farm.hp).toBe(10)
    expect(configFingerprint(variant)).not.toBe(configFingerprint(sealed))
    expect(configFingerprint(sealed)).toBe(fingerprintBalance(balance))
    expect(variant.config.buildings).not.toBe(first.buildings)
    first.stipend = 1
    expect(variant.config.stipend).toBe(40)
  })

  it('accepts a catalogue that is not the shipped literal set', () => {
    const body = draft()
    delete body.buildings.academy
    body.units.militia = {
      hp: 20,
      damage: 4,
      interval: 1,
      speed: 8,
      role: 'assault',
      order: 'smash',
      peelToUnits: true,
      attackBuildings: true,
      label: 'Militia',
    }
    const sealed = loadConfig(body)
    expect(sealed.config.buildings.academy).toBeUndefined()
    expect(sealed.config.units.militia?.label).toBe('Militia')
    expect(configFingerprint(sealed)).not.toBe(fingerprintBalance(balance))
    expect(economySettings(sealed.config).moveFeeFraction).toBe(0.2)
    expect(worldSettings(sealed.config).neutralTiles).toBe(8)
    expect(progressionSettings(sealed.config).winsToEnd).toBe(10)
    expect(Object.isFrozen(worldSettings(sealed.config).keepOrigin)).toBe(true)
  })

  it('reports every missing root field', () => {
    const issues = validateConfig({})
    const paths = [
      'buildings',
      'fight',
      'grid',
      'keepOrigin',
      'lossesToEnd',
      'scarYield',
      'shop',
      'startGold',
      'stipend',
      'units',
      'upgrades',
      'winsToEnd',
    ]
    expect(issues.map((entry) => entry.path).sort()).toEqual(paths)
    expect(issues.every((entry) => entry.code === 'required')).toBe(true)
  })

  it('reports malformed values, unknown fields, and incomplete nests', () => {
    expectIssue(validateConfig(null), 'type', '$')
    expectIssue(validateConfig([]), 'type', '$')
    const body = draft() as unknown as Record<string, unknown>
    body.motto = 'onward'
    body.grid = '30'
    body.fight = []
    const issues = validateConfig(body)
    expectIssue(issues, 'unknown-field', 'motto')
    expectIssue(issues, 'type', 'grid')
    expectIssue(issues, 'type', 'fight')

    const partial = draft()
    delete (partial.fight as { tick?: number }).tick
    delete (partial.buildings.farm as { label?: string }).label
    ;(partial.buildings.farm as { food?: number }).food = 1
    const missing = validateConfig(partial)
    expectIssue(missing, 'required', 'fight.tick')
    expectIssue(missing, 'required', 'buildings.farm.label')
    expectIssue(missing, 'unknown-field', 'buildings.farm.food')
    expect(missing.some((entry) => entry.path === 'fight.duration')).toBe(false)
  })

  it('rejects NaN, Infinity, and out-of-range numbers', () => {
    const nan = draft()
    nan.buildings.farm.hp = Number.NaN
    expectIssue(validateConfig(nan), 'finite', 'buildings.farm.hp')

    const infinite = draft()
    infinite.fight.duration = Number.POSITIVE_INFINITY
    expectIssue(validateConfig(infinite), 'finite', 'fight.duration')
    infinite.units.guard.speed = Number.NEGATIVE_INFINITY
    const both = validateConfig(infinite)
    expectIssue(both, 'finite', 'fight.duration')
    expectIssue(both, 'finite', 'units.guard.speed')

    const ranges = draft()
    ranges.grid = 0
    ranges.startGold = -1
    ranges.scarYield = 1.5
    ranges.shop.moveFeeFraction = 2
    ranges.buildings.wall.hp = 0
    ranges.fight.tick = 0
    ranges.winsToEnd = 1.5
    const found = validateConfig(ranges)
    expectIssue(found, 'range', 'grid')
    expectIssue(found, 'range', 'startGold')
    expectIssue(found, 'range', 'scarYield')
    expectIssue(found, 'range', 'shop.moveFeeFraction')
    expectIssue(found, 'range', 'buildings.wall.hp')
    expectIssue(found, 'range', 'fight.tick')
    expectIssue(found, 'integer', 'winsToEnd')
  })

  it('rejects invalid references, duplicates, and contradictory combinations', () => {
    const missingKeep = draft()
    delete missingKeep.buildings.keep
    expectIssue(validateConfig(missingKeep), 'required', 'buildings.keep')

    const spawn = draft()
    spawn.buildings.barracks.spawns = 'dragon'
    expectIssue(validateConfig(spawn), 'reference', 'buildings.barracks.spawns')

    const upgrade = draft()
    upgrade.upgrades.farm[0]!.into = 'nope'
    expectIssue(validateConfig(upgrade), 'reference', 'upgrades.farm[0].into')

    const unknownBase = draft() as unknown as { upgrades: Record<string, { into: string; cost: number }[]> }
    unknownBase.upgrades.citadel = [{ into: 'keep', cost: 1 }]
    const unknownIssues = validateConfig(unknownBase)
    expectIssue(unknownIssues, 'reference', 'upgrades.citadel')
    expectIssue(unknownIssues, 'contradiction', 'upgrades.citadel[0].into')

    const repeated = draft()
    repeated.upgrades.farm.push({ into: 'plantation', cost: 22 })
    expectIssue(validateConfig(repeated), 'duplicate', 'upgrades.farm[3].into')

    const shared = draft()
    shared.upgrades.market.push({ into: 'plantation', cost: 26 })
    expectIssue(validateConfig(shared), 'duplicate', 'upgrades.market[3].into')

    const footprint = draft()
    footprint.buildings.plantation.w = 5
    expectIssue(validateConfig(footprint), 'contradiction', 'buildings.plantation')

    const bothRoles = draft()
    bothRoles.buildings.farm.spawns = 'guard'
    bothRoles.buildings.farm.upkeep = 1
    const overlap = validateConfig(bothRoles)
    expectIssue(overlap, 'contradiction', 'buildings.farm')

    const alias = draft()
    alias.fight.breakCost = 9
    expectIssue(validateConfig(alias), 'contradiction', 'fight.breakCost')

    const shopKeep = draft()
    shopKeep.buildings.keep.base = true
    expectIssue(validateConfig(shopKeep), 'contradiction', 'buildings.keep.base')

    const chain = draft()
    chain.buildings.farm.upgradeOf = 'plantation'
    delete chain.buildings.farm.base
    const chained = validateConfig(chain)
    expectIssue(chained, 'contradiction', 'buildings.farm.upgradeOf')
  })

  it('rejects malformed JSON, duplicate keys, and unsupported schema versions', () => {
    const syntax = capture(() => deserializeConfig('{'))
    expect(syntax.issues[0]?.code).toBe('syntax')

    const escaped = capture(() => deserializeConfig('{"a":1,"\\u0061":2}'))
    expect(escaped.issues[0]?.code).toBe('duplicate')
    expect(escaped.issues[0]?.path).toBe('a')

    const badKey = capture(() => deserializeConfig('{"bad-key":1}'))
    expect(badKey.issues[0]?.code).toBe('type')
    expect(badKey.issues[0]?.path).toBe('bad-key')

    const duplicate = canonicalJson(balance).replace('"grid":30', '"grid":30,"grid":31')
    const duplicated = capture(() => deserializeConfig(duplicate))
    expect(duplicated.issues).toHaveLength(1)
    expect(duplicated.issues[0]?.code).toBe('duplicate')
    expect(duplicated.issues[0]?.path).toBe('grid')

    const future = capture(() => deserializeConfig('{"schemaVersion":2,"config":{}}'))
    expect(future.issues.map((entry) => entry.code)).toEqual(['schema'])
    expect(future.issues[0]?.path).toBe('schemaVersion')

    const empty = capture(() => deserializeConfig('{"schemaVersion":1,"config":{}}'))
    expectIssue(empty.issues, 'required', 'grid')
    expect(empty.issues.some((entry) => entry.path.startsWith('config.'))).toBe(false)
  })
})
