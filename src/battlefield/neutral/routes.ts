import { BATTLEFIELD_LIMITS, type Battlefield } from '..'
import type { TerrainTable } from '../../terrain'
import type { Coord } from '../../territory'
import { forEachNeighbor, makeRouteGrid, type NeutralRouteInputs, type RouteGrid } from './grid'
import type { InputFailure } from './params'

type RouteEndpoint = Readonly<{ side: 0 | 1; cell: Readonly<Coord> }>

export type RouteDiagnostics = Readonly<{
  viable: boolean
  requiredRoutes: number
  /** Exact on failure to reach requiredRoutes, capped at requiredRoutes otherwise. */
  routesFound: number
  unreachableEndpoints: readonly RouteEndpoint[]
  /** Present when headquarters routes were requested. Positions and sides are in world space. */
  outputsWithoutHeadquartersRoute?: readonly RouteEndpoint[]
}>

export function checkNeutralRoutes(
  battlefield: Battlefield, table: TerrainTable, minRoutes: number, inputs: NeutralRouteInputs = {},
): { ok: true; connectivity: RouteDiagnostics } | InputFailure {
  if (!Number.isSafeInteger(minRoutes) || minRoutes < 1 || minRoutes > BATTLEFIELD_LIMITS.maxHeight) {
    return { ok: false, code: 'invalid-parameters', message: 'Invalid neutral terrain parameter: minRoutes.' }
  }
  const prepared = makeRouteGrid(battlefield, table, inputs, [])
  if (!prepared.ok) return prepared
  return { ok: true, connectivity: traceRoutes(prepared.grid, prepared.grid.open, minRoutes).connectivity }
}

export function traceRoutes(grid: RouteGrid, open: Uint8Array, requiredRoutes: number, order = 0) {
  const { reserved, routesFound } = disjointRoutes(grid, open, requiredRoutes, order)
  const unreachableEndpoints: RouteEndpoint[] = []
  const outputsWithoutHeadquartersRoute: RouteEndpoint[] = []
  for (const side of [0, 1] as const) {
    reservePaths(grid, open, grid.fronts[1 - side], grid.ends[side], order, reserved, side, unreachableEndpoints)
  }
  if (grid.headquarters) {
    for (const side of [0, 1] as const) {
      const outputs = grid.headquarters.outputs[side]
      if (!outputs.length) continue
      const roots = grid.headquarters.approaches[1 - side]
      // Reuse the protected terrain and existing reservations when they already connect an output.
      const protectedOpen = open.map((passable, i) => passable && (!grid.eligible[i] || reserved[i]) ? 1 : 0)
      const protectedTree = pathTree(grid, protectedOpen, roots, order)
      const unconnected = outputs.filter(index => protectedTree[index] < 0)
      reservePaths(grid, open, roots, unconnected, order, reserved, side, outputsWithoutHeadquartersRoute)
    }
  }
  const connectivity: RouteDiagnostics = {
    viable: routesFound >= requiredRoutes && !unreachableEndpoints.length && !outputsWithoutHeadquartersRoute.length,
    requiredRoutes, routesFound,
    unreachableEndpoints: unreachableEndpoints.sort(compareEndpoints),
    ...(grid.headquarters ? { outputsWithoutHeadquartersRoute: outputsWithoutHeadquartersRoute.sort(compareEndpoints) } : {}),
  }
  return { reserved, connectivity }
}

function compareEndpoints(a: RouteEndpoint, b: RouteEndpoint): number {
  return a.side - b.side || a.cell.y - b.cell.y || a.cell.x - b.cell.x
}

/** Reserve the union of the paths to the nearest root using a single multi-source search. */
function reservePaths(
  grid: RouteGrid, open: Uint8Array, roots: readonly number[], endpoints: readonly number[],
  order: number, reserved: Uint8Array, side: 0 | 1, unreachable: RouteEndpoint[],
): void {
  if (!endpoints.length) return
  const parent = pathTree(grid, open, roots, order)
  const worldSide = (grid.flipped ? 1 - side : side) as 0 | 1
  for (const endpoint of endpoints) {
    if (parent[endpoint] < 0) {
      const world = grid.toWorld(endpoint)
      unreachable.push({ side: worldSide, cell: { x: world % grid.width, y: Math.floor(world / grid.width) } })
      continue
    }
    let i = endpoint
    while (reserved[i] !== 2) {
      reserved[i] = 2
      if (parent[i] === i) break
      i = parent[i]
    }
  }
  // A search with different roots cannot reuse this search's suffix.
  for (let i = 0; i < reserved.length; i++) if (reserved[i] === 2) reserved[i] = 1
}

function pathTree(grid: RouteGrid, open: Uint8Array, roots: readonly number[], order: number): Int32Array {
  const parent = new Int32Array(grid.size).fill(-1)
  const queue = new Int32Array(grid.size)
  let length = 0
  for (let r = 0; r < roots.length; r++) {
    const i = roots[order & 4 ? roots.length - 1 - r : r]
    if (!open[i]) continue
    parent[i] = i
    queue[length++] = i
  }
  for (let k = 0; k < length; k++) {
    const i = queue[k]
    forEachNeighbor(grid, i, j => {
      if (!open[j] || parent[j] >= 0) return
      parent[j] = i
      queue[length++] = j
    }, order)
  }
  return parent
}

/** Unit-capacity node splitting, with an iterative augmenting-path search. */
function disjointRoutes(grid: RouteGrid, open: Uint8Array, required: number, order: number) {
  const reserved = new Uint8Array(grid.size)
  const left = grid.fronts[0].filter(i => open[i])
  const right = grid.fronts[1].filter(i => open[i])
  if (left.length === 0 || right.length === 0) return { reserved, routesFound: 0 }

  const source = grid.size * 2
  const sink = source + 1
  const first = new Int32Array(sink + 1).fill(-1)
  const to = new Int32Array(10 * grid.size + 2 * (left.length + right.length))
  const next = new Int32Array(to.length)
  const capacity = new Uint8Array(to.length)
  const vertexEdge = new Int32Array(grid.size).fill(-1)
  let count = 0

  function add(from: number, dest: number) {
    to[count] = dest
    next[count] = first[from]
    capacity[count] = 1
    first[from] = count++
    to[count] = from
    next[count] = first[dest]
    first[dest] = count++
  }

  for (let i = 0; i < grid.size; i++) {
    if (!open[i]) continue
    vertexEdge[i] = count
    add(i * 2, i * 2 + 1)
    forEachNeighbor(grid, i, j => {
      if (open[j]) add(i * 2 + 1, j * 2)
    }, order)
  }
  if (order & 4) left.reverse()
  for (const i of left) add(source, 2 * i)
  for (const i of right) add(2 * i + 1, sink)

  const parent = new Int32Array(sink + 1)
  const queue = new Int32Array(sink + 1)
  let routesFound = 0
  while (routesFound < required) {
    parent.fill(-1)
    parent[source] = -2
    queue[0] = source
    let length = 1
    for (let k = 0; k < length && parent[sink] < 0; k++) {
      for (let edge = first[queue[k]]; edge >= 0; edge = next[edge]) {
        const j = to[edge]
        if (!capacity[edge] || parent[j] !== -1) continue
        parent[j] = edge
        queue[length++] = j
        if (j === sink) break
      }
    }
    if (parent[sink] < 0) break
    for (let i = sink; i !== source;) {
      const edge = parent[i]
      capacity[edge] = 0
      capacity[edge ^ 1] = 1
      i = to[edge ^ 1]
    }
    routesFound++
  }
  for (let i = 0; i < grid.size; i++) {
    if (vertexEdge[i] >= 0 && capacity[vertexEdge[i]] === 0) reserved[i] = 1
  }
  return { reserved, routesFound }
}
