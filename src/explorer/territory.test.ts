import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { proceduralDevelopmentConfig } from '../config'
import { createRun } from '../sim/run'
import type { City } from '../sim/types'
import { captureCityContent, fingerprintBalance, parseCityContent, RULES_VERSION } from '../snapshot/index'
import type { ParcelTile, Territory } from '../territory'
import { inspectCity } from './city'
import { readHistoricalDefinitions } from './definitions'
import { renderCitySvg } from './render'

function tilesOf(rows: string[]): ParcelTile[] {
  const letters = { g: 'grass', f: 'forest', r: 'rock', w: 'water' } as const
  const tiles: ParcelTile[] = []
  rows.forEach((row, y) =>
    [...row].forEach((letter, x) => {
      if (letter !== '.') tiles.push({ x, y, terrain: letters[letter as keyof typeof letters] })
    }),
  )
  return tiles
}

function cityOn(territory: Territory, buildings: City['buildings'] = []): City {
  return { gold: 10, nextId: 2, buildings, territory }
}

describe('explorer territory view', () => {
  const config = proceduralDevelopmentConfig()
  const definitions = readHistoricalDefinitions(config)

  it('draws every stored tile with its terrain and parcel, and shows the unowned cells apart', () => {
    const territory: Territory = {
      startingTileCount: 6,
      parcels: [{ id: 'starting', tiles: tilesOf(['ggw', 'f.r', 'gg.']), x: -4, y: -2, rot: 0, status: 'committed' }],
    }
    const content = captureCityContent({
      city: cityOn(territory),
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: fingerprintBalance(config),
    })
    const inspection = inspectCity(content, definitions, 'ready')
    expect(inspection.territory.source).toBe('stored')
    expect(inspection.territory.approximate).toBe(false)
    expect(inspection.territory.tiles).toHaveLength(7)
    expect(inspection.bounds).toMatchObject({ minX: -4, minY: -2, maxX: -2, maxY: 0 })
    const svg = renderCitySvg(inspection)
    expect(svg).toContain('data-tile="-4,-2" data-terrain="grass" data-parcel="starting" data-approximate="false"')
    expect(svg).toContain('data-tile="-2,-2" data-terrain="water"')
    expect(svg).toContain('data-tile="-2,-1" data-terrain="rock"')
    expect(svg).toContain('data-tile="-4,-1" data-terrain="forest"')
    expect(svg).not.toContain('data-tile="-3,-1"')
    expect(svg).not.toContain('data-tile="-2,0"')
    expect(svg).toContain('data-unowned-background="true"')
    expect(svg.match(/data-tile="/g)).toHaveLength(7)
    expect(svg).toMatch(/data-unowned="2"/)
  })

  it('draws buildings over their land', () => {
    const run = createRun({ config, seed: 'mulberry32-1:1' })
    const content = captureCityContent({
      city: run.city,
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: fingerprintBalance(config),
    })
    const svg = renderCitySvg(inspectCity(content, definitions, 'ready'))
    expect(svg.match(/data-tile="/g)).toHaveLength(320)
    expect(svg.match(/data-cell="/g)).toHaveLength(64)
    expect(svg.indexOf('data-tile=')).toBeLessThan(svg.indexOf('data-cell='))
  })

  it('marks reconstructed schema 1 land as exact on a stored grid and approximate without one', () => {
    const old = parseCityContent({
      schemaVersion: 1,
      rulesVersion: 'prototype-0.2',
      balanceFingerprint: fingerprintBalance({ ...structuredClone(balance), grid: 20 }),
      round: 1,
      wins: 0,
      losses: 0,
      gold: 5,
      nextId: 3,
      buildings: [{ id: 'keep-1', kind: 'keep', x: 2, y: 2, w: 2, h: 1, rot: 0, facing: 0, cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }], scarred: false, locked: true }],
    })
    const exact = inspectCity(old, readHistoricalDefinitions({ ...structuredClone(balance), grid: 20 }), 'ready')
    expect(exact.territory.source).toBe('legacy-config')
    expect(exact.territory.tiles).toHaveLength(400)
    const exactSvg = renderCitySvg(exact)
    expect(exactSvg).toContain('data-approximate="false"')
    expect(exactSvg).not.toContain('data-approximate="true"')

    const guessed = inspectCity(old, null, 'missing')
    expect(guessed.territory.approximate).toBe(true)
    const guessedSvg = renderCitySvg(guessed)
    expect(guessedSvg).toContain('data-approximate="true"')
    expect(guessedSvg).toContain('data-territory="approximate"')
    expect(guessedSvg).not.toContain('data-approximate="false"')
  })

  describe('records whose coordinates cannot be reconstructed safely', () => {
    const oldWith = (cells: { x: number; y: number }[]) =>
      parseCityContent({
        schemaVersion: 1,
        rulesVersion: 'prototype-0.2',
        balanceFingerprint: fingerprintBalance(balance),
        round: 1,
        wins: 0,
        losses: 0,
        gold: 5,
        nextId: 3,
        buildings: [{ id: 'keep-1', kind: 'keep', x: 0, y: 0, w: 2, h: 1, rot: 0, facing: 0, cells, scarred: false, locked: true }],
      })

    it('shows an explicit unavailable state instead of inventing land for an excessive span', () => {
      const started = performance.now()
      const inspection = inspectCity(oldWith([{ x: 2, y: 2 }, { x: 200_000_000, y: 5 }]), null, 'missing')
      const svg = renderCitySvg(inspection)
      expect(performance.now() - started).toBeLessThan(200)
      expect(inspection.territory.status).toBe('unavailable')
      expect(inspection.territory.tiles).toEqual([])
      expect(inspection.territory.parcels).toEqual([])
      expect(inspection.territory.approximate).toBe(false)
      expect(inspection.layoutUnavailable).toBe(true)
      expect(inspection.bounds).toBeNull()
      expect(inspection.buildings).toHaveLength(1)
      expect(svg).toContain('data-territory="unavailable"')
      expect(svg).toContain('data-city-svg="unavailable"')
      expect(svg).not.toContain('<svg')
      expect(svg).not.toContain('data-tile=')
      expect(svg).not.toContain('data-territory="exact"')
    })

    it('draws a span between the draw limit and the technical limit without inventing more than the covering rectangle', () => {
      const inspection = inspectCity(oldWith([{ x: 2, y: 2 }, { x: 150, y: 5 }]), null, 'missing')
      expect(inspection.territory.status).toBe('available')
      expect(inspection.territory.approximate).toBe(true)
      expect(inspection.layoutUnavailable).toBe(false)
      const svg = renderCitySvg(inspection)
      expect(svg).toContain('data-territory="approximate"')
      expect(svg).toContain('<svg')
    })

    it('keeps drawing the buildings of an exact record whose grid holds them', () => {
      const inspection = inspectCity(oldWith([{ x: 2, y: 2 }, { x: 3, y: 2 }]), readHistoricalDefinitions(balance), 'ready')
      expect(inspection.territory.status).toBe('available')
      expect(inspection.territory.source).toBe('legacy-config')
      expect(renderCitySvg(inspection)).toContain('data-territory="exact"')
    })

    it('marks stored land wider than a territory can be as unavailable and still lists the buildings', () => {
      const territory: Territory = {
        startingTileCount: 2,
        parcels: [
          { id: 'a', tiles: tilesOf(['gg']), x: 0, y: 0, rot: 0, status: 'committed' },
          { id: 'b', tiles: tilesOf(['gg']), x: 5000, y: 0, rot: 0, status: 'committed' },
        ],
      }
      const content = captureCityContent({
        city: cityOn(territory),
        round: 1,
        wins: 0,
        losses: 0,
        rulesVersion: RULES_VERSION,
        balanceFingerprint: fingerprintBalance(config),
      })
      const inspection = inspectCity(content, definitions, 'ready')
      expect(inspection.territory.status).toBe('unavailable')
      expect(inspection.territory.source).toBe('stored')
      const svg = renderCitySvg(inspection)
      expect(svg).toContain('data-territory="unavailable"')
      expect(svg).not.toContain('data-tile=')
    })

    it('draws only the tiles inside the frame when the land is wider than the frame limit', () => {
      const wide: Territory = {
        startingTileCount: 200,
        parcels: [{ id: 'row', tiles: Array.from({ length: 200 }, (_, x) => ({ x, y: 0, terrain: 'grass' as const })), x: 0, y: 0, rot: 0, status: 'committed' }],
      }
      const content = captureCityContent({
        city: cityOn(wide, [
          { id: 'keep-1', kind: 'keep', x: 10, y: 0, w: 2, h: 1, rot: 0, facing: 0, cells: [{ x: 10, y: 0 }, { x: 11, y: 0 }], scarred: false, locked: true },
        ] as unknown as City['buildings']),
        round: 1,
        wins: 0,
        losses: 0,
        rulesVersion: RULES_VERSION,
        balanceFingerprint: fingerprintBalance(config),
      })
      const inspection = inspectCity(content, definitions, 'ready')
      expect(inspection.clippedToOccupied).toBe(true)
      const svg = renderCitySvg(inspection)
      expect(svg.match(/data-tile="/g)?.length ?? 0).toBeLessThanOrEqual(2)
    })
  })
})
