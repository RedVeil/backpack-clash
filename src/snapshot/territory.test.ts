import { describe, expect, it } from 'vitest'
import { proceduralDevelopmentConfig } from '../config'
import { executeCommand } from '../sim/commands'
import { createRun } from '../sim/run'
import type { City } from '../sim/types'
import { evaluateOffers } from '../market'
import { ownedTiles, tileCount } from '../territory'
import type { ParcelTile, Territory } from '../territory'
import { legacySquareTerritory } from '../territory/legacy'
import { decodeRuns, encodeRuns } from './runs'
import {
  canonicalEqual,
  canonicalJson,
  captureCityContent,
  contentFingerprint,
  legacyGridOf,
  parseCityContent,
  readAvailableTerritory,
  readCityTerritory,
  RULES_VERSION,
  SnapshotValidationError,
  validateSnapshotTerritory,
} from './index'
import { simulationTerritory } from './territory'
import type { CitySnapshotContent } from './types'

const BALANCE = 'b'.repeat(64)

function capture(city: City, round = 1) {
  return captureCityContent({ city, round, wins: 0, losses: 0, rulesVersion: RULES_VERSION, balanceFingerprint: BALANCE })
}

function proceduralCity(): City {
  const run = createRun({ config: proceduralDevelopmentConfig({ startGold: 400 }), seed: 'mulberry32-1:2' })
  const quote = evaluateOffers(run.market.state, run.city.territory, run.rules.territory.limits, run.rules.territory.procedural!.pricing).find(
    (entry) => entry.state === 'placeable' && entry.price !== null,
  )!
  const result = executeCommand(run, { type: 'buyParcel', offerId: quote.offerId, ...quote.placements[0]!, expectedPrice: quote.price! })
  if (!result.ok) throw new Error(result.message)
  return result.run.city
}

function schema1Of(content: CitySnapshotContent): unknown {
  const { territory: _territory, ...rest } = content as CitySnapshotContent & { territory?: unknown }
  return { ...rest, schemaVersion: 1 }
}

const SHAPE: ParcelTile[] = [
  { x: 0, y: 0, terrain: 'forest' },
  { x: 1, y: 0, terrain: 'grass' },
  { x: 2, y: 0, terrain: 'water' },
  { x: 0, y: 1, terrain: 'rock' },
  { x: 2, y: 1, terrain: 'mineral' },
  { x: 0, y: 2, terrain: 'fertile' },
]

describe('territory run encoding', () => {
  it('stores consecutive tiles of a row as one run and restores them exactly', () => {
    const runs = encodeRuns(SHAPE)
    expect(runs).toEqual([
      { x: 0, y: 0, terrain: 'fgw' },
      { x: 0, y: 1, terrain: 'r' },
      { x: 2, y: 1, terrain: 'm' },
      { x: 0, y: 2, terrain: 'e' },
    ])
    expect(decodeRuns(runs)).toEqual(SHAPE)
    expect(encodeRuns([])).toEqual([])
  })

  it('refuses tiles that are out of order or repeated, since order could not be restored', () => {
    expect(() => encodeRuns([SHAPE[1]!, SHAPE[0]!])).toThrow(RangeError)
    expect(() => encodeRuns([SHAPE[0]!, SHAPE[0]!])).toThrow(RangeError)
  })
})

describe('schema 2 capture', () => {
  it('stores parcels with identity, order, rotation, status and the starting tile count', () => {
    const city = proceduralCity()
    const content = capture(city)
    if (content.schemaVersion !== 2) throw new Error('schema 2 expected')
    expect(content.territory.startingTileCount).toBe(320)
    expect(content.territory.parcels.map((parcel) => [parcel.id, parcel.status])).toEqual(
      city.territory.parcels.map((parcel) => [parcel.id, parcel.status]),
    )
    expect(content.territory.parcels.map((parcel) => parcel.rot)).toEqual(city.territory.parcels.map((parcel) => parcel.rot))
    const read = readAvailableTerritory(content, null)
    expect(read.source).toBe('stored')
    expect(read.approximate).toBe(false)
    expect(canonicalEqual(read.territory, city.territory)).toBe(true)
    expect(validateSnapshotTerritory(content.territory).ok).toBe(true)
    expect(tileCount(read.territory)).toBe(tileCount(city.territory))
    expect(simulationTerritory(read)).toBe(read.territory)
  })

  it('serialises canonically and gives one content id for equal cities', () => {
    const a = capture(proceduralCity())
    const b = capture(proceduralCity())
    expect(canonicalJson(a)).toBe(canonicalJson(b))
    expect(contentFingerprint(a)).toBe(contentFingerprint(b))
    const parsed = parseCityContent(JSON.parse(canonicalJson(a)) as unknown)
    expect(canonicalJson(parsed)).toBe(canonicalJson(a))
    expect(contentFingerprint(parsed)).toBe(contentFingerprint(a))
  })

  it('tells apart cities that differ only in their land', () => {
    const city = proceduralCity()
    const moved: City = {
      ...city,
      territory: { ...city.territory, parcels: city.territory.parcels.map((parcel, index) => (index === 1 ? { ...parcel, status: 'committed' as const } : parcel)) },
    }
    expect(contentFingerprint(capture(city))).not.toBe(contentFingerprint(capture(moved)))
  })

  it('keeps negative coordinates, rotation and irregular shapes', () => {
    const territory: Territory = {
      startingTileCount: SHAPE.length,
      parcels: [{ id: 'odd', tiles: SHAPE, x: -5, y: -3, rot: 1, status: 'committed' }],
    }
    const content = capture({ gold: 1, nextId: 2, buildings: [], territory })
    const read = readAvailableTerritory(parseCityContent(JSON.parse(canonicalJson(content)) as unknown), null)
    expect(canonicalEqual(read.territory, territory)).toBe(true)
    expect(ownedTiles(read.territory).some((tile) => tile.x < 0 && tile.y < 0)).toBe(true)
  })
})

describe('schema 1 records', () => {
  const legacy = capture({ gold: 30, nextId: 3, buildings: [], territory: legacySquareTerritory(6) })
  const v1 = schema1Of(legacy)

  it('still parse, keep their shape and keep their content id', () => {
    const parsed = parseCityContent(v1)
    expect(parsed.schemaVersion).toBe(1)
    expect('territory' in parsed).toBe(false)
    expect(canonicalJson(parsed)).toBe(canonicalJson(v1))
    expect(contentFingerprint(parsed)).toBe(contentFingerprint(parseCityContent(JSON.parse(canonicalJson(v1)) as unknown)))
    expect(contentFingerprint(parsed)).toBe('16d6cef99bead422f20024561befccba4acf5e807519f112a10cb73a227f5ba7')
  })

  it('reject a territory they never carried, and schema 2 rejects a missing one', () => {
    expect(() => parseCityContent({ ...(v1 as object), territory: { startingTileCount: 0, parcels: [] } })).toThrow(SnapshotValidationError)
    expect(() => parseCityContent({ ...(JSON.parse(canonicalJson(legacy)) as object), territory: undefined })).toThrow(SnapshotValidationError)
    expect(() => parseCityContent({ ...(JSON.parse(canonicalJson(legacy)) as object), schemaVersion: 3 })).toThrow(SnapshotValidationError)
  })

  const withBuilding = (x: number): unknown => ({
    ...(v1 as object),
    buildings: [
      { id: 'keep-1', kind: 'keep', x, y: 0, w: 2, h: 2, rot: 0, facing: 0, cells: [{ x, y: 0 }, { x: x + 1, y: 0 }], scarred: false, locked: true },
    ],
  })

  it('rebuild their land from the stored balance document, whatever its size', () => {
    const content = parseCityContent(withBuilding(2))
    const read = readAvailableTerritory(content, legacyGridOf({ grid: 20 }))
    expect(read.source).toBe('legacy-config')
    expect(read.approximate).toBe(false)
    expect(tileCount(read.territory)).toBe(400)
    expect(ownedTiles(read.territory).every((tile) => tile.terrain === 'grass')).toBe(true)
    expect(read.territory.parcels[0]!.status).toBe('committed')
    const thirty = readAvailableTerritory(content, legacyGridOf({ grid: 30 }))
    expect(tileCount(thirty.territory)).toBe(900)
  })

  it('fall back to an approximate estimate when the document is missing or contradicts the buildings', () => {
    const content = parseCityContent(withBuilding(8))
    for (const grid of [legacyGridOf(null), legacyGridOf({}), legacyGridOf({ grid: 'x' }), legacyGridOf({ grid: 0 }), legacyGridOf({ grid: 4 })]) {
      const read = readAvailableTerritory(content, grid)
      expect(read.approximate).toBe(true)
      expect(read.source).toBe('legacy-estimate')
      expect(() => simulationTerritory(read)).toThrow()
      const owned = ownedTiles(read.territory)
      expect(owned.some((tile) => tile.x === 8 && tile.y === 0)).toBe(true)
      expect(owned.some((tile) => tile.x === 9 && tile.y === 0)).toBe(true)
    }
  })

  it('never invent land for a city with no buildings', () => {
    const empty = parseCityContent(v1)
    expect(readAvailableTerritory(empty, null).approximate).toBe(true)
    expect(readAvailableTerritory(empty, 6).approximate).toBe(false)
  })
})

describe('stored territory validation', () => {
  const good = JSON.parse(canonicalJson(capture({ gold: 1, nextId: 2, buildings: [], territory: legacySquareTerritory(4) }))) as {
    territory: { startingTileCount: number; parcels: { runs: { x: number; y: number; terrain: string }[] }[] }
  }
  const mutate = (edit: (copy: typeof good) => void): unknown => {
    const copy = structuredClone(good)
    edit(copy)
    return copy
  }

  it('accepts the good record', () => {
    expect(() => parseCityContent(good)).not.toThrow()
  })

  it('rejects unknown terrain letters, bad ordering, overlap and inflated counts', () => {
    expect(() => parseCityContent(mutate((c) => (c.territory.parcels[0]!.runs[0]!.terrain = 'gz')))).toThrow(SnapshotValidationError)
    expect(() => parseCityContent(mutate((c) => c.territory.parcels[0]!.runs.reverse()))).toThrow(SnapshotValidationError)
    expect(() => parseCityContent(mutate((c) => c.territory.parcels[0]!.runs.push({ ...c.territory.parcels[0]!.runs[0]! })))).toThrow(SnapshotValidationError)
    expect(() => parseCityContent(mutate((c) => (c.territory.startingTileCount = 999)))).toThrow(SnapshotValidationError)
    expect(() => parseCityContent(mutate((c) => (c.territory.parcels = [])))).toThrow(SnapshotValidationError)
    expect(() => parseCityContent(mutate((c) => ((c.territory as Record<string, unknown>).extra = 1)))).toThrow(SnapshotValidationError)
  })

  it('reports land that is not a legal territory when the reader asks for the full check', () => {
    const split = mutate((c) => {
      c.territory.parcels[0]!.runs = [
        { x: 0, y: 0, terrain: 'g' },
        { x: 5, y: 0, terrain: 'g' },
      ]
      c.territory.startingTileCount = 2
    }) as { territory: Parameters<typeof validateSnapshotTerritory>[0] }
    const parsed = parseCityContent(split)
    if (parsed.schemaVersion !== 2) throw new Error('schema 2 expected')
    expect(validateSnapshotTerritory(parsed.territory).ok).toBe(false)
  })
})

describe('historical reconstruction safety', () => {
  const legacy = capture({ gold: 30, nextId: 3, buildings: [], territory: legacySquareTerritory(6) })
  const v1 = schema1Of(legacy)

  const withCells = (cells: { x: number; y: number }[]): unknown => ({
    ...(v1 as object),
    buildings: [{ id: 'keep-1', kind: 'keep', x: 0, y: 0, w: 2, h: 2, rot: 0, facing: 0, cells, scarred: false, locked: true }],
  })

  it('reads a span exactly at the technical limit and refuses one tile more', () => {
    const edge = parseCityContent(withCells([{ x: 255, y: 0 }]))
    const read = readCityTerritory(edge, null)
    expect(read.status).toBe('available')
    if (read.status === 'available') expect(tileCount(read.territory)).toBe(256)
    const over = readCityTerritory(parseCityContent(withCells([{ x: 256, y: 0 }])), null)
    expect(over.status).toBe('unavailable')
    const tall = readCityTerritory(parseCityContent(withCells([{ x: 0, y: -256 }])), null)
    expect(tall.status).toBe('unavailable')
  })

  it('returns unavailable before allocating for excessive coordinate spans', () => {
    const spans = [
      [{ x: 100_000_000, y: 0 }],
      [{ x: -100_000_000, y: 0 }],
      [{ x: 0, y: 2 ** 30 }],
      [{ x: 3, y: 3 }, { x: 40_000, y: 40_000 }],
      [{ x: 2 ** 30, y: -(2 ** 30) }],
    ]
    for (const cells of spans) {
      const content = parseCityContent(withCells(cells))
      const started = performance.now()
      const read = readCityTerritory(content, null)
      expect(performance.now() - started, JSON.stringify(cells)).toBeLessThan(50)
      expect(read.status, JSON.stringify(cells)).toBe('unavailable')
      if (read.status === 'unavailable') {
        expect(read.source).toBe('legacy-estimate')
        expect(read.reason).toMatch(/tiles|limit/)
      }
      expect(() => simulationTerritory(read)).toThrow(/unavailable/)
      expect(() => readAvailableTerritory(content, null)).toThrow(/unavailable/)
    }
  })

  it('refuses coordinates beyond the coordinate limit, even when the span is small', () => {
    const content = { ...(parseCityContent(withCells([{ x: 5, y: 5 }])) as object) } as CitySnapshotContent
    const wild = { ...content, buildings: [{ ...content.buildings[0]!, cells: [{ x: 2 ** 40, y: 2 ** 40 }] }] } as CitySnapshotContent
    expect(readCityTerritory(wild, null).status).toBe('unavailable')
    const fractional = { ...content, buildings: [{ ...content.buildings[0]!, cells: [{ x: 1.5, y: 2 }] }] } as CitySnapshotContent
    expect(readCityTerritory(fractional, null).status).toBe('unavailable')
  })

  it('still rebuilds a wide span exactly when the stored grid holds every building', () => {
    const wide = parseCityContent(withCells([{ x: 29, y: 29 }]))
    const read = readCityTerritory(wide, 30)
    expect(read.status).toBe('available')
    if (read.status === 'available') {
      expect(read.source).toBe('legacy-config')
      expect(read.approximate).toBe(false)
    }
  })

  it('leaves the record and its content id untouched', () => {
    const raw = withCells([{ x: 100_000_000, y: 0 }])
    const before = contentFingerprint(parseCityContent(raw))
    const content = parseCityContent(raw)
    readCityTerritory(content, null)
    expect(contentFingerprint(content)).toBe(before)
    expect(contentFingerprint(parseCityContent(JSON.parse(canonicalJson(content)) as unknown))).toBe(before)
  })

  it('reports stored land wider than any territory can be as unavailable, and keeps irregular land readable', () => {
    const tiles = (x: number) => ({ x, y: 0, terrain: 'gg' })
    const farApart = parseCityContent({
      ...(JSON.parse(canonicalJson(capture({ gold: 1, nextId: 2, buildings: [], territory: legacySquareTerritory(2) }))) as object),
      territory: {
        startingTileCount: 4,
        parcels: [
          { id: 'a', x: 0, y: 0, rot: 0, status: 'committed', runs: [tiles(0), { x: 0, y: 1, terrain: 'gg' }] },
          { id: 'b', x: 900_000, y: 0, rot: 0, status: 'committed', runs: [tiles(0), { x: 0, y: 1, terrain: 'gg' }] },
        ],
      },
    })
    const read = readCityTerritory(farApart, null)
    expect(read.status).toBe('unavailable')
    if (read.status === 'unavailable') {
      expect(read.source).toBe('stored')
      expect(read.reason).toContain('spans')
    }
  })
})
