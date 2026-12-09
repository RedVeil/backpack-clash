import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { cloneConfig, loadConfig, type EditableConfig } from '../config'
import { isMilitaryKind, requireBuilding } from '../sim/catalog'
import { facingIssue } from '../sim/facing'
import { cellsFor, cellsOverlap, inBoundsCells } from '../sim/placement'
import { prepareRules, type SimRules } from '../sim/rules'
import type { City } from '../sim/types'
import { RIVAL_COUNT, rivalBudget, rivalForWins } from './rivals'

function resize(body: EditableConfig, kind: string, w: number, h: number) {
  const spec = body.buildings[kind] as { w: number; h: number } | undefined
  if (!spec) throw new Error(kind)
  spec.w = w
  spec.h = h
  for (const building of Object.values(body.buildings) as { upgradeOf?: string; w: number; h: number }[]) {
    if (building.upgradeOf === kind) {
      building.w = w
      building.h = h
    }
  }
}

const shippedCities = JSON.parse(
  readFileSync(new URL('./rivals.shipped.json', import.meta.url).pathname, 'utf8'),
) as Array<{
  i: number
  gold: number
  nextId: number
  buildings: Array<{ id: string; kind: string; x: number; y: number; w: number; h: number; rot: number; facing: number }>
}>

function signature(city: City) {
  return {
    gold: city.gold,
    nextId: city.nextId,
    buildings: city.buildings.map((building) => ({
      id: building.id,
      kind: building.kind,
      x: building.x,
      y: building.y,
      w: building.w,
      h: building.h,
      rot: building.rot,
      facing: building.facing,
    })),
  }
}

function expectLegal(city: City, rules: SimRules, budget: number) {
  const keeps = city.buildings.filter((building) => building.kind === 'keep')
  expect(keeps).toHaveLength(1)
  const keep = keeps[0]!
  expect(keep.x).toBe(rules.keepOriginX)
  expect(keep.y).toBe(rules.keepOriginY)
  expect(keep.cells).toEqual(cellsFor('keep', rules.keepOriginX, rules.keepOriginY, 0, rules))
  let spent = 0
  for (const building of city.buildings) {
    expect(inBoundsCells(building.cells, rules), building.id).toBe(true)
    const cost = requireBuilding(rules, building.kind).cost
    if (building.kind !== 'keep') expect(spent + cost).toBeLessThanOrEqual(budget)
    spent += cost
    if (isMilitaryKind(rules, building.kind)) {
      expect(facingIssue(city, building, building.facing, rules), building.id).toBeNull()
    }
  }
  for (let i = 0; i < city.buildings.length; i++) {
    for (let j = i + 1; j < city.buildings.length; j++) {
      const left = city.buildings[i]!
      const right = city.buildings[j]!
      expect(cellsOverlap(left.cells, right.cells), `${left.id} ${right.id}`).toBe(false)
    }
  }
  expect(city.gold).toBe(Math.max(40, Math.floor(budget * 0.5)))
}

describe('scripted rivals', () => {
  it('matches the authored cities for the shipped configuration', () => {
    const rules = prepareRules(loadConfig(balance).config)
    for (let tier = 0; tier < RIVAL_COUNT; tier++) {
      const city = rivalForWins(tier, rules)
      expect(signature(city)).toEqual({
        gold: shippedCities[tier]?.gold,
        nextId: shippedCities[tier]?.nextId,
        buildings: shippedCities[tier]?.buildings,
      })
      expect(signature(rivalForWins(tier))).toEqual(signature(city))
    }
  })

  it('keeps the authored cities when only a unit statistic changes', () => {
    const body = cloneConfig(loadConfig(balance))
    body.units.guard.hp = 11
    const rules = prepareRules(body)
    const shipped = prepareRules(loadConfig(balance).config)
    for (let tier = 0; tier < RIVAL_COUNT; tier++) {
      expect(signature(rivalForWins(tier, rules))).toEqual(signature(rivalForWins(tier, shipped)))
    }
  })

  it('returns a legal city for every tier on other grids and footprints', () => {
    const grids = [16, 24, 40]
    for (const grid of grids) {
      const body = cloneConfig(loadConfig(balance))
      body.grid = grid
      const rules = prepareRules(body)
      for (let tier = 0; tier < RIVAL_COUNT; tier++) {
        const city = rivalForWins(tier, rules)
        expectLegal(city, rules, rivalBudget(tier, rules))
        expect(signature(rivalForWins(tier, rules))).toEqual(signature(city))
      }
    }

    const wide = cloneConfig(loadConfig(balance))
    resize(wide, 'barracks', 8, 8)
    resize(wide, 'tower', 6, 6)
    resize(wide, 'farm', 6, 6)
    resize(wide, 'wall', 3, 3)
    const wideRules = prepareRules(wide)
    for (let tier = 0; tier < RIVAL_COUNT; tier++) {
      const city = rivalForWins(tier, wideRules)
      expectLegal(city, wideRules, rivalBudget(tier, wideRules))
    }

    const costly = cloneConfig(loadConfig(balance))
    costly.buildings.barracks.cost = 1000
    const costlyRules = prepareRules(costly)
    const poor = rivalForWins(0, costlyRules)
    expect(poor.buildings.some((building) => building.kind === 'barracks')).toBe(false)
    expectLegal(poor, costlyRules, rivalBudget(0, costlyRules))
  })
})
