import { describe, expect, it } from 'vitest'
import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import { reflectCell, type Battlefield } from '..'
import { assemble, rectangle } from '../movement/testFixtures'
import { generateNavigationMasks, createNavigationMaskManager, NO_OPENING_DISTANCE } from '.'
import type { NavigationBuilding } from './types'
import { assemblePainted, navigationFixture } from './devFixtures'

const table = PROVISIONAL_TERRAIN_TABLE

function digest(masks: ReturnType<typeof generateNavigationMasks>): string {
  let hash = 2166136261
  const mix = (value: number) => { hash ^= value; hash = Math.imul(hash, 16777619) }
  for (const layer of [masks.physicalBlocked, masks.generalNavigable, masks.generalStrategicExclusion,
    masks.sides[0].navigable, masks.sides[0].advancePermitted,
    masks.sides[1].navigable, masks.sides[1].advancePermitted]) {
    for (let index = 0; index < layer.length; index++) mix(layer[index])
  }
  for (const layer of [masks.sides[0].openingDistanceUp, masks.sides[0].openingDistanceDown]) {
    for (let index = 0; index < layer.length; index++) mix(layer[index])
  }
  return (hash >>> 0).toString(16)
}

function indexAt(map: Battlefield, x: number, y: number): number {
  return map.indexOf({ x, y })!
}

describe('navigation masks', () => {
  it('marks empty grass battlefield as fully navigable on both sides', () => {
    const { battlefield } = navigationFixture('empty')
    const masks = generateNavigationMasks(battlefield, table, [])
    expect([...masks.physicalBlocked].some(Boolean)).toBe(false)
    expect([...masks.generalStrategicExclusion].some(Boolean)).toBe(false)
    expect([...masks.generalNavigable].every(Boolean)).toBe(true)
    expect(masks.diagnostics.bySide[0].forwardRouteExists).toBe(true)
    expect(masks.diagnostics.bySide[1].forwardRouteExists).toBe(true)
  })

  it('keeps lateral bypasses around a rock column and blocks rock tiles physically', () => {
    const { battlefield } = navigationFixture('rock-bypass')
    const masks = generateNavigationMasks(battlefield, table, [])
    const bypass = indexAt(battlefield, 6, 4)
    const rock = indexAt(battlefield, 7, 4)
    expect(masks.physicalBlocked[rock]).toBe(1)
    expect(masks.generalNavigable[bypass]).toBe(1)
    expect(masks.sides[0].advancePermitted[bypass]).toBe(1)
    expect(masks.sides[1].advancePermitted[bypass]).toBe(1)
  })

  it('treats water as a physical blocker', () => {
    const { battlefield } = navigationFixture('water-barrier')
    const masks = generateNavigationMasks(battlefield, table, [])
    const cell = indexAt(battlefield, 8, 4)
    expect(masks.physicalBlocked[cell]).toBe(1)
    expect(masks.generalNavigable[cell]).toBe(0)
  })

  it('excludes enclosed interior pockets from the general strategic mask', () => {
    const { battlefield } = navigationFixture('enclosed-pocket')
    const masks = generateNavigationMasks(battlefield, table, [])
    const interior = indexAt(battlefield, 8, 4)
    expect(masks.physicalBlocked[interior]).toBe(0)
    expect(masks.generalNavigable[interior]).toBe(0)
    expect(masks.generalStrategicExclusion[interior]).toBe(1)
    expect(masks.diagnostics.enclosedPocketCount).toBeGreaterThan(0)
  })

  it('removes narrow dead-end corridor cells strategically', () => {
    const { battlefield } = navigationFixture('dead-end-corridor')
    const masks = generateNavigationMasks(battlefield, table, [])
    const spur = indexAt(battlefield, 6, 2)
    const main = indexAt(battlefield, 6, 6)
    expect(masks.generalNavigable[main]).toBe(1)
    expect(masks.generalNavigable[spur]).toBe(0)
    expect(masks.generalStrategicExclusion[spur]).toBe(1)
  })

  it('removes multi-cell-wide dead-end entrances', () => {
    const { battlefield } = navigationFixture('wide-dead-end')
    const masks = generateNavigationMasks(battlefield, table, [])
    const wideBack = indexAt(battlefield, 8, 2)
    const wideBackRight = indexAt(battlefield, 9, 2)
    expect(masks.generalNavigable[wideBack]).toBe(0)
    expect(masks.generalNavigable[wideBackRight]).toBe(0)
  })

  it('blocks friendly buildings on side masks but ignores enemy buildings for preprocessing', () => {
    const { battlefield } = navigationFixture('empty')
    const cell = indexAt(battlefield, 4, 3)
    const buildings: NavigationBuilding[] = [
      { side: 0, cells: [cell] },
      { side: 1, cells: [indexAt(battlefield, 9, 3)] },
    ]
    const masks = generateNavigationMasks(battlefield, table, buildings)
    expect(masks.sides[0].navigable[cell]).toBe(0)
    expect(masks.sides[0].strategicExclusion[cell]).toBe(1)
    expect(masks.sides[1].navigable[cell]).toBe(1)
    const enemyOwn = indexAt(battlefield, 9, 3)
    expect(masks.sides[0].navigable[enemyOwn]).toBe(1)
    expect(masks.sides[1].navigable[enemyOwn]).toBe(0)
  })

  it('produces different directional exclusions on asymmetric terrain', () => {
    const { battlefield } = navigationFixture('asymmetric')
    const masks = generateNavigationMasks(battlefield, table, [])
    const northRock = indexAt(battlefield, 6, 2)
    const southOpen = indexAt(battlefield, 5, 9)
    expect(masks.sides[0].advancePermitted[northRock]).toBe(0)
    expect(masks.sides[1].advancePermitted[southOpen]).toBe(1)
  })

  it('mirrors battlefield geometry and exchanged sides', () => {
    const mapA = assemblePainted(14, 9, 12, 4, (x, y) => (x === 6 && y === 4 ? 'rock' : 'grass'))
    const mapB = assemblePainted(12, 9, 14, 4, (x, y, width) => (
      x === reflectCell(6, width) && y === 4 ? 'rock' : 'grass'
    ))
    const buildingA: NavigationBuilding = { side: 0, cells: [indexAt(mapA, 3, 2)] }
    const buildingB: NavigationBuilding = { side: 1, cells: [indexAt(mapB, reflectCell(3, mapB.width), 2)] }
    const masksA = generateNavigationMasks(mapA, table, [buildingA])
    const masksB = generateNavigationMasks(mapB, table, [buildingB])
    const rockA = indexAt(mapA, 6, 4)
    expect(mapA.terrainAtIndex(rockA)).toBe('rock')
    const buildingACell = [...buildingA.cells][0]!
    const buildingBCell = [...buildingB.cells][0]!
    expect(masksA.sides[0].navigable[buildingACell]).toBe(0)
    expect(masksB.sides[1].navigable[buildingBCell]).toBe(0)
  })

  it('opens a previously excluded passage after building destruction regenerates masks', () => {
    const base = assemble(rectangle(12, 7), rectangle(10, 7), 4, 7)
    const doorway = indexAt(base, 5, 3)
    const alive: NavigationBuilding = { side: 0, cells: [doorway, indexAt(base, 6, 3)] }
    const destroyed: NavigationBuilding = { side: 0, cells: [doorway, indexAt(base, 6, 3)], alive: false }
    const blocked = generateNavigationMasks(base, table, [alive], 1)
    const opened = generateNavigationMasks(base, table, [destroyed], 2)
    expect(blocked.sides[0].navigable[doorway]).toBe(0)
    expect(opened.sides[0].navigable[doorway]).toBe(1)
  })

  it('computes lateral opening distances without crossing blocked cells', () => {
    const { battlefield } = navigationFixture('rock-bypass')
    const masks = generateNavigationMasks(battlefield, table, [])
    const cell = indexAt(battlefield, 6, 4)
    expect(masks.sides[0].openingDistanceUp[cell]).toBeGreaterThan(0)
    const blockedNeighbor = indexAt(battlefield, 7, 4)
    expect(masks.sides[0].openingDistanceUp[blockedNeighbor]).toBe(NO_OPENING_DISTANCE)
  })

  it('exposes diagnostics when no strict forward route exists', () => {
    const battlefield = assemblePainted(4, 5, 4, 2, (x) => (x === 4 || x === 5 ? 'water' : 'grass'))
    const masks = generateNavigationMasks(battlefield, table, [])
    expect(masks.diagnostics.bySide[0].forwardRouteExists).toBe(false)
  })

  it('generates identical masks for repeated runs', () => {
    const { battlefield, buildings } = navigationFixture('wide-dead-end')
    expect(digest(generateNavigationMasks(battlefield, table, buildings, 1)))
      .toBe(digest(generateNavigationMasks(battlefield, table, buildings, 1)))
  })

  it('respects battlefield boundaries via physical blocking only on interior cells', () => {
    const { battlefield } = navigationFixture('empty')
    const masks = generateNavigationMasks(battlefield, table, [])
    const corner = indexAt(battlefield, 0, 0)
    expect(masks.physicalBlocked[corner]).toBe(0)
    expect(masks.generalNavigable[corner]).toBe(1)
  })

  it('does not depend on living unit occupancy', () => {
    const { battlefield } = navigationFixture('empty')
    const baseline = generateNavigationMasks(battlefield, table, [], 1)
    expect(digest(baseline)).toBe(digest(generateNavigationMasks(battlefield, table, [], 1)))
    const unitCell = indexAt(battlefield, 4, 4)
    const withBuildingOnly = generateNavigationMasks(battlefield, table, [{ side: 0, cells: [unitCell] }], 1)
    expect(digest(withBuildingOnly)).not.toBe(digest(baseline))
    expect(withBuildingOnly.sides[1].navigable[unitCell]).toBe(1)
  })

  it('regenerates from topology revisions through the manager lifecycle', () => {
    const { battlefield } = navigationFixture('empty')
    const manager = createNavigationMaskManager(battlefield, table)
    const first = manager.initialize([])
    const second = manager.regenerate([], 2)
    expect(second.revision).toBe(2)
    expect(digest(first)).toBe(digest(second))
    expect(() => manager.regenerate([], 1)).toThrow(/revision/i)
  })
})