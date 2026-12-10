import type { BuildingKind, ShopKind } from '../balance'
import { isMilitaryKind, requireBuilding } from '../sim/catalog'
import { legacySquareTerritory } from '../territory/legacy'
import { assertBattleSupported, UnsupportedBattleModeError } from '../sim/battleMode'
import { buildingOutput, facingIssue } from '../sim/facing'
import { resolveFootprint } from '../geometry/footprint'
import { cellsFor, cellsOverlap, footprint, inBoundsCells, makeBuilding } from '../sim/placement'
import { RIVAL_FIGHT_GOLD_FLOOR, RIVAL_FIGHT_GOLD_FRACTION, shippedRules, type SimRules } from '../sim/rules'
import type { Cell, City, PlacedBuilding } from '../sim/types'

type Spot = { x: number; y: number; rot?: 0 | 1 | 2 | 3; facing?: 0 | 1 | 2 | 3 }

type Layout = {
  barracks: Spot[]
  towers: Spot[]
  farms: Spot[]
}

/** Flat stipend purse matching open gold + settle stipend over rounds. */
export function rivalBudget(wins: number, rules?: SimRules): number {
  const active = rules ?? shippedRules()
  return active.startGold + wins * active.stipend
}

const layouts: Layout[] = [
  {
    barracks: [{ x: 0, y: 0, facing: 0 }],
    towers: [],
    farms: [{ x: 12, y: 22 }],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
    ],
    towers: [],
    farms: [{ x: 12, y: 22 }],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
    ],
    towers: [{ x: 18, y: 12 }],
    farms: [{ x: 12, y: 22 }],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
    ],
    towers: [{ x: 18, y: 12 }],
    farms: [
      { x: 12, y: 22 },
      { x: 18, y: 22 },
    ],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
    ],
    towers: [
      { x: 18, y: 12 },
      { x: 18, y: 4 },
    ],
    farms: [
      { x: 12, y: 22 },
      { x: 18, y: 22 },
    ],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
      { x: 4, y: 16, facing: 0 },
    ],
    towers: [
      { x: 18, y: 12 },
      { x: 18, y: 4 },
    ],
    farms: [
      { x: 12, y: 22 },
      { x: 8, y: 22 },
    ],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
      { x: 4, y: 16, facing: 0 },
    ],
    towers: [
      { x: 18, y: 12 },
      { x: 18, y: 4 },
      { x: 18, y: 20 },
    ],
    farms: [
      { x: 12, y: 22 },
      { x: 8, y: 22 },
    ],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
      { x: 4, y: 16, facing: 0 },
      { x: 14, y: 0, facing: 0 },
    ],
    towers: [
      { x: 18, y: 12 },
      { x: 18, y: 4 },
      { x: 18, y: 20 },
    ],
    farms: [
      { x: 8, y: 22 },
      { x: 12, y: 22 },
      { x: 8, y: 16 },
    ],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
      { x: 4, y: 16, facing: 0 },
      { x: 14, y: 0, facing: 0 },
    ],
    towers: [
      { x: 18, y: 12 },
      { x: 18, y: 4 },
      { x: 18, y: 20 },
      { x: 18, y: 26 },
    ],
    farms: [
      { x: 8, y: 22 },
      { x: 12, y: 22 },
      { x: 8, y: 16 },
    ],
  },
  {
    barracks: [
      { x: 0, y: 0, facing: 0 },
      { x: 0, y: 8, facing: 0 },
      { x: 0, y: 16, facing: 0 },
      { x: 4, y: 16, facing: 0 },
      { x: 14, y: 0, facing: 0 },
      { x: 14, y: 8, facing: 0 },
    ],
    towers: [
      { x: 18, y: 12 },
      { x: 18, y: 4 },
      { x: 18, y: 20 },
      { x: 18, y: 26 },
    ],
    farms: [
      { x: 8, y: 22 },
      { x: 12, y: 22 },
      { x: 8, y: 16 },
    ],
  },
]

export const RIVAL_COUNT = layouts.length

/**
 * The layout coordinates were written for this city. When a rules object matches
 * these sizes and costs, the historical builder runs unchanged, including the
 * east door of `rival-barracks-4` that the next barracks covers on tiers 5–9.
 * Any other grid or footprint uses `buildLegal`.
 */
const AUTHORED = {
  grid: 30,
  keepX: 6,
  keepY: 6,
  startGold: 80,
  stipend: 12,
  keep: { w: 8, h: 8, cost: 0 },
  barracks: { w: 4, h: 6, cost: 28 },
  tower: { w: 4, h: 4, cost: 26 },
  farm: { w: 4, h: 4, cost: 18 },
  wall: { w: 2, h: 2, cost: 4 },
} as const

export function rivalForWins(wins: number, rules?: SimRules): City {
  const active = rules ?? shippedRules()
  if (active.territory.mode !== 'legacy') throw new UnsupportedBattleModeError('The authored rival roster requires legacy rules.')
  assertBattleSupported(active)
  const index = Math.min(RIVAL_COUNT - 1, Math.max(0, Math.floor(wins)))
  const layout = layouts[index]!
  const budget = rivalBudget(index, active)
  if (authoredCompatible(active)) return buildAuthored(layout, budget, active)
  return buildLegal(layout, budget, active)
}

function authoredCompatible(rules: SimRules): boolean {
  const config = rules.config
  const same = (kind: string, size: { w: number; h: number; cost: number }) => {
    const spec = config.buildings[kind]
    if (!spec || spec.cost !== size.cost) return false
    const shape = resolveFootprint(spec)
    return shape.w === size.w && shape.h === size.h && shape.cells.length === size.w * size.h && shape.output === null
  }
  return (
    config.grid === AUTHORED.grid &&
    config.keepOrigin.x === AUTHORED.keepX &&
    config.keepOrigin.y === AUTHORED.keepY &&
    config.startGold === AUTHORED.startGold &&
    config.stipend === AUTHORED.stipend &&
    same('keep', AUTHORED.keep) &&
    same('barracks', AUTHORED.barracks) &&
    same('tower', AUTHORED.tower) &&
    same('farm', AUTHORED.farm) &&
    same('wall', AUTHORED.wall)
  )
}

function buildAuthored(layout: Layout, budget: number, rules: SimRules): City {
  const buildings: PlacedBuilding[] = []
  let nextId = 1
  let spent = 0
  const tryAdd = (kind: BuildingKind, x: number, y: number, rot: 0 | 1 | 2 | 3 = 0, facing: 0 | 1 | 2 | 3 = 0) => {
    const cost = requireBuilding(rules, kind).cost
    if (kind !== 'keep' && spent + cost > budget) return false
    buildings.push(makeBuilding(kind, `rival-${kind}-${nextId}`, x, y, rot, { locked: true, facing }, rules))
    nextId += 1
    spent += cost
    return true
  }

  tryAdd('keep', rules.keepOriginX, rules.keepOriginY)
  for (const spot of layout.barracks) {
    tryAdd('barracks' satisfies ShopKind, spot.x, spot.y, spot.rot ?? 0, spot.facing ?? 0)
  }
  for (const spot of layout.towers) tryAdd('tower', spot.x, spot.y, spot.rot ?? 0)
  for (const spot of layout.farms) tryAdd('farm', spot.x, spot.y, spot.rot ?? 0)

  const wall = requireBuilding(rules, 'wall')
  const wallCost = wall.cost
  const { w: wallW, h: wallH } = footprint('wall', false, rules)
  for (let x = rules.geometry.grid - wallW; x >= 0 && budget - spent >= wallCost; x -= wallW) {
    for (let y = 0; y <= rules.geometry.grid - wallH && budget - spent >= wallCost; y += wallH) {
      const spot = cellsFor('wall', x, y, 0, rules)
      if (buildings.some((building) => cellsOverlap(building.cells, spot))) continue
      tryAdd('wall', x, y)
    }
  }

  // Fight gold is not a schema field. The floor and fraction stay code constants.
  const gold = Math.max(RIVAL_FIGHT_GOLD_FLOOR, Math.floor(budget * RIVAL_FIGHT_GOLD_FRACTION))
  return { gold, nextId, buildings, territory: legacySquareTerritory(rules.config.grid) }
}

function buildLegal(layout: Layout, budget: number, rules: SimRules): City {
  const buildings: PlacedBuilding[] = []
  let nextId = 1
  let spent = 0
  const tryAdd = (
    kind: BuildingKind,
    x: number,
    y: number,
    rot: 0 | 1 | 2 | 3 = 0,
    facing: 0 | 1 | 2 | 3 = 0,
    search = false,
  ) => {
    const cost = requireBuilding(rules, kind).cost
    if (kind !== 'keep' && spent + cost > budget) return false
    const spot = search ? locate(buildings, kind, x, y, rot, facing, rules) : exact(buildings, kind, x, y, rot, facing, rules)
    if (!spot) {
      if (kind === 'keep') throw new Error(`Keep does not fit at (${x}, ${y}).`)
      return false
    }
    buildings.push(makeBuilding(kind, `rival-${kind}-${nextId}`, spot.x, spot.y, spot.rot, { locked: true, facing: spot.facing }, rules))
    nextId += 1
    spent += cost
    return true
  }

  tryAdd('keep', rules.keepOriginX, rules.keepOriginY)
  for (const spot of layout.barracks) {
    tryAdd('barracks' satisfies ShopKind, spot.x, spot.y, spot.rot ?? 0, spot.facing ?? 0, true)
  }
  for (const spot of layout.towers) tryAdd('tower', spot.x, spot.y, spot.rot ?? 0, 0, true)
  for (const spot of layout.farms) tryAdd('farm', spot.x, spot.y, spot.rot ?? 0, 0, true)

  const wall = requireBuilding(rules, 'wall')
  const wallCost = wall.cost
  const { w: wallW, h: wallH } = footprint('wall', false, rules)
  for (let x = rules.geometry.grid - wallW; x >= 0 && budget - spent >= wallCost; x -= wallW) {
    for (let y = 0; y <= rules.geometry.grid - wallH && budget - spent >= wallCost; y += wallH) {
      tryAdd('wall', x, y)
    }
  }

  const gold = Math.max(RIVAL_FIGHT_GOLD_FLOOR, Math.floor(budget * RIVAL_FIGHT_GOLD_FRACTION))
  return { gold, nextId, buildings, territory: legacySquareTerritory(rules.config.grid) }
}

function exact(
  buildings: readonly PlacedBuilding[],
  kind: BuildingKind,
  x: number,
  y: number,
  rot: 0 | 1 | 2 | 3,
  facing: 0 | 1 | 2 | 3,
  rules: SimRules,
): Spot | null {
  if (!legalAt(buildings, kind, x, y, rot, facing, rules)) return null
  return { x, y, rot, facing }
}

function locate(
  buildings: readonly PlacedBuilding[],
  kind: BuildingKind,
  x: number,
  y: number,
  rot: 0 | 1 | 2 | 3,
  facing: 0 | 1 | 2 | 3,
  rules: SimRules,
): Spot | null {
  if (legalAt(buildings, kind, x, y, rot, facing, rules)) return { x, y, rot, facing }
  const size = footprintOf(kind, rot, rules)
  for (let scanY = 0; scanY <= rules.geometry.grid - size.h; scanY++) {
    for (let scanX = 0; scanX <= rules.geometry.grid - size.w; scanX++) {
      if (legalAt(buildings, kind, scanX, scanY, rot, facing, rules)) {
        return { x: scanX, y: scanY, rot, facing }
      }
    }
  }
  return null
}

function legalAt(
  buildings: readonly PlacedBuilding[],
  kind: BuildingKind,
  x: number,
  y: number,
  rot: 0 | 1 | 2 | 3,
  facing: 0 | 1 | 2 | 3,
  rules: SimRules,
): boolean {
  const cells = cellsFor(kind, x, y, rot, rules)
  if (!inBoundsCells(cells, rules)) return false
  if (buildings.some((building) => cellsOverlap(cells, building.cells))) return false
  if (coversOutput(buildings, cells, rules)) return false
  if (!isMilitaryKind(rules, kind)) return true
  const building = makeBuilding(kind, 'probe', x, y, rot, { facing }, rules)
  return facingIssue({ gold: 0, nextId: 1, buildings: [...buildings], territory: legacySquareTerritory(rules.config.grid) }, building, facing, rules) === null
}

function coversOutput(buildings: readonly PlacedBuilding[], cells: readonly Cell[], rules: SimRules): boolean {
  const occupied = new Set(cells.map((cell) => `${cell.x},${cell.y}`))
  for (const building of buildings) {
    if (!isMilitaryKind(rules, building.kind)) continue
    const output = buildingOutput(building, rules)
    if (output && occupied.has(`${output.x},${output.y}`)) return true
  }
  return false
}

function footprintOf(kind: BuildingKind, rot: 0 | 1 | 2 | 3, rules: SimRules): { w: number; h: number } {
  return footprint(kind, rot % 2 === 1, rules)
}
