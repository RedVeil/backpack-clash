import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { formatBenchReport, runBenchmark } from './bench/run'
import { BENCH_SCENARIOS } from './bench/scenarios'

describe.skipIf(import.meta.env.MODE !== 'bench')('simulation benchmark', () => {
  it('measures every scenario with a discarded warm-up', () => {
    const report = runBenchmark()
    const text = formatBenchReport(report)
    writeFileSync(process.env.BENCH_OUT ?? 'bench-report.md', text)
    expect(report.warmup).toBe(1)
    expect(report.repeats).toBe(3)
    expect(report.scenarios.map((scenario) => scenario.id)).toEqual(BENCH_SCENARIOS.map((scenario) => scenario.id))
    for (const scenario of report.scenarios) {
      expect(scenario.replayOff.runs).toBe(3)
      expect(scenario.replayOn.runs).toBe(3)
      expect(scenario.replayOff.meanMs).toBeGreaterThan(0)
      expect(scenario.flow.smash.calls).toBeGreaterThan(0)
      expect(scenario.flow.rush.calls).toBeGreaterThan(0)
      expect(scenario.flow.loot.calls).toBeGreaterThan(0)
      expect(scenario.flow.siege.calls).toBeGreaterThan(0)
    }
  }, 900_000)
})
