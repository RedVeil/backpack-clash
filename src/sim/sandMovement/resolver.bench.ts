import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createRng, formatSeed } from '../rng'
import { collectRuns, median } from '../bench/stats'
import { footprintUnit, openField, unitAt } from './testHelpers'
import { placementOverlaps, resolveSandMovements } from './resolver'
import type { SandMovementIntention } from './types'

type BenchKind =
  | 'open'
  | 'dense-columns'
  | 'congestion'
  | 'contested'
  | 'blocked-chains'
  | 'alternatives'
  | 'blocked-real'
  | 'contested-disjoint'
  | 'multi-cell'
  | 'alt-stress'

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
  prefix = 'u',
): SandMovementIntention[] {
  const units: SandMovementIntention[] = []
  for (let i = 0; i < count; i++) {
    units.push(unitAt(`${prefix}${i}`, startX + i, y, (i % 2) as 0 | 1, budget, [dir]))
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
          ...spawnLine(half, 10, mid - half - 2, { x: 1, y: 0 }, 1, 'e'),
          ...spawnLine(count - half, 12, mid + 2, { x: -1, y: 0 }, 1, 'w'),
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
    case 'blocked-real':
      return {
        field: openField(count + 4, 4, 3, [{ x: count + 1, y: 1 }]),
        intentions: spawnLine(count, 1, 1, { x: 1, y: 0 }),
      }
    case 'contested-disjoint': {
      const intentions: SandMovementIntention[] = []
      const cols = 10
      const pairs = Math.floor(count / 2)
      for (let pair = 0; pair < pairs; pair++) {
        const x = 1 + (pair % cols) * 4
        const y = 1 + Math.floor(pair / cols) * 2
        intentions.push(unitAt(`l${pair}`, x, y, 0, 1, [{ x: 1, y: 0 }]))
        intentions.push(unitAt(`r${pair}`, x + 2, y, 1, 1, [{ x: -1, y: 0 }]))
      }
      return {
        field: openField(cols * 4 + 4, Math.ceil(pairs / cols) * 2 + 4, 2),
        intentions,
      }
    }
    case 'multi-cell': {
      const intentions: SandMovementIntention[] = []
      const cols = 16
      for (let i = 0; i < count; i++) {
        const x = 1 + (i % cols) * 4
        const y = 1 + Math.floor(i / cols) * 3
        intentions.push(footprintUnit(`m${i}`, [
          { x, y },
          { x: x + 1, y },
          { x, y: y + 1 },
          { x: x + 1, y: y + 1 },
        ], (i % 2) as 0 | 1))
      }
      const rows = Math.ceil(count / cols)
      return { field: openField(cols * 4 + 4, rows * 3 + 4, 0), intentions }
    }
    case 'alt-stress': {
      const intentions: SandMovementIntention[] = []
      const blocked: { x: number; y: number }[] = []
      const cols = 40
      for (let i = 0; i < count; i++) {
        const x = 1 + (i % cols) * 3
        const y = 1 + Math.floor(i / cols) * 2
        blocked.push({ x: x + 1, y })
        intentions.push({
          id: `s${i}`,
          side: (i % 2) as 0 | 1,
          anchor: { x, y },
          occupiedCells: [{ x, y }],
          movementBudget: 1,
          candidates: [
            { destinationCells: [{ x: x + 1, y }], movementCost: 1 },
            { destinationCells: [{ x: x - 1, y }], movementCost: 1 },
            { destinationCells: [{ x, y }], movementCost: 0 },
          ],
        })
      }
      const rows = Math.ceil(count / cols)
      return { field: openField(cols * 3 + 4, rows * 2 + 4, 0, blocked), intentions }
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
  'blocked-real',
  'contested-disjoint',
  'multi-cell',
  'alt-stress',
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
        const built = buildScenario(kind, count)
        const checked = resolveSandMovements(built.field, built.intentions, { maxPasses: 64 })
        if (kind === 'contested') {
          expect(checked.invalidReason).toBe('overlapping-start')
          expect(checked.accepted).toEqual([])
        } else {
          expect(checked.invalidReason).toBeUndefined()
          expect(placementOverlaps(built.intentions, checked.accepted)).toEqual([])
        }
        if (kind === 'blocked-chains') expect(checked.accepted).toHaveLength(count)
        if (kind === 'blocked-real') expect(checked.accepted).toHaveLength(0)
        if (kind === 'contested-disjoint') expect(checked.accepted).toHaveLength(Math.floor(count / 2))
        if (kind === 'multi-cell' || kind === 'alt-stress') expect(checked.accepted).toHaveLength(count)
        const samples = collectRuns(2, 11, () => benchOnce(kind, count))
        const med = Number(median(samples).toFixed(3))
        const p95 = Number(percentile(samples, 0.95).toFixed(3))
        rows.push(`| ${count} | ${kind} | ${med} | ${p95} |`)
      }
    }
    const text = [
      '# Sand movement resolver benchmark (E06.1c)',
      '',
      'Isolated `resolveSandMovements` timings. Historical kinds are open, dense-columns, congestion, contested, blocked-chains, and alternatives.',
      'Corrected kinds are blocked-real, contested-disjoint, multi-cell, and alt-stress.',
      'The historical contested kind submits overlapping starts and now returns immediately as invalid input.',
      'The historical blocked-chains rock sits past the chain, so that row is an open eastward chain.',
      '',
      ...rows,
      '',
    ].join('\n')
    writeFileSync(process.env.BENCH_OUT ?? 'sand-movement-bench.md', text)
    expect(rows.length).toBeGreaterThan(SIZES.length * KINDS.length)
  }, 600_000)
})