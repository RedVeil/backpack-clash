import type { Battlefield, BattlefieldSide } from '../battlefield'
import { battlefieldFrontage, checkNeutralRoutes, type RouteDiagnostics } from '../battlefield/neutral'
import { isTraversable, type TerrainTable } from '../terrain'
import { orthogonalNeighbors } from './placement'
import type { PreparedBuilding } from './battlePreparation'
import type { Cell } from './types'

type CityProjection = {
  buildings: readonly PreparedBuilding[]
  headquarters: PreparedBuilding
  occupied: ReadonlySet<number>
}
type BothCities = readonly [CityProjection, CityProjection]

export type TacticalDeployment = Readonly<{
  routes: RouteDiagnostics
  headquartersWithoutApproach: readonly BattlefieldSide[]
  warnings: readonly ('destructible-building-obstruction' | 'tactical-congestion')[]
}>

function outputs(city: CityProjection): Readonly<Cell>[] {
  return city.buildings.flatMap(building => building.output ? [building.output.cell] : [])
}

function approaches(field: Battlefield, city: CityProjection, side: BattlefieldSide): Cell[] {
  return orthogonalNeighbors(city.headquarters.cells).filter(point => {
    const cell = field.cellAt(point)
    if (!cell) return false
    if (cell.region === 'owned-city') return cell.owner === side
    return (cell.region !== 'city-gap' && cell.region !== 'locked-city') || cell.city === side
  })
}

/** Select an approach per keep for the frontage check, and collect candidates for output routes. */
export function planPermanentEndpoints(field: Battlefield, table: TerrainTable, cities: BothCities) {
  const candidates = [approaches(field, cities[0], 0), approaches(field, cities[1], 1)] as const
  const selected = ([0, 1] as const).map(side => {
    const reached = reachableFromOpposingFrontage(field, table, side)
    const direction = side === 0 ? 1 : -1
    return candidates[side]
      .sort((a, b) => a.y - b.y || direction * (a.x - b.x))
      .find(cell => reached[field.indexOf(cell)!])
  })
  const [left, right] = selected
  if (!left || !right) {
    return { ok: false, sides: ([0, 1] as const).filter(side => !selected[side]) } as const
  }
  const deployment = [outputs(cities[0]), outputs(cities[1])] as const
  return {
    ok: true,
    approaches: [left, right],
    endpoints: [[...deployment[0], left], [...deployment[1], right]],
    headquartersRoutes: {
      outputs: deployment,
      approaches: [deployment[1].length ? candidates[0] : [], deployment[0].length ? candidates[1] : []],
    },
  } as const
}

export function checkDeploymentRoutes(
  field: Battlefield, table: TerrainTable, requiredRoutes: number, cities: BothCities,
): { ok: true; diagnostics: TacticalDeployment } | Extract<ReturnType<typeof checkNeutralRoutes>, { ok: false }> {
  const occupied = new Set([...cities[0].occupied, ...cities[1].occupied])
  const check = checkNeutralRoutes(field, table, requiredRoutes, {
    endpoints: [outputs(cities[0]), outputs(cities[1])],
    occupied: [...occupied].map(index => field.coordinateAt(index)!),
  })
  if (!check.ok) return check
  const routes = check.connectivity
  const headquartersWithoutApproach = ([0, 1] as const).filter(side => {
    const reached = reachableFromOpposingFrontage(field, table, side, occupied)
    return !approaches(field, cities[side], side).some(cell => reached[field.indexOf(cell)!])
  })
  const warnings: TacticalDeployment['warnings'][number][] = []
  if (!routes.routesFound || routes.unreachableEndpoints.length || headquartersWithoutApproach.length) {
    warnings.push('destructible-building-obstruction')
  }
  if (routes.routesFound > 0 && routes.routesFound < requiredRoutes) warnings.push('tactical-congestion')
  return { ok: true, diagnostics: { routes, headquartersWithoutApproach, warnings } }
}

/** Terrain reachability uses orthogonal movement, with optional temporary occupancy. */
function reachableFromOpposingFrontage(
  field: Battlefield, table: TerrainTable, side: BattlefieldSide, occupied?: ReadonlySet<number>,
): Uint8Array {
  const size = field.width * field.height
  const reached = new Uint8Array(size)
  const queue = new Int32Array(size)
  let length = 0
  function visit(index: number) {
    if (reached[index] || occupied?.has(index) || !isTraversable(table, field.terrainAtIndex(index)!)) return
    reached[index] = 1
    queue[length++] = index
  }
  for (const cell of battlefieldFrontage(field, side === 0 ? 1 : 0)) visit(field.indexOf(cell)!)
  for (let i = 0; i < length; i++) {
    const index = queue[i]
    const x = index % field.width
    if (x > 0) visit(index - 1)
    if (x < field.width - 1) visit(index + 1)
    if (index >= field.width) visit(index - field.width)
    if (index + field.width < size) visit(index + field.width)
  }
  return reached
}
