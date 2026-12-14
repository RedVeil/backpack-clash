import { describe, expect, it } from 'vitest'
import {
  createExecutionState,
  executeSandMovements,
  occupancyFromState,
  placementOverlaps,
  resolveSandMovements,
} from './index'
import { evaluationAnchor } from './cells'
import { footprintUnit, openField, unitAt } from './testHelpers'
import type { SandBattlefield, SandCell, SandMovementIntention, SandResolvedMove } from './types'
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
    const enemy = { ...west('e', 5, 2), side: 1 as const }
    const { accepted } = resolveSandMovements(field, [player, enemy])
    expect(moveDst('e', accepted)).toEqual({ x: 4, y: 2 })
    expect(moveDst('p', accepted)).toBeNull()
    expect(placementOverlaps([player, enemy], accepted)).toEqual([])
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
    const field = openField(10, 6, 0, [{ x: 4, y: 3 }])
    const winner = footprintUnit('far', [
      { x: 5, y: 2 },
      { x: 5, y: 3 },
    ], 0, 1, { x: -1, y: 0 })
    const backup = east('near', 3, 2)
    const { accepted } = resolveSandMovements(field, [winner, backup])
    expect(accepted.some((move) => move.id === 'far')).toBe(false)
    expect(moveDst('near', accepted)).toEqual({ x: 4, y: 2 })
    expect(placementOverlaps([winner, backup], accepted)).toEqual([])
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
    const field = openField(8, 6)
    const intentions: SandMovementIntention[] = [
      {
        id: 'a',
        side: 0,
        anchor: { x: 1, y: 1 },
        occupiedCells: [{ x: 1, y: 1 }],
        movementBudget: 1,
        candidates: [
          { destinationCells: [{ x: 2, y: 1 }], movementCost: 1 },
          { destinationCells: [{ x: 1, y: 1 }], movementCost: 0 },
        ],
      },
      {
        id: 'b',
        side: 0,
        anchor: { x: 2, y: 1 },
        occupiedCells: [{ x: 2, y: 1 }],
        movementBudget: 1,
        candidates: [
          { destinationCells: [{ x: 2, y: 2 }], movementCost: 1 },
          { destinationCells: [{ x: 2, y: 1 }], movementCost: 0 },
        ],
      },
      {
        id: 'c',
        side: 0,
        anchor: { x: 2, y: 2 },
        occupiedCells: [{ x: 2, y: 2 }],
        movementBudget: 1,
        candidates: [
          { destinationCells: [{ x: 1, y: 1 }], movementCost: 1 },
          { destinationCells: [{ x: 2, y: 2 }], movementCost: 0 },
        ],
      },
    ]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(0)
    expect(placementOverlaps(intentions, accepted)).toEqual([])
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
    const intruder = unitAt('intr', 2, 1, 1, 1, [{ x: 0, y: 1 }])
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
    expect(placementOverlaps(intentions, accepted)).toEqual([])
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
      expect(placementOverlaps(intentions, accepted)).toEqual([])
      const movedIds = new Set(accepted.map((m) => m.id))
      expect(movedIds.size).toBe(accepted.length)
    }
  })

  function stay(id: string, x: number, y: number, side: 0 | 1 = 0): SandMovementIntention {
    return {
      id,
      side,
      anchor: { x, y },
      occupiedCells: [{ x, y }],
      movementBudget: 1,
      candidates: [{ destinationCells: [{ x, y }], movementCost: 0 }],
    }
  }

  it('steps around a stationary ally onto a free lateral cell', () => {
    const field = openField(8, 6)
    const intentions = [
      stay('ally', 3, 1, 0),
      unitAt('mover', 2, 1, 0, 1, [{ x: 1, y: 0 }, { x: 0, y: 1 }]),
    ]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(moveDst('mover', accepted)).toEqual({ x: 2, y: 2 })
    expect(moveDst('ally', accepted)).toBeNull()
    expect(placementOverlaps(intentions, accepted)).toEqual([])
  })

  it('steps around a stationary enemy onto a free lateral cell', () => {
    const field = openField(8, 6)
    const intentions = [
      stay('enemy', 3, 1, 1),
      unitAt('mover', 2, 1, 0, 1, [{ x: 1, y: 0 }, { x: 0, y: 1 }]),
    ]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(moveDst('mover', accepted)).toEqual({ x: 2, y: 2 })
    expect(moveDst('enemy', accepted)).toBeNull()
  })

  it('lets a blocked chain follow when the front unit moves laterally', () => {
    const field = openField(10, 6, 0, [{ x: 5, y: 1 }])
    const intentions = [
      unitAt('a', 2, 1, 0, 1, [{ x: 1, y: 0 }]),
      unitAt('b', 3, 1, 0, 1, [{ x: 1, y: 0 }]),
      unitAt('c', 4, 1, 0, 1, [{ x: 1, y: 0 }, { x: 0, y: 1 }]),
    ]
    const { accepted, diagnostics } = resolveSandMovements(field, intentions, { diagnostics: true })
    expect(moveDst('c', accepted)).toEqual({ x: 4, y: 2 })
    expect(moveDst('b', accepted)).toEqual({ x: 4, y: 1 })
    expect(moveDst('a', accepted)).toEqual({ x: 3, y: 1 })
    expect(diagnostics!.passCount).toBeLessThanOrEqual(4)
    expect(placementOverlaps(intentions, accepted)).toEqual([])
  })

  it('releases an entire dependent chain after one alternative movement', () => {
    const field = openField(12, 4, 0, [{ x: 6, y: 1 }])
    const intentions = [1, 2, 3, 4, 5].map((x, index) =>
      index === 4
        ? unitAt('front', x, 1, 0, 1, [{ x: 1, y: 0 }, { x: 0, y: 1 }])
        : east(`u${index}`, x, 1),
    )
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(5)
    expect(moveDst('front', accepted)).toEqual({ x: 5, y: 2 })
    expect(moveDst('u0', accepted)).toEqual({ x: 2, y: 1 })
    expect(placementOverlaps(intentions, accepted)).toEqual([])
  })

  it('gives a contested cell to the higher-priority unit even when that unit waits on a dependency', () => {
    const field = openField(12, 4)
    const mover = unitAt('M', 5, 2, 0, 1, [{ x: 0, y: -1 }])
    const high = unitAt('H', 6, 2, 0, 1, [{ x: -1, y: 0 }])
    const low = unitAt('L', 4, 2, 1, 1, [{ x: 1, y: 0 }])
    const forward = resolveSandMovements(field, [low, high, mover])
    const backward = resolveSandMovements(field, [mover, low, high])
    expect(moveDst('M', forward.accepted)).toEqual({ x: 5, y: 1 })
    expect(moveDst('H', forward.accepted)).toEqual({ x: 5, y: 2 })
    expect(moveDst('L', forward.accepted)).toBeNull()
    expect(forward.accepted.map((move) => [move.id, move.toCells[0]])).toEqual(
      backward.accepted.map((move) => [move.id, move.toCells[0]]),
    )
    expect(placementOverlaps([mover, high, low], forward.accepted)).toEqual([])
  })

  it('reconsiders a lower-priority claim when the higher-priority claim is invalid', () => {
    const field = openField(10, 6)
    const high = footprintUnit('H', [
      { x: 5, y: 2 },
      { x: 5, y: 3 },
    ], 0, 1, { x: -1, y: 0 })
    const low = east('L', 3, 2)
    const blocker = stay('rock', 4, 3)
    const { accepted } = resolveSandMovements(field, [high, blocker, low])
    expect(accepted.some((move) => move.id === 'H')).toBe(false)
    expect(moveDst('L', accepted)).toEqual({ x: 4, y: 2 })
    expect(placementOverlaps([high, low, blocker], accepted)).toEqual([])
  })

  it('moves a multi-cell footprint when every acquired cell is vacated', () => {
    const field = openField(10, 6)
    const big = footprintUnit('big', [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ], 0)
    const top = east('top', 3, 1)
    const bottom = east('bot', 3, 2)
    const { accepted } = resolveSandMovements(field, [bottom, big, top])
    expect(accepted.map((move) => move.id).sort()).toEqual(['big', 'bot', 'top'])
    expect(placementOverlaps([big, top, bottom], accepted)).toEqual([])
  })

  it('resolves long chains in a handful of passes in both directions', () => {
    const eastField = openField(80, 3)
    const eastUnits = Array.from({ length: 60 }, (_, index) => east(`e${index}`, index, 1))
    const eastResult = resolveSandMovements(eastField, [...eastUnits].reverse(), { diagnostics: true })
    expect(eastResult.accepted).toHaveLength(60)
    expect(eastResult.diagnostics!.passCount).toBeLessThanOrEqual(4)
    expect(placementOverlaps(eastUnits, eastResult.accepted)).toEqual([])

    const westField = openField(80, 3)
    const westUnits = Array.from({ length: 60 }, (_, index) => west(`w${index}`, 10 + index, 1))
    const westResult = resolveSandMovements(westField, westUnits, { diagnostics: true })
    expect(westResult.accepted).toHaveLength(60)
    expect(westResult.diagnostics!.passCount).toBeLessThanOrEqual(4)
    expect(placementOverlaps(westUnits, westResult.accepted)).toEqual([])
  })

  it('rejects a fully blocked chain without one pass per unit', () => {
    const count = 40
    const field = openField(count + 4, 3, 0, [{ x: count + 1, y: 1 }])
    const intentions = Array.from({ length: count }, (_, index) => east(`b${index}`, index + 1, 1))
    const { accepted, diagnostics } = resolveSandMovements(field, intentions, { diagnostics: true })
    expect(accepted).toHaveLength(0)
    expect(diagnostics!.passCount).toBeLessThanOrEqual(4)
  })

  it('awards a shared vertical cell according to tick parity', () => {
    const low = unitAt('low', 4, 2, 0, 1, [{ x: 0, y: 1 }])
    const high = unitAt('high', 4, 4, 0, 1, [{ x: 0, y: -1 }])
    const even = resolveSandMovements(openField(8, 8, 0), [high, low])
    const odd = resolveSandMovements(openField(8, 8, 1), [low, high])
    expect(moveDst('low', even.accepted)).toEqual({ x: 4, y: 3 })
    expect(moveDst('high', even.accepted)).toBeNull()
    expect(moveDst('high', odd.accepted)).toEqual({ x: 4, y: 3 })
    expect(moveDst('low', odd.accepted)).toBeNull()
  })

  it('rejects a stale or partial batch without mutating earlier units', () => {
    const field = openField(8, 3)
    const intentions = [east('a', 1, 1), east('b', 2, 1), east('c', 3, 1)]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(accepted).toHaveLength(3)
    const state = createExecutionState(intentions)
    const executed = executeSandMovements(state, accepted)
    expect(executed).toHaveLength(3)
    expect(state.budgets.get('a')).toBe(0)
    const again = executeSandMovements(state, accepted)
    expect(again).toHaveLength(0)
    expect(occupancyFromState(state).get('2,1')).toBe('a')

    const fresh = createExecutionState(intentions)
    fresh.budgets.set('b', 0)
    const blocked = executeSandMovements(fresh, accepted)
    expect(blocked).toHaveLength(0)
    expect(occupancyFromState(fresh).get('1,1')).toBe('a')
    expect(occupancyFromState(fresh).get('2,1')).toBe('b')
    expect(fresh.budgets.get('a')).toBe(1)
    expect(fresh.budgets.get('c')).toBe(1)

    const overlap = createExecutionState([east('p', 1, 1), east('q', 3, 1)])
    const before = occupancyFromState(overlap)
    const rejected = executeSandMovements(overlap, [
      {
        id: 'p',
        candidateIndex: 0,
        fromCells: [{ x: 1, y: 1 }],
        toCells: [{ x: 2, y: 1 }],
        movementCost: 1,
      },
      {
        id: 'q',
        candidateIndex: 0,
        fromCells: [{ x: 3, y: 1 }],
        toCells: [{ x: 2, y: 1 }],
        movementCost: 1,
      },
    ])
    expect(rejected).toHaveLength(0)
    expect(occupancyFromState(overlap)).toEqual(before)
  })

  it('rejects overlapping starting footprints', () => {
    const shared = east('a', 2, 1)
    const other = east('b', 2, 1)
    const result = resolveSandMovements(openField(8, 4), [shared, other], { diagnostics: true })
    expect(result.invalidReason).toBe('overlapping-start')
    expect(result.accepted).toEqual([])
    expect(result.diagnostics?.passCount).toBe(0)

    const corner = footprintUnit('wide', [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ], 0)
    const otherCorner = footprintUnit('tall', [
      { x: 2, y: 1 },
      { x: 2, y: 2 },
    ], 0)
    const overlap = resolveSandMovements(openField(8, 4), [corner, otherCorner])
    expect(overlap.invalidReason).toBe('overlapping-start')
    expect(overlap.accepted).toEqual([])
  })

  it('rejects duplicate unit ids', () => {
    const result = resolveSandMovements(openField(8, 4), [east('same', 1, 1), east('same', 3, 1)])
    expect(result.invalidReason).toBe('duplicate-id')
    expect(result.accepted).toEqual([])
  })

  it('consults side and destination when judging a cell', () => {
    const seen: { side: number; x: number; y: number }[] = []
    const field: SandBattlefield = {
      width: 8,
      height: 4,
      tick: 0,
      isNavigable: (cell, mover) => {
        if (cell.x !== 3 || cell.y !== 1) return true
        seen.push({ side: mover.side, x: mover.destination[0]!.x, y: mover.destination[0]!.y })
        return mover.side === 0
      },
    }
    const player = resolveSandMovements(field, [{ ...east('p', 2, 1), side: 0 }])
    const enemy = resolveSandMovements(field, [{ ...east('e', 2, 1), side: 1 }])
    expect(moveDst('p', player.accepted)).toEqual({ x: 3, y: 1 })
    expect(moveDst('e', enemy.accepted)).toBeNull()
    expect(seen).toEqual([
      { side: 0, x: 3, y: 1 },
      { side: 1, x: 3, y: 1 },
    ])
  })

  it('holds a cell for a deferred higher-priority claim until its dependency takes an alternative', () => {
    const field = openField(12, 6)
    const stationary = stay('S', 6, 3)
    const mover = unitAt('M', 6, 2, 0, 1, [{ x: 0, y: 1 }, { x: -1, y: 0 }])
    const high = footprintUnit('H', [
      { x: 7, y: 1 },
      { x: 7, y: 2 },
    ], 0, 1, { x: -1, y: 0 })
    const low = east('L', 5, 1)
    const intentions = [low, stationary, high, mover]
    const forward = resolveSandMovements(field, intentions, { diagnostics: true })
    const backward = resolveSandMovements(field, [...intentions].reverse())
    expect(moveDst('M', forward.accepted)).toEqual({ x: 5, y: 2 })
    expect(cellsOf('H', forward.accepted)).toEqual([
      { x: 6, y: 1 },
      { x: 6, y: 2 },
    ])
    expect(moveDst('L', forward.accepted)).toBeNull()
    expect(forward.diagnostics!.passCount).toBeLessThanOrEqual(4)
    expect(fingerprint(forward.accepted)).toBe(fingerprint(backward.accepted))
    expect(placementOverlaps(intentions, forward.accepted)).toEqual([])
    expect(forward.invalidReason).toBeUndefined()
  })

  it('restores a rejected claimant when the preferred unit loses a required dependency', () => {
    const field = openField(12, 6)
    const mover = unitAt('M', 7, 2, 0, 1, [{ x: 0, y: 1 }])
    const rival = unitAt('Z', 8, 3, 0, 1, [{ x: -1, y: 0 }])
    const high = footprintUnit('H', [
      { x: 8, y: 1 },
      { x: 8, y: 2 },
    ], 0, 1, { x: -1, y: 0 })
    const low = east('L', 6, 1)
    const intentions = [high, low, mover, rival]
    const { accepted } = resolveSandMovements(field, intentions)
    expect(moveDst('Z', accepted)).toEqual({ x: 7, y: 3 })
    expect(moveDst('L', accepted)).toEqual({ x: 7, y: 1 })
    expect(accepted.some((move) => move.id === 'H' || move.id === 'M')).toBe(false)
    expect(placementOverlaps(intentions, accepted)).toEqual([])
    expect(fingerprint(accepted)).toBe(fingerprint(resolveSandMovements(field, [...intentions].reverse()).accepted))
  })

  it('keeps a multi-cell move atomic across two dependencies and releases the free cell if one dependency fails', () => {
    const high = footprintUnit('H', [
      { x: 6, y: 1 },
      { x: 6, y: 2 },
    ], 0, 1, { x: -1, y: 0 })
    const upper = west('A', 5, 1)
    const lower = west('B', 5, 2)
    const low = unitAt('L', 5, 0, 1, 1, [{ x: 0, y: 1 }])
    const open = [high, upper, lower, low]
    const both = resolveSandMovements(openField(10, 6), open)
    expect(cellsOf('H', both.accepted)).toEqual([
      { x: 5, y: 1 },
      { x: 5, y: 2 },
    ])
    expect(moveDst('A', both.accepted)).toEqual({ x: 4, y: 1 })
    expect(moveDst('B', both.accepted)).toEqual({ x: 4, y: 2 })
    expect(moveDst('L', both.accepted)).toBeNull()
    expect(placementOverlaps(open, both.accepted)).toEqual([])

    const blocked = resolveSandMovements(openField(10, 6, 0, [{ x: 4, y: 2 }]), open)
    expect(blocked.accepted.some((move) => move.id === 'H' || move.id === 'B')).toBe(false)
    expect(moveDst('A', blocked.accepted)).toEqual({ x: 4, y: 1 })
    expect(moveDst('L', blocked.accepted)).toEqual({ x: 5, y: 1 })
    expect(placementOverlaps(open, blocked.accepted)).toEqual([])
    assertDependencies(open, blocked.accepted)
  })

  it('takes the next ranked candidate when two preferences cannot be satisfied together', () => {
    const slider = ranked('A', [{ x: 5, y: 1 }], [
      [{ x: 4, y: 1 }],
      [{ x: 6, y: 1 }],
    ])
    const wide = ranked('B', [
      { x: 3, y: 1 },
      { x: 4, y: 1 },
    ], [
      [{ x: 4, y: 1 }, { x: 5, y: 1 }],
      [{ x: 2, y: 1 }, { x: 3, y: 1 }],
    ])
    const intentions = [wide, slider]
    const result = resolveSandMovements(openField(10, 4), intentions, { diagnostics: true })
    expect(cellsOf('A', result.accepted)).toEqual([{ x: 6, y: 1 }])
    expect(cellsOf('B', result.accepted)).toEqual([
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ])
    expect(result.diagnostics!.passCount).toBeLessThanOrEqual(4)
    expect(placementOverlaps(intentions, result.accepted)).toEqual([])
    expect(fingerprint(result.accepted)).toBe(
      fingerprint(resolveSandMovements(openField(10, 4), [...intentions].reverse()).accepted),
    )
  })

  it('tries the next candidate after a dependency cycle stalls', () => {
    const field = openField(8, 6)
    const intentions = [
      ranked('a', [{ x: 2, y: 2 }], [[{ x: 3, y: 2 }]]),
      ranked('b', [{ x: 3, y: 2 }], [[{ x: 3, y: 3 }], [{ x: 4, y: 2 }]]),
      ranked('c', [{ x: 3, y: 3 }], [[{ x: 2, y: 3 }]]),
      ranked('d', [{ x: 2, y: 3 }], [[{ x: 2, y: 2 }]]),
    ]
    const { accepted, diagnostics } = resolveSandMovements(field, intentions, { diagnostics: true })
    expect(moveDst('b', accepted)).toEqual({ x: 4, y: 2 })
    expect(accepted.filter((move) => move.id !== 'b')).toEqual([])
    expect(diagnostics!.cycles.length).toBeGreaterThan(0)
    expect(diagnostics!.passCount).toBeLessThanOrEqual(4)
    expect(placementOverlaps(intentions, accepted)).toEqual([])
  })

  it('stays when a multi-cell contest is lost on a later footprint cell', () => {
    const field = openField(8, 6)
    const wide = ranked('wide', [
      { x: 2, y: 2 },
      { x: 2, y: 3 },
    ], [
      [{ x: 3, y: 2 }, { x: 3, y: 3 }],
      [{ x: 2, y: 1 }, { x: 2, y: 2 }],
    ])
    const rival = west('rival', 4, 3)
    let calls = 0
    const { accepted } = resolveSandMovements(field, [wide, rival], {
      shouldRemainStationary: ({ unit, lostContestTo }) => {
        calls += 1
        return unit.id === 'wide' && lostContestTo.id === 'rival'
      },
    })
    expect(calls).toBe(1)
    expect(moveDst('rival', accepted)).toEqual({ x: 3, y: 3 })
    expect(accepted.some((move) => move.id === 'wide')).toBe(false)
    expect(placementOverlaps([wide, rival], accepted)).toEqual([])
  })

  it('reports a shared cell when a move lands on a unit that stays', () => {
    const mover = east('p', 1, 1)
    const parked = stay('q', 2, 1)
    const overlaps = placementOverlaps([mover, parked], [{
      id: 'p',
      candidateIndex: 0,
      fromCells: [{ x: 1, y: 1 }],
      toCells: [{ x: 2, y: 1 }],
      movementCost: 1,
    }])
    expect(overlaps).toEqual(['2,1'])
  })

  it('keeps priority and dependencies stable across shuffles of a dense field', () => {
    const rng = createRng(formatSeed(44021))
    for (let trial = 0; trial < 6; trial++) {
      const tick = trial % 2
      const intentions: SandMovementIntention[] = []
      for (let y = 1; y <= 4; y++) {
        for (let x = 1; x <= 6; x++) {
          intentions.push(unitAt(`d${x}_${y}`, x, y, ((x + y) % 2) as 0 | 1, 1, [
            { x: 1, y: 0 },
            { x: -1, y: 0 },
            { x: 0, y: 1 },
            { x: 0, y: -1 },
          ]))
        }
      }
      intentions.push(footprintUnit('big', [
        { x: 8, y: 6 },
        { x: 9, y: 6 },
        { x: 8, y: 7 },
        { x: 9, y: 7 },
      ], 0))
      intentions.push(east('sup0', 10, 6))
      intentions.push(east('sup1', 10, 7))
      intentions.push(east('left', 13, 1))
      intentions.push(west('right', 15, 1))
      intentions.push(unitAt('upper', 16, 2, 0, 1, [{ x: 0, y: 1 }]))
      intentions.push(unitAt('lower', 16, 4, 0, 1, [{ x: 0, y: -1 }]))

      const field = openField(20, 10, tick)
      let previous = ''
      for (let shuffle = 0; shuffle < 4; shuffle++) {
        const order = intentions.slice()
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(rng.nextFloat() * (i + 1))
          const swap = order[i]!
          order[i] = order[j]!
          order[j] = swap
        }
        const { accepted, invalidReason } = resolveSandMovements(field, order, { diagnostics: true })
        expect(invalidReason).toBeUndefined()
        expect(placementOverlaps(intentions, accepted)).toEqual([])
        expect(moveDst('right', accepted)).toEqual({ x: 14, y: 1 })
        expect(moveDst('left', accepted)).toBeNull()
        expect(moveDst(tick === 0 ? 'upper' : 'lower', accepted)).toEqual({ x: 16, y: 3 })
        expect(moveDst(tick === 0 ? 'lower' : 'upper', accepted)).toBeNull()
        expect(cellsOf('big', accepted)).toEqual([
          { x: 9, y: 6 },
          { x: 10, y: 6 },
          { x: 9, y: 7 },
          { x: 10, y: 7 },
        ])
        expect(moveDst('sup0', accepted)).toEqual({ x: 11, y: 6 })
        expect(moveDst('sup1', accepted)).toEqual({ x: 11, y: 7 })
        assertDependencies(intentions, accepted)
        const next = fingerprint(accepted)
        if (previous) expect(next).toBe(previous)
        previous = next
      }
    }
  })
})

function cellsOf(id: string, accepted: readonly SandResolvedMove[]): SandCell[] | null {
  const move = accepted.find((item) => item.id === id)
  return move ? [...move.toCells] : null
}

function fingerprint(accepted: readonly SandResolvedMove[]): string {
  return accepted
    .map((move) => `${move.id}@${move.candidateIndex}:${move.toCells.map((cell) => `${cell.x},${cell.y}`).join('+')}`)
    .join(';')
}

function ranked(id: string, cells: readonly SandCell[], destinations: readonly (readonly SandCell[])[]): SandMovementIntention {
  return {
    id,
    side: 0,
    anchor: cells[0]!,
    occupiedCells: cells,
    movementBudget: 1,
    candidates: [
      ...destinations.map((destinationCells) => ({ destinationCells, movementCost: 1 })),
      { destinationCells: cells, movementCost: 0 },
    ],
  }
}

function assertDependencies(intentions: readonly SandMovementIntention[], accepted: readonly SandResolvedMove[]): void {
  const moved = new Map(accepted.map((move) => [String(move.id), move]))
  const origin = new Map<string, string>()
  for (const intention of intentions) {
    for (const cell of intention.occupiedCells) origin.set(`${cell.x},${cell.y}`, String(intention.id))
  }
  for (const move of accepted) {
    const retained = new Set(move.fromCells.map((cell) => `${cell.x},${cell.y}`))
    for (const cell of move.toCells) {
      const key = `${cell.x},${cell.y}`
      if (retained.has(key)) continue
      const ownerId = origin.get(key)
      if (!ownerId || ownerId === String(move.id)) continue
      const ownerMove = moved.get(ownerId)
      expect(ownerMove, `${move.id} entered ${key} held by ${ownerId}`).toBeTruthy()
      expect(ownerMove!.toCells.some((next) => next.x === cell.x && next.y === cell.y)).toBe(false)
    }
  }
}