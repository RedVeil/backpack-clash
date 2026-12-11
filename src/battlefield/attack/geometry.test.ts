import { describe, expect, it } from 'vitest'
import {
  canMeleeStrikeFootprints,
  canMeleeStrikePair,
  withinRangedAttackDistance,
} from './geometry'

const policy = (occupied: readonly string[], blocked: readonly string[] = []) => ({
  blocksTile(x: number, y: number) {
    return blocked.includes(`${x},${y}`)
  },
  unitOn(x: number, y: number) {
    return occupied.includes(`${x},${y}`)
  },
})

describe('attack geometry', () => {
  it('allows orthogonal melee at range one and rejects diagonals', () => {
    const p = policy([])
    expect(canMeleeStrikePair({ x: 0, y: 0 }, { x: 1, y: 0 }, 1, p)).toBe(true)
    expect(canMeleeStrikePair({ x: 0, y: 0 }, { x: 1, y: 1 }, 1, p)).toBe(false)
  })

  it('rejects melee across a vacant intermediate tile', () => {
    const p = policy([])
    expect(canMeleeStrikePair({ x: 0, y: 0 }, { x: 2, y: 0 }, 2, p)).toBe(false)
    expect(
      canMeleeStrikeFootprints([{ x: 0, y: 0 }], [{ x: 2, y: 0 }], 2, p),
    ).toBe(false)
  })

  it('allows extended melee when an intermediate tile is occupied by a unit', () => {
    const p = policy(['1,0'])
    expect(canMeleeStrikePair({ x: 0, y: 0 }, { x: 2, y: 0 }, 2, p)).toBe(true)
  })

  it('blocks extended melee through hard obstruction tiles', () => {
    const p = policy(['1,0'], ['1,0'])
    expect(canMeleeStrikePair({ x: 0, y: 0 }, { x: 2, y: 0 }, 2, p)).toBe(false)
  })

  it('uses inclusive Euclidean cell distance for ranged limits', () => {
    expect(withinRangedAttackDistance([{ x: 0, y: 0 }], [{ x: 3, y: 0 }], 3)).toBe(true)
    expect(withinRangedAttackDistance([{ x: 0, y: 0 }], [{ x: 4, y: 0 }], 3)).toBe(false)
    expect(withinRangedAttackDistance([{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 4, y: 0 }], 3)).toBe(true)
  })
})