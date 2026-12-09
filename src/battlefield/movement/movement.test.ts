import { describe, expect, it } from 'vitest'
import { scenarioById } from '../../sim/bench/scenarios'
import { computeKeepFlowFields, observeSiege } from '../../sim/fight'
import { digestFlow } from '../../sim/observe'
import { shippedRules } from '../../sim/rules'
import { PROVISIONAL_TERRAIN_TABLE, type TerrainTable } from '../../terrain'
import { localToWorldCell, reflectCell, type Battlefield, type BattlefieldSide, type NeutralTerrainAssignment } from '..'
import { createTerrainMovement, FLOW_UNREACHABLE as INF, type FlowField, type FlowKind, type MovementBuilding } from '.'
import { assemble, legacyBuildings, rectangle, withTerrain } from './testFixtures'

const KINDS = ['smash', 'rush', 'siege', 'loot'] as const
const SIDES = [0, 1] as const
const BREAKS = { smashBreakCost: 4, avoidBreakCost: 1000 }
const TABLE = PROVISIONAL_TERRAIN_TABLE

function building(side: BattlefieldSide, kind: MovementBuilding['kind'], ...cells: number[]): MovementBuilding {
  return { side, kind, cells, alive: true, lootTarget: kind === 'farm' }
}

function maskFor(map: Battlefield, ...indices: number[]): Uint8Array {
  const mask = new Uint8Array(map.width * map.height)
  for (const index of indices) mask[index] = 1
  return mask
}

function tableWithSpeeds(forest: number, fertile = 1, mineral = 1): TerrainTable {
  return {
    ...TABLE,
    forest: { ...TABLE.forest, movement: { blocksMovement: false, speedModifier: forest } },
    fertile: { ...TABLE.fertile, movement: { blocksMovement: false, speedModifier: fertile } },
    mineral: { ...TABLE.mineral, movement: { blocksMovement: false, speedModifier: mineral } },
  }
}

function next(field: FlowField, index: number): [number, number] {
  return [field.nextX[index], field.nextY[index]]
}

function around(field: FlowField, index: number): [number, number] {
  return [field.aroundX[index], field.aroundY[index]]
}

/** Bellman–Ford with explicit forward edges and independent target/occupancy rules. */
function referenceDistances(
  map: Battlefield,
  table: TerrainTable,
  scale: number,
  kind: FlowKind,
  side: BattlefieldSide,
  buildings: readonly MovementBuilding[],
  mask: Uint8Array,
): number[] {
  const tiles = map.width * map.height
  const enemy = buildings.filter((entry) => entry.alive && entry.side !== side)
  if (kind === 'loot' && !enemy.some((entry) => entry.lootTarget)) kind = 'smash'
  const goalBuildings = enemy.filter((entry) =>
    kind === 'siege' || (kind === 'loot' ? entry.lootTarget : entry.kind === 'keep'))
  const occupied = new Map<number, MovementBuilding>()
  for (const entry of buildings) {
    if (entry.alive) for (const index of entry.cells) occupied.set(index, entry)
  }
  const dist = Array<number>(tiles).fill(INF)
  const edges: { from: number; to: number; cost: number }[] = []
  for (let from = 0; from < tiles; from++) {
    const terrain = table[map.terrainAtIndex(from)!].movement
    if (terrain.blocksMovement) continue
    const entry = occupied.get(from)
    if (entry && goalBuildings.includes(entry)) {
      dist[from] = 0
      continue
    }
    if (kind === 'smash' && mask[from]) continue
    let cost = Math.ceil(scale / terrain.speedModifier)
    if (entry) {
      if (entry.side === side || kind === 'rush' || kind === 'siege') continue
      cost += scale * ((kind === 'smash' ? BREAKS.smashBreakCost : BREAKS.avoidBreakCost) - 1)
    }
    const { x, y } = map.coordinateAt(from)!
    for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const to = map.indexOf({ x: x + dx, y: y + dy })
      if (to !== undefined) edges.push({ from, to, cost })
    }
  }
  for (let pass = 1; pass < tiles; pass++) {
    let changed = false
    for (const { from, to, cost } of edges) {
      const distance = cost + dist[to]
      if (distance >= dist[from]) continue
      dist[from] = distance
      changed = true
    }
    if (!changed) break
  }
  return dist
}

describe('terrain movement', () => {
  it.each(['quiet-keeps', 'dense-defense', 'destruction-line', 'target-loot', 'congestion-gate'])(
    'matches all eight opening field digests of legacy %s',
    (scenario) => {
      const { player, enemy } = scenarioById(scenario)
      const rules = shippedRules()
      const map = assemble(player.territory, enemy.territory, rules.geometry.neutral, 1)
      const movement = createTerrainMovement(map, TABLE, rules)
      movement.updateTopology(1, legacyBuildings(map, [player, enemy], rules))
      expect(movement.costScale).toBe(1)
      const measured = observeSiege(player, enemy, { duration: 0, rules })
      const debug = computeKeepFlowFields(player, enemy, [], [], rules)
      for (const expected of measured.observation.samples[0]!.directed) {
        const { kind, side } = expected
        const field = movement.flow(kind, side)
        const { dist, nextX, nextY, aroundX, aroundY } = field
        expect(digestFlow(dist, nextX, nextY, aroundX, aroundY)).toEqual({
          checksum: expected.checksum, reachable: expected.reachable,
        })
        if (kind === 'smash') {
          expect(nextX).toEqual(debug.nextX[side])
          expect(nextY).toEqual(debug.nextY[side])
        }
      }
    },
  )

  it('uses the configured forest speed and prefers the cheapest path in travel time', () => {
    const base = assemble(rectangle(1, 3), rectangle(1, 3), 5, 3)
    const tile = (x: number, y: number) => base.indexOf({ x, y })!
    const map = withTerrain(base, [2, 3].map((x) => ({ index: tile(x, 1), terrain: 'forest' })))
    for (const [forest, expectedStep, expectedDistance] of [
      [0.25, [1, 2], 8],
      [0.8, [2, 1], 6.5],
    ] as const) {
      const movement = createTerrainMovement(map, tableWithSpeeds(forest), BREAKS)
      movement.updateTopology(1, [building(1, 'keep', tile(6, 1))])
      const field = movement.flow('rush', 0)
      const cost = movement.stepBudgetCost(tile(2, 1))!
      expect(next(field, tile(1, 1))).toEqual(expectedStep)
      expect(field.dist[tile(0, 1)] / movement.costScale).toBe(expectedDistance)
      expect(cost).toBe(Math.ceil(movement.costScale / forest) / movement.costScale)
      expect(movement.speedModifierAt(tile(2, 1))).toBe(1 / cost)
      // Entering forest uses one grass departure. Leaving it pays its full cost.
      if (forest === 0.8) {
        expect(field.dist[tile(1, 1)] - field.dist[tile(2, 1)]).toBe(movement.costScale)
      }
      const forestIndex = tile(2, 1)
      const [x, y] = next(field, forestIndex)
      expect(field.dist[forestIndex] - field.dist[tile(x, y)]).toBe(cost * movement.costScale)
    }
  })

  it('routes to a destructible bottleneck, but never through rock or water', () => {
    const base = assemble(rectangle(1, 2), rectangle(1, 2), 4, 2)
    const map = withTerrain(base, [
      { index: 8, terrain: 'rock' }, { index: 9, terrain: 'water' },
      { index: 1, terrain: 'forest' },
    ])
    const movement = createTerrainMovement(map, TABLE, BREAKS)
    const wall = building(1, 'wall', 2)
    const keep = building(1, 'keep', 5, 8) // The permanent cell must never seed.
    const farm = building(1, 'farm', 4)
    movement.updateTopology(1, [wall, keep, farm])
    const smash = movement.flow('smash', 0)
    const rush = movement.flow('rush', 0)
    const siege = movement.flow('siege', 0)
    const loot = movement.flow('loot', 0)
    expect(rush.dist[0]).toBe(INF)
    expect(next(rush, 0)).toEqual([-1, -1])
    expect(smash.dist[0]).toBeLessThan(INF)
    expect(next(smash, 1)).toEqual([2, 0])
    expect(siege.dist[2]).toBe(0)
    expect(loot.dist[4]).toBe(0)
    expect(loot.dist[2] - loot.dist[3]).toBe(BREAKS.avoidBreakCost * movement.costScale)
    for (const field of [smash, rush, siege, loot]) {
      for (const index of [8, 9]) {
        expect(field.dist[index]).toBe(INF)
        expect(next(field, index)).toEqual([-1, -1])
        expect(movement.speedModifierAt(index)).toBe(0)
        expect(movement.canStandAt(index)).toBe(false)
      }
    }
    expect(movement.canStandAt(2)).toBe(false)
    expect(movement.stepBudgetCost(2)).toBe(1)
    movement.updateTopology(2, [{ ...wall, alive: false }, keep])
    expect(movement.canStandAt(2)).toBe(true)
    expect(movement.flow('rush', 0).dist[0]).toBeLessThan(INF)
    expect(movement.flow('loot', 0)).toBe(movement.flow('smash', 0))
  })

  it('compares weighted and masked fields with a forward-edge reference over 32 fixtures', () => {
    const table = tableWithSpeeds(0.37, 0.82, 0.61)
    const base = assemble(rectangle(2, 3, 'fertile'), rectangle(3, 4, 'mineral'), 6, 4)
    const obstacles = ['rock', 'water', 'forest', 'forest'] as const
    const buildings = [
      building(0, 'keep', 0, 1), building(0, 'wall', 11), building(0, 'farm', 22),
      building(1, 'keep', 10, 21), building(1, 'wall', 20), building(1, 'farm', 31),
    ]
    for (let seed = 0; seed < 32; seed++) {
      let state = seed + 1
      const draw = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state >>> 24
      }
      const assignments: NeutralTerrainAssignment[] = []
      const mask = maskFor(base)
      for (let y = 0; y < base.height; y++) {
        for (let x = base.neutral.x; x < base.neutral.x + base.neutral.w; x++) {
          const index = base.indexOf({ x, y })!
          const value = draw()
          if (value % 3 === 0) assignments.push({ index, terrain: obstacles[value % 4] })
          if (value % 11 === 0) mask[index] = 1
        }
      }
      const map = withTerrain(base, assignments)
      const movement = createTerrainMovement(map, table, BREAKS)
      movement.updateTopology(0, buildings)
      for (const kind of KINDS) {
        for (const side of SIDES) {
          const field = movement.flow(kind, side, mask)
          const dist = referenceDistances(map, table, movement.costScale, kind, side, buildings, mask)
          expect(Array.from(field.dist), `seed ${seed} ${kind} side ${side}`).toEqual(dist)
          for (let index = 0; index < dist.length; index++) {
            const [x, y] = next(field, index)
            if (dist[index] === INF || dist[index] === 0) {
              if (x !== -1 || y !== -1) throw new Error(`Unexpected next step at ${index}`)
              continue
            }
            const step = map.indexOf({ x, y })
            const from = map.coordinateAt(index)!
            if (step === undefined || dist[step] >= dist[index] || Math.abs(x - from.x) + Math.abs(y - from.y) !== 1) {
              throw new Error(`Invalid downhill step at ${index}`)
            }
          }
        }
      }
    }
  })

  it('reflects unequal cities, forest clusters, permanent holes, buildings and masks', () => {
    const left = rectangle(2, 3, 'fertile')
    const right = rectangle(3, 5)
    const base = assemble(left, right, 5, 5)
    const swapped = assemble(right, left, 5, 5)
    const flipX = (x: number) => reflectCell(x, base.width)
    const flip = (index: number) => {
      const { x, y } = base.coordinateAt(index)!
      return swapped.indexOf({ x: flipX(x), y })!
    }
    const assignments = [
      { index: 14, terrain: 'forest' }, { index: 15, terrain: 'forest' },
      { index: 24, terrain: 'forest' }, { index: 35, terrain: 'rock' }, { index: 26, terrain: 'water' },
    ] as const
    const map = withTerrain(base, assignments)
    const mirror = withTerrain(swapped, assignments.map(({ index, terrain }) => ({ index: flip(index), terrain })))
    const fromCity = (side: BattlefieldSide, x: number, y: number) => map.indexOf(localToWorldCell(map.cities[side], { x, y }))!
    const buildings = [
      building(0, 'keep', fromCity(0, -9, -7)), building(0, 'farm', fromCity(0, -8, -5)),
      building(1, 'keep', fromCity(1, -9, -7)), building(1, 'wall', fromCity(1, -7, -6), fromCity(1, -7, -5)),
    ]
    const movement = createTerrainMovement(map, tableWithSpeeds(0.35, 0.9), BREAKS)
    const reflection = createTerrainMovement(mirror, tableWithSpeeds(0.35, 0.9), BREAKS)
    movement.updateTopology(0, buildings)
    reflection.updateTopology(0, buildings.slice().reverse().map((entry) => ({
      ...entry, side: entry.side === 0 ? 1 : 0, cells: [...entry.cells].reverse().map(flip),
    })))
    expect(reflection.costScale).toBe(movement.costScale)
    for (const kind of KINDS) {
      for (const side of SIDES) {
        const cells = side === 0 ? [13, 23] : [2, 32]
        const a = movement.flow(kind, side, maskFor(map, ...cells))
        const b = reflection.flow(kind, side === 0 ? 1 : 0, maskFor(mirror, ...cells.map(flip)))
        for (let index = 0; index < a.dist.length; index++) {
          const mirrored = flip(index)
          expect(b.dist[mirrored]).toBe(a.dist[index])
          for (const hint of [next, around]) {
            const [x, y] = hint(a, index)
            expect(hint(b, mirrored)).toEqual([x === -1 ? -1 : flipX(x), y])
          }
        }
      }
    }
  })

  it('uses side-relative horizontal and fixed vertical order for equal-cost routes', () => {
    const map = assemble(rectangle(1, 3), rectangle(2, 3), 2, 3)
    const movement = createTerrainMovement(map, TABLE, BREAKS)
    const goals = [building(1, 'wall', 6), building(1, 'wall', 8)]
    movement.updateTopology(0, goals)
    expect(next(movement.flow('siege', 0), 7)).toEqual([3, 1])
    movement.updateTopology(1, goals.map((goal) => ({ ...goal, side: 0 })))
    expect(next(movement.flow('siege', 1), 7)).toEqual([1, 1])
    movement.updateTopology(2, [building(1, 'wall', 2), building(1, 'wall', 12)])
    expect(next(movement.flow('siege', 0), 7)).toEqual([2, 2])
  })

  it('keeps clean Smash and other fields independent of contact changes', () => {
    const map = assemble(rectangle(1, 2), rectangle(1, 2), 3, 2)
    const movement = createTerrainMovement(map, TABLE, BREAKS)
    const other = createTerrainMovement(map, TABLE, BREAKS)
    const keep = building(1, 'keep', 4)
    movement.updateTopology(5, [keep])
    const clean = movement.flow('smash', 0)
    const rush = movement.flow('rush', 0)
    const scratch = maskFor(map, 1)
    const masked = movement.flow('smash', 0, scratch)
    expect(masked.dist[1]).toBe(INF)
    expect(clean.dist[1]).toBe(3)
    expect(masked).not.toBe(clean)
    const guard = masked.dist[0]
    scratch[1] = 255
    expect(movement.flow('smash', 0, scratch)).toBe(masked)
    expect(movement.flow('loot', 0, scratch)).toBe(masked)
    expect(movement.flow('rush', 0, scratch)).toBe(rush)
    scratch[1] = 0
    scratch[5] = 1
    expect(movement.flow('smash', 0, scratch)).toBe(masked)
    expect(masked.dist[0]).toBeLessThan(guard)
    expect(masked.dist[5]).toBe(INF)
    scratch.fill(0)
    expect(movement.flow('smash', 0, scratch)).toBe(clean)
    expect(other.flow('smash', 0).dist[0]).toBe(INF)
    expect(() => movement.flow('smash', 0, new Uint8Array(1))).toThrow(/mask/i)

    movement.updateTopology(5, [])
    expect(movement.flow('smash', 0).dist[0]).toBe(4)
    expect(() => movement.updateTopology(6, [keep, building(0, 'wall', 4)])).toThrow(/overlapping/)
    expect(() => movement.updateTopology(6, [building(0, 'wall', -1)])).toThrow(/world index/)
    expect(() => movement.updateTopology(4, [])).toThrow(/revision/)
    expect(movement.flow('smash', 0).dist[0]).toBe(4)
    movement.updateTopology(6, [])
    expect(movement.flow('smash', 0).dist[0]).toBe(INF)
    expect(movement.flow('smash', 0, maskFor(map, 5)).dist[0]).toBe(INF)
  })

  it('keeps building endpoints despite congestion and supplies a free around hint', () => {
    const map = assemble(rectangle(1, 3), rectangle(1, 3), 3, 3)
    const movement = createTerrainMovement(map, TABLE, { ...BREAKS, smashBreakCost: 1 })
    movement.updateTopology(0, [building(1, 'wall', 7), building(1, 'keep', 13)])
    const flow = movement.flow('smash', 0, maskFor(map, 10, 13))
    expect(flow.dist[13]).toBe(0)
    expect(next(flow, 12)).toEqual([3, 2])
    expect(next(flow, 6)).toEqual([2, 1])
    expect(around(flow, 6)).toEqual([1, 2])
    expect(flow.dist[10]).toBe(INF)
  })

  it('keeps city-gap grass traversable and snapshots configured terrain costs', () => {
    const left = rectangle(2, 2, 'mineral')
    const leftShape = { ...left, startingTileCount: 3, parcels: [{ ...left.parcels[0]!, tiles: left.parcels[0]!.tiles.slice(0, 3) }] }
    const map = assemble(leftShape, rectangle(1, 2, 'fertile'), 0, 2)
    const table = { ...tableWithSpeeds(0.9, 0.25, 0.5) }
    const movement = createTerrainMovement(map, table, BREAKS)
    const gap = map.indexOf(localToWorldCell(map.cities[0], { x: -8, y: -6 }))!
    expect(map.cellAt(map.coordinateAt(gap)!)?.region).toBe('city-gap')
    expect(movement.canStandAt(gap)).toBe(true)
    expect(movement.speedModifierAt(gap)).toBe(1)
    expect(movement.stepBudgetCost(0)).toBe(2)
    expect(movement.stepBudgetCost(2)).toBe(4)
    expect(movement.stepBudgetCost(-1)).toBeUndefined()
    expect(movement.canStandAt(0.5)).toBe(false)
    table.mineral = TABLE.mineral
    expect(movement.stepBudgetCost(0)).toBe(2)
    expect(createTerrainMovement(map, table, BREAKS).stepBudgetCost(0)).toBe(1)
  })

  it('keeps finite values below the sentinel and explicitly rejects unsafe configurations', () => {
    const map = assemble(rectangle(1, 1), rectangle(1, 1), 5, 1)
    const bound = Math.floor((INF - 1) / 6)
    const movement = createTerrainMovement(map, TABLE, { smashBreakCost: bound, avoidBreakCost: bound })
    movement.updateTopology(1, [
      ...Array.from({ length: 6 }, (_, index) => building(1, 'wall', index)),
      building(1, 'keep', 6),
    ])
    expect(movement.flow('smash', 0).dist[0]).toBe(bound * 6)
    expect(() => createTerrainMovement(map, TABLE, { smashBreakCost: bound + 1, avoidBreakCost: bound + 1 })).toThrow(/distance limit/)
    expect(() => createTerrainMovement(map, TABLE, { smashBreakCost: 1.5, avoidBreakCost: 1 })).toThrow(/integers/)
    const forest = withTerrain(map, [{ index: 1, terrain: 'forest' }])
    expect(() => createTerrainMovement(forest, tableWithSpeeds(Number.MIN_VALUE), BREAKS)).toThrow(/distance limit/)
  })

  it('packs coordinates and adapts cost precision at the assembly ceiling', () => {
    const base = assemble(rectangle(1, 1), rectangle(1, 1), 574, 256)
    const from = base.indexOf({ x: 574, y: 127 })!
    const goal = base.indexOf({ x: 575, y: 127 })!
    const map = withTerrain(base, [{ index: from, terrain: 'forest' }])
    const movement = createTerrainMovement(map, tableWithSpeeds(0.3), BREAKS)
    movement.updateTopology(0, [building(1, 'keep', goal)])
    const field = movement.flow('smash', 0)
    expect(movement.costScale).toBeGreaterThan(1)
    expect(movement.costScale).toBeLessThan(1024)
    expect(next(field, from)).toEqual([575, 127])
    expect(field.dist[from]).toBe(Math.ceil(movement.costScale / 0.3))
    expect(field.dist[0]).toBeLessThan(INF)
  })
})
