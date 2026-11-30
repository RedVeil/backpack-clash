import { balance, type BuildingKind, type Facing, type ShopKind } from '../balance'
import type { Cell, City, PlacedBuilding } from './types'

export type PlaceReason = 'bounds' | 'overlap' | 'gold' | 'footprint'

export type PlaceResult =
  | { ok: true; city: City }
  | { ok: false; reason: PlaceReason }

export function shapeCells(kind: BuildingKind, rot: 0 | 1 | 2 | 3): Cell[] {
  const size = footprint(kind, rot % 2 === 1)
  const cells: Cell[] = []
  for (let y = 0; y < size.h; y++) {
    for (let x = 0; x < size.w; x++) cells.push({ x, y })
  }
  return cells
}

export function cellsFor(kind: BuildingKind, originX: number, originY: number, rot: 0 | 1 | 2 | 3): Cell[] {
  return shapeCells(kind, rot).map((cell) => ({ x: originX + cell.x, y: originY + cell.y }))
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

export function footprint(kind: BuildingKind, turned: boolean): { w: number; h: number } {
  const spec = balance.buildings[kind]
  if (turned && spec.w !== spec.h) return { w: spec.h, h: spec.w }
  return { w: spec.w, h: spec.h }
}

export function nextRot(kind: BuildingKind, rot: 0 | 1 | 2 | 3): 0 | 1 | 2 | 3 {
  const spec = balance.buildings[kind]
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

export function inBoundsCells(cells: readonly Cell[]): boolean {
  for (const cell of cells) {
    if (cell.x < 0 || cell.y < 0 || cell.x >= balance.grid || cell.y >= balance.grid) return false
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

export function moveFee(kind: BuildingKind): number {
  const cost = balance.buildings[kind].cost
  const priced = cost > 0 ? cost : 20
  return Math.ceil(priced * balance.shop.moveFeeFraction)
}

function fits(buildings: readonly PlacedBuilding[], cells: readonly Cell[], ignoreId?: string): PlaceReason | null {
  if (!inBoundsCells(cells)) return 'bounds'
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
): PlaceResult {
  const cost = balance.buildings[kind].cost
  if (city.gold < cost) return { ok: false, reason: 'gold' }
  const cells = cellsFor(kind, x, y, rot)
  const blocked = fits(city.buildings, cells)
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
): PlaceResult {
  const current = city.buildings.find((b) => b.id === id)
  if (!current) return { ok: false, reason: 'footprint' }
  const cells = cellsFor(current.kind, x, y, rot)
  const blocked = fits(city.buildings, cells, id)
  if (blocked) return { ok: false, reason: blocked }
  const fee = current.locked ? moveFee(current.kind) : 0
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
): PlacedBuilding {
  const cells = cellsFor(kind, x, y, rot)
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
