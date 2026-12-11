import { describe, expect, it } from 'vitest'
import { footprintIssues, resolveFootprint, rotateFootprint } from '../geometry/footprint'
import { compactFootprint } from './compactCatalogue'
import {
  configFingerprint,
  fullMapDevelopmentConfig,
  fullMapV1DevelopmentConfig,
  fullMapV2CombatDevelopmentConfig,
  loadConfig,
  revisedGridFootprint,
  validateConfig,
} from './index'
import { FULL_MAP_VERSION_V2 } from '../territory/fullMap'
import { FULL_MAP_COMBAT_RULES_V2, FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES } from './battlefieldRules'

const V2_COMBAT_FINGERPRINT = '0430fc0511b92de94cd08e8380f28d205c3be2d43c75973a5aa74a9ae130c42d'

const KINDS = [
  'keep', 'wall', 'farm', 'smithy', 'archery', 'stables', 'barracks', 'workshop', 'tower', 'academy',
] as const

function cellCount(assignment: ReturnType<typeof revisedGridFootprint>): number {
  return assignment.shape === 'rect' ? assignment.w * assignment.h : assignment.cells.length
}

describe('E02.9 revised grid catalogue', () => {
  it('validates the active full-map development document', () => {
    expect(validateConfig(fullMapDevelopmentConfig())).toEqual([])
    const doc = loadConfig(fullMapDevelopmentConfig())
    const territory = doc.config.territory
    expect(territory?.mode).toBe('procedural')
    if (territory?.mode !== 'procedural') throw new Error('Expected procedural territory')
    expect(territory.fullMap?.version).toBe(FULL_MAP_VERSION_V2)
    expect(territory.battlefield?.combatRules).toBe(FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES)
    expect(doc.config.units.archer?.attackRange).toBe(6)
    expect(doc.config.buildings.keep).toMatchObject({ shape: 'rect', w: 6, h: 6 })
  })

  it('keeps historical E02.9 combat-only full-map settings available', () => {
    const doc = loadConfig(fullMapV2CombatDevelopmentConfig())
    const territory = doc.config.territory
    expect(territory?.mode).toBe('procedural')
    if (territory?.mode !== 'procedural') throw new Error('Expected procedural territory')
    expect(territory.fullMap?.version).toBe(FULL_MAP_VERSION_V2)
    expect(territory.battlefield?.combatRules).toBe(FULL_MAP_COMBAT_RULES_V2)
    expect(configFingerprint(doc)).toBe(V2_COMBAT_FINGERPRINT)
    expect(doc.config.units.archer?.attackRange).toBeUndefined()
  })

  it('keeps historical E02.8 full-map settings available', () => {
    expect(validateConfig(fullMapV1DevelopmentConfig())).toEqual([])
    const v1 = fullMapV1DevelopmentConfig().territory
    expect(v1?.mode).toBe('procedural')
    if (v1?.mode !== 'procedural') throw new Error('Expected procedural territory')
    expect(v1.fullMap?.version).toBe('full-map:v1')
  })

  it.each(KINDS)('scales %s from compact to revised without losing identity', (kind) => {
    const compact = compactFootprint(kind)
    const revised = revisedGridFootprint(kind)
    expect(cellCount(revised)).toBeGreaterThanOrEqual(cellCount(compact))
    if (kind === 'wall') {
      expect(revised).toEqual(compact)
    }
  })

  it('targets ~2.25× area on irregular families', () => {
    for (const kind of ['barracks', 'workshop', 'tower', 'academy'] as const) {
      expect(footprintIssues(resolveFootprint(revisedGridFootprint(kind)).cells)).toEqual([])
    }
    expect(cellCount(revisedGridFootprint('barracks'))).toBe(9)
    expect(cellCount(revisedGridFootprint('workshop'))).toBe(9)
    expect(cellCount(revisedGridFootprint('tower'))).toBe(11)
    expect(cellCount(revisedGridFootprint('academy'))).toBe(9)
  })

  it('charges 5 gold to clear forest on v2 only', () => {
    const v2 = fullMapDevelopmentConfig().territory
    const v1 = fullMapV1DevelopmentConfig().territory
    if (v2?.mode !== 'procedural' || v1?.mode !== 'procedural') throw new Error('Expected procedural configs')
    const v2Clear = v2.terrain.forest.clearing
    const v1Clear = v1.terrain.forest.clearing
    expect(v2Clear.clearable && v2Clear.cost).toBe(5)
    expect(v1Clear.clearable && v1Clear.cost).toBe(10)
  })

  it('rotates barracks and workshop outputs with their footprints', () => {
    for (const kind of ['barracks', 'workshop'] as const) {
      const spec = revisedGridFootprint(kind)
      if (spec.shape !== 'cells' || !spec.output) throw new Error('Expected irregular military footprint')
      for (let rot = 0; rot < 4; rot++) {
        const turned = rotateFootprint(resolveFootprint(spec), rot)
        expect(turned.output).toBeDefined()
        const behind = {
          x: turned.output!.x - [1, 0, -1, 0][turned.output!.facing],
          y: turned.output!.y - [0, 1, 0, -1][turned.output!.facing],
        }
        expect(turned.cells.some((cell) => cell.x === behind.x && cell.y === behind.y)).toBe(true)
        expect(turned.cells.every((cell) => cell.x !== turned.output!.x || cell.y !== turned.output!.y)).toBe(true)
      }
    }
  })
})