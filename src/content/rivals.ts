import type { BuildingKind, ShopKind } from '../balance'
import { makeBuilding, rectsOverlap } from '../sim/placement'
import { requireBuilding } from '../sim/catalog'
import { RIVAL_FIGHT_GOLD_FLOOR, RIVAL_FIGHT_GOLD_FRACTION, shippedRules, type SimRules } from '../sim/rules'
import type { City, PlacedBuilding } from '../sim/types'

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

export function rivalForWins(wins: number, rules?: SimRules): City {
  const active = rules ?? shippedRules()
  const index = Math.min(RIVAL_COUNT - 1, Math.max(0, Math.floor(wins)))
  return build(layouts[index]!, rivalBudget(index, active), active)
}

function build(layout: Layout, budget: number, rules: SimRules): City {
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
  const wallW = wall.w
  const wallH = wall.h
  for (let x = rules.geometry.grid - wallW; x >= 0 && budget - spent >= wallCost; x -= wallW) {
    for (let y = 0; y <= rules.geometry.grid - wallH && budget - spent >= wallCost; y += wallH) {
      const spot = { x, y, w: wallW, h: wallH }
      if (buildings.some((building) => rectsOverlap(building, spot))) continue
      tryAdd('wall', x, y)
    }
  }

  // Fight gold is not a schema field. The floor and fraction stay code constants.
  const gold = Math.max(RIVAL_FIGHT_GOLD_FLOOR, Math.floor(budget * RIVAL_FIGHT_GOLD_FRACTION))
  return { gold, nextId, buildings }
}
