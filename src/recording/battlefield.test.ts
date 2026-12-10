import { expect, it } from 'vitest'
import type { BattlefieldCell } from '../battlefield'
import { TERRAIN_KINDS } from '../territory/types'
import { fixtureCity, placeFixture, prepared, terrainConfig } from '../sim/bench/terrainScenarios'
import type { ProceduralBattle } from '../sim/battlePreparation'
import { prepareRules } from '../sim/rules'
import { recordBattlefield } from './battlefield'

function fixture() {
  const rules = prepareRules(terrainConfig())
  const city = fixtureCity(10, 10)
  placeFixture(city, rules, 'keep', 2, 2)
  return prepared(city, city, rules)
}

function replaceCell(field: ProceduralBattle, cell: BattlefieldCell): ProceduralBattle {
  const { battlefield } = field
  return {
    ...field,
    battlefield: {
      ...battlefield,
      cellAt: point => point.x === 0 && point.y === 0 ? cell : battlefield.cellAt(point),
    },
  }
}

it('encodes every supported terrain distinctly at the same owned cell', () => {
  const field = fixture()
  const digests = TERRAIN_KINDS.map(terrain =>
    recordBattlefield(replaceCell(field, { region: 'owned-city', owner: 0, terrain })).digest,
  )
  expect(new Set(digests).size).toBe(TERRAIN_KINDS.length)
  const forest = replaceCell(field, { region: 'owned-city', owner: 0, terrain: 'forest' })
  const fertile = replaceCell(field, { region: 'owned-city', owner: 0, terrain: 'fertile' })
  expect(recordBattlefield(forest).digest).not.toBe(recordBattlefield(fertile).digest)
})

it('encodes each region and its owner or associated city distinctly', () => {
  const field = fixture()
  const cells: BattlefieldCell[] = [
    { region: 'owned-city', owner: 0, terrain: 'grass' },
    { region: 'owned-city', owner: 1, terrain: 'grass' },
    { region: 'city-gap', owner: null, city: 0, terrain: 'grass' },
    { region: 'city-gap', owner: null, city: 1, terrain: 'grass' },
    { region: 'central-neutral', owner: null, terrain: 'grass' },
    { region: 'extra-neutral', owner: null, city: 0, terrain: 'grass' },
    { region: 'extra-neutral', owner: null, city: 1, terrain: 'grass' },
  ]
  expect(new Set(cells.map(cell => recordBattlefield(replaceCell(field, cell)).digest)).size).toBe(cells.length)
})

it('produces the same digest for independently prepared identical fields', () => {
  expect(recordBattlefield(fixture())).toEqual(recordBattlefield(fixture()))
})
