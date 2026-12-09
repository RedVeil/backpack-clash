import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { fingerprintBalance } from '../snapshot/fingerprint'
import {
  ConfigValidationError,
  bodySchemaVersion,
  configFingerprint,
  deserializeConfig,
  loadConfig,
  loadCurrentConfig,
  prepareTerritoryRules,
  proceduralDevelopmentConfig,
  serializeConfig,
  upgradeToSchema2,
  validateConfig,
} from '.'
import type { GameConfig, ProceduralTerritoryConfig } from '.'

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }

function issuesOf(config: unknown): readonly { code: string; path: string; message: string }[] {
  return validateConfig(config)
}

function procedural(edit: (section: Mutable<ProceduralTerritoryConfig>) => void): GameConfig {
  const config = proceduralDevelopmentConfig()
  edit(config.territory as Mutable<ProceduralTerritoryConfig>)
  return config
}

describe('configuration schema 2 and migration', () => {
  it('keeps the shipped schema 1 document and its fingerprint', () => {
    const doc = loadCurrentConfig()
    expect(doc.schemaVersion).toBe(1)
    expect(doc.config).toEqual(balance)
    expect('territory' in doc.config).toBe(false)
    expect(configFingerprint(doc)).toBe(fingerprintBalance(balance))
  })

  it('reads a schema 1 envelope and re-serialises it unchanged', () => {
    const doc = loadCurrentConfig()
    const text = serializeConfig(doc)
    expect(JSON.parse(text).schemaVersion).toBe(1)
    const again = deserializeConfig(text)
    expect(configFingerprint(again)).toBe(configFingerprint(doc))
  })

  it('accepts the development document as schema 2 with its own fingerprint', () => {
    const doc = loadConfig(proceduralDevelopmentConfig())
    expect(doc.schemaVersion).toBe(2)
    expect(configFingerprint(doc)).not.toBe(fingerprintBalance(balance))
    const again = deserializeConfig(serializeConfig(doc))
    expect(again.schemaVersion).toBe(2)
    expect(configFingerprint(again)).toBe(configFingerprint(doc))
  })

  it('rejects an envelope whose schemaVersion disagrees with its body', () => {
    const body = proceduralDevelopmentConfig()
    expect(() => loadConfig(JSON.parse(JSON.stringify({ schemaVersion: 1, config: body })))).toThrow(ConfigValidationError)
    expect(() => deserializeConfig(JSON.stringify({ schemaVersion: 2, config: balance }))).toThrow(ConfigValidationError)
    expect(() => deserializeConfig(JSON.stringify({ schemaVersion: 3, config: balance }))).toThrow(ConfigValidationError)
  })

  it('identifies a body by its territory section', () => {
    expect(bodySchemaVersion(balance)).toBe(1)
    expect(bodySchemaVersion(proceduralDevelopmentConfig())).toBe(2)
    expect(bodySchemaVersion(null)).toBe(1)
  })

  it('upgrades explicitly to a new fingerprint without touching the old document', () => {
    const doc = loadCurrentConfig()
    const before = configFingerprint(doc)
    const upgraded = upgradeToSchema2(doc)
    expect(upgraded.schemaVersion).toBe(2)
    expect(upgraded.config.territory).toEqual({ mode: 'legacy' })
    expect(configFingerprint(upgraded)).not.toBe(before)
    expect(configFingerprint(doc)).toBe(before)
    expect(doc.schemaVersion).toBe(1)
    expect(upgradeToSchema2(upgraded)).toBe(upgraded)
  })

  it('rejects a territory section on a non-procedural, non-legacy mode', () => {
    const config = { ...structuredClone(balance), territory: { mode: 'open' } }
    expect(issuesOf(config).some((issue) => issue.path === 'territory.mode')).toBe(true)
  })

  it('rejects unknown territory fields and a missing mode', () => {
    expect(issuesOf({ ...structuredClone(balance), territory: {} })[0]?.path).toBe('territory.mode')
    expect(issuesOf({ ...structuredClone(balance), territory: { mode: 'legacy', extra: 1 } })[0]?.code).toBe('unknown-field')
    const bad = procedural(() => undefined)
    ;(bad.territory as unknown as Record<string, unknown>).bonus = 1
    expect(issuesOf(bad).some((issue) => issue.code === 'unknown-field' && issue.path === 'territory.bonus')).toBe(true)
  })
})

describe('territory section validation', () => {
  it('accepts the development document', () => {
    expect(issuesOf(proceduralDevelopmentConfig())).toEqual([])
  })

  it('rejects approved structural terrain rules being changed', () => {
    const config = procedural((section) => {
      section.terrain.rock = { ...section.terrain.rock, construction: 'allowed' }
    })
    expect(issuesOf(config).some((issue) => issue.path === 'territory.terrain')).toBe(true)
  })

  it('rejects a reserved buildable block that cannot hold the headquarters', () => {
    const config = procedural((section) => {
      section.starting.buildable = { minTiles: 40, minRectWidth: 4, minRectHeight: 4 }
    })
    const found = issuesOf(config).find((issue) => issue.path === 'territory.starting.buildable')
    expect(found?.code).toBe('contradiction')
  })

  it('accepts a turned headquarters block', () => {
    const keep = balance.buildings.keep
    const config = procedural((section) => {
      section.starting.buildable = { minTiles: 80, minRectWidth: keep.h, minRectHeight: keep.w }
    })
    expect(issuesOf(config).filter((issue) => issue.path === 'territory.starting.buildable')).toEqual([])
  })

  it('rejects impossible starting generation parameters', () => {
    const config = procedural((section) => {
      section.starting.tileCount = 100000
    })
    expect(issuesOf(config).some((issue) => issue.path === 'territory.starting')).toBe(true)
  })

  it('rejects impossible parcel generation parameters', () => {
    const config = procedural((section) => {
      section.parcel.minTiles = 40
      section.parcel.maxTiles = 10
    })
    expect(issuesOf(config).some((issue) => issue.path === 'territory.parcel')).toBe(true)
  })

  it('rejects invalid pricing and unknown pricing terrain', () => {
    const negative = procedural((section) => {
      section.pricing.baseTilePrice = -1
    })
    expect(issuesOf(negative).some((issue) => issue.path === 'territory.pricing')).toBe(true)
    const unknown = procedural((section) => {
      ;(section.pricing.terrainModifiers as Record<string, number>).lava = 3
    })
    expect(issuesOf(unknown).some((issue) => issue.path === 'territory.pricing.terrainModifiers.lava')).toBe(true)
  })

  it('rejects invalid market settings and refresh policy', () => {
    const count = procedural((section) => {
      section.market.offerCount = -1
    })
    expect(issuesOf(count).some((issue) => issue.path === 'territory.market')).toBe(true)
    const refresh = procedural((section) => {
      ;(section.market as unknown as { refresh: string }).refresh = 'daily'
    })
    expect(issuesOf(refresh).some((issue) => issue.path === 'territory.market.refresh')).toBe(true)
    const reroll = procedural((section) => {
      section.market.reroll = { cost: -3 }
    })
    expect(issuesOf(reroll).some((issue) => issue.path === 'territory.market')).toBe(true)
  })

  it('rejects stating buildable terrain or parcel ids in the document', () => {
    const buildable = procedural((section) => {
      ;(section.starting.buildable as unknown as Record<string, unknown>).terrains = ['rock']
    })
    expect(issuesOf(buildable).some((issue) => issue.path === 'territory.starting.buildable.terrains')).toBe(true)
    const id = procedural((section) => {
      ;(section.parcel as unknown as Record<string, unknown>).id = 'x'
    })
    expect(issuesOf(id).some((issue) => issue.path === 'territory.parcel.id')).toBe(true)
  })

  it('checks per-building terrain rules against the catalogue', () => {
    const unknown = procedural((section) => {
      section.constructionRules = { castle: { allowedTerrain: ['grass'] } }
    })
    expect(issuesOf(unknown).some((issue) => issue.code === 'reference')).toBe(true)
    const keep = procedural((section) => {
      section.constructionRules = { keep: { allowedTerrain: ['grass'] } }
    })
    expect(issuesOf(keep).some((issue) => issue.code === 'contradiction')).toBe(true)
    const empty = procedural((section) => {
      section.constructionRules = { wall: { allowedTerrain: [] } }
    })
    expect(issuesOf(empty).some((issue) => issue.path === 'territory.constructionRules.wall.allowedTerrain')).toBe(true)
    const ok = procedural((section) => {
      section.constructionRules = { wall: { allowedTerrain: ['grass', 'forest'] } }
    })
    expect(issuesOf(ok)).toEqual([])
  })

  it('refuses a non-object section', () => {
    expect(issuesOf({ ...structuredClone(balance), territory: 3 })[0]?.code).toBe('type')
  })
})

describe('prepared territory rules', () => {
  it('derives legacy rules from the stored grid, not from a constant 30', () => {
    const small: GameConfig = { ...structuredClone(balance), grid: 20 }
    const rules = prepareTerritoryRules(small)
    expect(rules.mode).toBe('legacy')
    expect(rules.limits).toEqual({ maxWidth: 20, maxHeight: 20 })
    expect(rules.procedural).toBeNull()
  })

  it('derives procedural rules with buildable terrain taken from the table', () => {
    const rules = prepareTerritoryRules(proceduralDevelopmentConfig())
    expect(rules.mode).toBe('procedural')
    expect(rules.buildableTerrains).toEqual(['grass', 'fertile', 'mineral'])
    expect(rules.procedural?.starting.buildable.terrains).toEqual(rules.buildableTerrains)
    expect(rules.procedural?.starting.limits).toEqual(rules.limits)
    expect(rules.procedural?.refresh).toBe('each-build-phase')
  })

  it('freezes the prepared rules and copies them from the document', () => {
    const config = proceduralDevelopmentConfig()
    const rules = prepareTerritoryRules(config)
    expect(Object.isFrozen(rules)).toBe(true)
    expect(Object.isFrozen(rules.terrain.forest)).toBe(true)
    expect(Object.isFrozen(rules.procedural?.pricing)).toBe(true)
    ;(config.territory as Mutable<ProceduralTerritoryConfig>).pricing.baseTilePrice = 999
    expect(rules.procedural?.pricing.baseTilePrice).toBe(2)
  })

  it('gives each configuration its own rules', () => {
    const a = prepareTerritoryRules(proceduralDevelopmentConfig({ offerCount: 2 }))
    const b = prepareTerritoryRules(proceduralDevelopmentConfig({ offerCount: 5, rerollCost: 7 }))
    expect(a.procedural?.market.offerCount).toBe(2)
    expect(b.procedural?.market.offerCount).toBe(5)
    expect(a.procedural?.market.reroll).toBeUndefined()
    expect(b.procedural?.market.reroll).toEqual({ cost: 7 })
  })
})
