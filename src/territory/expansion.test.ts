import { describe, expect, it } from 'vitest'
import {
  attachParcel,
  buildOccupancyIndex,
  enumeratePlacements,
  firstEnclosedHole,
  parcelAttachmentTiles,
  repositionParcel,
  rotateShape,
  validateTerritory,
} from './index'
import type { Parcel, ParcelTile, Territory, TerritoryLimits } from './types'

const LIMITS: TerritoryLimits = { maxWidth: 16, maxHeight: 16, minAttachmentTiles: 3 }

function tiles(rows: string[], terrain: ParcelTile['terrain'] = 'grass'): ParcelTile[] {
  const out: ParcelTile[] = []
  rows.forEach((row, y) => [...row].forEach((c, x) => c === '#' && out.push({ x, y, terrain })))
  return out
}

function parcel(id: string, rows: string[], x = 0, y = 0, rot: 0 | 1 | 2 | 3 = 0, status: Parcel['status'] = 'new'): Parcel {
  return { id, tiles: tiles(rows), x, y, rot, status }
}

function territory(...parcels: Parcel[]): Territory {
  const total = parcels.reduce((n, p) => n + p.tiles.length, 0)
  return { startingTileCount: total, parcels }
}

describe('parcel expansion attachment rules', () => {
  const block = territory(parcel('hq', ['###', '###', '###'], 0, 0, 0, 'committed'))

  it('rejects one- and two-tile attachment', () => {
    const oneTouch = attachParcel(block, parcel('n', ['#####'], 1, -5), LIMITS)
    expect(oneTouch).toMatchObject({ ok: false, code: 'insufficient-attachment' })
    const twoTouch = attachParcel(block, parcel('n', ['##', '#'], 0, -2), LIMITS)
    expect(twoTouch).toMatchObject({ ok: false, code: 'insufficient-attachment' })
  })

  it('accepts three or more attachment tiles', () => {
    const broad = attachParcel(block, parcel('n', ['#####'], 0, -1), LIMITS)
    expect(broad.ok).toBe(true)
    const four = attachParcel(block, parcel('n', ['####', '.#'], 0, 3), LIMITS)
    expect(four.ok).toBe(true)
  })

  it('counts a parcel tile only once when it touches multiple owned tiles', () => {
    const index = buildOccupancyIndex(block)
    const turned = rotateShape(tiles(['#']), 0)
    const corner = parcelAttachmentTiles(index, turned, 1, 1)
    expect(corner).toHaveLength(1)
    const wide = parcelAttachmentTiles(index, rotateShape(tiles(['###']), 0), 0, 3)
    expect(wide).toHaveLength(3)
  })

  it('rejects diagonal-only contact as disconnected', () => {
    const r = attachParcel(block, parcel('d', ['#'], 3, -1), LIMITS)
    expect(r.ok).toBe(false)
    expect(['disconnected', 'insufficient-attachment']).toContain(r.ok ? '' : r.code)
  })

  it('accepts non-contiguous attachment tiles when each touches owned land', () => {
    const r = attachParcel(block, parcel('u', ['###', '#.#'], 0, 3), LIMITS)
    expect(r.ok).toBe(true)
  })

  it('owner playtest: rejects a five-tile strip on a single-tile narrow attachment', () => {
    const stripNarrow = attachParcel(block, parcel('strip', ['#', '#', '#', '#', '#'], 1, -5), LIMITS)
    expect(stripNarrow).toMatchObject({ ok: false, code: 'insufficient-attachment' })
  })

  it('owner playtest: accepts a five-tile strip broadly attached with an open indentation', () => {
    const base = territory(parcel('hq', ['######', '######', '######'], 0, 0, 0, 'committed'))
    const indented = attachParcel(base, parcel('wing', ['#####'], 0, -1), LIMITS)
    expect(indented.ok).toBe(true)
    const withNotch = attachParcel(base, parcel('notch', ['###', '#..', '###'], 6, 0), LIMITS)
    expect(withNotch.ok).toBe(true)
  })

  it('accepts long horizontal strips when broadly attached and rejects narrow-end attachment', () => {
    const wideBase = territory(parcel('hq', ['########', '########'], 0, 0, 0, 'committed'))
    expect(attachParcel(wideBase, parcel('bar', ['##########'], 0, -1), LIMITS).ok).toBe(true)
    expect(attachParcel(wideBase, parcel('spike', ['#', '#', '#', '#', '#', '#', '#', '#'], 8, -7), LIMITS)).toMatchObject({
      code: 'insufficient-attachment',
    })
  })
})

describe('concave territory without enclosed holes', () => {
  it('accepts open indentations and concave L shapes', () => {
    expect(validateTerritory(territory(parcel('l', ['###', '#..', '###'])), LIMITS).ok).toBe(true)
    expect(validateTerritory(territory(parcel('c', ['###', '#..'])), LIMITS).ok).toBe(true)
    expect(validateTerritory(territory(parcel('u', ['#.#', '#.#', '###'])), LIMITS).ok).toBe(true)
  })

  it('rejects fully enclosed gaps and accepts gaps with an orthogonal opening', () => {
    expect(validateTerritory(territory(parcel('hole', ['###', '#.#', '###'])), LIMITS)).toMatchObject({
      ok: false,
      code: 'enclosed-hole',
    })
    expect(validateTerritory(territory(parcel('open', ['###', '#.#', '#.#'])), LIMITS).ok).toBe(true)
  })

  it('treats diagonal-only openings as enclosed', () => {
    const diagonalGap = territory(parcel('diag', ['###', '# #', '###']))
    expect(firstEnclosedHole(diagonalGap.parcels[0]!.tiles.map((t) => ({ x: t.x, y: t.y })))).not.toBeNull()
  })
})

describe('repositioning attachment', () => {
  it('does not count the parcel being moved toward attachment', () => {
    const base = territory(parcel('hq', ['###', '###', '###'], 0, 0, 0, 'committed'))
    const bought = attachParcel(base, parcel('p', ['#####'], 0, -1), LIMITS)
    expect(bought.ok).toBe(true)
    const t = bought.ok ? bought.territory : base
    const narrow = repositionParcel(t, 'p', { x: 1, y: -6, rot: 0 }, LIMITS)
    expect(narrow).toMatchObject({ ok: false, code: 'insufficient-attachment' })
    const broad = repositionParcel(t, 'p', { x: 0, y: -1, rot: 0 }, LIMITS)
    expect(broad.ok).toBe(true)
  })
})

describe('placement enumeration uses attachment and hole rules', () => {
  it('lists only placements attachParcel accepts', () => {
    const base = territory(parcel('hq', ['######', '######', '######'], 0, 0, 0, 'committed'))
    const shape = tiles(['#####'])
    const listed = enumeratePlacements(base, shape, LIMITS)
    expect(listed.length).toBeGreaterThan(0)
    for (const placement of listed) {
      expect(attachParcel(base, { id: 'q', tiles: shape, status: 'new', ...placement }, LIMITS).ok).toBe(true)
    }
    const narrow = listed.some((p) => p.x === 6 && p.y === -5)
    expect(narrow).toBe(false)
  })
})