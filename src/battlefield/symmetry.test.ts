import { assert, expect, it } from 'vitest'
import { proceduralDevelopmentConfig, smallStartDevelopmentConfig } from '../config/proceduralDev'
import { prepareTerritoryRules, type ProceduralRules } from '../config/territoryRules'
import { createRng, formatSeed, type Rng } from '../sim/rng'
import { attachParcel, commitParcels, enumeratePlacements, ownedTiles, territoryBounds, type Territory } from '../territory'
import { generateParcel, generateStartingTerritory } from '../territory/generate'
import {
  assembleBattlefield,
  localToWorldCell,
  PROVISIONAL_BATTLEFIELD_PARAMS,
  worldToLocalCell,
  type Battlefield,
} from './index'

const small = prepareTerritoryRules(smallStartDevelopmentConfig()).procedural!
const large = prepareTerritoryRules(proceduralDevelopmentConfig()).procedural!

function generateCity(rng: Rng, rules: ProceduralRules, expand: boolean): Territory {
  const start = generateStartingTerritory(rng.derive('start'), rules.starting)
  if (!expand) return start

  const parcelRng = rng.derive('parcel')
  const placementRng = rng.derive('placement')
  for (let attempt = 0; attempt < rules.market.maxGenerationAttempts; attempt++) {
    const parcel = generateParcel(parcelRng, { ...rules.parcel, id: 'expansion' })
    const positions = enumeratePlacements(start, parcel.tiles, rules.starting.limits)
    const position = positions[Math.floor(placementRng.nextFloat() * positions.length)]
    if (!position) continue
    const attached = attachParcel(start, { ...parcel, ...position }, rules.starting.limits)
    if (!attached.ok) throw new Error(attached.message)
    return commitParcels(attached.territory)
  }
  throw new Error(`No expansion for ${rng.seed}`)
}

function assemble(a: Territory, b: Territory, neutralTiles: number, minHeight: number): Battlefield {
  const result = assembleBattlefield(a, b, { ...PROVISIONAL_BATTLEFIELD_PARAMS, neutralTiles, minHeight })
  if (!result.ok) throw new Error(result.message)
  return result.battlefield
}

function verifyCity(map: Battlefield, swapped: Battlefield, side: 0 | 1, city: Territory, seed: string): void {
  const swappedSide = side === 0 ? 1 : 0
  const region = map.cities[side]
  const swappedRegion = swapped.cities[swappedSide]
  const local = territoryBounds(city)!
  const world = region.worldBounds
  expect(region.localBounds).toEqual(local)
  expect(world).toEqual({
    x: side === 0 ? 0 : map.width - local.w,
    y: Math.floor((map.height - local.h) / 2),
    w: local.w, h: local.h,
  })
  const tiles = ownedTiles(city)
  let previous = -1
  let count = 0
  for (const tile of map.ownedCells(side)) {
    const index = map.indexOf(tile)!
    assert(index > previous, seed)
    previous = index
    count++
  }
  assert(count === tiles.length, seed)
  for (const tile of tiles) {
    const x = side === 0 ? tile.x - local.x : map.width - 1 - (tile.x - local.x)
    const y = world.y + tile.y - local.y
    const projected = localToWorldCell(region, tile)
    const inverted = worldToLocalCell(region, projected)
    const mirrored = localToWorldCell(swappedRegion, tile)
    const cell = map.cellAt({ x, y })
    assert(projected.x === x && projected.y === y, seed)
    assert(inverted.x === tile.x && inverted.y === tile.y, seed)
    assert(mirrored.x === map.width - 1 - x && mirrored.y === y, seed)
    assert(cell?.region === 'owned-city' && cell.owner === side && cell.terrain === tile.terrain, seed)
  }
}

it.each(Array.from({ length: 8 }, (_, i) => [i * 128 + 1, (i + 1) * 128]))(
  'preserves owned terrain and side-swap symmetry for procedural pairs %i–%i',
  (first, last) => {
    for (let n = first; n <= last; n++) {
      const rng = createRng(formatSeed(n))
      const a = generateCity(rng.derive('city A'), n % 8 === 0 ? large : small, n % 4 === 0)
      const b = generateCity(rng.derive('city B'), n % 8 === 1 ? large : small, n % 5 === 0)
      const gap = (n % 7) + 1
      const minHeight = n % 2 === 0 ? 1 : 16
      const map = assemble(a, b, gap, minHeight)
      const swapped = assemble(b, a, gap, minHeight)
      const boundsA = territoryBounds(a)!
      const boundsB = territoryBounds(b)!
      assert(map.width === boundsA.w + gap + boundsB.w, rng.seed)
      assert(map.height === Math.max(boundsA.h, boundsB.h, minHeight), rng.seed)
      assert(map.width === swapped.width && map.height === swapped.height, rng.seed)
      assert(a.parcels.length === (n % 4 === 0 ? 2 : 1) && b.parcels.length === (n % 5 === 0 ? 2 : 1), rng.seed)
      verifyCity(map, swapped, 0, a, rng.seed)
      verifyCity(map, swapped, 1, b, rng.seed)

      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const i = y * map.width + x
          const cell = map.cellAt({ x, y })!
          const mirrored = swapped.cellAt({ x: map.width - 1 - x, y })!
          const coord = map.coordinateAt(i)!
          assert(map.indexOf(coord) === i && coord.x === x && coord.y === y, rng.seed)
          assert(cell.region === mirrored.region && cell.terrain === mirrored.terrain, rng.seed)
          assert(cell.terrain === map.terrainAtIndex(i), rng.seed)
          const side = x < boundsA.w ? 0 : 1
          const rect = map.cities[side].worldBounds
          if (x >= boundsA.w && x < boundsA.w + gap) {
            assert(cell.region === 'central-neutral', rng.seed)
          } else if (y < rect.y || y >= rect.y + rect.h) {
            assert(cell.region === 'extra-neutral', rng.seed)
          } else {
            assert(cell.region === 'owned-city' || cell.region === 'city-gap', rng.seed)
          }
          if (cell.region === 'owned-city') {
            assert(mirrored.owner === 1 - cell.owner, rng.seed)
          } else {
            assert(cell.owner === null && mirrored.owner === null && cell.terrain === 'grass', rng.seed)
            if ('city' in cell) assert('city' in mirrored && mirrored.city === 1 - cell.city, rng.seed)
          }
        }
      }
    }
  },
)
