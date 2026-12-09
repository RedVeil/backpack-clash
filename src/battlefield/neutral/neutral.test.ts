import { assert, expect, it } from 'vitest'
import { assembleBattlefield, PROVISIONAL_BATTLEFIELD_PARAMS, type Battlefield } from '..'
import { proceduralDevelopmentConfig, smallStartDevelopmentConfig } from '../../config/proceduralDev'
import { prepareTerritoryRules } from '../../config/territoryRules'
import { createRng, formatSeed } from '../../sim/rng'
import { PROVISIONAL_TERRAIN_TABLE as table } from '../../terrain'
import { type Coord, type ParcelTile, type TerrainKind, type Territory } from '../../territory'
import { generateStartingTerritory } from '../../territory/generate'
import {
  checkNeutralRoutes, generateNeutralTerrain, measureNeutralTerrain, PROVISIONAL_NEUTRAL_TERRAIN_PARAMS as defaults,
  validateNeutralTerrainParams, type NeutralRouteInputs, type NeutralTerrainParams,
} from '.'
import { planQuotas } from './composition'
import { NEUTRAL_KINDS } from './params'

const rng = (n: number) => createRng(formatSeed(n))
const params = (overrides: Partial<NeutralTerrainParams> = {}): NeutralTerrainParams => ({ ...defaults, ...overrides })
const city = (tiles: readonly ParcelTile[], x = 0, y = 0): Territory => ({
  startingTileCount: tiles.length, parcels: [{ id: 'start', tiles, x, y, rot: 0, status: 'committed' }],
})
const rectangle = (w: number, h: number, terrain: TerrainKind = 'grass') => city(
  Array.from({ length: w * h }, (_, i) => ({ x: i % w, y: Math.floor(i / w), terrain })),
)
const irregular = city([
  { x: 0, y: 0, terrain: 'rock' }, { x: 1, y: 0, terrain: 'fertile' }, { x: 0, y: 1, terrain: 'mineral' },
  { x: 0, y: 2, terrain: 'forest' }, { x: 0, y: 3, terrain: 'grass' },
], -5, 9)

function assemble(a: Territory, b: Territory, neutralTiles = 8, minHeight = 1): Battlefield {
  const result = assembleBattlefield(a, b, { ...PROVISIONAL_BATTLEFIELD_PARAMS, neutralTiles, minHeight })
  assert(result.ok, result.ok ? '' : result.message)
  return result.battlefield
}

function generate(map: Battlefield, seed: number, config = defaults, inputs?: NeutralRouteInputs) {
  const result = generateNeutralTerrain(map, rng(seed), config, table, inputs)
  assert(result.ok, result.ok ? '' : `${seed} ${result.code}: ${result.message}`)
  return result
}

it('validates parameters and rejects table or route inputs that violate the route contract', () => {
  expect(validateNeutralTerrainParams(defaults)).toEqual({ ok: true })
  for (const bad of [
    params({ minRoutes: 0 }), params({ maxAttempts: 9 }), params({ minTraversableFraction: NaN }),
    params({ regions: ['central-neutral', 'central-neutral'] }),
    params({ cluster: { probability: 2, minSize: 3, maxSize: 2 } }),
    params({ terrain: { ...defaults.terrain, grass: { weight: 0, minFraction: 0.1, maxFraction: 1 } } }),
    params({ terrain: { ...defaults.terrain, grass: { weight: 1, minFraction: 0, maxFraction: 0 } },
      minTraversableFraction: 0.8 }),
  ]) expect(validateNeutralTerrainParams(bad)).toMatchObject({ ok: false, code: 'invalid-parameters' })
  const map = assemble(rectangle(3, 3), rectangle(3, 3))
  expect(checkNeutralRoutes(map, table, 1, { endpoints: [[{ x: map.width - 1, y: 2 }], []] }))
    .toMatchObject({ ok: false, code: 'invalid-route-input' })
  expect(checkNeutralRoutes(map, table, 1, { occupied: [{ x: 3, y: 2 }] }))
    .toMatchObject({ ok: false, code: 'invalid-route-input' })
  expect(checkNeutralRoutes(map, { ...table, forest: table.rock }, 1))
    .toMatchObject({ ok: false, code: 'invalid-route-input' })
})

it('repeats a seed without consuming the caller stream and varies across seeds', () => {
  const map = assemble(irregular, rectangle(5, 4), 10)
  const source = rng(281)
  const first = generateNeutralTerrain(map, source, defaults, table)
  const repeated = generateNeutralTerrain(map, source, defaults, table)
  assert(first.ok && repeated.ok)
  expect(first.assignments).toEqual(repeated.assignments)
  expect(source.nextUint32()).toBe(rng(281).nextUint32())
  const layouts = Array.from({ length: 20 }, (_, n) => JSON.stringify(generate(map, n).assignments))
  expect(new Set(layouts).size).toBeGreaterThan(15)
})

it('keeps owned terrain, city-gap grass, ineligible extra space and the input battlefield intact', () => {
  const map = assemble(irregular, rectangle(5, 6), 8, 8)
  const result = generate(map, 5)
  expect(result.assignments).toHaveLength(map.neutral.w * map.height)
  expect(measureNeutralTerrain(result.battlefield)).toEqual(result.composition)
  const base = measureNeutralTerrain(map)
  expect(base.counts.grass).toBe(base.tileCount)
  const expanded = generate(map, 5, params({ regions: ['extra-neutral'] }))
  expect(expanded.assignments.length).toBeGreaterThan(0)
  for (let i = 0; i < map.width * map.height; i++) {
    const coord = map.coordinateAt(i)!
    const original = map.cellAt(coord)!
    if (original.region !== 'central-neutral') expect(result.battlefield.cellAt(coord)).toEqual(original)
    if (original.region !== 'extra-neutral') expect(expanded.battlefield.cellAt(coord)).toEqual(original)
  }
  expect(measureNeutralTerrain(expanded.battlefield, ['extra-neutral'])).toEqual(expanded.composition)
})

function fixedTerrain(grass: number, forest: number): NeutralTerrainParams['terrain'] {
  const fixed = (share: number) => ({ weight: share, minFraction: share, maxFraction: share })
  return { grass: fixed(grass), forest: fixed(forest), rock: fixed(1 - grass - forest), water: fixed(0) }
}

it('enforces exact counts, zero weights and reflection parity on narrow and empty strips', () => {
  const a = rectangle(3, 4)
  const narrow = assemble(a, a, 1)
  const result = generate(narrow, 7, params({ terrain: fixedTerrain(0.5, 0.5), minRoutes: 4 }))
  expect(result.composition.counts).toEqual({ grass: 2, forest: 2, rock: 0, water: 0 })
  expect(result.connectivity.routesFound).toBe(4)
  const impossible = generateNeutralTerrain(assemble(a, a, 2), rng(5),
    params({ terrain: fixedTerrain(3 / 8, 5 / 8) }), table)
  expect(impossible).toMatchObject({ ok: false, code: 'composition-impossible', attempts: 0 })
  const empty = generate(assemble(a, a, 0), 3)
  expect(empty.assignments).toEqual([])
  expect(empty.composition).toMatchObject({ tileCount: 0, traversableFraction: 0 })
  const rounding = generateNeutralTerrain(assemble(a, a, 1), rng(5),
    params({ terrain: fixedTerrain(0.4, 0.6) }), table)
  expect(rounding).toMatchObject({ ok: false, code: 'composition-impossible', attempts: 0 })
})

it('diagnoses fixed obstructions, endpoints and the attempt bound', () => {
  const a = rectangle(3, 4)
  const b = rectangle(2, 4)
  const map = assemble(a, b, 1)
  expect(generateNeutralTerrain(assemble(rectangle(2, 4, 'rock'), b), rng(1), defaults, table))
    .toMatchObject({ ok: false, code: 'owned-obstruction', attempts: 0 })
  expect(generateNeutralTerrain(map, rng(1), params({ minRoutes: 5 }), table))
    .toMatchObject({ ok: false, code: 'route-impossible', attempts: 0, connectivity: { routesFound: 4 } })
  const cell = { x: 0, y: 0 }
  expect(generateNeutralTerrain(map, rng(1), defaults, table, { occupied: [cell], endpoints: [[cell], []] }))
    .toMatchObject({
      ok: false, code: 'owned-obstruction', attempts: 0,
      connectivity: { unreachableEndpoints: [{ side: 0, cell }] },
    })
  const thin = assemble(a, b, 6)
  const bounded = params({ terrain: fixedTerrain(0.25, 0), minTraversableFraction: 0.25, maxAttempts: 3 })
  expect(generateNeutralTerrain(thin, rng(1), bounded, table)).toMatchObject({
    ok: false, code: 'attempts-exhausted', attempts: 3,
  })
  expect(measureNeutralTerrain(thin).counts.grass).toBe(24)
  const blocked = map.withNeutralTerrain(Array.from({ length: 4 }, (_, y) => ({
    index: map.indexOf({ x: 3, y })!, terrain: 'rock',
  })))
  assert(blocked.ok)
  expect(generateNeutralTerrain(blocked.battlefield, rng(1), params({ regions: [] }), table))
    .toMatchObject({ ok: false, code: 'protected-neutral-obstruction' })
  expect(generate(blocked.battlefield, 1).connectivity.viable).toBe(true)
  const approach = { x: 3, y: 0 }
  const withApproach = generate(blocked.battlefield, 1, defaults, { endpoints: [[approach], []] })
  expect(withApproach.battlefield.cellAt(approach)?.terrain).toMatch(/grass|forest/)
})

it('reserves a bridge from military outputs to the opposing HQ when the composition can fit it', () => {
  const split = city(Array.from({ length: 28 }, (_, i) => ({
    x: i % 4, y: Math.floor(i / 4), terrain: Math.floor(i / 4) === 3 ? 'rock' : 'grass',
  })))
  const map = assemble(split, split, 1)
  const north = { x: 3, y: 1 }
  const south = { x: 5, y: 5 }
  const routes: NeutralRouteInputs = {
    endpoints: [[north], [south]],
    headquartersRoutes: { outputs: [[north], []], approaches: [[], [south]] },
  }
  const splitField = map.withNeutralTerrain(Array.from({ length: 7 }, (_, y) => ({
    index: map.indexOf({ x: 4, y })!, terrain: y === 1 || y === 5 ? 'grass' : 'rock',
  })))
  assert(splitField.ok)
  expect(checkNeutralRoutes(splitField.battlefield, table, 2, { endpoints: routes.endpoints }))
    .toMatchObject({ ok: true, connectivity: { viable: true, routesFound: 2 } })
  expect(checkNeutralRoutes(splitField.battlefield, table, 2, routes)).toMatchObject({
    ok: true, connectivity: {
      viable: false, routesFound: 2, unreachableEndpoints: [],
      outputsWithoutHeadquartersRoute: [{ side: 0, cell: north }],
    },
  })
  expect(checkNeutralRoutes(splitField.battlefield, table, 2, {
    headquartersRoutes: {
      outputs: [[north, { x: 3, y: 5 }], []],
      approaches: [[], [south, { x: 5, y: 1 }]],
    },
  })).toMatchObject({ ok: true, connectivity: { viable: true, outputsWithoutHeadquartersRoute: [] } })

  const constrained = params({ terrain: fixedTerrain(2 / 7, 0), minTraversableFraction: 2 / 7 })
  expect(generateNeutralTerrain(map, rng(5), constrained, table, routes))
    .toMatchObject({ ok: false, code: 'attempts-exhausted', attempts: constrained.maxAttempts })

  const result = generate(map, 5, defaults, routes)
  expect(result.battlefield.cellAt({ x: 4, y: 3 })?.terrain).toMatch(/grass|forest/)
  expect(result.connectivity).toMatchObject({ viable: true, routesFound: 2, outputsWithoutHeadquartersRoute: [] })

  const swapped = generate(map, 5, defaults, {
    endpoints: [[mirror(map, south)], [mirror(map, north)]],
    headquartersRoutes: { outputs: [[], [mirror(map, north)]], approaches: [[mirror(map, south)], []] },
  })
  for (const { index, terrain } of result.assignments) {
    expect(swapped.battlefield.cellAt(mirror(map, map.coordinateAt(index)!))?.terrain).toBe(terrain)
  }
})

it('rejects a single blocking choke despite high traversable fraction', () => {
  const map = assemble(rectangle(2, 5), rectangle(2, 5), 9)
  const blocked = map.withNeutralTerrain([0, 1, 3, 4].map(y => ({
    index: map.indexOf({ x: 6, y })!, terrain: 'water',
  })))
  assert(blocked.ok)
  expect(measureNeutralTerrain(blocked.battlefield).traversableFraction).toBeGreaterThan(0.9)
  expect(checkNeutralRoutes(blocked.battlefield, table, 2)).toMatchObject({
    ok: true, connectivity: { viable: false, routesFound: 1 },
  })
})

function sameNeighbors(map: Battlefield): number {
  let same = 0
  const { x, w, h } = map.neutral
  for (let y = 0; y < h; y++) {
    for (let column = x; column < x + w; column++) {
      const terrain = map.cellAt({ x: column, y })!.terrain
      if (column + 1 < x + w && terrain === map.cellAt({ x: column + 1, y })!.terrain) same++
      if (y + 1 < h && terrain === map.cellAt({ x: column, y: y + 1 })!.terrain) same++
    }
  }
  return same
}

it('raises same-terrain adjacency with clusters without changing counts', () => {
  const map = assemble(rectangle(5, 12), rectangle(6, 13), 18)
  let spread = 0
  let clustered = 0
  for (let seed = 1; seed <= 25; seed++) {
    const scattered = generate(map, seed, params({ cluster: { ...defaults.cluster, probability: 0 } }))
    const grouped = generate(map, seed, params({ cluster: { probability: 1, minSize: 6, maxSize: 12 } }))
    expect(grouped.composition).toEqual(scattered.composition)
    spread += sameNeighbors(scattered.battlefield)
    clustered += sameNeighbors(grouped.battlefield)
  }
  expect(clustered).toBeGreaterThan(1.25 * spread)
})

function mirror(map: Battlefield, point: Coord): Coord {
  return { x: map.width - 1 - point.x, y: point.y }
}

it('reflects with mirrored frontage, deployment endpoints and occupied footprints, and handles exact ties', () => {
  const a = rectangle(4, 6)
  const b = rectangle(3, 5)
  const map = assemble(a, b)
  const inputs = {
    occupied: [{ x: 1, y: 0 }, { x: 1, y: 1 }],
    endpoints: [[{ x: 0, y: 2 }], [{ x: map.width - 1, y: 2 }]],
    frontage: [[{ x: 3, y: 1 }, { x: 3, y: 4 }], [{ x: 12, y: 1 }, { x: 12, y: 4 }]],
  } as const
  const swappedInputs = {
    occupied: inputs.occupied.map(coord => mirror(map, coord)),
    endpoints: [inputs.endpoints[1].map(coord => mirror(map, coord)), inputs.endpoints[0].map(coord => mirror(map, coord))],
    frontage: [inputs.frontage[1].map(coord => mirror(map, coord)), inputs.frontage[0].map(coord => mirror(map, coord))],
  } as const
  const original = generate(map, 21, defaults, inputs)
  const swapped = generate(assemble(b, a), 21, defaults, swappedInputs)
  const mirrorTerrain = (result: Battlefield) => original.assignments.every(({ index, terrain }) =>
    result.cellAt(mirror(map, map.coordinateAt(index)!))?.terrain === terrain)
  expect(mirrorTerrain(swapped.battlefield)).toBe(true)
  expect(mirrorTerrain(original.battlefield)).toBe(false)

  for (const width of [7, 8]) {
    const same = assemble(a, a, width)
    const tied = generate(same, 21)
    expect(tied.assignments.every(({ index, terrain }) =>
      tied.battlefield.cellAt(mirror(same, same.coordinateAt(index)!))?.terrain === terrain)).toBe(true)
  }
})

it('matches a brute-force composition oracle on small reflection domains', () => {
  for (let seed = 1; seed <= 350; seed++) {
    const source = rng(seed)
    const int = (n: number) => Math.floor(source.nextFloat() * n)
    const counts = { pairs: int(5), singles: int(5) }
    const reserved = { pairs: int(counts.pairs + 1), singles: int(counts.singles + 1) }
    const total = 2 * counts.pairs + counts.singles
    const witness = [0, 0, 0, 0]
    for (let i = 0; i < counts.pairs; i++) witness[i < reserved.pairs ? int(2) : int(4)] += 2
    for (let i = 0; i < counts.singles; i++) witness[i < reserved.singles ? int(2) : int(4)]++
    const lower = witness.map(count => int((seed % 2 === 0 ? count : total) + 1))
    const upper = lower.map((l, i) => {
      const from = seed % 2 === 0 ? witness[i] : l
      return from + int(total - from + 1)
    })
    const needed = seed % 2 === 0 ? int(witness[0] + witness[1] + 1) : int(total + 1)
    const config = params({
      minTraversableFraction: total ? needed / total : 0,
      terrain: {
        grass: { weight: 1, minFraction: total ? lower[0] / total : 0, maxFraction: total ? upper[0] / total : 1 },
        forest: { weight: 1, minFraction: total ? lower[1] / total : 0, maxFraction: total ? upper[1] / total : 1 },
        rock: { weight: 1, minFraction: total ? lower[2] / total : 0, maxFraction: total ? upper[2] / total : 1 },
        water: { weight: 1, minFraction: total ? lower[3] / total : 0, maxFraction: total ? upper[3] / total : 1 },
      },
    })
    function legal(p: number[], s: number[]) {
      const n = p.map((value, i) => 2 * value + s[i])
      return p[0] + p[1] >= reserved.pairs && s[0] + s[1] >= reserved.singles &&
        n[0] + n[1] >= needed && n.every((value, i) => value >= lower[i] && value <= upper[i])
    }
    function* partitions(n: number, parts: number): Generator<number[]> {
      if (parts === 1) { yield [n]; return }
      for (let i = 0; i <= n; i++) for (const tail of partitions(n - i, parts - 1)) yield [i, ...tail]
    }
    const exists = [...partitions(counts.pairs, 4)].some(p =>
      [...partitions(counts.singles, 4)].some(s => legal(p, s)))
    const actual = planQuotas(config, counts, reserved, source)
    assert(Boolean(actual) === exists, `quota existence for seed ${seed}`)
    if (actual) {
      assert(actual.pairs.reduce((a, b) => a + b, 0) === counts.pairs)
      assert(actual.singles.reduce((a, b) => a + b, 0) === counts.singles)
      assert(actual.pairs.every(n => n >= 0) && actual.singles.every(n => n >= 0))
      assert(legal(actual.pairs, actual.singles), `quota legality for seed ${seed}`)
    }
  }
})

// For two disjoint paths, independently use the single-vertex-cut form of Menger's
// theorem. Any vertex cut must intersect the first BFS path, including its endpoints.
function oracleHasTwoRoutes(map: Battlefield, inputs: NeutralRouteInputs): boolean {
  const { width, height } = map
  const passable = Uint8Array.from({ length: width * height }, (_, i) => {
    const kind = map.terrainAtIndex(i)
    return kind === 'rock' || kind === 'water' ? 0 : 1
  })
  const index = (p: Coord) => p.y * width + p.x
  for (const tile of inputs.occupied ?? []) passable[index(tile)] = 0
  const left = inputs.frontage![0].map(index)
  const right = inputs.frontage![1].map(index)
  const goal = new Set(right)
  for (const [side, endpoints] of (inputs.endpoints ?? [[], []]).entries()) {
    const opposite = side === 0 ? right : left
    for (const endpoint of endpoints) if (search([index(endpoint)], new Set(opposite), -1) === undefined) return false
  }
  const path = search(left, goal, -1)
  return path !== undefined && path.every(i => search(left, goal, i) !== undefined)

  function search(start: readonly number[], target: Set<number>, removed: number): number[] | undefined {
    const parent = new Int32Array(passable.length).fill(-1)
    const queue = start.filter(i => passable[i] && i !== removed)
    for (const i of queue) parent[i] = i
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head]
      if (target.has(i)) {
        const path = [i]
        while (parent[path[path.length - 1]] !== path[path.length - 1]) path.push(parent[path[path.length - 1]])
        return path
      }
      const x = i % width
      for (const j of [x ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= passable.length || j === removed || !passable[j] || parent[j] >= 0) continue
        parent[j] = i
        queue.push(j)
      }
    }
    return undefined
  }
}

it('checks 1,024 seeded procedural pairs and their swaps with independent connectivity and composition oracles', () => {
  const small = prepareTerritoryRules(smallStartDevelopmentConfig()).procedural!.starting
  const large = prepareTerritoryRules(proceduralDevelopmentConfig()).procedural!.starting
  const sample = {
    failures: 0, attempts: 0, retries: 0, maxAttempts: 0, unequal: 0, irregular: 0, reservedTiles: 0,
    tileCount: 0, grass: 0, forest: 0, rock: 0, water: 0, milliseconds: [] as number[],
  }
  for (let seed = 1; seed <= 1024; seed++) {
    const source = rng(seed)
    const a = generateStartingTerritory(source.derive('a'), seed % 11 === 0 ? large : small)
    const b = seed % 23 === 0 ? a : generateStartingTerritory(source.derive('b'), seed % 13 === 0 ? large : small)
    const separation = 1 + seed % 10
    const height = [1, 12, 17][seed % 3]
    const map = assemble(a, b, separation, height)
    const swapped = assemble(b, a, separation, height)
    const regions = params({ regions: seed % 4 === 0 ? ['central-neutral', 'extra-neutral'] : ['central-neutral'] })
    function edge(side: 0 | 1) {
      const { x, y, w, h } = map.cities[side].worldBounds
      return Array.from({ length: h }, (_, row) => ({ x: side ? x : x + w - 1, y: y + row }))
    }
    const frontage = [edge(0), edge(1)] as const
    const endpoints = [frontage[0].filter(cell => map.cellAt(cell)!.terrain === 'forest').slice(0, 1), []] as const
    const inputs = seed % 23 === 0 ? { frontage } : { frontage, endpoints }
    const mirrored = {
      frontage: [frontage[1].map(p => mirror(map, p)), frontage[0].map(p => mirror(map, p))],
      endpoints: [(inputs.endpoints?.[1] ?? []).map(p => mirror(map, p)), (inputs.endpoints?.[0] ?? []).map(p => mirror(map, p))],
    } as const
    const precheck = oracleHasTwoRoutes(map, inputs)
    const start = performance.now()
    const result = generateNeutralTerrain(map, source, regions, table, inputs)
    sample.milliseconds.push(performance.now() - start)
    const reversed = generateNeutralTerrain(swapped, source, regions, table, mirrored)
    assert(result.ok === reversed.ok, `asymmetric result at ${seed}`)
    if (!result.ok) {
      sample.failures++
      assert(!reversed.ok && result.code === reversed.code && result.attempts === reversed.attempts, `seed ${seed}`)
      assert(precheck ? result.code === 'attempts-exhausted' : result.code === 'owned-obstruction', `seed ${seed}: ${result.code}`)
      continue
    }
    assert(reversed.ok)
    assert(oracleHasTwoRoutes(result.battlefield, inputs), `route oracle for ${seed}`)
    assert(oracleHasTwoRoutes(reversed.battlefield, mirrored), `reversed route oracle for ${seed}`)
    sample.attempts += result.attempts
    sample.retries += Number(result.attempts > 1)
    sample.maxAttempts = Math.max(sample.maxAttempts, result.attempts)
    sample.reservedTiles += result.reservedTiles
    sample.unequal += Number(map.cities[0].worldBounds.h !== map.cities[1].worldBounds.h)
    let gaps = 0
    const observed = { grass: 0, forest: 0, rock: 0, water: 0 }
    for (let i = 0; i < map.width * map.height; i++) {
      const point = map.coordinateAt(i)!
      const base = map.cellAt(point)!
      const generated = result.battlefield.cellAt(point)!
      const kind = generated.terrain
      assert(kind === reversed.battlefield.cellAt(mirror(map, point))!.terrain, `mirror at ${seed} ${i}`)
      if (base.region === 'city-gap') gaps++
      if (base.region === 'central-neutral' || (base.region === 'extra-neutral' && regions.regions.includes(base.region))) {
        assert(kind === 'grass' || kind === 'forest' || kind === 'rock' || kind === 'water')
        observed[kind]++
      } else {
        assert(base.terrain === kind, `protected terrain at ${seed} ${i}`)
      }
    }
    sample.irregular += Number(gaps > 0)
    const tiles = Object.values(observed).reduce((sum, count) => sum + count, 0)
    sample.tileCount += tiles
    assert((observed.grass + observed.forest) / tiles + 1e-10 >= regions.minTraversableFraction)
    for (const kind of NEUTRAL_KINDS) {
      sample[kind] += observed[kind]
      const fraction = observed[kind] / tiles
      const bound = regions.terrain[kind]
      assert(fraction + 1e-10 >= bound.minFraction && fraction - 1e-10 <= bound.maxFraction)
      assert(observed[kind] === result.composition.counts[kind])
    }
  }
  const { milliseconds, ...counts } = sample
  milliseconds.sort((a, b) => a - b)
  console.info('Neutral terrain sweep', JSON.stringify({
    ...counts,
    p50Ms: milliseconds[511], p95Ms: milliseconds[972], maxMs: milliseconds[1023],
  }))
  expect(sample.failures).toBeLessThan(25)
  expect(sample.unequal).toBeGreaterThan(300)
  expect(sample.irregular).toBeGreaterThan(500)
}, 30000)
