import { describe, expect, it } from 'vitest'
import { playIrregularFootprintScenario } from './irregularFootprint'

describe('irregular footprint scenario', () => {
  it('places, upgrades, records and restores an L barracks', async () => {
    const report = await playIrregularFootprintScenario()
    expect(report.barracksCells).toBe(4)
    expect(report.contentId).toMatch(/^[0-9a-f]{64}$/)
    expect(report.seed.length).toBeGreaterThan(0)
  })
})
