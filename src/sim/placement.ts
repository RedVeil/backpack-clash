import type { BuildingKind, Facing, ShopKind } from '../balance'
import { requireBuilding } from './catalog'
import type { Territory } from '../territory/types'
import { constructionBlock, type LandBlockCode } from './landCheck'
import type { SimRules } from './rules'
import { ZERO_COST_MOVE_BASIS, shippedRules } from './rules'
import type { Cell, City, PlacedBuilding } from './types'

/** `LandBlockCode` reasons occur only in procedural territory mode. */
export type PlaceReason = 'bounds' | 'overlap' | 'gold' | 'footprint' | LandBlockCode

export type PlaceResult =
  | { ok: true; city: City }
  | { ok: false; reason: PlaceReason }

function use(rules?: SimRules): SimRules {
  return rules ?? shippedRules()
}

export function shapeCells(kind: BuildingKind, rot: 0 | 1 | 2 | 3, rules?: SimRules): Cell[] {
  const size = footprint(kind, rot % 2 === 1, rules)
  const cells: Cell[] = []
  for (let y = 0; y < size.h; y++) {
    for (let x = 0; x < size.w; x++) cells.push({ x, y })
  }
  return cells
}

export function cellsFor(
  kind: BuildingKind,
  originX: number,
  originY: number,
  rot: 0 | 1 | 2 | 3,
  rules?: SimRules,
): Cell[] {
  return shapeCells(kind, rot, rules).map((cell) => ({ x: originX + cell.x, y: originY + cell.y }))
}

export function boundsOf(cells: readonly Cell[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const cell of cells) {
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

export function footprint(kind: BuildingKind, turned: boolean, rules?: SimRules): { w: number; h: number } {
  const spec = requireBuilding(use(rules), kind)
  if (turned && spec.w !== spec.h) return { w: spec.h, h: spec.w }
  return { w: spec.w, h: spec.h }
}

export function nextRot(kind: BuildingKind, rot: 0 | 1 | 2 | 3, rules?: SimRules): 0 | 1 | 2 | 3 {
  const spec = requireBuilding(use(rules), kind)
  if (spec.w !== spec.h) return rot % 2 === 0 ? 1 : 0
  return rot
}

export function rectsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function cellsOverlap(a: readonly Cell[], b: readonly Cell[]): boolean {
  const set = new Set(a.map((cell) => `${cell.x},${cell.y}`))
  for (const cell of b) {
    if (set.has(`${cell.x},${cell.y}`)) return true
  }
  return false
}

export function inBoundsCells(cells: readonly Cell[], rules?: SimRules): boolean {
  const grid = use(rules).geometry.grid
  for (const cell of cells) {
    if (cell.x < 0 || cell.y < 0 || cell.x >= grid || cell.y >= grid) return false
  }
  return true
}

export function buildingAt(buildings: readonly PlacedBuilding[], x: number, y: number): PlacedBuilding | null {
  for (let i = buildings.length - 1; i >= 0; i--) {
    const b = buildings[i]
    if (b.cells.some((cell) => cell.x === x && cell.y === y)) return b
  }
  return null
}

export function orthogonalNeighbors(cells: readonly Cell[]): Cell[] {
  const owned = new Set(cells.map((cell) => `${cell.x},${cell.y}`))
  const found = new Map<string, Cell>()
  for (const cell of cells) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const x = cell.x + dx
      const y = cell.y + dy
      const key = `${x},${y}`
      if (owned.has(key) || found.has(key)) continue
      found.set(key, { x, y })
    }
  }
  return [...found.values()]
}

export function moveFee(kind: BuildingKind, rules?: SimRules): number {
  const active = use(rules)
  const cost = requireBuilding(active, kind).cost
  const priced = cost > 0 ? cost : ZERO_COST_MOVE_BASIS
  return Math.ceil(priced * active.moveFeeFraction)
}

/** The land a building would stand on, and what kind of building it is. */
export type BuildSite = { territory: Territory; kind: string }

/**
 * Bounds, then the first overlapping building in array order. `ignoreId` is the
 * building being moved. Legacy rules check the square grid. Procedural rules
 * check ownership and terrain on `site` instead, which they therefore require.
 */
export function footprintIssue(
  buildings: readonly PlacedBuilding[],
  cells: readonly Cell[],
  rules: SimRules,
  ignoreId?: string,
  site?: BuildSite,
): 'bounds' | 'overlap' | LandBlockCode | null {
  if (rules.territory.mode === 'procedural') {
    if (!site) throw new Error('Procedural territory rules need the land to check a footprint.')
    const block = constructionBlock(site.territory, site.kind, cells, rules)
    if (block) return block.code
  } else if (!inBoundsCells(cells, rules)) return 'bounds'
  for (const other of buildings) {
    if (other.id === ignoreId) continue
    if (cellsOverlap(cells, other.cells)) return 'overlap'
  }
  return null
}

export function placeBuilding(
  city: City,
  kind: ShopKind,
  x: number,
  y: number,
  rot: 0 | 1 | 2 | 3 = 0,
  facing: Facing = 0,
  rules?: SimRules,
): PlaceResult {
  const active = use(rules)
  const cost = requireBuilding(active, kind).cost
  if (city.gold < cost) return { ok: false, reason: 'gold' }
  const cells = cellsFor(kind, x, y, rot, active)
  const blocked = footprintIssue(city.buildings, cells, active, undefined, { territory: city.territory, kind })
  if (blocked) return { ok: false, reason: blocked }
  const box = boundsOf(cells)
  const building: PlacedBuilding = {
    id: `${kind}-${city.nextId}`,
    kind,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rot,
    facing,
    cells,
    scarred: false,
    locked: false,
  }
  return {
    ok: true,
    city: {
      ...city,
      gold: city.gold - cost,
      nextId: city.nextId + 1,
      buildings: [...city.buildings, building],
    },
  }
}

export function moveBuilding(
  city: City,
  id: string,
  x: number,
  y: number,
  rot: 0 | 1 | 2 | 3,
  rules?: SimRules,
): PlaceResult {
  const active = use(rules)
  const current = city.buildings.find((b) => b.id === id)
  if (!current) return { ok: false, reason: 'footprint' }
  const cells = cellsFor(current.kind, x, y, rot, active)
  const blocked = footprintIssue(city.buildings, cells, active, id, { territory: city.territory, kind: current.kind })
  if (blocked) return { ok: false, reason: blocked }
  const fee = current.locked ? moveFee(current.kind, active) : 0
  if (city.gold < fee) return { ok: false, reason: 'gold' }
  const box = boundsOf(cells)
  return {
    ok: true,
    city: {
      ...city,
      gold: city.gold - fee,
      buildings: city.buildings.map((b) =>
        b.id === id
          ? {
              ...b,
              x: box.x,
              y: box.y,
              w: box.w,
              h: box.h,
              rot,
              cells,
            }
          : b,
      ),
    },
  }
}

export function setFacing(city: City, id: string, facing: Facing): City | null {
  const current = city.buildings.find((b) => b.id === id)
  if (!current) return null
  return {
    ...city,
    buildings: city.buildings.map((b) => (b.id === id ? { ...b, facing } : b)),
  }
}

export function lockAllBuildings(city: City): City {
  return {
    ...city,
    buildings: city.buildings.map((building) => ({ ...building, locked: true })),
  }
}

export function makeBuilding(
  kind: BuildingKind,
  id: string,
  x: number,
  y: number,
  rot: 0 | 1 | 2 | 3 = 0,
  extras: Partial<Pick<PlacedBuilding, 'scarred' | 'locked' | 'facing'>> = {},
  rules?: SimRules,
): PlacedBuilding {
  const cells = cellsFor(kind, x, y, rot, rules)
  const box = boundsOf(cells)
  return {
    id,
    kind,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rot,
    facing: extras.facing ?? 0,
    cells,
    scarred: extras.scarred ?? false,
    locked: extras.locked ?? true,
  }
}
