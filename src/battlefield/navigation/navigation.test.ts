import { describe, expect, it } from 'vitest'
import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import { reflectCell, type Battlefield } from '..'
import {
  generateNavigationMasks, createNavigationMaskManager, NO_OPENING_DISTANCE,
  ordinaryAdvancePermitted,
} from '.'
import type { NavigationBuilding, NavigationMaskLayers } from './types'
import { assemblePainted, navigationFixture } from './devFixtures'

const table = PROVISIONAL_TERRAIN_TABLE

function indexAt(map: Battlefield, x: number, y: number): number {
  return map.indexOf({ x, y })!
}

function reflectGrid(bytes: Uint8Array, width: number): Uint8Array {
  const reflected = new Uint8Array(bytes.length)
  for (let index = 0; index < bytes.length; index++) {
    const x = index % width
    const y = Math.floor(index / width)
    const target = y * width + reflectCell(x, width)
    reflected[target] = bytes[index]
  }
  return reflected
}

function reflectInt16(bytes: Int16Array, width: number): Int16Array {
  const reflected = new Int16Array(bytes.length)
  for (let index = 0; index < bytes.length; index++) {
    const x = index % width
    const y = Math.floor(index / width)
    const target = y * width + reflectCell(x, width)
    reflected[target] = bytes[index]
  }
  return reflected
}

function expectSameMask(a: Uint8Array, b: Uint8Array): void {
  expect([...a]).toEqual([...b])
}

function digest(masks: NavigationMaskLayers): string {
  let hash = 2166136261
  const mix = (value: number) => { hash ^= value; hash = Math.imul(hash, 16777619) }
  for (const layer of [
    masks.physicalBlocked, masks.enclosed, masks.generalNavigable, masks.generalStrategicExclusion,
    masks.sides[0].friendlyBuildingBlocked, masks.sides[0].directionalExclusion, masks.sides[0].advancePermitted,
    masks.sides[1].advancePermitted,
  ]) {
    for (let index = 0; index < layer.length; index++) mix(layer[index])
  }
  return (hash >>> 0).toString(16)
}

describe('navigation masks', () => {
  it('marks empty grass battlefield as fully navigable on both sides', () => {
    const { battlefield } = navigationFixture('empty')
    const masks = generateNavigationMasks(battlefield, table, [])
    expect([...masks.physicalBlocked].some(Boolean)).toBe(false)
    expect([...masks.generalStrategicExclusion].some(Boolean)).toBe(false)
    expect([...masks.generalNavigable].every(Boolean)).toBe(true)
    expect(masks.diagnostics.bySide[0].forwardRouteExists).toBe(true)
    expect(ordinaryAdvancePermitted(masks, 0)).toBe(masks.sides[0].advancePermitted)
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
    expect(masks.enclosed[interior]).toBe(1)
    expect(masks.generalNavigable[interior]).toBe(0)
    expect(masks.generalStrategicExclusion[interior]).toBe(1)
  })

  it('preserves the main highway when a long narrow spur branch is present', () => {
    const { battlefield } = navigationFixture('main-with-spur')
    const masks = generateNavigationMasks(battlefield, table, [])
    const spurTip = indexAt(battlefield, 9, 1)
    const highwayWest = indexAt(battlefield, 4, 8)
    const highwayEast = indexAt(battlefield, 16, 8)
    expect(masks.sides[0].advancePermitted[highwayWest]).toBe(1)
    expect(masks.sides[0].advancePermitted[highwayEast]).toBe(1)
    expect(masks.generalNavigable[highwayWest]).toBe(1)
    expect(masks.generalNavigable[spurTip]).toBe(1)
    expect(masks.sides[0].advancePermitted[spurTip]).toBe(1)
  })

  it('keeps a valid narrow chokepoint connecting both sides', () => {
    const { battlefield } = navigationFixture('narrow-choke')
    const masks = generateNavigationMasks(battlefield, table, [])
    const choke = indexAt(battlefield, 9, 3)
    expect(masks.physicalBlocked[choke]).toBe(0)
    expect(masks.generalNavigable[choke]).toBe(1)
    expect(masks.sides[0].advancePermitted[choke]).toBe(1)
    expect(masks.sides[1].advancePermitted[choke]).toBe(1)
  })

  it('never removes the main route on wide dead-end fixtures under repeated generation', () => {
    const { battlefield } = navigationFixture('wide-dead-end')
    const highway = indexAt(battlefield, 4, 8)
    const before = generateNavigationMasks(battlefield, table, [], 1)
    const after = generateNavigationMasks(battlefield, table, [], 2)
    for (const masks of [before, after]) {
      expect(masks.generalNavigable[highway]).toBe(1)
      expect(masks.sides[0].advancePermitted[highway]).toBe(1)
    }
  })

  it('preserves multiple interacting spur branches without deleting the highway', () => {
    const { battlefield } = navigationFixture('multi-spur')
    const masks = generateNavigationMasks(battlefield, table, [])
    for (const x of [4, 12, 18]) {
      const highway = indexAt(battlefield, x, 10)
      expect(masks.generalNavigable[highway]).toBe(1)
      expect(masks.sides[0].advancePermitted[highway]).toBe(1)
    }
  })

  it('blocks friendly buildings only in preprocessing and keeps enemy buildings transparent', () => {
    const { battlefield } = navigationFixture('empty')
    const cell = indexAt(battlefield, 4, 3)
    const buildings: NavigationBuilding[] = [
      { side: 0, cells: [cell] },
      { side: 1, cells: [indexAt(battlefield, 9, 3)] },
    ]
    const masks = generateNavigationMasks(battlefield, table, buildings)
    expect(masks.sides[0].navigable[cell]).toBe(0)
    expect(masks.sides[0].friendlyBuildingBlocked[cell]).toBe(1)
    expect(masks.sides[0].advancePermitted[cell]).toBe(0)
    const enemyOwn = indexAt(battlefield, 9, 3)
    expect(masks.sides[0].navigable[enemyOwn]).toBe(1)
    expect(masks.sides[0].friendlyBuildingBlocked[enemyOwn]).toBe(0)
    expect(masks.sides[1].friendlyBuildingBlocked[enemyOwn]).toBe(1)
  })

  it('creates inaccessible player alleys from friendly buildings and opens them after destruction', () => {
    const battlefield = assemblePainted(14, 7, 12, 4, (x, y) => {
      if (y === 1 && x >= 5 && x <= 7) return 'rock'
      if (y === 5 && x >= 5 && x <= 7) return 'rock'
      if (x === 4 && y >= 2 && y <= 4) return 'rock'
      return 'grass'
    })
    const left = indexAt(battlefield, 5, 3)
    const center = indexAt(battlefield, 6, 3)
    const right = indexAt(battlefield, 7, 3)
    const wall: NavigationBuilding = {
      side: 0,
      cells: [left, right, indexAt(battlefield, 5, 2), indexAt(battlefield, 7, 2), indexAt(battlefield, 5, 4), indexAt(battlefield, 7, 4)],
    }
    const blocked = generateNavigationMasks(battlefield, table, [wall], 1)
    expect(blocked.sides[0].navigable[center]).toBe(1)
    expect(blocked.sides[0].advancePermitted[center]).toBe(0)
    const opened = generateNavigationMasks(battlefield, table, [{ ...wall, alive: false }], 2)
    expect(opened.sides[0].navigable[center]).toBe(1)
    expect(opened.sides[0].advancePermitted[center]).toBe(1)
    expect(opened.sides[0].advancePermitted[left]).toBe(1)
    expect(opened.sides[0].advancePermitted[right]).toBe(1)
  })

  it('produces different directional exclusions on asymmetric terrain', () => {
    const { battlefield } = navigationFixture('asymmetric')
    const masks = generateNavigationMasks(battlefield, table, [])
    const northRock = indexAt(battlefield, 6, 2)
    const southOpen = indexAt(battlefield, 5, 9)
    expect(masks.sides[0].advancePermitted[northRock]).toBe(0)
    expect(masks.sides[0].advancePermitted[southOpen]).toBe(1)
  })

  it('counts spawn positions located in general exclusion regions', () => {
    const { battlefield } = navigationFixture('enclosed-pocket')
    const spawn = indexAt(battlefield, 8, 4)
    const masks = generateNavigationMasks(battlefield, table, [], 1, [spawn])
    expect(masks.sides[0].advancePermitted[spawn]).toBe(0)
    expect(masks.diagnostics.bySide[0].spawnExcludedCount).toBe(1)
  })

  it('mirrors complete reflected advance masks and opening distances on a symmetric battlefield', () => {
    const map = assemblePainted(14, 9, 14, 4, (x, y) => {
      if (y !== 4) return 'grass'
      if (x === 15 || x === 16) return 'rock'
      return 'grass'
    })
    const masks = generateNavigationMasks(map, table, [])
    const width = map.width
    expectSameMask(reflectGrid(masks.physicalBlocked, width), masks.physicalBlocked)
    expectSameMask(reflectGrid(masks.sides[0].advancePermitted, width), masks.sides[1].advancePermitted)
    expect([...reflectInt16(masks.sides[0].openingDistanceUp, width)]).toEqual([...masks.sides[1].openingDistanceUp])
    expect([...reflectInt16(masks.sides[0].openingDistanceDown, width)]).toEqual([...masks.sides[1].openingDistanceDown])

    const building: NavigationBuilding = { side: 0, cells: [indexAt(map, 3, 2)] }
    const buildingMirror: NavigationBuilding = { side: 1, cells: [indexAt(map, reflectCell(3, width), 2)] }
    const built = generateNavigationMasks(map, table, [building, buildingMirror])
    expectSameMask(
      reflectGrid(built.sides[0].friendlyBuildingBlocked, width),
      built.sides[1].friendlyBuildingBlocked,
    )
    expectSameMask(reflectGrid(built.sides[0].advancePermitted, width), built.sides[1].advancePermitted)
  })

  it('computes lateral opening distances without crossing blocked cells', () => {
    const { battlefield } = navigationFixture('rock-bypass')
    const masks = generateNavigationMasks(battlefield, table, [])
    const cell = indexAt(battlefield, 6, 4)
    expect(masks.sides[0].openingDistanceUp[cell]).toBeGreaterThan(0)
    const rock = indexAt(battlefield, 7, 4)
    expect(masks.sides[0].openingDistanceUp[rock]).toBe(NO_OPENING_DISTANCE)
  })

  it('exposes diagnostics when no strict forward route exists', () => {
    const battlefield = assemblePainted(4, 5, 4, 2, (x) => (x === 4 || x === 5 ? 'water' : 'grass'))
    const masks = generateNavigationMasks(battlefield, table, [])
    expect(masks.diagnostics.bySide[0].forwardRouteExists).toBe(false)
  })

  it('generates identical masks for repeated runs', () => {
    const { battlefield, buildings } = navigationFixture('multi-spur')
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

  it('does not read living unit occupancy', () => {
    const { battlefield } = navigationFixture('empty')
    const baseline = generateNavigationMasks(battlefield, table, [], 1)
    const withBuilding = generateNavigationMasks(battlefield, table, [{ side: 0, cells: [indexAt(battlefield, 4, 4)] }], 1)
    expect(digest(withBuilding)).not.toBe(digest(baseline))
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