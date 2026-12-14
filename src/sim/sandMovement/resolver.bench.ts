import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createRng, formatSeed } from '../rng'
import { collectRuns, median } from '../bench/stats'
import { openField, unitAt } from './testHelpers'
import { resolveSandMovements } from './resolver'
import type { SandMovementIntention } from './types'

type BenchKind =
  | 'open'
  | 'dense-columns'
  | 'congestion'
  | 'contested'
  | 'blocked-chains'
  | 'alternatives'

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * fraction) - 1]!
}

function spawnLine(
  count: number,
  y: number,
  startX: number,
  dir: { x: number; y: number },
  budget = 1,
): SandMovementIntention[] {
  const units: SandMovementIntention[] = []
  for (let i = 0; i < count; i++) {
    units.push(unitAt(`u${i}`, startX + i, y, (i % 2) as 0 | 1, budget, [dir]))
  }
  return units
}

function buildScenario(kind: BenchKind, count: number): { field: ReturnType<typeof openField>; intentions: SandMovementIntention[] } {
  const width = Math.max(64, count * 2 + 8)
  const height = 32
  const field = openField(width, height, 42)
  const rng = createRng(formatSeed(1000 + count))

  switch (kind) {
    case 'open':
      return { field, intentions: spawnLine(count, 8, 2, { x: 1, y: 0 }) }
    case 'dense-columns': {
      const intentions: SandMovementIntention[] = []
      const cols = Math.min(8, Math.ceil(Math.sqrt(count)))
      for (let i = 0; i < count; i++) {
        const x = 4 + (i % cols) * 2
        const y = 2 + Math.floor(i / cols)
        intentions.push(unitAt(`d${i}`, x, y, (i % 2) as 0 | 1, 1, [{ x: 1, y: 0 }, { x: -1, y: 0 }]))
      }
      return { field: openField(width, height, 1), intentions }
    }
    case 'congestion': {
      const mid = Math.floor(width / 2)
      const half = Math.floor(count / 2)
      return {
        field,
        intentions: [
          ...spawnLine(half, 10, mid - half - 2, { x: 1, y: 0 }),
          ...spawnLine(count - half, 12, mid + 2, { x: -1, y: 0 }),
        ],
      }
    }
    case 'contested': {
      const intentions: SandMovementIntention[] = []
      for (let i = 0; i < count; i++) {
        const lane = i % 4
        const x = 6 + (i % 6)
        const y = 2 + lane * 3
        intentions.push(unitAt(`c${i}`, x, y, 0, 1, [{ x: 1, y: 0 }]))
        intentions.push(unitAt(`c${i}e`, x + 4, y, 1, 1, [{ x: -1, y: 0 }]))
      }
      return { field: openField(width, height, 2), intentions }
    }
    case 'blocked-chains':
      return {
        field: openField(width, height, 3, [{ x: width - 4, y: 8 }]),
        intentions: spawnLine(count, 8, 2, { x: 1, y: 0 }),
      }
    case 'alternatives': {
      const intentions: SandMovementIntention[] = []
      for (let i = 0; i < count; i++) {
        const x = 3 + (i % 20)
        const y = 4 + Math.floor(i / 20)
        const dirs = [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
          { x: -1, y: 0 },
        ].map((d) => ({ x: x + d.x, y: y + d.y }))
        const occupied = [{ x, y }]
        intentions.push({
          id: `a${i}`,
          side: (i % 2) as 0 | 1,
          anchor: { x, y },
          occupiedCells: occupied,
          movementBudget: 1,
          candidates: [
            { destinationCells: [{ x: x, y: y + 1 }], movementCost: 1 },
            { destinationCells: [{ x: x + 1, y: y }], movementCost: 1 },
            { destinationCells: occupied, movementCost: 0 },
          ],
        })
        void dirs
        void rng
      }
      return { field, intentions }
    }
    default:
      return { field, intentions: [] }
  }
}

const SIZES = [50, 100, 250, 500] as const
const KINDS: BenchKind[] = [
  'open',
  'dense-columns',
  'congestion',
  'contested',
  'blocked-chains',
  'alternatives',
]

function benchOnce(kind: BenchKind, count: number): number {
  const { field, intentions } = buildScenario(kind, count)
  const start = performance.now()
  resolveSandMovements(field, intentions, { maxPasses: 64 })
  return performance.now() - start
}

describe.skipIf(import.meta.env.MODE !== 'sand-movement-bench')('sand movement resolver benchmark', () => {
  it('measures representative workloads', () => {
    const rows: string[] = [
      '| Units | Scenario | Median ms | P95 ms |',
      '|---:|---|---:|---:|',
    ]
    for (const count of SIZES) {
      for (const kind of KINDS) {
        const samples = collectRuns(2, 11, () => benchOnce(kind, count))
        const med = Number(median(samples).toFixed(3))
        const p95 = Number(percentile(samples, 0.95).toFixed(3))
        rows.push(`| ${count} | ${kind} | ${med} | ${p95} |`)
      }
    }
    const text = [
      '# Sand movement resolver benchmark (E06.1c)',
      '',
      'Isolated `resolveSandMovements` timings on Codex Cloud; not whole-battle performance.',
      '',
      ...rows,
      '',
    ].join('\n')
    writeFileSync(process.env.BENCH_OUT ?? 'sand-movement-bench.md', text)
    expect(rows.length).toBeGreaterThan(SIZES.length * KINDS.length)
  }, 600_000)
})