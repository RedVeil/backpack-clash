import { reflectCell, type Battlefield } from '..'
import { isTraversable, type TerrainTable } from '../../terrain'
import { TERRAIN_KINDS, type Coord } from '../../territory'
import type { InputFailure, NeutralRegion } from './params'

type BySide<T> = readonly [readonly T[], readonly T[]]

export type NeutralRouteInputs = Readonly<{
  /** Defaults to the neutral-facing edge of each city's rectangle, including gap grass. */
  frontage?: BySide<Coord>
  /** Eligible outputs and required approaches, which may be in neutral space. */
  endpoints?: BySide<Coord>
  /** Require a route from each output to any approach in the opposing headquarters' set. */
  headquartersRoutes?: Readonly<{ outputs: BySide<Coord>; approaches: BySide<Coord> }>
  /** Projected, occupied city footprint cells. */
  occupied?: readonly Coord[]
}>

export type RouteGrid = {
  width: number
  size: number
  toWorld: (index: number) => number
  flipped: boolean
  tied: boolean
  eligible: Uint8Array
  open: Uint8Array
  ownedBlock: Uint8Array
  fronts: [number[], number[]]
  ends: [number[], number[]]
  headquarters?: { outputs: [number[], number[]]; approaches: [number[], number[]] }
}

const FEATURE = { frontage: 1, endpoint: 4, occupied: 16, output: 32, approach: 128 } as const
const LEFT_FEATURES = FEATURE.frontage | FEATURE.endpoint | FEATURE.output | FEATURE.approach
const RIGHT_FEATURES = LEFT_FEATURES << 1

const REGION_CODE = { 'owned-city': 0, 'city-gap': 1, 'central-neutral': 2, 'extra-neutral': 3, 'locked-city': 4 } as const

function invalid(message: string): InputFailure {
  return { ok: false, code: 'invalid-route-input', message }
}

export function battlefieldFrontage(battlefield: Battlefield, side: 0 | 1): Coord[] {
  const { x, y, w, h } = battlefield.cities[side].worldBounds
  return Array.from({ length: h }, (_, row) => ({ x: side === 0 ? x + w - 1 : x, y: y + row }))
}

export function makeRouteGrid(
  battlefield: Battlefield, table: TerrainTable, inputs: NeutralRouteInputs, regions: readonly NeutralRegion[],
): { ok: true; grid: RouteGrid } | InputFailure {
  if (!isTraversable(table, 'grass') || !isTraversable(table, 'forest') ||
      isTraversable(table, 'rock') || isTraversable(table, 'water')) {
    return invalid('Route checks require traversable grass and forest and blocking rock and water.')
  }
  const { width, height } = battlefield
  const size = width * height
  const reflect = (i: number) => i - i % width + reflectCell(i % width, width)
  const location = new Uint8Array(size)
  const features = new Uint16Array(size)
  const open = new Uint8Array(size)
  const eligible = new Uint8Array(size)
  const ownedBlock = new Uint8Array(size)
  const regionSet = new Set<string>(regions)

  for (let i = 0; i < size; i++) {
    const cell = battlefield.cellAt({ x: i % width, y: Math.floor(i / width) })!
    const side = cell.region === 'owned-city' ? cell.owner : cell.region === 'central-neutral' ? 0 : cell.city
    // Ownership does not affect path selection inside the complete city map.
    const region = cell.region === 'locked-city' ? 'owned-city' : cell.region
    location[i] = 16 * REGION_CODE[region] + 8 * side + TERRAIN_KINDS.indexOf(cell.terrain)
    open[i] = Number(isTraversable(table, cell.terrain))
    eligible[i] = Number(regionSet.has(cell.region))
    ownedBlock[i] = Number(region === 'owned-city' && !open[i])
  }
  for (const coord of inputs.occupied ?? []) {
    const i = coord ? battlefield.indexOf(coord) : undefined
    if (i === undefined || battlefield.cellAt(coord)?.region !== 'owned-city') {
      return invalid('Occupied cells must lie on owned city terrain.')
    }
    open[i] = 0
    ownedBlock[i] = 1
    features[i] |= FEATURE.occupied
  }
  const fronts = inputs.frontage ?? [battlefieldFrontage(battlefield, 0), battlefieldFrontage(battlefield, 1)]
  const ends = inputs.endpoints ?? [[], []]
  const groups: (readonly [BySide<Coord>, number])[] = [[fronts, FEATURE.frontage], [ends, FEATURE.endpoint]]
  if (inputs.headquartersRoutes) {
    groups.push(
      [inputs.headquartersRoutes.outputs, FEATURE.output], [inputs.headquartersRoutes.approaches, FEATURE.approach],
    )
  }
  for (const [bySide, flag] of groups) {
    for (const side of [0, 1] as const) {
      const points = bySide?.[side]
      if (!Array.isArray(points)) return invalid('Frontage and route endpoints must be supplied for both sides.')
      for (const coord of points) {
        const i = coord ? battlefield.indexOf(coord) : undefined
        const cell = i === undefined ? undefined : battlefield.cellAt(coord)
        if (i === undefined || !cell) return invalid('Frontage and endpoints must lie on the battlefield.')
        const cellSide = cell.region === 'owned-city' ? cell.owner : (cell.region === 'city-gap' || cell.region === 'locked-city') ? cell.city : null
        if (cellSide !== side && (flag === FEATURE.frontage || cellSide !== null)) {
          return invalid('Frontage must lie inside its city. Endpoints may also lie in neutral space.')
        }
        features[i] |= flag << side
      }
    }
  }

  // Compare the full input with its reflected, side-renamed image. No hashes or IDs break ties.
  let comparison = 0
  for (let i = 0; i < size && comparison === 0; i++) {
    const mirror = reflect(i)
    const reflectedRegion = location[mirror] >> 4
    const reflectedLocation = reflectedRegion === REGION_CODE['central-neutral'] ? location[mirror] : location[mirror] ^ 8
    const flags = features[mirror]
    const reflectedFlags = ((flags & LEFT_FEATURES) << 1) | ((flags & RIGHT_FEATURES) >> 1) | (flags & FEATURE.occupied)
    comparison = location[i] - reflectedLocation || features[i] - reflectedFlags
  }
  const flipped = comparison > 0
  const toWorld = flipped ? reflect : (index: number) => index
  const grid: RouteGrid = {
    width, size, flipped, toWorld, tied: comparison === 0,
    eligible: new Uint8Array(size), open: new Uint8Array(size), ownedBlock: new Uint8Array(size),
    fronts: [[], []], ends: [[], []],
  }
  if (inputs.headquartersRoutes) grid.headquarters = { outputs: [[], []], approaches: [[], []] }
  for (let i = 0; i < size; i++) {
    const world = toWorld(i)
    grid.eligible[i] = eligible[world]
    grid.open[i] = open[world]
    grid.ownedBlock[i] = ownedBlock[world]
    for (const side of [0, 1] as const) {
      const worldSide = flipped ? 1 - side : side
      const flags = features[world] >> worldSide
      if (flags & FEATURE.frontage) grid.fronts[side].push(i)
      if (flags & FEATURE.endpoint) grid.ends[side].push(i)
      if (flags & FEATURE.output) grid.headquarters?.outputs[side].push(i)
      if (flags & FEATURE.approach) grid.headquarters?.approaches[side].push(i)
    }
  }
  return { ok: true, grid }
}

export function forEachNeighbor(grid: RouteGrid, i: number, visit: (j: number) => void, order = 0): void {
  const { width, size } = grid
  const x = i % width
  const left = x > 0 ? i - 1 : -1
  const right = x < width - 1 ? i + 1 : -1
  const up = i >= width ? i - width : -1
  const down = i + width < size ? i + width : -1
  const first = order & 1 ? right : left
  const second = order & 1 ? left : right
  const third = order & 2 ? down : up
  const fourth = order & 2 ? up : down
  if (first >= 0) visit(first)
  if (second >= 0) visit(second)
  if (third >= 0) visit(third)
  if (fourth >= 0) visit(fourth)
}
