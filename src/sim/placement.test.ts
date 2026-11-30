import { describe, expect, it } from 'vitest'
import { createRun } from './run'
import { placeBuilding } from './placement'

describe('placement', () => {
  it('buys a catalogue building for gold', () => {
    const run = createRun()
    const before = run.city.gold
    const next = placeBuilding(run.city, 'wall', 0, 0)
    expect(next.ok).toBe(true)
    if (!next.ok) return
    expect(next.city.gold).toBe(before - 4)
    expect(next.city.buildings.some((b) => b.kind === 'wall')).toBe(true)
  })

  it('rejects overlapping footprints', () => {
    const run = createRun()
    const first = placeBuilding(run.city, 'farm', 0, 0)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const second = placeBuilding(first.city, 'farm', 0, 0)
    expect(second.ok).toBe(false)
  })
})
