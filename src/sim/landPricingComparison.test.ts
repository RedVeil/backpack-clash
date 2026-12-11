import { describe, expect, it } from 'vitest'

/** Cumulative gold to buy `count` tiles starting at acquired = 0. */
function cumulativeLandCost(
  count: number,
  base: number,
  interval: number,
  increase: number,
): number {
  let total = 0
  for (let acquired = 0; acquired < count; acquired++) {
    total += base + Math.floor(acquired / interval) * increase
  }
  return total
}

const PHYSICAL_AREA_RATIO = 2.25
const V1 = { base: 4, interval: 5, increase: 2 }
const V2 = { base: 2, interval: 12, increase: 1 }

describe('land pricing at equivalent physical expansion', () => {
  it('compares cumulative acquisition cost for v1 versus v2 provisional pricing', () => {
    const originalCellCounts = [5, 10, 20, 40, 80] as const
    const rows = originalCellCounts.map((originalCells) => {
      const revisedCells = Math.round(originalCells * PHYSICAL_AREA_RATIO)
      const v1Cost = cumulativeLandCost(originalCells, V1.base, V1.interval, V1.increase)
      const v2Cost = cumulativeLandCost(revisedCells, V2.base, V2.interval, V2.increase)
      return { originalCells, revisedCells, v1Cost, v2Cost, ratio: v2Cost / v1Cost }
    })
    console.info('Land cost comparison (provisional v1 vs v2 at ~2.25× tile count)', rows)
    expect(rows).toEqual([
      { originalCells: 5, revisedCells: 11, v1Cost: 20, v2Cost: 22, ratio: 1.1 },
      { originalCells: 10, revisedCells: 23, v1Cost: 50, v2Cost: 57, ratio: 57 / 50 },
      { originalCells: 20, revisedCells: 45, v1Cost: 140, v2Cost: 153, ratio: 153 / 140 },
      { originalCells: 40, revisedCells: 90, v1Cost: 440, v2Cost: 474, ratio: 474 / 440 },
      { originalCells: 80, revisedCells: 180, v1Cost: 1520, v2Cost: 1620, ratio: 1620 / 1520 },
    ])
    expect(rows.every((row) => row.ratio > 1 && row.ratio < 1.15)).toBe(true)
  })
})