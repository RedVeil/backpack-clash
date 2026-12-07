import { describe, expect, it } from 'vitest'
import { collectRuns, median, summarizeTimes } from './stats'

describe('benchmark stats', () => {
  it('uses the middle value of an odd sample', () => {
    expect(median([3, 1, 2])).toBe(2)
  })

  it('averages the two middle values of an even sample', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })

  it('summarizes total, mean, median and range', () => {
    expect(summarizeTimes([2, 4, 6])).toEqual({
      runs: 3,
      totalMs: 12,
      meanMs: 4,
      medianMs: 4,
      minMs: 2,
      maxMs: 6,
    })
  })

  it('discards warm-up runs', () => {
    const seen: number[] = []
    const measured = collectRuns(2, 3, () => {
      seen.push(seen.length)
      return seen.length
    })
    expect(seen).toEqual([0, 1, 2, 3, 4])
    expect(measured).toEqual([3, 4, 5])
  })
})
