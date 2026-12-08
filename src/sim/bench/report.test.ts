import { describe, expect, it } from 'vitest'
import { formatBenchReport, type BenchReport } from './run'

const report: BenchReport = {
  environment: {
    capturedAt: 'Monday, 7 December 2026 at 19:00:00 GMT+5:30 (Asia/Calcutta); 2026-12-07T13:30:00.000Z UTC',
    node: 'v22.0.0',
    v8: '12.0.0',
    platform: 'linux',
    arch: 'x64',
    cpuModel: 'test-cpu',
    logicalCpus: 4,
    totalMemoryBytes: 1024 * 1024 * 1024,
  },
  warmup: 1,
  repeats: 3,
  scenarios: [
    {
      id: 'quiet-keeps',
      label: 'Keeps only',
      category: 'no-military',
      knownDefect: null,
      ticks: 0,
      replayOff: { runs: 3, totalMs: 3, meanMs: 1, medianMs: 1, minMs: 1, maxMs: 1 },
      replayOn: { runs: 3, totalMs: 6, meanMs: 2, medianMs: 2, minMs: 2, maxMs: 2 },
      instrumentedMeanMs: 1.5,
      flow: {
        smash: { calls: 2, meanMs: 0.4, sideCalls: [1, 1], hits: 0, sideHits: [0, 0], hitRate: 0 },
        rush: { calls: 2, meanMs: 0.3, sideCalls: [1, 1], hits: 0, sideHits: [0, 0], hitRate: 0 },
        loot: { calls: 0, meanMs: 0, sideCalls: [0, 0], hits: 0, sideHits: [0, 0], hitRate: 0 },
        siege: { calls: 2, meanMs: 0.1, sideCalls: [1, 1], hits: 0, sideHits: [0, 0], hitRate: 0 },
      },
      flowMeanMs: 0.8,
      flowShareOfInstrumented: 0.8 / 1.5,
      targetingMeanMs: 0,
      targetingCalls: 0,
      attackSlotsMeanMs: 0,
      attackSlotsCalls: 0,
      cacheCheckMeanMs: 0.05,
      invalidations: { cold: 6, topology: 0, 'contact-mask': 0, 'loot-targets': 2 },
      lootFallbackSyncs: 2,
      emptyMaskRestores: 0,
    },
  ],
}

describe('benchmark report', () => {
  it('names the warm-up, both replay modes, and each flow type', () => {
    const text = formatBenchReport(report)
    expect(text).toContain('1 warm-up run discarded')
    expect(text).toContain('3 measured runs')
    expect(text).toContain('Asia/Calcutta')
    expect(text).toContain('test-cpu')
    expect(text).toContain('| quiet-keeps | 0 | 1.00 | 1.00 | 2.00 | 2.00 |')
    expect(text).toContain('| smash calls | smash hits | smash hit rate | smash ms |')
    expect(text).toContain('| quiet-keeps | 2 (1/1) | 0 | 0.0% | 0.40 | 2 (1/1) | 0 | 0.0% | 0.30 | 0 (0/0) | 0 | 0.0% | 0.00 | 2 (1/1) | 0 | 0.0% | 0.10 |')
    expect(text).toContain('| cache check ms | cold | topology | contact-mask | loot-targets | loot fallbacks | empty-mask restores |')
    expect(text).toContain('| quiet-keeps | 0.05 | 6 | 0 | 0 | 2 | 2 | 0 |')
  })
})
