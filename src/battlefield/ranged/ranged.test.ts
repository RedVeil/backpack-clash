import { describe, expect, it } from 'vitest'
import { assembleBattlefield, BATTLEFIELD_LIMITS, reflectCell, reflectPoint } from '..'
import { evaluateRangedShot, PROVISIONAL_TERRAIN_TABLE, validateApprovedTerrainRules } from '../../terrain'
import { legacySquareTerritory, type Coord } from '../../territory'
import {
  checkRangedBuildings,
  checkRangedEligibility,
  checkRangedTerrain,
  findRangedBuildingTarget,
  findRangedBuildingTargetInRange,
  PROVISIONAL_FOREST_POLICY,
  RAY_SUBTILES_PER_TILE,
  rangedCellCenter,
  rangedFootprintEndpoints,
  traverseRangedTiles,
  type RangedBuilding,
  type RangedBuildingRules,
  type RangedEndpoint,
  type RangedRay,
  type RangedTileRole,
} from '.'

const terrainRules = { table: PROVISIONAL_TERRAIN_TABLE, forestPolicy: PROVISIONAL_FOREST_POLICY } as const
const emptyBuildings: RangedBuildingRules = { buildingAt: () => undefined, shooterSide: 0 }
const point = (x: number, y: number) => ({ x, y })
const ray = (ax: number, ay: number, bx: number, by: number): RangedRay => ({
  origin: rangedCellCenter(point(ax, ay)),
  target: rangedCellCenter(point(bx, by)),
})

function field(neutralTiles = 6, minHeight = 5, terrain: readonly ('grass' | 'water' | 'forest' | 'rock')[] = []) {
  const result = assembleBattlefield(legacySquareTerritory(1), legacySquareTerritory(1), {
    neutralTiles, minHeight, ...BATTLEFIELD_LIMITS,
  })
  if (!result.ok) throw new Error(result.message)
  const map = result.battlefield
  const assigned = map.withNeutralTerrain(terrain.map((kind, x) => ({ index: map.width + x + 1, terrain: kind })))
  if (!assigned.ok) throw new Error(assigned.message)
  return assigned.battlefield
}

function trace(grid: { width: number; height: number }, shot: RangedRay) {
  const visited: [number, RangedTileRole][] = []
  expect(traverseRangedTiles(grid, shot, (index, role) => { visited.push([index, role]) })).toBe('complete')
  return visited
}

describe('terrain sight', () => {
  it('uses the approved table and keeps movement blockers independent', () => {
    expect(validateApprovedTerrainRules(terrainRules.table)).toEqual({ ok: true })
    const shot = ray(1, 1, 6, 1)
    expect(checkRangedEligibility(field(), shot, terrainRules, emptyBuildings)).toEqual({ eligible: true })
    expect(checkRangedTerrain(field(6, 5, ['water', 'water', 'water']), shot, terrainRules)).toEqual({ eligible: true })
    expect(checkRangedTerrain(field(6, 5, ['water', 'rock']), shot, terrainRules)).toEqual({
      eligible: false, reason: 'terrain', index: 10, role: 'intermediate', terrain: 'rock',
    })
    const rock = field(6, 5, ['rock'])
    expect(checkRangedTerrain(rock, shot, terrainRules)).toMatchObject({ role: 'origin', terrain: 'rock' })
    expect(checkRangedTerrain(rock, { origin: shot.target, target: shot.origin }, terrainRules))
      .toMatchObject({ role: 'target', terrain: 'rock' })
  })

  it('lets only the exact forest origin shoot out under the provisional policy', () => {
    const forest = field(6, 5, ['forest', 'grass', 'forest', 'forest'])
    expect(checkRangedTerrain(forest, ray(1, 1, 2, 1), terrainRules)).toEqual({ eligible: true })
    expect(checkRangedTerrain(forest, ray(2, 1, 1, 1), terrainRules)).toMatchObject({ role: 'target', terrain: 'forest' })
    expect(checkRangedTerrain(forest, ray(2, 1, 5, 1), terrainRules)).toMatchObject({ role: 'intermediate', terrain: 'forest' })
    expect(checkRangedTerrain(forest, ray(1, 1, 3, 1), terrainRules)).toMatchObject({ role: 'target', terrain: 'forest' })
    expect(checkRangedTerrain(forest, ray(3, 1, 4, 1), terrainRules)).toMatchObject({ role: 'target', terrain: 'forest' })
    expect(checkRangedTerrain(forest, ray(3, 1, 5, 1), terrainRules)).toMatchObject({ role: 'intermediate', terrain: 'forest' })
    expect(checkRangedTerrain(forest, ray(1, 1, 1, 1), terrainRules)).toMatchObject({ role: 'target', terrain: 'forest' })
    expect(evaluateRangedShot(terrainRules.table, ['forest', 'forest'])).toMatchObject({
      result: 'unresolved', reason: 'origin-and-target-directional',
    })
    expect(evaluateRangedShot(terrainRules.table, ['forest', 'forest', 'grass'])).toMatchObject({
      result: 'unresolved', reason: 'consecutive-directional',
    })

    const edge: RangedEndpoint = { x: 2, y: 1.5, cell: point(2, 1) }
    expect(checkRangedTerrain(forest, { origin: edge, target: rangedCellCenter(point(2, 0)) }, terrainRules))
      .toMatchObject({ role: 'intermediate', terrain: 'forest', index: 9 })
  })

  it('blocks on corner-touching obstacles and stops before farther occupants', () => {
    const battlefield = field(6, 5, ['rock'])
    const shot = ray(0, 1, 2, 3) // (1,1) is touched only at (1,2).
    const lookedUp: number[] = []
    const buildings = { ...emptyBuildings, buildingAt: (index: number) => { lookedUp.push(index); return null } }
    expect(checkRangedEligibility(battlefield, shot, terrainRules, buildings)).toEqual({
      eligible: false, reason: 'terrain', index: 9, role: 'intermediate', terrain: 'rock',
    })
    expect(lookedUp).toEqual([8])
  })
})

describe('building sight', () => {
  const battlefield = field()
  const wall: RangedBuilding = { side: 0, id: 'wall', isWall: true, alive: true }
  const ordinary = { side: 0, id: 'tower', isWall: false, alive: true } as const

  function occupancy(...footprints: { building: RangedBuilding; cells: readonly Coord[] }[]) {
    const occupied = new Map<number, RangedBuilding>()
    for (const { building, cells } of footprints) {
      for (const cell of cells) occupied.set(battlefield.indexOf(cell)!, building)
    }
    return { occupied, rules: { shooterSide: 0, buildingAt: (index) => occupied.get(index) } satisfies RangedBuildingRules }
  }

  it('skips friendly walls only when enabled, and ignores a stale reference to a dead wall', () => {
    const liveWall = { ...wall }
    const { occupied, rules } = occupancy({ building: liveWall, cells: [point(2, 1)] })
    const shot = ray(1, 1, 5, 1)
    expect(checkRangedBuildings(battlefield, shot, rules)).toMatchObject({ reason: 'building', index: 10 })
    expect(checkRangedBuildings(battlefield, shot, { ...rules, shootOverFriendlyWalls: true })).toEqual({ eligible: true })
    expect(checkRangedBuildings(battlefield, shot, { ...rules, shooterSide: 1, shootOverFriendlyWalls: true }))
      .toMatchObject({ reason: 'building', building: { side: 0, id: 'wall' } })
    liveWall.alive = false
    expect(occupied.get(10)).toBe(liveWall)
    expect(checkRangedBuildings(battlefield, shot, rules)).toEqual({ eligible: true })
    occupied.set(10, ordinary)
    expect(checkRangedBuildings(battlefield, shot, { ...rules, shootOverFriendlyWalls: true }))
      .toMatchObject({ reason: 'building', building: { side: 0, id: 'tower' } })
  })

  it('leaves the unoccupied corner of an irregular footprint open', () => {
    const { rules } = occupancy({ building: ordinary, cells: [point(2, 1), point(3, 1), point(2, 2)] })
    expect(checkRangedBuildings(battlefield, ray(3, 2, 6, 2), rules)).toEqual({ eligible: true })
    expect(checkRangedBuildings(battlefield, ray(1, 2, 6, 2), rules)).toMatchObject({
      reason: 'building', index: 18, role: 'intermediate',
    })
  })

  it('supports alternative occupied-cell targets and side-scoped endpoint exceptions across the footprint', () => {
    const target = { ...ordinary, side: 1 } as const // Same id as origin, as in a mirrored city.
    const targetCells = [point(4, 2), point(5, 2), point(4, 3)]
    const { rules } = occupancy(
      { building: ordinary, cells: [point(0, 2), point(1, 2)] },
      { building: wall, cells: [point(3, 2)] },
      { building: target, cells: targetCells },
    )
    const shot = ray(0, 2, 5, 2)
    expect(checkRangedBuildings(battlefield, shot, { ...rules, targetBuilding: target }))
      .toMatchObject({ reason: 'building', role: 'origin', building: { side: 0 } })
    expect(checkRangedBuildings(battlefield, shot, { ...rules, originBuilding: ordinary, shootOverFriendlyWalls: true }))
      .toMatchObject({ reason: 'building', role: 'intermediate', building: { side: 1 } })
    expect(checkRangedBuildings(battlefield, shot, {
      ...rules, originBuilding: ordinary, targetBuilding: target, shootOverFriendlyWalls: true,
    })).toEqual({ eligible: true })

    const results = targetCells.map((cell) => checkRangedEligibility(
      battlefield, { origin: shot.origin, target: rangedCellCenter(cell) }, terrainRules,
      { ...rules, originBuilding: ordinary, targetBuilding: target },
    ).eligible)
    expect(results).toEqual([false, false, true])
    const liveTarget = { ...target, cells: targetCells }
    const source = { ...rules, originBuilding: ordinary }
    expect(findRangedBuildingTarget(battlefield, shot.origin, liveTarget, terrainRules, source))
      .toEqual({ x: 4.5, y: 3.5, cell: point(4, 3) })
    expect(findRangedBuildingTarget(battlefield, shot.origin, { ...liveTarget, alive: false }, terrainRules, source))
      .toBeUndefined()
    const changed = battlefield.withNeutralTerrain([{ index: battlefield.indexOf(point(4, 3))!, terrain: 'forest' }])
    if (!changed.ok) throw new Error(changed.message)
    expect(findRangedBuildingTarget(changed.battlefield, shot.origin, liveTarget, terrainRules, source)).toBeUndefined()

    const nearObstructed = findRangedBuildingTargetInRange(
      battlefield,
      { x: 0.5, y: 2.5, cell: point(0, 2) },
      liveTarget,
      6,
      terrainRules,
      source,
    )
    expect(nearObstructed?.cell).toEqual(point(4, 3))
    const beyondRange = findRangedBuildingTargetInRange(
      battlefield,
      { x: 0.5, y: 2.5, cell: point(0, 2) },
      liveTarget,
      2,
      terrainRules,
      source,
    )
    expect(beyondRange).toBeUndefined()

    expect(checkRangedBuildings(battlefield, ray(3, 3, 4, 3), rules))
      .toMatchObject({ reason: 'building', role: 'target', building: { side: 1 } })
  })

  it('orders equal-centroid candidates by local column even when footprint arrays arrive reversed', () => {
    const cells = [point(2, 0), point(3, 0), point(2, 1), point(3, 1)]
    const width = battlefield.width
    const mirrored = cells.map(cell => point(reflectCell(cell.x, width), cell.y)).reverse()
    expect(rangedFootprintEndpoints(cells, 0).map(({ cell }) => cell)).toEqual(cells)
    expect(rangedFootprintEndpoints(mirrored, 1).map(({ cell }) => cell)).toEqual([...mirrored].reverse())
  })
})

describe('supercover traversal', () => {
  it('visits both sides of an exact diagonal corner and handles reversed traversal', () => {
    const grid = { width: 4, height: 4 }
    expect(trace(grid, ray(0, 0, 1, 1))).toEqual([
      [0, 'origin'], [1, 'intermediate'], [4, 'intermediate'], [5, 'target'],
    ])
    expect(trace(grid, ray(1, 1, 0, 0))).toEqual([
      [5, 'origin'], [4, 'intermediate'], [1, 'intermediate'], [0, 'target'],
    ])
  })

  it('visits both strips on a shared edge and clips an outside strip on the field boundary', () => {
    const grid = { width: 3, height: 2 }
    expect(trace(grid, {
      origin: { x: 0, y: 1, cell: point(0, 0) }, target: { x: 3, y: 1, cell: point(2, 1) },
    })).toEqual([
      [3, 'intermediate'], [0, 'origin'], [4, 'intermediate'], [1, 'intermediate'],
      [5, 'target'], [2, 'intermediate'],
    ])
    expect(trace(grid, { origin: point(3, 0), target: point(3, 2) })).toEqual([[2, 'origin'], [5, 'target']])
    expect(trace(grid, ray(2, 1, 2, 1))).toEqual([[5, 'both']])
  })

  it('rejects invalid and ambiguous endpoints before visiting any tiles', () => {
    const grid = field()
    const visit = () => { throw new Error('must validate both endpoints first') }
    const origin = point(0.5, 1.5)
    expect(traverseRangedTiles(grid, { origin: point(-0.1, 0.5), target: origin }, visit)).toBe('invalid-origin')
    expect(traverseRangedTiles(grid, { origin, target: point(NaN, 1.5) }, visit)).toBe('invalid-target')
    expect(traverseRangedTiles(grid, { origin, target: point(2, 1.5) }, visit)).toBe('invalid-target')
    expect(traverseRangedTiles(grid, { origin, target: { x: 2, y: 1.5, cell: point(0, 1) } }, visit))
      .toBe('invalid-target')
    expect(checkRangedEligibility(grid, { origin, target: point(2, 1.5) }, terrainRules, emptyBuildings))
      .toEqual({ eligible: false, reason: 'invalid-target' })
  })

  it('uses the occupied cell at an edge transition and reflects the point and anchor separately', () => {
    const battlefield = field(6, 5, ['forest'])
    const mirror = field(6, 5, ['grass', 'grass', 'grass', 'grass', 'grass', 'forest'])
    const width = battlefield.width
    const origin = { x: 2, y: 1.5, cell: point(1, 1) }
    const target = rangedCellCenter(point(4, 1))
    expect(checkRangedTerrain(battlefield, { origin, target }, terrainRules)).toEqual({ eligible: true })
    expect(checkRangedTerrain(mirror, {
      origin: { x: reflectPoint(origin.x, width), y: origin.y, cell: point(reflectCell(origin.cell.x, width), 1) },
      target: point(reflectPoint(target.x, width), target.y),
    }, terrainRules)).toEqual({ eligible: true })
    expect(checkRangedTerrain(battlefield, { origin: { ...origin, cell: point(2, 1) }, target }, terrainRules))
      .toMatchObject({ reason: 'terrain', role: 'intermediate', terrain: 'forest' })
  })

  it('reflects binary half-subtile ties consistently', () => {
    const grid = { width: 6, height: 4 }
    const offset = 0.5 / RAY_SUBTILES_PER_TILE
    const origin = point(0.5 + offset + Number.EPSILON, 0.5 + offset)
    const target = point(3.5 - offset, 3.5 - offset)
    expect(trace(grid, { origin, target })).toEqual(trace(grid, ray(0, 0, 3, 3)))
    expect(trace(grid, { origin: { ...origin, x: grid.width - origin.x }, target: { ...target, x: grid.width - target.x } }))
      .toEqual(trace(grid, ray(5, 0, 2, 3)))
  })

  it('keeps eligibility and obstruction indices reflected when terrain and sides swap', () => {
    const map = field(6, 5, ['forest', 'grass', 'grass', 'grass', 'grass', 'water'])
    const reflected = field(6, 5, ['water', 'grass', 'grass', 'grass', 'grass', 'forest'])
    const wall = { id: 'wall', side: 0, isWall: true, alive: true } as const
    const enemy = { id: 'keep', side: 1, isWall: false, alive: true } as const
    const original = {
      shooterSide: 0, shootOverFriendlyWalls: true,
      buildingAt: (i) => i === 10 ? wall : i === 13 ? enemy : null,
    } satisfies RangedBuildingRules
    const mirror = {
      shooterSide: 1, shootOverFriendlyWalls: true,
      buildingAt: (i) => i === 13 ? { ...wall, side: 1 } : i === 10 ? { ...enemy, side: 0 } : null,
    } satisfies RangedBuildingRules
    expect(checkRangedEligibility(map, ray(1, 1, 6, 1), terrainRules, original)).toMatchObject({
      reason: 'building', index: 13, role: 'intermediate', building: { id: 'keep', side: 1 },
    })
    expect(checkRangedEligibility(reflected, ray(6, 1, 1, 1), terrainRules, mirror)).toMatchObject({
      reason: 'building', index: 10, role: 'intermediate', building: { id: 'keep', side: 0 },
    })
  })

  it('matches closed tile/segment intersections, reversal and reflection for 2,000 seeded rays', () => {
    let seed = 0xc893ab52
    function next(n: number) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed / 2 ** 32 * n)
    }
    function endpoint(width: number, height: number, resolution: number): RangedEndpoint {
      const x = next(width * resolution + 1) / resolution
      const y = next(height * resolution + 1) / resolution
      const anchor = (v: number, max: number) => v === max ? max - 1 : Math.floor(v) - Number(v > 0 && Number.isInteger(v) && next(2) === 0)
      return { x, y, cell: point(anchor(x, width), anchor(y, height)) }
    }
    function slab(start: number, end: number, min: number): [number, number] {
      if (start === end) return start >= min && start <= min + 1 ? [-Infinity, Infinity] : [Infinity, -Infinity]
      const enter = (min - start) / (end - start)
      const leave = (min + 1 - start) / (end - start)
      return [Math.min(enter, leave), Math.max(enter, leave)]
    }
    for (let sample = 0; sample < 2000; sample++) {
      const width = 2 + next(17)
      const height = 1 + next(12)
      const grid = { width, height }
      const resolution = sample % 2 ? 4 : RAY_SUBTILES_PER_TILE
      const origin = endpoint(width, height, resolution)
      const target = endpoint(width, height, resolution)
      const shot = { origin, target }
      const hits = trace(grid, shot)
      const expected: number[] = []
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const [enterX, leaveX] = slab(origin.x, target.x, x)
          const [enterY, leaveY] = slab(origin.y, target.y, y)
          if (Math.max(0, enterX, enterY) <= Math.min(1, leaveX, leaveY)) expected.push(y * width + x)
        }
      }
      const byIndex = (a: [number, RangedTileRole], b: [number, RangedTileRole]) => a[0] - b[0]
      expect(hits.map(([index]) => index).sort((a, b) => a - b), `ray ${sample}`).toEqual(expected)
      const reversed = hits.map(([index, role]): [number, RangedTileRole] => [
        index, role === 'origin' ? 'target' : role === 'target' ? 'origin' : role,
      ])
      expect(trace(grid, { origin: target, target: origin }).sort(byIndex)).toEqual(reversed.sort(byIndex))

      const mirror = ({ x, y, cell }: RangedEndpoint) => ({
        x: reflectPoint(x, width), y, cell: point(width - 1 - cell!.x, cell!.y),
      })
      const reflected = hits.map(([index, role]): [number, RangedTileRole] => [
        Math.floor(index / width) * width + width - 1 - index % width, role,
      ])
      expect(trace(grid, { origin: mirror(origin), target: mirror(target) }).sort(byIndex))
        .toEqual(reflected.sort(byIndex))
    }
  })

  it('handles long rays at battlefield dimension limits', () => {
    const grid = { width: BATTLEFIELD_LIMITS.maxWidth, height: BATTLEFIELD_LIMITS.maxHeight }
    const end = grid.width * grid.height - 1
    const shot = ray(0, 0, grid.width - 1, grid.height - 1)
    const hits = trace(grid, shot)
    expect(hits[0]).toEqual([0, 'origin'])
    expect(hits.at(-1)).toEqual([end, 'target'])
    expect(trace(grid, { origin: shot.target, target: shot.origin }).map(([index]) => index))
      .toEqual(hits.map(([index]) => index).reverse())
  })
})
