import { describe, expect, it } from 'vitest'
import type { UnitKind, UnitOrder, UnitRole } from '../balance'
import { createLegacyTargetingGrid, nearestFoeForRegression } from './fight'

function stubGuard(side: 0 | 1, x: number, y: number, order: UnitOrder = 'smash') {
  return {
    side,
    kind: 'guard' as UnitKind,
    role: 'hq' as UnitRole,
    order,
    peelToUnits: true,
    attackBuildings: true,
    attackRange: 1,
    acquisitionRange: 3,
    attackKind: 'melee' as const,
    cell: { x, y },
    x: x + 0.5,
    y: y + 0.5,
    hp: 55,
    cooldown: 0,
    speed: 9,
    damage: 10,
    interval: 1,
    moveAcc: 0,
  }
}

describe('legacy nearestFoe', () => {
  it('selects the nearest eligible foe, not the last eligible one within range', () => {
    const grid = createLegacyTargetingGrid()
    const archer = stubGuard(0, 10, 10)
    const far = stubGuard(1, 20, 10)
    const near = stubGuard(1, 13, 10)
    grid.units.push(archer, far, near)
    expect(nearestFoeForRegression(grid, archer, 15, false)).toBe(near)
  })

  it('tightens bestDist so farther candidates are rejected after a nearer foe is found', () => {
    const grid = createLegacyTargetingGrid()
    const seeker = stubGuard(0, 0, 0)
    const mid = stubGuard(1, 3, 0)
    const close = stubGuard(1, 2, 0)
    grid.units.push(seeker, mid, close)
    expect(nearestFoeForRegression(grid, seeker, 10, false)).toBe(close)
  })

  it('breaks equal-distance ties by iteration order', () => {
    const grid = createLegacyTargetingGrid()
    const seeker = stubGuard(0, 10, 10)
    const tieA = stubGuard(1, 13, 10)
    const tieB = stubGuard(1, 10, 13)
    grid.units.push(seeker, tieA, tieB)
    expect(nearestFoeForRegression(grid, seeker, 5, false)).toBe(tieB)
    grid.units.length = 0
    grid.units.push(seeker, tieB, tieA)
    expect(nearestFoeForRegression(grid, seeker, 5, false)).toBe(tieA)
  })
})