import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { assembleBattlefield, localToWorldCell, reflectCell, reflectFacing, reflectPoint } from '../battlefield'
import { checkNeutralRoutes } from '../battlefield/neutral'
import { PROVISIONAL_PROCEDURAL_BATTLEFIELD, smallStartDevelopmentConfig } from '../config'
import { rivalForWins } from '../content/rivals'
import { isTraversable } from '../terrain'
import { ownedTiles, type TerrainKind, type Territory } from '../territory'
import { prepareBattle, type PreparedBattle } from './battlePreparation'
import { executeCommand } from './commands'
import { authoredOutput, firstOutputIssue, outputCell } from './facing'
import { resolveSiege } from './fight'
import { makeBuilding } from './placement'
import { battleSeed, formatSeed } from './rng'
import { createRun, createRunWithRules } from './run'
import { prepareRules, shippedRules, type SimRules } from './rules'
import type { City } from './types'
import { worldBuilding } from './world'

const SEED = formatSeed(815)
const compact = smallStartDevelopmentConfig()
if (compact.territory?.mode !== 'procedural') throw new Error('Expected procedural rules.')
const procedural = compact.territory
const defaults = PROVISIONAL_PROCEDURAL_BATTLEFIELD

function rulesWith(battlefield = defaults): SimRules {
  return prepareRules({ ...compact, territory: { ...procedural, battlefield } })
}

const grass = rulesWith({
  ...defaults,
  neutral: {
    ...defaults.neutral,
    terrain: {
      grass: defaults.neutral.terrain.grass,
      forest: { weight: 0, minFraction: 0, maxFraction: 0 },
      rock: { weight: 0, minFraction: 0, maxFraction: 0 },
      water: { weight: 0, minFraction: 0, maxFraction: 0 },
    },
  },
})

function cityOn(
  rules: SimRules, terrainAt: (x: number, y: number) => TerrainKind = () => 'grass',
  x = 0, y = 0, w = 11, h = 9,
): City {
  const territory: Territory = {
    startingTileCount: w * h,
    parcels: [{
      id: 'starting', x, y, rot: 0, status: 'committed',
      tiles: Array.from({ length: w * h }, (_, i) => ({ x: i % w, y: Math.floor(i / w), terrain: terrainAt(i % w, Math.floor(i / w)) })),
    }],
  }
  return {
    gold: rules.startGold, nextId: 2, territory,
    buildings: [makeBuilding('keep', 'hq', x + 5, y + 3, 0, { locked: true }, rules)],
  }
}

function prepare(player: City, enemy: City, rules: SimRules, seed = SEED): PreparedBattle {
  const result = prepareBattle(player, enemy, rules, seed)
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`)
  return result.context
}

function terrain(field: PreparedBattle['battlefield']): (TerrainKind | undefined)[] {
  return Array.from({ length: field.width * field.height }, (_, i) => field.terrainAtIndex(i))
}

describe('battle preparation', () => {
  it('matches legacy lane geometry and preserves local midpoints for even fronts and authored rivals with blocked doors', () => {
    const rules = shippedRules()
    const player = createRunWithRules(rules).city
    player.buildings.push(makeBuilding('barracks', 'b', 1, 2, 0, { facing: 1 }, rules))
    const opponent = rivalForWins(5, rules)
    const context = prepare(player, opponent, rules)
    expect(context.mode).toBe('legacy')
    expect(context.neutral).toBeNull()
    expect([context.width, context.height]).toEqual([rules.geometry.laneW, rules.geometry.laneH])
    expect(context.buildings[0][1].output).toEqual({ cell: { x: 3, y: 8 }, facing: 1 })
    for (const [side, city] of [[0, player], [1, opponent]] as const) {
      city.buildings.forEach((building, index) => {
        const { cells, ...bounds } = worldBuilding(side, building, rules.geometry)
        const projected = context.buildings[side][index]
        expect(projected).toMatchObject({ cells, bounds })
        if (building.kind === 'barracks') {
          const local = outputCell(building)!
          expect(projected.output?.cell).toEqual({ x: side === 0 ? local.x : context.width - 1 - local.x, y: local.y })
        }
      })
    }
    if (context.mode !== 'legacy') throw new Error('Expected legacy preparation.')
    expect(context.deployment).toContainEqual(expect.objectContaining({ side: 1, issue: 'occupied' }))
    const nonDefault = createRun({ config: { ...balance, grid: 24, fight: { ...balance.fight, neutralTiles: 3 } } })
    expect(prepare(nonDefault.city, nonDefault.city, nonDefault.rules)).toMatchObject({ width: 51, height: 24 })
  })

  it('assembles small starts, preserves seed provenance and freezes a single snapshot of each city', () => {
    // A different legacy grid and gap have no effect on the procedural geometry.
    const rules = prepareRules({ ...compact, grid: 35, fight: { ...compact.fight, neutralTiles: 40 } })
    const first = createRunWithRules(rules, { seed: formatSeed(123) })
    const second = createRunWithRules(rules, { seed: formatSeed(456) })
    const seed = battleSeed(first.seed, first.round)
    const context = prepare(first.city, second.city, rules, seed)
    expect(context.mode).toBe('procedural')
    expect(context.seed).toBe(seed)
    expect(context.rules).toBe(rules)
    expect(context.width).toBe(context.battlefield.cities[0].localBounds.w +
      context.battlefield.neutral.w + context.battlefield.cities[1].localBounds.w)
    expect(context.height).toBe(12)
    expect(context.cities[0]).toEqual(first.city)
    expect(Object.isFrozen(context.cities[0].territory.parcels[0].tiles[0])).toBe(true)
    expect(Object.isFrozen(context.buildings[0][0].cells[0])).toBe(true)
    first.city.buildings[0].cells[0].x += 100
    expect(context.cities[0].buildings[0].cells[0].x).not.toBe(first.city.buildings[0].cells[0].x)
    expect(() => resolveSiege(second.city, second.city, { rules })).toThrow(/not available in procedural/)
  })

  it('reflects unequal expanded cities, authored outputs and occupied centroids including negative coordinates', () => {
    const rules = rulesWith({ ...defaults, neutral: { ...defaults.neutral, regions: ['central-neutral', 'extra-neutral'] } })
    const player = cityOn(rules, () => 'grass', -5, -6)
    const opponent = cityOn(rules, () => 'grass', 5, -2, 10, 8)
    player.territory = { ...player.territory, parcels: [...player.territory.parcels, {
      id: 'west', x: -7, y: -4, rot: 0, status: 'committed',
      tiles: [{ x: 0, y: 0, terrain: 'forest' }, { x: 1, y: 0, terrain: 'grass' }],
    }] }
    player.buildings.push(makeBuilding('barracks', 'L', -4, -6, 0, {}, rules))
    opponent.buildings.push(makeBuilding('barracks', 'turned', 6, -2, 1, {}, rules))
    const original = prepare(player, opponent, rules)
    const swapped = prepare(opponent, player, rules)
    expect(original.mode).toBe('procedural')
    expect(swapped.mode).toBe('procedural')
    expect(original.battlefield.cities[0].localBounds).toEqual({ x: -7, y: -6, w: 13, h: 9 })
    expect(original.battlefield.cities.map(region => region.worldBounds.y)).toEqual([1, 2])
    expect([swapped.width, swapped.height]).toEqual([original.width, original.height])
    const mirror = (cell: Readonly<{ x: number; y: number }>) => ({ x: reflectCell(cell.x, original.width), y: cell.y })
    for (const side of [0, 1] as const) {
      const city = [player, opponent][side]
      const local = authoredOutput(city.buildings[1], rules)!
      const region = original.battlefield.cities[side]
      const projected = original.buildings[side][1]
      const other = swapped.buildings[1 - side][1]
      expect(projected.cells).toHaveLength(4)
      expect(projected.bounds.w * projected.bounds.h).toBe(6)
      expect(other.cells).toEqual(projected.cells.map(mirror))
      expect(projected.output?.cell).toEqual(localToWorldCell(region, local.cell))
      expect(other.output).toEqual({ cell: mirror(projected.output!.cell), facing: reflectFacing(projected.output!.facing) })
      expect(projected.centroid.x).toBe(projected.cells.reduce((sum, cell) => sum + cell.x + 0.5, 0) / 4)
      expect(other.centroid.x).toBe(reflectPoint(projected.centroid.x, original.width))
      expect(other.centroid.y).toBe(projected.centroid.y)
      for (const tile of ownedTiles(city.territory)) {
        expect(original.battlefield.cellAt(localToWorldCell(region, tile))).toMatchObject({ terrain: tile.terrain, owner: side })
      }
    }
    for (let y = 0; y < original.height; y++) {
      for (let x = 0; x < original.width; x++) {
        const a = original.battlefield.cellAt({ x, y })!
        const b = swapped.battlefield.cellAt(mirror({ x, y }))!
        expect([a.terrain, a.region]).toEqual([b.terrain, b.region])
        if (a.region === 'city-gap') expect(a.terrain).toBe('grass')
      }
    }
    if (original.mode !== 'procedural' || swapped.mode !== 'procedural') throw new Error('Expected procedural preparation.')
    expect(swapped.neutral.headquartersApproaches).toEqual([
      mirror(original.neutral.headquartersApproaches[1]), mirror(original.neutral.headquartersApproaches[0]),
    ])
  })

  it('reproduces separation and terrain for a seed and varies both across seeds', () => {
    const rules = rulesWith()
    const city = cityOn(rules)
    const settings = (n: number) => prepare(city, city, rules, formatSeed(n))
    const first = settings(1)
    const repeated = settings(1)
    expect(first.battlefield.neutral).toEqual(repeated.battlefield.neutral)
    expect(terrain(first.battlefield)).toEqual(terrain(repeated.battlefield))
    expect(first.neutral).toEqual(repeated.neutral)
    const fields = Array.from({ length: 48 }, (_, i) => settings(i + 1))
    expect(new Set(fields.map(field => field.battlefield.neutral.w))).toEqual(new Set([8, 9, 10, 11, 12]))
    const matchingGap = fields.filter(field => field.width === first.width)
    expect(matchingGap.some(field => terrain(field.battlefield).join() !== terrain(first.battlefield).join())).toBe(true)
  })

  it('reports permanent HQ isolation and permanent frontage obstruction', () => {
    const hqIsolated = cityOn(grass, (x, y) =>
      ((x === 4 || x === 9) && y >= 2 && y <= 7) || ((y === 2 || y === 7) && x >= 4 && x <= 9) ? 'rock' : 'grass')
    const opponent = cityOn(grass)
    expect(prepareBattle(hqIsolated, opponent, grass, SEED)).toMatchObject({
      ok: false, code: 'permanent-terrain-obstruction', headquartersWithoutApproach: [0],
    })
    const oneFront = cityOn(grass, (x, y) => x === 10 && y !== 4 ? 'water' : 'grass')
    expect(prepareBattle(oneFront, opponent, grass, SEED)).toMatchObject({
      ok: false, code: 'permanent-terrain-obstruction', connectivity: { requiredRoutes: 2, routesFound: 1 },
    })
  })

  it('detects two frontage networks that leave a valid output disconnected from the opposing HQ', () => {
    const rules = rulesWith({ ...defaults, minHeight: 13, separation: { min: 0, max: 0 } })
    const source = cityOn(rules, (_, y) => y === 4 ? 'rock' : 'grass', 0, 0, 11, 13)
    const opponent = cityOn(rules, (_, y) => y === 4 ? 'water' : 'grass', 0, 0, 11, 13)
    source.buildings = [
      makeBuilding('keep', 'hq', 5, 7, 0, { locked: true }, rules),
      makeBuilding('barracks', 'north-output', 1, 0, 0, {}, rules),
    ]
    opponent.buildings = [makeBuilding('keep', 'hq', 5, 7, 0, { locked: true }, rules)]
    const output = authoredOutput(source.buildings[1], rules)!.cell
    const field = assembleBattlefield(source.territory, opponent.territory, { ...defaults, neutralTiles: 0, minHeight: 13 })
    if (!field.ok) throw new Error(field.message)
    expect(checkNeutralRoutes(field.battlefield, rules.territory.terrain, 2, {
      endpoints: [[output, { x: 5, y: 6 }], [{ x: 16, y: 6 }]],
    })).toMatchObject({ ok: true, connectivity: { viable: true, routesFound: 2, unreachableEndpoints: [] } })

    expect(prepareBattle(source, opponent, rules, SEED)).toMatchObject({
      ok: false, code: 'permanent-terrain-obstruction',
      connectivity: { routesFound: 2, unreachableEndpoints: [], outputsWithoutHeadquartersRoute: [{ side: 0, cell: output }] },
    })
    expect(prepareBattle(opponent, source, rules, SEED)).toMatchObject({
      ok: false, code: 'permanent-terrain-obstruction',
      connectivity: { routesFound: 2, outputsWithoutHeadquartersRoute: [{ side: 1, cell: { x: 21 - output.x, y: output.y } }] },
    })
  })

  it('allows a committed fortified city and diagnoses a trapped unit with a legal spawn', () => {
    const run = { ...createRunWithRules(grass), city: cityOn(grass) }
    const commands = [
      { type: 'placeBuilding', kind: 'barracks', x: 1, y: 0, rot: 0 },
      ...[[4, 2], [3, 1], [3, 3]].map(([x, y]) => ({ type: 'placeBuilding', kind: 'wall', x, y } as const)),
      { type: 'commitCity' },
    ] as const
    let built = run
    for (const command of commands) {
      const placed = executeCommand(built, command)
      if (!placed.ok) throw new Error(placed.message)
      built = placed.run
    }
    const context = prepare(built.city, run.city, grass)
    if (context.mode !== 'procedural') throw new Error('Expected procedural preparation.')
    const spawn = context.buildings[0][1].output!.cell
    expect(context.neutral.connectivity).toMatchObject({ viable: true, routesFound: 2 })
    expect(context.deployment.warnings).toContain('destructible-building-obstruction')
    expect(context.deployment.routes.unreachableEndpoints).toContainEqual({ side: 0, cell: spawn })
    expect(context.cities[0]).toEqual(built.city)
    expect(isTraversable(grass.territory.terrain, context.battlefield.cellAt(spawn)!.terrain)).toBe(true)

    const blocked = executeCommand(run, commands[0])
    if (!blocked.ok) throw new Error(blocked.message)
    const wall = executeCommand(blocked.run, { type: 'placeBuilding', kind: 'wall', x: 3, y: 2 })
    if (!wall.ok) throw new Error(wall.message)
    expect(prepareBattle(wall.run.city, run.city, grass, SEED)).toMatchObject({
      ok: false, code: 'invalid-deployment', issues: [{ side: 0, issue: 'occupied', localCell: { x: 3, y: 2 } }],
    })
  })

  it('allows a committed headquarters enclosed by destructible walls', () => {
    const opponent = cityOn(grass)
    let run = { ...createRunWithRules(grass), city: cityOn(grass) }
    const ring = []
    for (let x = 5; x <= 8; x++) ring.push({ x, y: 2 }, { x, y: 7 })
    for (let y = 3; y <= 6; y++) ring.push({ x: 4, y }, { x: 9, y })
    for (const cell of ring) {
      const placed = executeCommand(run, { type: 'placeBuilding', kind: 'wall', ...cell })
      if (!placed.ok) throw new Error(placed.message)
      run = placed.run
    }
    const ready = executeCommand(run, { type: 'commitCity' })
    if (!ready.ok) throw new Error(ready.message)
    const context = prepare(ready.run.city, opponent, grass)
    if (context.mode !== 'procedural') throw new Error('Expected procedural preparation.')
    expect(context.neutral.connectivity.viable).toBe(true)
    expect(context.deployment.headquartersWithoutApproach).toEqual([0])
    expect(context.deployment.warnings).toContain('destructible-building-obstruction')
  })

  it('reports a defensible single frontage path as congestion and retains permanent redundancy', () => {
    const source = cityOn(grass)
    const occupied = Array.from({ length: 9 }, (_, y) => y).filter(y => y !== 4)
    let run = { ...createRunWithRules(grass), city: source }
    for (const y of occupied) {
      const wall = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: 10, y })
      if (!wall.ok) throw new Error(wall.message)
      run = wall.run
    }
    const context = prepare(run.city, source, grass)
    if (context.mode !== 'procedural') throw new Error('Expected procedural preparation.')
    expect(context.deployment.warnings).toEqual(['tactical-congestion'])
    expect(context.deployment.routes.routesFound).toBe(1)
    expect(checkNeutralRoutes(context.battlefield, grass.territory.terrain, 2)).toMatchObject({
      ok: true, connectivity: { viable: true, routesFound: 2 },
    })
  })

  it('separates invalid spawn terrain and ownership from footprint errors', () => {
    const target = cityOn(grass, (x, y) => x === 3 && y === 2 ? 'water' : 'grass')
    target.buildings.push(makeBuilding('barracks', 'a', 1, 0, 0, {}, grass))
    expect(prepareBattle(target, cityOn(grass), grass, SEED)).toMatchObject({
      ok: false, code: 'invalid-deployment', issues: [{ issue: 'impassable' }],
    })
    const short = cityOn(grass)
    short.buildings.push(makeBuilding('barracks', 'edge', 9, 0, 0, {}, grass))
    expect(prepareBattle(short, cityOn(grass), grass, SEED)).toMatchObject({
      ok: false, code: 'invalid-deployment', issues: [{ issue: 'unowned' }],
    })
    const low = rulesWith({ ...grass.territory.procedural!.battlefield, minHeight: 1 })
    const beyond = cityOn(low)
    beyond.buildings.push(makeBuilding('archery', 'top', 0, 0, 0, { facing: 3 }, low))
    expect(prepareBattle(beyond, cityOn(low), low, SEED)).toMatchObject({
      ok: false, code: 'invalid-deployment', issues: [{ issue: 'bounds', worldCell: { y: -1 } }],
    })
    const outside = cityOn(grass)
    outside.buildings.push(makeBuilding('wall', 'outside', 11, 0, 0, {}, grass))
    expect(prepareBattle(outside, cityOn(grass), grass, SEED)).toMatchObject({
      ok: false, code: 'invalid-footprint', buildingId: 'outside',
    })
    outside.buildings[1] = makeBuilding('wall', 'overlap', 5, 3, 0, {}, grass)
    expect(prepareBattle(outside, cityOn(grass), grass, SEED)).toMatchObject({
      ok: false, code: 'invalid-footprint', buildingId: 'overlap',
    })
  })

  it('returns distinct, atomic failures for seed, dimensions and incompatible route and composition budgets', () => {
    const source = cityOn(grass)
    expect(prepareBattle(source, source, grass, 'wrong')).toMatchObject({ ok: false, code: 'invalid-seed' })
    expect(prepareBattle(source, source, rulesWith({ ...defaults, maxWidth: 20 }), SEED)).toMatchObject({
      ok: false, code: 'assembly-failed', cause: { code: 'dimensions-exceeded' },
    })
    const strict = rulesWith({
      ...defaults, neutral: {
        ...defaults.neutral, maxAttempts: 1, minTraversableFraction: 0,
        terrain: {
          ...grass.territory.procedural!.battlefield.neutral.terrain,
          grass: { weight: 1, minFraction: 0, maxFraction: 0.05 },
          rock: { weight: 1, minFraction: 0, maxFraction: 1 },
        },
      },
    })
    const fail = prepareBattle(source, source, strict, SEED)
    expect(fail).toMatchObject({ ok: false, code: 'neutral-generation-failed', cause: { code: 'attempts-exhausted', attempts: 1 } })
    expect(fail).not.toHaveProperty('context')
    expect(firstOutputIssue(source, grass)).toBeNull()
  })
})
