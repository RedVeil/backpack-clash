import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { analyzeGeneration, formatGenerationReport } from './analysis'
import type { GenerationReport } from './analysis'
import { PROVISIONAL_PARCEL, PROVISIONAL_STARTING } from './provisional'

/** Everything except wall-clock runtime, which differs between runs. */
function withoutRuntime(report: GenerationReport) {
  return JSON.parse(
    JSON.stringify(report, (key, value) => (key === 'runtimeMs' ? undefined : value)),
  )
}

describe('generation analysis (provisional configurations)', () => {
  it('reports distributions, repeats exactly apart from runtime, and writes a file on request', () => {
    const seeds = Number(process.env.GENERATION_SEEDS ?? 300)
    const report = analyzeGeneration(PROVISIONAL_STARTING, PROVISIONAL_PARCEL, seeds)
    expect(withoutRuntime(analyzeGeneration(PROVISIONAL_STARTING, PROVISIONAL_PARCEL, seeds))).toEqual(withoutRuntime(report))

    for (const s of report.starting) {
      const config = PROVISIONAL_STARTING[s.name]
      expect(s.tileCount.min).toBe(config.tileCount)
      expect(s.tileCount.max).toBe(config.tileCount)
      expect(s.buildableTiles.min).toBeGreaterThanOrEqual(config.buildable.minTiles)
      expect(s.compactness.min).toBeGreaterThanOrEqual(config.shape.minFillRatio - 1e-9)
      expect(s.runtimeMs.max).toBeGreaterThan(0)
    }
    expect(report.parcels.tiles.min).toBeGreaterThanOrEqual(PROVISIONAL_PARCEL.minTiles)
    expect(report.parcels.tiles.max).toBeLessThanOrEqual(PROVISIONAL_PARCEL.maxTiles)
    expect(Object.values(report.parcels.kindShare).reduce((a, b) => a + b, 0)).toBeCloseTo(1)

    const text = formatGenerationReport(report)
    expect(text).toContain('Provisional test configurations only')
    if (process.env.GENERATION_REPORT_OUT) writeFileSync(process.env.GENERATION_REPORT_OUT, text)
  }, 120_000)
})
