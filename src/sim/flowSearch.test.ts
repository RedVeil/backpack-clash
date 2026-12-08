import { describe, expect, it } from 'vitest'
import { mapGeometry, traversalStepCost, type StepBuilding } from './flowSearch'

describe('map geometry', () => {
  it('stores east, west, south, north neighbors and reuses one table per size', () => {
    const map = mapGeometry(3, 2)
    expect(map.cells).toBe(6)
    expect(mapGeometry(3, 2)).toBe(map)
    expect(mapGeometry(4, 2)).not.toBe(map)
    // 0 1 2
    // 3 4 5
    expect([map.neighbors[0], map.neighbors[1], map.neighbors[2], map.neighbors[3]]).toEqual([1, -1, 3, -1])
    expect([map.neighbors[8], map.neighbors[9], map.neighbors[10], map.neighbors[11]]).toEqual([-1, 1, 5, -1])
    expect([map.neighbors[16], map.neighbors[17], map.neighbors[18], map.neighbors[19]]).toEqual([5, 3, -1, 1])
    expect(map.x[4]).toBe(1)
    expect(map.y[4]).toBe(1)
    expect(map.x[5]).toBe(2)
    expect(map.y[3]).toBe(1)
  })
})

describe('traversal step cost', () => {
  const smash = 4
  const avoid = 1000
  const keep = (side: 0 | 1, alive = true): StepBuilding => ({
    side,
    kind: 'keep',
    alive,
    lootTarget: false,
  })
  const wall = (side: 0 | 1): StepBuilding => ({
    side,
    kind: 'wall',
    alive: true,
    lootTarget: false,
  })
  const farm = (side: 0 | 1, lootTarget: boolean): StepBuilding => ({
    side,
    kind: 'farm',
    alive: true,
    lootTarget,
  })

  it('matches empty, friendly, goal, and break costs for each field', () => {
    expect(traversalStepCost('smash', 1, null, smash, avoid)).toBe(1)
    expect(traversalStepCost('smash', 1, keep(1, false), smash, avoid)).toBe(1)
    expect(traversalStepCost('smash', 1, wall(0), smash, avoid)).toBe(-1)
    expect(traversalStepCost('smash', 1, keep(1), smash, avoid)).toBe(-1)
    expect(traversalStepCost('smash', 1, wall(1), smash, avoid)).toBe(smash)
    expect(traversalStepCost('rush', 1, wall(1), smash, avoid)).toBe(-1)
    expect(traversalStepCost('rush', 1, keep(1), smash, avoid)).toBe(-1)
    expect(traversalStepCost('siege', 1, wall(1), smash, avoid)).toBe(-1)
    expect(traversalStepCost('siege', 1, null, smash, avoid)).toBe(1)
    expect(traversalStepCost('loot', 1, farm(1, true), smash, avoid)).toBe(-1)
    expect(traversalStepCost('loot', 1, wall(1), smash, avoid)).toBe(avoid)
    expect(traversalStepCost('loot', 1, farm(0, true), smash, avoid)).toBe(-1)
  })
})
