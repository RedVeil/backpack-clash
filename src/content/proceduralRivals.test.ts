import { describe, expect, it } from 'vitest'
import { smallStartDevelopmentConfig } from '../config'
import { createProceduralRival, type ProceduralRivalProfile } from './proceduralRivals'
import { firstOutputIssue } from '../sim/facing'
import { constructionBlock } from '../sim/landCheck'
import { formatSeed } from '../sim/rng'
import { prepareRules, shippedRules } from '../sim/rules'

const profileKinds = {
  economy: ['farm', 'market'],
  military: ['barracks', 'workshop'],
  defensive: ['tower', 'wall'],
  mixed: ['barracks', 'farm'],
  ranged: ['archery', 'archery'],
} as const

describe('procedural opponents', () => {
  it.each(Object.entries(profileKinds))('builds the %s recipe deterministically under shared placement rules', (profile, kinds) => {
    const rules = prepareRules(smallStartDevelopmentConfig())
    const seed = formatSeed(123)
    const first = createProceduralRival(profile as ProceduralRivalProfile, seed, rules)
    expect(createProceduralRival(profile as ProceduralRivalProfile, seed, rules)).toEqual(first)
    if (!first.ok) throw new Error(first.message)
    expect(first.city.buildings.map(building => building.kind)).toEqual(['keep', ...kinds])
    expect(first.city.gold).toBe(rules.startGold - kinds.reduce((total, kind) => total + rules.config.buildings[kind].cost, 0))
    expect(firstOutputIssue(first.city, rules)).toBeNull()
    expect(first.city.buildings.every(building => building.locked)).toBe(true)
    const occupied = first.city.buildings.flatMap(building => building.cells.map(cell => `${cell.x},${cell.y}`))
    expect(new Set(occupied).size).toBe(occupied.length)
    for (const building of first.city.buildings) {
      expect(constructionBlock(first.city.territory, building.kind, building.cells, rules)).toBeNull()
    }
  })

  it('reports incompatible rules, invalid seeds, insufficient budget and no legal layout', () => {
    const seed = formatSeed(3)
    expect(createProceduralRival('mixed', seed, shippedRules())).toMatchObject({ ok: false, code: 'legacy-rules' })
    expect(createProceduralRival('mixed', 'empty', prepareRules(smallStartDevelopmentConfig()))).toMatchObject({
      ok: false, code: 'invalid-seed',
    })
    expect(createProceduralRival('mixed', seed, prepareRules(smallStartDevelopmentConfig({ startGold: 1 })))).toMatchObject({
      ok: false, code: 'insufficient-gold',
    })
    // A small start with a compact HQ cannot also fit two 6×6 economy buildings.
    const config = smallStartDevelopmentConfig()
    const buildings = { ...config.buildings }
    for (const kind of ['farm', 'plantation', 'ranch', 'supplyDepot', 'market', 'tradingPost', 'treasury', 'merchantGuild']) {
      buildings[kind] = { ...buildings[kind], shape: 'rect', w: 6, h: 6 }
    }
    expect(createProceduralRival('economy', seed, prepareRules({ ...config, buildings }))).toMatchObject({
      ok: false, code: 'no-legal-layout',
    })
  })
})
