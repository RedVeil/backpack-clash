export type TimeStats = {
  runs: number
  totalMs: number
  meanMs: number
  medianMs: number
  minMs: number
  maxMs: number
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('median of an empty sample')
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]!
  return (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function summarizeTimes(samples: readonly number[]): TimeStats {
  if (samples.length === 0) throw new Error('no measured runs')
  let total = 0
  let min = samples[0]!
  let max = samples[0]!
  for (const sample of samples) {
    total += sample
    if (sample < min) min = sample
    if (sample > max) max = sample
  }
  return {
    runs: samples.length,
    totalMs: total,
    meanMs: total / samples.length,
    medianMs: median(samples),
    minMs: min,
    maxMs: max,
  }
}

/** Discard `warmup` calls, then keep `repeats` results. */
export function collectRuns<T>(warmup: number, repeats: number, run: () => T): T[] {
  if (warmup < 0 || repeats < 1) throw new Error('warmup must be >= 0 and repeats must be >= 1')
  for (let i = 0; i < warmup; i++) run()
  const measured: T[] = []
  for (let i = 0; i < repeats; i++) measured.push(run())
  return measured
}
