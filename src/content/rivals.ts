import { balance, type BuildingKind, type ShopKind } from '../balance'
import { makeBuilding, rectsOverlap } from '../sim/placement'
import type { City, PlacedBuilding } from '../sim/types'

type Spot = { x: number; y: number; rot?: 0 | 1 | 2 | 3; facing?: 0 | 1 | 2 | 3 }

type Layout = {
  barracks: Spot[]
  towers: Spot[]
  farms: Spot[]
}

/** Flat stipend purse matching open gold + settle stipend over rounds. */
export function rivalBudget(wins: number): number {
  return balance.startGold + wins * balance.stipend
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

export function rivalForWins(wins: number): City {
  const index = Math.min(RIVAL_COUNT - 1, Math.max(0, Math.floor(wins)))
  return build(layouts[index]!, rivalBudget(index))
}

function build(layout: Layout, budget: number): City {
  const buildings: PlacedBuilding[] = []
  let nextId = 1
  let spent = 0
  const tryAdd = (kind: BuildingKind, x: number, y: number, rot: 0 | 1 | 2 | 3 = 0, facing: 0 | 1 | 2 | 3 = 0) => {
    const cost = balance.buildings[kind].cost
    if (kind !== 'keep' && spent + cost > budget) return false
    buildings.push(makeBuilding(kind, `rival-${kind}-${nextId}`, x, y, rot, { locked: true, facing }))
    nextId += 1
    spent += cost
    return true
  }

  tryAdd('keep', balance.keepOrigin.x, balance.keepOrigin.y)
  for (const spot of layout.barracks) {
    tryAdd('barracks' satisfies ShopKind, spot.x, spot.y, spot.rot ?? 0, spot.facing ?? 0)
  }
  for (const spot of layout.towers) tryAdd('tower', spot.x, spot.y, spot.rot ?? 0)
  for (const spot of layout.farms) tryAdd('farm', spot.x, spot.y, spot.rot ?? 0)

  const wallCost = balance.buildings.wall.cost
  const wallW = balance.buildings.wall.w
  const wallH = balance.buildings.wall.h
  for (let x = balance.grid - wallW; x >= 0 && budget - spent >= wallCost; x -= wallW) {
    for (let y = 0; y <= balance.grid - wallH && budget - spent >= wallCost; y += wallH) {
      const spot = { x, y, w: wallW, h: wallH }
      if (buildings.some((building) => rectsOverlap(building, spot))) continue
      tryAdd('wall', x, y)
    }
  }

  // Rivals need fight gold for upkeep pulses.
  const gold = Math.max(40, Math.floor(budget * 0.5))
  return { gold, nextId, buildings }
}
