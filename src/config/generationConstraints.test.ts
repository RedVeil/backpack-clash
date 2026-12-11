import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { feasibleStartingSizes } from '../territory/generate'
import {
  SMALL_START_KEEP,
  compactDevelopmentConfig,
  configFingerprint,
  deserializeConfig,
  loadConfig,
  prepareTerritoryRules,
  proceduralDevelopmentConfig,
  serializeConfig,
  smallStartDevelopmentConfig,
  stripUnitAttackFields,
  validateConfig,
} from '.'
import type { GameConfig, ProceduralTerritoryConfig } from '.'

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }

const issuesOf = (config: unknown) => validateConfig(config)

function smallStart(edit: (section: Mutable<ProceduralTerritoryConfig>) => void): GameConfig {
  const config = structuredClone(smallStartDevelopmentConfig()) as GameConfig
  edit(config.territory as Mutable<ProceduralTerritoryConfig>)
  return config
}

function section(config: GameConfig): ProceduralTerritoryConfig {
  if (config.territory?.mode !== 'procedural') throw new Error('expected procedural territory')
  return config.territory
}

describe('existing configurations are untouched by the E02.2b parameters', () => {
  it('keeps the fingerprint of the integration development document', () => {
    expect(configFingerprint(loadConfig(proceduralDevelopmentConfig()))).toBe(
      'd2b82d81756291bbc7c7fb32a7a7ad9c002f0519611fbc1a94f8a5fdaf036635',
    )
  })

  it('still accepts exact tileCount documents and gives them no range', () => {
    const rules = prepareTerritoryRules(proceduralDevelopmentConfig())
    expect(rules.procedural?.starting.tileCount).toBe(320)
    expect(rules.procedural?.starting.tileRange).toBeUndefined()
    expect(rules.procedural?.parcel.buildable).toBeUndefined()
  })
})

describe('small-start development configuration', () => {
  it('validates and carries every E02.2b parameter', () => {
    const config = smallStartDevelopmentConfig()
    expect(issuesOf(config)).toEqual([])
    const { starting, parcel } = section(config)
    expect(starting.tileCount).toBeUndefined()
    expect(starting.tileRange).toEqual({ min: 48, max: 64 })
    expect(starting.shape).toEqual({ minFillRatio: 0.7, maxFillRatio: 1, maxAspectRatio: 1.5, minThickness: 2 })
    expect(starting.buildable.minFraction).toBe(0.65)
    expect(starting.terrain.composition).toEqual({
      min: { grass: 0.45, forest: 0.05 },
      max: { grass: 0.8, forest: 0.25, rock: 0.1, water: 0.1, fertile: 0.2, mineral: 0.1 },
      groups: [{ kinds: ['rock', 'water'], max: 0.15 }],
    })
    expect([parcel.minTiles, parcel.maxTiles]).toEqual([4, 16])
    expect(parcel.buildable?.minFraction).toBe(0.6)
    expect(parcel.terrain.composition).toEqual({
      min: { grass: 0.4 },
      max: { grass: 0.85, forest: 0.3, rock: 0.15, water: 0.15, fertile: 0.4, mineral: 0.25 },
      groups: [{ kinds: ['rock', 'water'], max: 0.2 }],
    })
  })

  it('draws every count of its 48..64 range', () => {
    const rules = prepareTerritoryRules(smallStartDevelopmentConfig())
    const sizes = feasibleStartingSizes(rules.procedural!.starting)
    expect(sizes).toEqual(Array.from({ length: 17 }, (_, i) => 48 + i))
  })

  it('uses the compact catalogue, including its 4x4 headquarters', () => {
    const config = smallStartDevelopmentConfig()
    expect(config.buildings).toEqual(compactDevelopmentConfig().buildings)
    expect(config.buildings.keep).toMatchObject({ shape: 'rect', w: SMALL_START_KEEP.w, h: SMALL_START_KEEP.h })
    expect(config.units).toEqual(stripUnitAttackFields(balance).units)
    expect(config.buildings.keep).not.toEqual(balance.buildings.keep)
  })

  it('cannot keep the shipped 8x8 headquarters: no count in 48..64 holds it', () => {
    const config = smallStart((s) => {
      s.starting.buildable.minRectWidth = 8
      s.starting.buildable.minRectHeight = 8
    })
    const found = issuesOf(config).find((issue) => issue.path === 'territory.starting')
    expect(found?.code).toBe('contradiction')
    expect(found?.message).toContain('8x8')
  })

  it('needs 68 tiles for an 8x8 block under the same composition limits', () => {
    const config = smallStart((s) => {
      s.starting.tileRange = { min: 68, max: 80 }
      s.starting.buildable.minRectWidth = 8
      s.starting.buildable.minRectHeight = 8
    })
    expect(issuesOf(config)).toEqual([])
    const tooLow = smallStart((s) => {
      s.starting.tileRange = { min: 67, max: 80 }
      s.starting.buildable.minRectWidth = 8
      s.starting.buildable.minRectHeight = 8
    })
    expect(issuesOf(tooLow).find((issue) => issue.path === 'territory.starting.tileRange')?.message).toContain('67')
  })

  it('keeps the shipped footprints and gives the small start the compact parcel tiers', () => {
    const footprints = new Set(Object.values(balance.buildings).map((b) => `${b.w}x${b.h}`))
    expect([...footprints].sort()).toEqual(['2x2', '4x4', '4x6', '8x8'])
    const rects = section(smallStartDevelopmentConfig()).parcel.buildable?.rects ?? []
    expect(rects).toEqual([
      { minParcelTiles: 4, width: 1, height: 2 },
      { minParcelTiles: 6, width: 2, height: 2 },
      { minParcelTiles: 10, width: 2, height: 3 },
    ])
  })
})

describe('generation parameters survive serialization', () => {
  it('round-trips the small-start document with an identical body and fingerprint', () => {
    const doc = loadConfig(smallStartDevelopmentConfig())
    const text = serializeConfig(doc)
    const again = deserializeConfig(text)
    expect(again.config).toEqual(doc.config)
    expect(configFingerprint(again)).toBe(configFingerprint(doc))
    expect(serializeConfig(again)).toBe(text)
    const parsed = JSON.parse(text).config.territory
    expect(parsed.starting.tileRange).toEqual({ min: 48, max: 64 })
    expect(parsed.starting.buildable.minFraction).toBe(0.65)
    expect(parsed.parcel.buildable.rects).toHaveLength(3)
    expect(parsed.parcel.terrain.composition.groups).toEqual([{ kinds: ['rock', 'water'], max: 0.2 }])
  })

  it('round-trips attempt bounds and acceptance rules', () => {
    const config = smallStart((s) => {
      s.starting.maxAttempts = 77
      s.starting.acceptance = { minBuildableFraction: 0.5, minFrontierTiles: 4, maxTerrainFraction: { water: 0.1 } }
      s.parcel.maxAttempts = 55
    })
    expect(issuesOf(config)).toEqual([])
    const again = deserializeConfig(serializeConfig(loadConfig(config)))
    const { starting, parcel } = section(again.config)
    expect(starting.maxAttempts).toBe(77)
    expect(starting.acceptance).toEqual({ minBuildableFraction: 0.5, minFrontierTiles: 4, maxTerrainFraction: { water: 0.1 } })
    expect(parcel.maxAttempts).toBe(55)
  })

  it('gives each new parameter its own fingerprint', () => {
    const base = configFingerprint(loadConfig(smallStartDevelopmentConfig()))
    const edits: Array<(s: Mutable<ProceduralTerritoryConfig>) => void> = [
      (s) => void (s.starting.tileRange = { min: 49, max: 64 }),
      (s) => void (s.starting.buildable.minFraction = 0.6),
      (s) => void (s.starting.terrain.composition!.groups![0]!.max = 0.14),
      (s) => void (s.parcel.buildable!.minFraction = 0.55),
      (s) => void (s.parcel.buildable!.rects![0]!.minParcelTiles = 7),
      (s) => void (s.parcel.maxAttempts = 9),
    ]
    const prints = edits.map((edit) => configFingerprint(loadConfig(smallStart(edit))))
    expect(new Set([base, ...prints]).size).toBe(edits.length + 1)
  })
})

describe('prepared rules keep the constraints', () => {
  it('passes the starting range, fraction and composition to the generator unchanged', () => {
    const config = smallStartDevelopmentConfig()
    const rules = prepareTerritoryRules(config)
    const starting = rules.procedural!.starting
    const source = section(config).starting
    expect(starting.tileRange).toEqual(source.tileRange)
    expect(starting.tileCount).toBeUndefined()
    expect(starting.buildable.minFraction).toBe(0.65)
    expect(starting.terrain.composition).toEqual(source.terrain.composition)
    expect(starting.shape).toEqual(source.shape)
  })

  it('derives buildable terrain for starting land and parcels from the table, never the document', () => {
    const config = smallStartDevelopmentConfig()
    const rules = prepareTerritoryRules(config)
    expect(rules.buildableTerrains).toEqual(['grass', 'fertile', 'mineral'])
    expect(rules.procedural?.starting.buildable.terrains).toEqual(rules.buildableTerrains)
    expect(rules.procedural?.parcel.buildable?.terrains).toEqual(rules.buildableTerrains)
    const text = serializeConfig(loadConfig(config))
    expect(text).not.toContain('"terrains"')
    expect(JSON.stringify(section(config).parcel.buildable)).not.toContain('terrains')
  })

  it('keeps the parcel rectangle tiers and attempt bounds, frozen and copied', () => {
    const config = smallStart((s) => void (s.parcel.maxAttempts = 40))
    const rules = prepareTerritoryRules(config)
    const parcel = rules.procedural!.parcel
    expect(parcel.buildable?.minFraction).toBe(0.6)
    expect(parcel.buildable?.rects).toEqual([
      { minParcelTiles: 4, width: 1, height: 2 },
      { minParcelTiles: 6, width: 2, height: 2 },
      { minParcelTiles: 10, width: 2, height: 3 },
    ])
    expect(parcel.maxAttempts).toBe(40)
    expect(Object.isFrozen(parcel.buildable)).toBe(true)
    expect(Object.isFrozen(parcel.buildable?.rects)).toBe(true)
    expect(Object.isFrozen(rules.procedural?.starting.terrain.composition?.groups)).toBe(true)
    ;(config.territory as Mutable<ProceduralTerritoryConfig>).parcel.buildable!.rects![0]!.width = 9
    expect(parcel.buildable?.rects?.[0]?.width).toBe(1)
  })

  it('leaves the document untouched', () => {
    const config = smallStartDevelopmentConfig()
    const before = structuredClone(config)
    prepareTerritoryRules(config)
    expect(config).toEqual(before)
  })
})

describe('validation of the new parameters', () => {
  const pathsOf = (config: GameConfig) => issuesOf(config).map((issue) => issue.path)

  it('rejects tileCount together with tileRange and a missing size', () => {
    const both = smallStart((s) => void (s.starting.tileCount = 50))
    expect(issuesOf(both).find((issue) => issue.path === 'territory.starting')?.message).toContain('not both')
    const none = smallStart((s) => void delete s.starting.tileRange)
    expect(pathsOf(none)).toContain('territory.starting')
  })

  it('rejects a malformed or inverted tileRange', () => {
    for (const range of [{ min: 64, max: 48 }, { min: 0, max: 10 }, { min: 48.5, max: 60 }, { min: 48, max: 100000 }]) {
      const config = smallStart((s) => void (s.starting.tileRange = range))
      expect(pathsOf(config), JSON.stringify(range)).toContain('territory.starting')
    }
  })

  it('rejects a range above the limits and one that can never draw part of itself', () => {
    const above = smallStart((s) => void (s.starting.tileRange = { min: 700, max: 710 }))
    expect(issuesOf(above).find((issue) => issue.path === 'territory.starting')?.code).toBe('contradiction')
    const partial = smallStart((s) => {
      s.starting.buildable.minRectWidth = 7
      s.starting.buildable.minRectHeight = 7
    })
    const found = issuesOf(partial).find((issue) => issue.path === 'territory.starting.tileRange')
    expect(found?.code).toBe('contradiction')
    expect(found?.message).toContain('48')
  })

  it('rejects an invalid minimum buildable fraction, composition and group', () => {
    const fraction = smallStart((s) => void (s.starting.buildable.minFraction = 1.5))
    expect(pathsOf(fraction)).toContain('territory.starting')
    const minAboveMax = smallStart((s) => void (s.starting.terrain.composition!.min = { grass: 0.9 }))
    expect(pathsOf(minAboveMax)).toContain('territory.starting')
    const group = smallStart((s) => void (s.parcel.terrain.composition!.groups = [{ kinds: ['rock', 'rock'], max: 0.2 }]))
    expect(pathsOf(group)).toContain('territory.parcel')
    const empty = smallStart((s) => void (s.parcel.terrain.composition!.groups = [{ kinds: [], max: 0.2 }]))
    expect(pathsOf(empty)).toContain('territory.parcel')
  })

  it('rejects impossible parcel construction requirements', () => {
    const bigRect = smallStart((s) => void (s.parcel.buildable!.rects = [{ minParcelTiles: 4, width: 8, height: 8 }]))
    expect(pathsOf(bigRect)).toContain('territory.parcel')
    const fraction = smallStart((s) => void (s.parcel.buildable!.minFraction = -0.1))
    expect(pathsOf(fraction)).toContain('territory.parcel')
    const badRect = smallStart((s) => void (s.parcel.buildable!.rects = [{ minParcelTiles: 0, width: 2, height: 2 }]))
    expect(pathsOf(badRect)).toContain('territory.parcel')
    const malformed = smallStart((s) => void ((s.parcel as { buildable: unknown }).buildable = 'rect'))
    expect(pathsOf(malformed)).toContain('territory.parcel.buildable')
  })

  it('rejects attempt bounds outside 1..10000', () => {
    for (const attempts of [0, 10001, 1.5]) {
      expect(pathsOf(smallStart((s) => void (s.starting.maxAttempts = attempts)))).toContain('territory.starting')
      expect(pathsOf(smallStart((s) => void (s.parcel.maxAttempts = attempts)))).toContain('territory.parcel')
    }
  })

  it('refuses to state buildable terrain for parcels, as for the starting land', () => {
    const parcel = smallStart((s) => void ((s.parcel.buildable as Record<string, unknown>).terrains = ['rock']))
    expect(pathsOf(parcel)).toContain('territory.parcel.buildable.terrains')
    const starting = smallStart((s) => void ((s.starting.buildable as Record<string, unknown>).terrains = ['rock']))
    expect(pathsOf(starting)).toContain('territory.starting.buildable.terrains')
  })

  it('refuses misspelled nested keys instead of silently dropping a constraint', () => {
    const cases: Array<[string, (s: Mutable<ProceduralTerritoryConfig>) => void]> = [
      ['territory.starting.tileRange.low', (s) => void ((s.starting.tileRange as Record<string, number>).low = 1)],
      ['territory.starting.terrain.compostion', (s) => void ((s.starting.terrain as Record<string, unknown>).compostion = {})],
      ['territory.starting.terrain.composition.mx', (s) => void ((s.starting.terrain.composition as Record<string, unknown>).mx = {})],
      ['territory.starting.terrain.composition.groups.0.maxx', (s) => void ((s.starting.terrain.composition!.groups![0] as Record<string, unknown>).maxx = 1)],
      ['territory.starting.shape.minThicknes', (s) => void ((s.starting.shape as Record<string, unknown>).minThicknes = 1)],
      ['territory.parcel.buildable.minFractions', (s) => void ((s.parcel.buildable as Record<string, unknown>).minFractions = 1)],
      ['territory.parcel.buildable.rects.0.depth', (s) => void ((s.parcel.buildable!.rects![0] as Record<string, unknown>).depth = 2)],
      ['territory.parcel.shape.steppedFill', (s) => void ((s.parcel.shape as Record<string, unknown>).steppedFill = 1)],
    ]
    for (const [path, edit] of cases) {
      const found = issuesOf(smallStart(edit)).find((issue) => issue.path === path)
      expect(found?.code, path).toBe('unknown-field')
    }
  })

  it('rejects a reserved block that cannot hold the configured headquarters', () => {
    const config = smallStart((s) => {
      s.starting.buildable.minRectWidth = 3
      s.starting.buildable.minRectHeight = 3
    })
    expect(issuesOf(config).find((issue) => issue.path === 'territory.starting.buildable')?.code).toBe('contradiction')
  })

  it('does not accept the new keys on a schema 1 document or the legacy mode', () => {
    const legacy: GameConfig = { ...structuredClone(balance), territory: { mode: 'legacy', starting: { tileRange: { min: 1, max: 2 } } } } as unknown as GameConfig
    expect(issuesOf(legacy).some((issue) => issue.code === 'unknown-field')).toBe(true)
  })
})
