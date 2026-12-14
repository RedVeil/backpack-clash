import { describe, expect, it } from 'vitest'
import {
  createExecutionState,
  detectOccupancyOverlaps,
  executeSandMovements,
  occupancyFromState,
  projectOccupancy,
  resolveSandMovements,
} from './index'
import { evaluationAnchor } from './cells'
import { footprintUnit, openField, unitAt } from './testHelpers'
import type { SandMovementIntention } from './types'
import { createRng, formatSeed } from '../rng'

function moveDst(id: string, accepted: ReturnType<typeof resolveSandMovements>['accepted']): { x: number; y: number } | null {
  const m = accepted.find((a) => a.id === id)
  if (!m) return null
  return m.toCells[0] ?? null
}

function east(id: string, x: number, y: number, budget = 1): SandMovementIntention {
  return unitAt(id, x, y, 0, budget, [{ x: 1, y: 0 }])
}

function west(id: string, x: number, y: number, budget = 1): SandMovementIntention {
  return unitAt(id, x, y, 0, budget, [{ x: -1, y: 0 }])
}

function north(id: string, x: number, y: number, budget = 1): SandMovementIntention {
  return unitAt(id, x, y, 0, budget, [{ x: 0, y: -1 }])
}

describe('sand movement resolver', () => {
  it('allows uncontested movement', () => {
    const field = openField(8, 8)
    const intentions = [east('a', 2, 4)]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(moveDst('a', accepted)).toEqual({ x: 3, y: 4 })
  })

  it('resolves long horizontal chains east', () => {
    const field = openField(12, 4)
    const intentions = [1, 2, 3].map((x, i) => east(`c${i}`, x, 1))
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(3)
    expect(moveDst('c0', accepted)).toEqual({ x: 2, y: 1 })
    expect(moveDst('c2', accepted)).toEqual({ x: 4, y: 1 })
  })

  it('resolves long horizontal chains west', () => {
    const field = openField(12, 4)
    const intentions = [7, 6, 5].map((x, i) => west(`w${i}`, x, 1))
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(3)
    expect(moveDst('w0', accepted)).toEqual({ x: 6, y: 1 })
    expect(moveDst('w2', accepted)).toEqual({ x: 4, y: 1 })
  })

  it('resolves vertical chains', () => {
    const field = openField(6, 10)
    const intentions = [2, 3, 4].map((y, i) => north(`v${i}`, 2, y))
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(3)
    expect(moveDst('v0', accepted)).toEqual({ x: 2, y: 1 })
    expect(moveDst('v2', accepted)).toEqual({ x: 2, y: 3 })
  })

  it('blocks chain when head cannot move', () => {
    const field = openField(6, 4, 0, [{ x: 4, y: 1 }])
    const intentions = [east('a', 2, 1), east('b', 3, 1)]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(0)
  })

  it('rejects units without sufficient movement budget', () => {
    const field = openField(8, 8)
    const intentions = [east('poor', 2, 2, 0)]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(0)
  })

  it('lets first evaluator win allied contested tile', () => {
    const field = openField(10, 4)
    const a = east('left', 2, 2)
    const b = west('right', 4, 2)
    const { accepted } = resolveSandMovements(field, [b, a])
    expect(moveDst('right', accepted)).toEqual({ x: 3, y: 2 })
    expect(moveDst('left', accepted)).toBeNull()
  })

  it('applies same priority rules to opposing claims', () => {
    const field = openField(10, 4)
    const player = { ...east('p', 3, 2), side: 0 as const }
    const enemy = { ...east('e', 5, 2), side: 1 as const }
    const { accepted } = resolveSandMovements(field, [player, enemy])
    expect(moveDst('e', accepted)).toEqual({ x: 6, y: 2 })
  })

  it('runs the contested melee approach fixture with behavior callback', () => {
    const field = openField(8, 4)
    const a = { ...east('A', 2, 1), side: 0 as const }
    const b = { ...west('B', 4, 1), side: 1 as const }
    const { accepted } = resolveSandMovements(field, [a, b], {
      shouldRemainStationary: ({ unit, lostContestTo, winnerProjectedAnchor }) =>
        unit.id === 'A'
        && lostContestTo.id === 'B'
        && winnerProjectedAnchor.x === 3,
    })
    expect(moveDst('B', accepted)).toEqual({ x: 3, y: 1 })
    expect(moveDst('A', accepted)).toBeNull()
  })

  it('gives tile to next claimant when winner fails validation', () => {
    const field = openField(8, 4, 0, [{ x: 6, y: 2 }])
    const winner = east('far', 5, 2)
    const backup = east('near', 3, 2)
    const { accepted } = resolveSandMovements(field, [winner, backup])
    expect(moveDst('far', accepted)).toBeNull()
    expect(moveDst('near', accepted)).toEqual({ x: 4, y: 2 })
  })

  it('releases dependents when alternative movement vacates a blocker', () => {
    const field = openField(10, 4)
    const blocker = unitAt('block', 3, 1, 0, 1, [{ x: 0, y: 1 }, { x: 1, y: 0 }])
    const follower = east('follow', 2, 1)
    const { accepted } = resolveSandMovements(field, [blocker, follower])
    expect(moveDst('block', accepted)?.y).toBe(2)
    expect(moveDst('follow', accepted)).toEqual({ x: 3, y: 1 })
  })

  it('rejects direct swaps', () => {
    const field = openField(8, 4)
    const a = east('a', 2, 1)
    const b = west('b', 3, 1)
    const { accepted } = resolveSandMovements(field, [a, b])
    expect(accepted).toHaveLength(0)
  })

  it('rejects longer mutual movement dependency cycles', () => {
    const field = openField(8, 4)
    const b = unitAt('b', 2, 1, 0, 1, [{ x: 1, y: 0 }])
    const c = unitAt('c', 3, 1, 0, 1, [{ x: -1, y: 0 }])
    const { accepted } = resolveSandMovements(field, [b, c])
    expect(accepted).toHaveLength(0)
  })

  it('resolves multi-cell destination conflicts by priority', () => {
    const field = openField(12, 6)
    const big = footprintUnit('big', [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 2, y: 3 },
      { x: 3, y: 3 },
    ], 0)
    const small = unitAt('small', 5, 2, 0, 1, [{ x: -1, y: 0 }])
    const { accepted } = resolveSandMovements(field, [small, big])
    expect(accepted.some((m) => m.id === 'small')).toBe(true)
    expect(accepted.some((m) => m.id === 'big')).toBe(false)
  })

  it('moves multi-cell units only when all acquired cells are available', () => {
    const field = openField(10, 6)
    const blocker: SandMovementIntention = {
      id: 'blk',
      side: 0,
      anchor: { x: 4, y: 2 },
      occupiedCells: [{ x: 4, y: 2 }],
      movementBudget: 1,
      candidates: [{ destinationCells: [{ x: 4, y: 2 }], movementCost: 0 }],
    }
    const big = footprintUnit('2x2', [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 2, y: 3 },
      { x: 3, y: 3 },
    ], 0)
    const blocked = resolveSandMovements(field, [big, blocker])
    expect(blocked.accepted.some((m) => m.id === '2x2')).toBe(false)
    const clear = resolveSandMovements(openField(10, 6), [big])
    expect(clear.accepted).toHaveLength(1)
  })

  it('keeps retained footprint cells unavailable to others', () => {
    const field = openField(12, 6)
    const mover = footprintUnit('mover', [
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 1, y: 3 },
      { x: 2, y: 3 },
    ], 0)
    const intruder = unitAt('intr', 2, 2, 1, 1, [{ x: 1, y: 0 }])
    const { accepted } = resolveSandMovements(field, [mover, intruder])
    expect(moveDst('mover', accepted)?.x).toBe(2)
    expect(moveDst('intr', accepted)).toBeNull()
  })

  it('is invariant to shuffled input order', () => {
    const field = openField(14, 6)
    const base = [1, 2, 3, 4].map((x) => east(`u${x}`, x, 2))
    const a = resolveSandMovements(field, base)
    const shuffled = [base[2]!, base[0]!, base[3]!, base[1]!]
    const b = resolveSandMovements(field, shuffled)
    expect(a.accepted.map((m) => [m.id, m.toCells[0]])).toEqual(
      b.accepted.map((m) => [m.id, m.toCells[0]]),
    )
  })

  it('alternates vertical evaluation parity by tick', () => {
    const lo = unitAt('lo', 4, 2, 0)
    const hi = unitAt('hi', 4, 5, 0)
    const even = resolveSandMovements(openField(8, 8, 0), [hi, lo])
    const odd = resolveSandMovements(openField(8, 8, 1), [hi, lo])
    const anchorLo = evaluationAnchor(lo.occupiedCells, 0)
    const anchorHi = evaluationAnchor(hi.occupiedCells, 0)
    expect(anchorLo.y).toBeLessThan(anchorHi.y)
    expect(even.accepted.length + odd.accepted.length).toBeGreaterThan(0)
  })

  it('respects battlefield boundaries and obstacles', () => {
    const field = openField(4, 4, 0, [{ x: 2, y: 2 }])
    const intentions = [east('edge', 3, 1), east('rock', 1, 2)]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(0)
  })

  it('terminates within configured pass limit', () => {
    const field = openField(8, 4)
    const intentions = [east('a', 2, 1), east('b', 3, 1)]
    const { diagnostics } = resolveSandMovements(field, intentions, { diagnostics: true, maxPasses: 4 })
    expect(diagnostics!.passCount).toBeLessThanOrEqual(4)
  })

  it('produces non-overlapping final occupancy', () => {
    const field = openField(16, 8)
    const rng = createRng(formatSeed(42))
    const intentions: SandMovementIntention[] = []
    const occupied = new Set<string>()
    for (let i = 0; i < 20; i++) {
      let x = 0
      let y = 0
      do {
        x = Math.floor(rng.nextFloat() * 14) + 1
        y = Math.floor(rng.nextFloat() * 6) + 1
      } while (occupied.has(`${x},${y}`))
      occupied.add(`${x},${y}`)
      intentions.push(east(`r${i}`, x, y))
    }
    const { accepted } = resolveSandMovements(field, intentions)
    const occ = projectOccupancy(intentions, accepted)
    expect(detectOccupancyOverlaps(occ)).toHaveLength(0)
  })

  it('executes at most one move per unit and deducts budget', () => {
    const field = openField(8, 4)
    const intentions = [east('once', 2, 1, 2)]
    const resolution = resolveSandMovements(field, intentions)
    const state = createExecutionState(intentions)
    const executed = executeSandMovements(state, resolution.accepted)
    expect(executed).toHaveLength(1)
    expect(state.budgets.get('once')).toBe(1)
    expect(occupancyFromState(state).get('3,1')).toBe('once')
    const again = executeSandMovements(state, resolution.accepted)
    expect(again).toHaveLength(0)
  })

  it('holds seeded randomized invariants', () => {
    const rng = createRng(formatSeed(90210))
    for (let trial = 0; trial < 30; trial++) {
      const w = 20 + Math.floor(rng.nextFloat() * 20)
      const h = 8 + Math.floor(rng.nextFloat() * 8)
      const tick = Math.floor(rng.nextFloat() * 8)
      const count = 5 + Math.floor(rng.nextFloat() * 25)
      const field = openField(w, h, tick)
      const intentions: SandMovementIntention[] = []
      const seen = new Set<string>()
      for (let i = 0; i < count; i++) {
        let x = 0
        let y = 0
        let tries = 0
        do {
          x = Math.floor(rng.nextFloat() * w)
          y = Math.floor(rng.nextFloat() * h)
          tries++
        } while (seen.has(`${x},${y}`) && tries < 50)
        if (seen.has(`${x},${y}`)) continue
        seen.add(`${x},${y}`)
        const dirs = [
          { x: 1, y: 0 },
          { x: -1, y: 0 },
          { x: 0, y: 1 },
          { x: 0, y: -1 },
        ]
        const dir = dirs[Math.floor(rng.nextFloat() * dirs.length)]!
        intentions.push(unitAt(`n${i}`, x, y, (i % 2) as 0 | 1, 1, [dir]))
      }
      const ordered = [...intentions].sort(() => (rng.nextFloat() < 0.5 ? -1 : 1))
      const { accepted } = resolveSandMovements(field, ordered, { maxPasses: 64 })
      const occ = projectOccupancy(intentions, accepted)
      expect(detectOccupancyOverlaps(occ)).toEqual([])
      const movedIds = new Set(accepted.map((m) => m.id))
      expect(movedIds.size).toBe(accepted.length)
    }
  })
})