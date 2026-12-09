import { reflectCell, type Battlefield, type NeutralTerrain, type NeutralTerrainAssignment } from '..'
import type { Rng } from '../../sim/rng'
import type { TerrainTable } from '../../terrain'
import { pickWeighted, randomInt, shuffle } from '../../territory/generate/random'
import { planQuotas, type OrbitCounts, type Quotas } from './composition'
import { forEachNeighbor, makeRouteGrid, type NeutralRouteInputs, type RouteGrid } from './grid'
import {
  NEUTRAL_KINDS, validateNeutralTerrainParams,
  type InputFailure, type NeutralRegion, type NeutralTerrainParams,
} from './params'
import { traceRoutes, type RouteDiagnostics } from './routes'

export { PROVISIONAL_NEUTRAL_TERRAIN_PARAMS, validateNeutralTerrainParams } from './params'
export type { NeutralTerrainParams, NeutralRegion, TerrainRule } from './params'
export { battlefieldFrontage, type NeutralRouteInputs } from './grid'
export { checkNeutralRoutes, type RouteDiagnostics } from './routes'

export const NEUTRAL_TERRAIN_VERSION = 'neutral-terrain:v1' as const

export type NeutralTerrainComposition = Readonly<{
  tileCount: number
  counts: Readonly<Record<NeutralTerrain, number>>
  fractions: Readonly<Record<NeutralTerrain, number>>
  traversableFraction: number
}>

export function measureNeutralTerrain(
  battlefield: Battlefield, regions: readonly NeutralRegion[] = ['central-neutral'],
): NeutralTerrainComposition {
  const counts = { grass: 0, forest: 0, rock: 0, water: 0 }
  const eligible = new Set<string>(regions)
  let tileCount = 0
  for (let y = 0; y < battlefield.height; y++) {
    for (let x = 0; x < battlefield.width; x++) {
      const cell = battlefield.cellAt({ x, y })!
      if ((cell.region === 'central-neutral' || cell.region === 'extra-neutral') && eligible.has(cell.region)) {
        counts[cell.terrain]++
        tileCount++
      }
    }
  }
  return describeComposition(counts, tileCount)
}

function describeComposition(counts: Record<NeutralTerrain, number>, tileCount: number): NeutralTerrainComposition {
  const divisor = tileCount || 1
  return {
    tileCount, counts,
    fractions: {
      grass: counts.grass / divisor, forest: counts.forest / divisor,
      rock: counts.rock / divisor, water: counts.water / divisor,
    },
    traversableFraction: (counts.grass + counts.forest) / divisor,
  }
}

type GenerationFailureCode =
  | 'owned-obstruction' | 'protected-neutral-obstruction' | 'fixed-obstruction' | 'route-impossible'
  | 'composition-impossible' | 'attempts-exhausted' | 'internal-invalid'

export type NeutralTerrainGenerationResult =
  | Readonly<{
    ok: true
    battlefield: Battlefield
    assignments: readonly NeutralTerrainAssignment[]
    composition: NeutralTerrainComposition
    connectivity: RouteDiagnostics
    attempts: number
    reservedTiles: number
  }>
  | (InputFailure & { attempts: 0 })
  | Readonly<{
    ok: false
    code: GenerationFailureCode
    message: string
    attempts: number
    connectivity?: RouteDiagnostics
  }>

type Orbit = { first: number; second: number; size: 1 | 2 }
type Orbits = { list: Orbit[]; byIndex: Int32Array; counts: OrbitCounts }

function makeOrbits(grid: RouteGrid): Orbits {
  const list: Orbit[] = []
  const byIndex = new Int32Array(grid.size).fill(-1)
  const counts = { singles: 0, pairs: 0 }
  for (let i = 0; i < grid.size; i++) {
    if (!grid.eligible[i] || byIndex[i] >= 0) continue
    const x = i % grid.width
    const second = grid.tied ? i - x + reflectCell(x, grid.width) : i
    const size = second === i ? 1 : 2
    byIndex[i] = byIndex[second] = list.length
    list.push({ first: i, second, size })
    if (size === 1) counts.singles++
    else counts.pairs++
  }
  return { list, byIndex, counts }
}

function paint(
  grid: RouteGrid, orbits: Orbits, reserved: Uint8Array, quotas: Quotas, params: NeutralTerrainParams, rng: Rng,
): Int8Array {
  const kinds = new Int8Array(orbits.list.length).fill(-1)
  const selected = Array.from(orbits.list.keys())
  shuffle(rng, selected)

  for (const protectedPhase of [true, false]) {
    for (const start of selected) {
      if (kinds[start] >= 0 || Boolean(reserved[start]) !== protectedPhase) continue
      const size = orbits.list[start].size
      const quota = size === 1 ? quotas.singles : quotas.pairs
      const kind = pickWeighted(rng, protectedPhase ? quota.slice(0, 2) : quota)
      const { probability, minSize, maxSize } = params.cluster
      const target = rng.nextFloat() < probability ? minSize + randomInt(rng, maxSize - minSize + 1) : 1
      const frontier: number[] = []

      function claim(id: number) {
        kinds[id] = kind
        quota[kind]--
        const { first, second } = orbits.list[id]
        function offer(index: number) {
          const neighbor = orbits.byIndex[index]
          if (neighbor >= 0 && kinds[neighbor] < 0 && orbits.list[neighbor].size === size &&
              Boolean(reserved[neighbor]) === protectedPhase) frontier.push(neighbor)
        }
        forEachNeighbor(grid, first, offer)
        if (second !== first) forEachNeighbor(grid, second, offer)
      }

      claim(start)
      for (let placed = 1; placed < target && quota[kind] > 0 && frontier.length;) {
        const pick = randomInt(rng, frontier.length)
        const id = frontier[pick]
        frontier[pick] = frontier[frontier.length - 1]
        frontier.pop()
        if (kinds[id] >= 0) continue
        claim(id)
        placed++
      }
    }
  }
  return kinds
}

function routeFailure(grid: RouteGrid, open: Uint8Array, diagnostics: RouteDiagnostics): NeutralTerrainGenerationResult {
  const required = diagnostics.requiredRoutes
  const ownedOpen = open.map((value, i) => value | grid.ownedBlock[i])
  if (traceRoutes(grid, ownedOpen, required).connectivity.viable) {
    return {
      ok: false, code: 'owned-obstruction', attempts: 0, connectivity: diagnostics,
      message: 'Owned terrain or buildings prevent the required routes with all eligible neutral cells open.',
    }
  }
  if (traceRoutes(grid, new Uint8Array(grid.size).fill(1), required).connectivity.viable) {
    const neutralOpen = open.map((_, i) => 1 - grid.ownedBlock[i])
    const neutralOnly = traceRoutes(grid, neutralOpen, required).connectivity.viable
    return {
      ok: false, code: neutralOnly ? 'protected-neutral-obstruction' : 'fixed-obstruction',
      attempts: 0, connectivity: diagnostics,
      message: neutralOnly ? 'Ineligible neutral terrain prevents the required routes.' :
        'Owned terrain or buildings and ineligible neutral terrain jointly prevent the required routes.',
    }
  }
  return {
    ok: false, code: 'route-impossible', attempts: 0, connectivity: diagnostics,
    message: 'The battlefield dimensions or frontage cannot support the required routes even with all terrain open.',
  }
}

/** Derives private streams from rng.seed and returns a separate battlefield on success. */
export function generateNeutralTerrain(
  battlefield: Battlefield, rng: Rng, params: NeutralTerrainParams, table: TerrainTable,
  inputs: NeutralRouteInputs = {},
): NeutralTerrainGenerationResult {
  const valid = validateNeutralTerrainParams(params)
  if (!valid.ok) return { ...valid, attempts: 0 }
  const prepared = makeRouteGrid(battlefield, table, inputs, params.regions)
  if (!prepared.ok) return { ...prepared, attempts: 0 }
  const { grid } = prepared
  const open = grid.open.map((value, i) => value | grid.eligible[i])
  const stream = rng.derive(NEUTRAL_TERRAIN_VERSION)
  const order = [0, 1, 2, 3, 4, 5, 6, 7]
  shuffle(stream.derive('route-order'), order)
  const baseline = traceRoutes(grid, open, params.minRoutes, order[0])
  if (!baseline.connectivity.viable) return routeFailure(grid, open, baseline.connectivity)

  const orbits = makeOrbits(grid)
  if (!planQuotas(params, orbits.counts, { pairs: 0, singles: 0 }, stream.derive('feasibility'))) {
    return {
      ok: false, code: 'composition-impossible', attempts: 0, connectivity: baseline.connectivity,
      message: 'Terrain fractions cannot fit the number of eligible cells and their reflection groups.',
    }
  }

  for (let i = 0; i < params.maxAttempts; i++) {
    const attempt = stream.derive(`attempt:${i}`)
    const paths = i === 0 ? baseline : traceRoutes(grid, open, params.minRoutes, order[i])
    const reserve = new Uint8Array(orbits.list.length)
    const reserved = { singles: 0, pairs: 0 }
    for (const [id, { first, second, size }] of orbits.list.entries()) {
      if (!paths.reserved[first] && !paths.reserved[second]) continue
      reserve[id] = 1
      if (size === 1) reserved.singles++
      else reserved.pairs++
    }
    const quotas = planQuotas(params, orbits.counts, reserved, attempt.derive('composition'))
    if (!quotas) continue
    const kinds = paint(grid, orbits, reserve, quotas, params, attempt.derive('clusters'))
    const assignments: NeutralTerrainAssignment[] = []
    const paintedOpen = open.slice()
    const counts = { grass: 0, forest: 0, rock: 0, water: 0 }
    for (const [id, { first, second, size }] of orbits.list.entries()) {
      const terrain = NEUTRAL_KINDS[kinds[id]]
      counts[terrain] += size
      paintedOpen[first] = paintedOpen[second] = Number(kinds[id] < 2)
      assignments.push({ index: grid.toWorld(first), terrain })
      if (size === 2) assignments.push({ index: grid.toWorld(second), terrain })
    }
    assignments.sort((a, b) => a.index - b.index)
    const result = battlefield.withNeutralTerrain(assignments)
    const { connectivity } = traceRoutes(grid, paintedOpen, params.minRoutes)
    if (!result.ok || !connectivity.viable) {
      return {
        ok: false, code: 'internal-invalid', attempts: i + 1, connectivity,
        message: result.ok ? 'Constructed terrain failed the route postcondition.' : result.message,
      }
    }
    return {
      ok: true, battlefield: result.battlefield, assignments, connectivity, attempts: i + 1,
      composition: describeComposition(counts, assignments.length), reservedTiles: 2 * reserved.pairs + reserved.singles,
    }
  }
  return {
    ok: false, code: 'attempts-exhausted', attempts: params.maxAttempts, connectivity: baseline.connectivity,
    message: 'The route reservations did not fit the terrain bounds within the attempt limit.',
  }
}
