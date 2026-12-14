import { describe, expect, it } from 'vitest'
import { resolveRegisteredSceneKeys } from './sceneEntryKeys'

function keysFor(query: string, dev = true) {
  return resolveRegisteredSceneKeys(new URLSearchParams(query), dev)
}

function assertUniqueKeys(query: string, dev = true) {
  const keys = keysFor(query, dev)
  expect(keys).toEqual([...new Set(keys)])
}

describe('resolveRegisteredSceneKeys', () => {
  it('registers legacy build without duplicate keys', () => {
    expect(keysFor('')).toEqual(['build', 'fight', 'procedural-play'])
    assertUniqueKeys('')
  })

  it('registers procedural-play startup without duplicate procedural-play key', () => {
    expect(keysFor('procedural-play=1')).toEqual(['procedural-play', 'fight'])
    assertUniqueKeys('procedural-play=1')
  })

  it('keeps FightScene registered so combat can return to procedural-play', () => {
    expect(keysFor('procedural-play=1')).toContain('fight')
    expect(keysFor('procedural-play=1')).toContain('procedural-play')
  })

  it('registers navigation mask development view', () => {
    expect(keysFor('navigation-masks=1')).toEqual(['navigation-masks-dev', 'fight', 'procedural-play'])
    assertUniqueKeys('navigation-masks=1')
  })

  it('registers procedural combat fixture entry', () => {
    expect(keysFor('procedural-combat=1')).toEqual(['combat-demo', 'fight', 'procedural-play'])
    assertUniqueKeys('procedural-combat=1')
  })

  it('registers procedural territory fixtures', () => {
    for (const query of ['procedural-territory=1', 'procedural-territory=small', 'procedural-territory=expanded']) {
      expect(keysFor(query)).toEqual(['territory-dev', 'fight', 'procedural-play'])
      assertUniqueKeys(query)
    }
  })

  it('registers snapshot explorer battle replay entry', () => {
    expect(keysFor('battle-replay=seed:1:1')).toEqual(['combat-demo', 'fight', 'procedural-play'])
    assertUniqueKeys('battle-replay=seed:1:1')
  })

  it('ignores procedural-play in production builds', () => {
    expect(keysFor('procedural-play=1', false)).toEqual(['build', 'fight', 'procedural-play'])
    assertUniqueKeys('procedural-play=1', false)
  })
})