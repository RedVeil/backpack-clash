import { describe, expect, it } from 'vitest'
import {
  additionalTileCount,
  attachParcel,
  boundingRect,
  buildOccupancyIndex,
  commitParcels,
  enumeratePlacements,
  isOrthogonallyConnected,
  isOrthogonallyConvex,
  normalizeShape,
  ownedTiles,
  parcelTiles,
  repositionParcel,
  rotateShape,
  shapesOverlap,
  territoryBounds,
  translateShape,
  validateParcel,
  validateTerritory,
} from './index'
import type { Coord, Parcel, ParcelTile, Territory, TerritoryLimits, TerrainKind } from './index'

const LIMITS: TerritoryLimits = { maxWidth: 8, maxHeight: 8 }

function tiles(rows: string[], terrain: TerrainKind = 'grass'): ParcelTile[] {
  const out: ParcelTile[] = []
  rows.forEach((row, y) => [...row].forEach((c, x) => c === '#' && out.push({ x, y, terrain })))
  return out
}

function parcel(id: string, rows: string[], x = 0, y = 0, rot: 0 | 1 | 2 | 3 = 0, status: Parcel['status'] = 'committed'): Parcel {
  return { id, tiles: tiles(rows), x, y, rot, status }
}

function territory(...parcels: Parcel[]): Territory {
  const total = parcels.reduce((n, p) => n + p.tiles.length, 0)
  return { startingTileCount: total, parcels }
}

function codeOf(t: Territory, limits = LIMITS): string {
  const r = validateTerritory(t, limits)
  return r.ok ? 'ok' : r.code
}

const key = (c: Coord) => `${c.x},${c.y}`

describe('shape geometry', () => {
  it('normalizes to the origin in row-major order', () => {
    expect(normalizeShape([{ x: 5, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 3 }])).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ])
    expect(normalizeShape([])).toEqual([])
  })

  it('rotates clockwise and four turns return the shape', () => {
    const l = tiles(['#.', '#.', '##'])
    expect(rotateShape(l, 1).map(key)).toEqual(['0,0', '1,0', '2,0', '0,1'])
    expect(rotateShape(l, 4)).toEqual(normalizeShape(l))
    expect(rotateShape(l, -1)).toEqual(rotateShape(l, 3))
    expect(rotateShape(l, 2)).toEqual(rotateShape(rotateShape(l, 1), 1))
  })

  it('keeps terrain with its tile when rotating', () => {
    const shape: ParcelTile[] = [
      { x: 0, y: 0, terrain: 'forest' },
      { x: 1, y: 0, terrain: 'water' },
    ]
    expect(rotateShape(shape, 1)).toEqual([
      { x: 0, y: 0, terrain: 'forest' },
      { x: 0, y: 1, terrain: 'water' },
    ])
  })

  it('translates and reports the bounding rectangle', () => {
    const moved = translateShape(tiles(['##', '#.']), -3, 2)
    expect(boundingRect(moved)).toEqual({ x: -3, y: 2, w: 2, h: 2 })
    expect(boundingRect([])).toBeNull()
  })

  it('detects overlap between shapes', () => {
    expect(shapesOverlap(tiles(['##']), translateShape(tiles(['##']), 1, 0))).toBe(true)
    expect(shapesOverlap(tiles(['##']), translateShape(tiles(['##']), 2, 0))).toBe(false)
  })

  it('derives parcel tiles from local shape, rotation and position', () => {
    const p = parcel('a', ['###', '#..'], 10, 20, 1)
    expect(parcelTiles(p).map(key)).toEqual(['10,20', '11,20', '11,21', '11,22'])
  })
})

describe('valid territories', () => {
  it('accepts a rectangle, a stepped shape and an L shape', () => {
    expect(codeOf(territory(parcel('r', ['####', '####', '####'])))).toBe('ok')
    expect(codeOf(territory(parcel('s', ['#...', '##..', '###.', '####'])))).toBe('ok')
    expect(codeOf(territory(parcel('l', ['#..', '#..', '###'])))).toBe('ok')
  })

  it('accepts a territory made of several connected parcels', () => {
    const t = territory(parcel('a', ['##', '##']), parcel('b', ['##'], 2, 0), parcel('c', ['#', '#'], 0, 2))
    expect(codeOf(t)).toBe('ok')
    expect(territoryBounds(t)).toEqual({ x: 0, y: 0, w: 4, h: 4 })
  })

  it('does not require the territory to start at the origin or be rectangular', () => {
    expect(codeOf(territory(parcel('n', ['.##', '###'], -7, -3)))).toBe('ok')
  })

  it('accepts an indentation open to the outside when every line is one run', () => {
    expect(codeOf(territory(parcel('c', ['###', '#..'])))).toBe('ok')
    expect(codeOf(territory(parcel('c', ['.#.', '###', '.#.'])))).toBe('ok')
  })
})

describe('invalid territories', () => {
  it('rejects disconnected parcels', () => {
    expect(codeOf(territory(parcel('a', ['##']), parcel('b', ['##'], 5, 0)))).toBe('disconnected')
  })

  it('rejects a diagonal-only connection', () => {
    expect(codeOf(territory(parcel('a', ['#']), parcel('b', ['#'], 1, 1)))).toBe('disconnected')
  })

  it('rejects an enclosed hole and reports where', () => {
    const r = validateTerritory(territory(parcel('h', ['###', '#.#', '###'])), LIMITS)
    expect(r).toMatchObject({ ok: false, code: 'enclosed-hole', at: { x: 1, y: 1 } })
  })

  it('rejects a U shape as a row or column gap, not a hole', () => {
    expect(codeOf(territory(parcel('u', ['#.#', '#.#', '###'])))).toBe('row-gap')
    const sideways = validateTerritory(territory(parcel('u', ['###', '#..', '###'])), LIMITS)
    expect(sideways).toMatchObject({ ok: false, code: 'column-gap' })
  })

  it('rejects a row discontinuity', () => {
    const r = validateTerritory(territory(parcel('a', ['#.#', '###'])), LIMITS)
    expect(r).toMatchObject({ ok: false, code: 'row-gap', at: { x: 1, y: 0 } })
  })

  it('rejects a column discontinuity that every row hides', () => {
    const r = validateTerritory(territory(parcel('a', ['##', '.#', '##'])), LIMITS)
    expect(r).toMatchObject({ ok: false, code: 'column-gap', at: { x: 0, y: 1 } })
  })

  it('rejects overlapping parcels and names the tile', () => {
    const r = validateTerritory(territory(parcel('a', ['##', '##']), parcel('b', ['##'], 1, 1)), LIMITS)
    expect(r).toMatchObject({ ok: false, code: 'overlap', at: { x: 1, y: 1 } })
  })

  it('rejects an empty territory shape inputs: empty parcel, duplicate ids', () => {
    expect(codeOf(territory({ ...parcel('a', ['#']), tiles: [] }))).toBe('empty-parcel')
    expect(codeOf(territory(parcel('a', ['#']), parcel('a', ['#'], 1, 0)))).toBe('duplicate-parcel-id')
  })

  it('rejects a wrong starting size', () => {
    const t = territory(parcel('a', ['##']))
    expect(codeOf({ ...t, startingTileCount: 3 })).toBe('invalid-starting-size')
    expect(codeOf({ ...t, startingTileCount: -1 })).toBe('invalid-starting-size')
    expect(codeOf({ ...t, startingTileCount: 1.5 })).toBe('invalid-starting-size')
  })
})

describe('malformed input', () => {
  const bad = [Number.NaN, Infinity, -Infinity, 0.5, 2 ** 53, '1' as unknown as number, null as unknown as number]

  it.each(bad.map((v) => [String(v), v]))('rejects coordinate %s in a tile', (_n, v) => {
    const p = { ...parcel('a', ['##']), tiles: [{ x: v, y: 0, terrain: 'grass' as const }] }
    expect(validateParcel(p)).toMatchObject({ ok: false, code: 'invalid-coordinate' })
  })

  it.each(bad.map((v) => [String(v), v]))('rejects position %s', (_n, v) => {
    expect(validateParcel({ ...parcel('a', ['#']), x: v })).toMatchObject({ code: 'invalid-coordinate' })
    expect(validateParcel({ ...parcel('a', ['#']), y: v })).toMatchObject({ code: 'invalid-coordinate' })
  })

  it('rejects bad rotation, terrain, duplicates, id and status', () => {
    expect(validateParcel({ ...parcel('a', ['#']), rot: 4 as 0 })).toMatchObject({ code: 'invalid-rotation' })
    expect(validateParcel({ ...parcel('a', ['#']), rot: 1.5 as 0 })).toMatchObject({ code: 'invalid-rotation' })
    expect(validateParcel({ ...parcel('a', ['#']), tiles: [{ x: 0, y: 0, terrain: 'lava' as TerrainKind }] })).toMatchObject({
      code: 'invalid-terrain',
    })
    const dup = { ...parcel('a', ['#']), tiles: [...tiles(['#']), ...tiles(['#'])] }
    expect(validateParcel(dup)).toMatchObject({ code: 'duplicate-tile' })
    expect(validateParcel({ ...parcel('a', ['#']), id: '' })).toMatchObject({ code: 'invalid-parcel' })
    expect(validateParcel({ ...parcel('a', ['#']), status: 'x' as 'new' })).toMatchObject({ code: 'invalid-parcel' })
  })

  it('rejects invalid limits', () => {
    const t = territory(parcel('a', ['#']))
    for (const maxWidth of [0, -1, 2.5, Number.NaN]) {
      expect(validateTerritory(t, { maxWidth, maxHeight: 4 })).toMatchObject({ code: 'invalid-limits' })
    }
  })
})

describe('maximum dimensions', () => {
  it('accepts exactly the limit and rejects one beyond, on each axis', () => {
    const wide = (n: number) => territory(parcel('w', ['#'.repeat(n)]))
    const tall = (n: number) => territory(parcel('t', Array.from({ length: n }, () => '#')))
    expect(codeOf(wide(4), { maxWidth: 4, maxHeight: 1 })).toBe('ok')
    expect(codeOf(wide(5), { maxWidth: 4, maxHeight: 1 })).toBe('max-width')
    expect(codeOf(tall(3), { maxWidth: 1, maxHeight: 3 })).toBe('ok')
    expect(codeOf(tall(4), { maxWidth: 1, maxHeight: 3 })).toBe('max-height')
  })
})

describe('attaching parcels', () => {
  const base = territory(parcel('hq', ['##', '##'], 5, 5))
  const strip = parcel('p', ['##'])

  it.each([
    ['north', 5, 4],
    ['south', 5, 7],
    ['west', 3, 5],
    ['east', 7, 5],
  ])('expands to the %s', (_dir, x, y) => {
    const r = attachParcel(base, { ...strip, x, y }, LIMITS)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.territory.parcels.at(-1)?.status).toBe('new')
      expect(additionalTileCount(r.territory)).toBe(2)
    }
  })

  it('reports an attachment that only touches diagonally as disconnected', () => {
    expect(attachParcel(base, { ...strip, x: 7, y: 4 }, LIMITS)).toMatchObject({ code: 'disconnected' })
  })

  it('reports overlap before other territory errors', () => {
    expect(attachParcel(base, { ...strip, x: 6, y: 6 }, LIMITS)).toMatchObject({ ok: false, code: 'overlap' })
  })

  it('rejects an indentation created by attaching, judged on the whole result', () => {
    const l = territory(parcel('a', ['##', '#.']))
    expect(attachParcel(l, parcel('b', ['#', '#'], 2, 0), LIMITS)).toMatchObject({ ok: false, code: 'row-gap', at: { x: 1, y: 1 } })
    expect(attachParcel(l, parcel('b', ['#'], 1, 1), LIMITS).ok).toBe(true)
  })

  it('rejects when the result exceeds the maximum', () => {
    expect(attachParcel(base, { ...parcel('p', ['####']), x: 7, y: 5 }, { maxWidth: 5, maxHeight: 8 })).toMatchObject({
      code: 'max-width',
    })
  })

  it('leaves the original territory unchanged on every rejection', () => {
    const before = JSON.stringify(base)
    const rejected = [
      { ...strip, x: 6, y: 6 },
      { ...strip, x: 20, y: 20 },
      { ...strip, x: Number.NaN },
      { ...strip, id: 'hq', x: 7, y: 5 },
      { ...strip, tiles: [] },
    ]
    for (const c of rejected) expect(attachParcel(base, c, LIMITS).ok).toBe(false)
    expect(JSON.stringify(base)).toBe(before)
  })

  it('does not mutate the candidate, and stores a normalized shape', () => {
    const candidate: Parcel = { ...strip, tiles: translateShape(strip.tiles, 3, 3), x: 7, y: 5 }
    const before = JSON.stringify(candidate)
    const r = attachParcel(base, candidate, LIMITS)
    expect(JSON.stringify(candidate)).toBe(before)
    expect(r.ok && r.territory.parcels.at(-1)?.tiles).toEqual(normalizeShape(strip.tiles))
  })

  it('never fills gaps: owned tiles are exactly the parcel tiles', () => {
    const r = attachParcel(base, { ...strip, x: 7, y: 5 }, LIMITS)
    expect(r.ok && ownedTiles(r.territory)).toHaveLength(6)
  })
})

describe('repositioning and committing', () => {
  const base = territory(parcel('hq', ['##', '##'], 5, 5))
  const added = attachParcel(base, parcel('p', ['##'], 7, 5), LIMITS)
  const t = added.ok ? added.territory : base

  it('moves and turns a new parcel when the result is legal', () => {
    const r = repositionParcel(t, 'p', { x: 5, y: 4, rot: 0 }, LIMITS)
    expect(r.ok).toBe(true)
    const turned = repositionParcel(t, 'p', { x: 7, y: 5, rot: 1 }, LIMITS)
    expect(turned.ok && parcelTiles(turned.territory.parcels[1]).map(key)).toEqual(['7,5', '7,6'])
  })

  it('rejects an illegal reposition and leaves the territory as it was', () => {
    const before = JSON.stringify(t)
    expect(repositionParcel(t, 'p', { x: 10, y: 5, rot: 0 }, LIMITS)).toMatchObject({ code: 'disconnected' })
    expect(repositionParcel(t, 'p', { x: 5, y: 5, rot: 0 }, LIMITS)).toMatchObject({ code: 'overlap' })
    expect(repositionParcel(t, 'p', { x: 0.5, y: 5, rot: 0 }, LIMITS)).toMatchObject({ code: 'invalid-coordinate' })
    expect(repositionParcel(t, 'zz', { x: 7, y: 5, rot: 0 }, LIMITS)).toMatchObject({ code: 'unknown-parcel' })
    expect(JSON.stringify(t)).toBe(before)
  })

  it('refuses to move a committed parcel, including after commitParcels', () => {
    expect(repositionParcel(t, 'hq', { x: 0, y: 0, rot: 0 }, LIMITS)).toMatchObject({ code: 'committed-parcel' })
    const committed = commitParcels(t)
    expect(committed.parcels.every((p) => p.status === 'committed')).toBe(true)
    expect(t.parcels[1].status).toBe('new')
    expect(repositionParcel(committed, 'p', { x: 5, y: 4, rot: 0 }, LIMITS)).toMatchObject({ code: 'committed-parcel' })
  })
})

describe('size and index', () => {
  it('counts additional tiles beyond the starting territory', () => {
    const base = territory(parcel('hq', ['###', '###']))
    const r = attachParcel(base, parcel('p', ['###'], 0, 2), LIMITS)
    expect(r.ok && additionalTileCount(r.territory)).toBe(3)
    expect(additionalTileCount(base)).toBe(0)
  })

  it('answers lookups from the parcels, with terrain and parcel id', () => {
    const p: Parcel = { id: 'm', tiles: [{ x: 0, y: 0, terrain: 'mineral' }, { x: 1, y: 0, terrain: 'water' }], x: 3, y: 4, rot: 0, status: 'new' }
    const index = buildOccupancyIndex({ startingTileCount: 0, parcels: [p] })
    expect(index.tileAt(4, 4)).toEqual({ x: 4, y: 4, terrain: 'water', parcelId: 'm' })
    expect(index.owns(2, 4)).toBe(false)
    expect(index.size).toBe(2)
  })

  it('orders owned tiles row-major regardless of parcel order', () => {
    const a = territory(parcel('a', ['##']), parcel('b', ['##'], 0, 1))
    const b = territory(parcel('b', ['##'], 0, 1), parcel('a', ['##']))
    expect(ownedTiles(a).map((t) => `${t.x},${t.y}`)).toEqual(ownedTiles(b).map((t) => `${t.x},${t.y}`))
  })
})

describe('placement enumeration', () => {
  const base = territory(parcel('hq', ['##', '##'], 5, 5))
  const l = tiles(['#.', '##'])

  it('is deterministic, ordered by rotation then y then x, and equals what attach accepts', () => {
    const a = enumeratePlacements(base, l, LIMITS)
    expect(enumeratePlacements(base, l, LIMITS)).toEqual(a)
    const order = a.map((p) => p.rot * 1e6 + p.y * 1e3 + p.x)
    expect(order).toEqual([...order].sort((x, y) => x - y).map((n) => n))
    for (const p of a) expect(attachParcel(base, { id: 'q', tiles: l, status: 'new', ...p }, LIMITS).ok).toBe(true)
  })

  it('reaches all four sides', () => {
    const a = enumeratePlacements(base, tiles(['#']), LIMITS)
    expect(a.map((p) => `${p.x},${p.y}`).sort()).toEqual(
      ['4,5', '4,6', '7,5', '7,6', '5,4', '6,4', '5,7', '6,7'].sort(),
    )
  })

  it('lists symmetric rotations once', () => {
    const a = enumeratePlacements(base, tiles(['#']), LIMITS)
    expect(a.every((p) => p.rot === 0)).toBe(true)
    expect(enumeratePlacements(base, tiles(['##', '##']), LIMITS).every((p) => p.rot === 0)).toBe(true)
  })

  it('keeps rotations that differ by terrain', () => {
    const mixed: ParcelTile[] = [
      { x: 0, y: 0, terrain: 'grass' },
      { x: 1, y: 0, terrain: 'forest' },
    ]
    const a = enumeratePlacements(territory(parcel('t', ['#'])), mixed, LIMITS)
    expect(new Set(a.map((p) => p.rot)).size).toBeGreaterThan(1)
  })

  it('respects maximum dimensions', () => {
    const tight = enumeratePlacements(base, tiles(['#']), { maxWidth: 2, maxHeight: 2 })
    expect(tight).toEqual([])
    const wide = enumeratePlacements(base, tiles(['#']), { maxWidth: 3, maxHeight: 2 })
    expect(wide.every((p) => p.x === 4 || p.x === 7)).toBe(true)
    expect(wide).toHaveLength(4)
  })

  it('places the first parcel of an empty territory once per distinct rotation', () => {
    const empty: Territory = { startingTileCount: 0, parcels: [] }
    expect(enumeratePlacements(empty, tiles(['##']), LIMITS)).toEqual([
      { x: 0, y: 0, rot: 0 },
      { x: 0, y: 0, rot: 1 },
    ])
  })

  it('returns nothing for invalid shapes or limits', () => {
    expect(enumeratePlacements(base, [], LIMITS)).toEqual([])
    expect(enumeratePlacements(base, [{ x: 0.5, y: 0, terrain: 'grass' }], LIMITS)).toEqual([])
    expect(enumeratePlacements(base, tiles(['#']), { maxWidth: 0, maxHeight: 1 })).toEqual([])
  })
})

describe('exhaustive small grids', () => {
  const N = 4
  const cells: Coord[] = []
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) cells.push({ x, y })

  function subset(mask: number): Coord[] {
    return cells.filter((_, i) => (mask >> i) & 1)
  }

  // Independent oracle: union-find for connectivity, run-length strings for convexity.
  function oracle(set: Coord[]): boolean {
    if (set.length === 0) return false
    const grid = Array.from({ length: N }, () => Array<boolean>(N).fill(false))
    for (const c of set) grid[c.y][c.x] = true
    const line = (v: boolean[]) => /^0*1+0*$|^0+$/.test(v.map((b) => (b ? '1' : '0')).join(''))
    for (let i = 0; i < N; i++) {
      if (!line(grid[i])) return false
      if (!line(grid.map((r) => r[i]))) return false
    }
    const parent = cells.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
    for (const a of set) {
      for (const b of set) {
        if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1) parent[find(a.y * N + a.x)] = find(b.y * N + b.x)
      }
    }
    return new Set(set.map((c) => find(c.y * N + c.x))).size === 1
  }

  it('accepts exactly the connected orthogonally convex subsets of a 4x4 grid', () => {
    let accepted = 0
    for (let mask = 1; mask < 1 << (N * N); mask++) {
      const set = subset(mask)
      const t = territory({ id: 'p', tiles: set.map((c) => ({ ...c, terrain: 'grass' as const })), x: 0, y: 0, rot: 0, status: 'committed' })
      const ok = validateTerritory(t, { maxWidth: N, maxHeight: N }).ok
      if (ok !== oracle(set)) throw new Error(`mismatch for mask ${mask}`)
      expect(isOrthogonallyConnected(set) && isOrthogonallyConvex(set)).toBe(ok)
      if (ok) accepted++
    }
    expect(accepted).toBeGreaterThan(100)
  })

  it('splits shapes into a single parcel or two parcels without changing the verdict', () => {
    for (let mask = 1; mask < 1 << (N * N); mask += 7) {
      const set = subset(mask)
      if (set.length < 2) continue
      const half = Math.floor(set.length / 2)
      const mk = (id: string, part: Coord[]): Parcel => {
        const r = boundingRect(part) as { x: number; y: number }
        const shape = normalizeShape(part.map((c) => ({ ...c, terrain: 'grass' as const })))
        return { id, tiles: shape, x: r.x, y: r.y, rot: 0, status: 'committed' }
      }
      const whole = validateTerritory(territory(mk('a', set)), { maxWidth: N, maxHeight: N }).ok
      const split = validateTerritory(territory(mk('a', set.slice(0, half)), mk('b', set.slice(half))), { maxWidth: N, maxHeight: N }).ok
      const a = set.slice(0, half)
      const b = set.slice(half)
      const partsConnected = isOrthogonallyConnected(a) && isOrthogonallyConnected(b)
      expect(split).toBe(partsConnected ? whole : false)
    }
  })

  it('enumerates exactly the legal placements of small shapes on every legal 3x3 territory', () => {
    const lim = { maxWidth: 5, maxHeight: 5 }
    const shapes = [tiles(['#']), tiles(['##']), tiles(['#.', '##']), tiles(['###', '.#.'])]
    for (let mask = 1; mask < 1 << 9; mask++) {
      const set = cells.filter((c) => c.x < 3 && c.y < 3).filter((_, i) => (mask >> i) & 1)
      const base = territory({ id: 'b', tiles: set.map((c) => ({ ...c, terrain: 'grass' as const })), x: 1, y: 1, rot: 0, status: 'committed' })
      if (!validateTerritory(base, lim).ok) continue
      for (const shape of shapes) {
        const expected = new Set<string>()
        for (let rot = 0; rot < 4; rot++) {
          for (let y = -6; y <= 8; y++) {
            for (let x = -6; x <= 8; x++) {
              const moved = translateShape(rotateShape(shape, rot), x, y)
              const all = [...ownedTiles(base), ...moved]
              const dup = new Set(all.map(key)).size !== all.length
              const r = boundingRect(all)
              if (dup || !r || r.w > lim.maxWidth || r.h > lim.maxHeight) continue
              if (isOrthogonallyConnected(all) && isOrthogonallyConvex(all)) expected.add(moved.map(key).join(';'))
            }
          }
        }
        const got = new Set(
          enumeratePlacements(base, shape, lim).map((p) =>
            parcelTiles({ tiles: shape, ...p })
              .map(key)
              .join(';'),
          ),
        )
        expect([...got].sort()).toEqual([...expected].sort())
      }
    }
  })
})

describe('parcel connectivity', () => {
  const fillsGap = (): { base: Territory; split: Parcel } => ({
    base: territory(parcel('hq', ['#'], 1, 0)),
    split: { id: 'split', tiles: [{ x: 0, y: 0, terrain: 'grass' }, { x: 2, y: 0, terrain: 'grass' }], x: 0, y: 0, rot: 0, status: 'new' },
  })

  it('rejects a disconnected parcel even when the combined territory is connected and convex', () => {
    const { base, split } = fillsGap()
    const combined = territory(parcel('hq', ['#'], 1, 0), { ...split, status: 'committed' })
    expect(validateTerritory({ ...combined, startingTileCount: 1 }, LIMITS)).toMatchObject({ ok: false, code: 'parcel-disconnected' })
    const ownedAll = ownedTiles(combined)
    expect(isOrthogonallyConnected(ownedAll) && isOrthogonallyConvex(ownedAll)).toBe(true)
    const before = JSON.stringify(base)
    expect(attachParcel(base, split, LIMITS)).toMatchObject({ ok: false, code: 'parcel-disconnected' })
    expect(JSON.stringify(base)).toBe(before)
  })

  it('rejects a diagonal-only parcel, at every rotation', () => {
    for (const rot of [0, 1, 2, 3] as const) {
      const diag: Parcel = { id: 'd', tiles: [{ x: 0, y: 0, terrain: 'grass' }, { x: 1, y: 1, terrain: 'grass' }], x: 0, y: 0, rot, status: 'new' }
      expect(validateParcel(diag)).toMatchObject({ ok: false, code: 'parcel-disconnected' })
    }
  })

  it('rejects it on reposition and enumeration finds no placement', () => {
    const { base, split } = fillsGap()
    expect(enumeratePlacements(base, split.tiles, LIMITS)).toEqual([])
    const bad = { ...territory(parcel('hq', ['#'], 1, 0)), parcels: [parcel('hq', ['#'], 1, 0), { ...split, status: 'new' as const }] }
    expect(repositionParcel(bad, 'split', { x: 0, y: 0, rot: 0 }, LIMITS)).toMatchObject({ code: 'parcel-disconnected' })
  })

  it('accepts connected parcels of irregular shape', () => {
    expect(validateParcel(parcel('l', ['#.', '#.', '##']))).toEqual({ ok: true })
    expect(validateParcel(parcel('hole', ['###', '#.#', '###']))).toEqual({ ok: true })
  })
})

describe('hardened bounds', () => {
  const MAX = 2 ** 30
  const farApart: Parcel = {
    id: 'far',
    tiles: [{ x: 0, y: 0, terrain: 'grass' }, { x: MAX, y: 0, terrain: 'grass' }],
    x: 0,
    y: 0,
    rot: 0,
    status: 'new',
  }

  it('checks parcel size before connectivity, holes or placement', () => {
    expect(validateParcel(farApart, LIMITS)).toMatchObject({ ok: false, code: 'max-width' })
    expect(validateParcel({ ...farApart, rot: 1 }, LIMITS)).toMatchObject({ ok: false, code: 'max-height' })
    expect(attachParcel(territory(parcel('hq', ['#'])), farApart, LIMITS)).toMatchObject({ code: 'max-width' })
    expect(enumeratePlacements(territory(parcel('hq', ['#'])), farApart.tiles, LIMITS)).toEqual([])
  })

  it('checks territory bounds before connectivity', () => {
    const t = territory(parcel('a', ['#']), parcel('b', ['#'], 100, 0))
    expect(codeOf(t)).toBe('max-width')
    expect(codeOf(t, { maxWidth: 101, maxHeight: 1 })).toBe('disconnected')
    expect(codeOf(territory(parcel('a', ['#']), parcel('b', ['#'], 0, 100)))).toBe('max-height')
  })

  it('accepts parcel dimensions exactly at the limit and rejects one beyond, on each rotation', () => {
    const bar = parcel('bar', ['####'])
    expect(validateParcel(bar, { maxWidth: 4, maxHeight: 1 })).toEqual({ ok: true })
    expect(validateParcel(bar, { maxWidth: 3, maxHeight: 1 })).toMatchObject({ code: 'max-width' })
    expect(validateParcel({ ...bar, rot: 1 }, { maxWidth: 1, maxHeight: 4 })).toEqual({ ok: true })
    expect(validateParcel({ ...bar, rot: 1 }, { maxWidth: 1, maxHeight: 3 })).toMatchObject({ code: 'max-height' })
  })

  it('bounds the limits themselves', () => {
    const t = territory(parcel('a', ['#']))
    expect(validateTerritory(t, { maxWidth: 256, maxHeight: 256 })).toEqual({ ok: true })
    for (const bad of [257, 2 ** 31, Number.MAX_SAFE_INTEGER, Infinity]) {
      expect(validateTerritory(t, { maxWidth: bad, maxHeight: 4 })).toMatchObject({ code: 'invalid-limits' })
      expect(enumeratePlacements(t, tiles(['#']), { maxWidth: 4, maxHeight: bad })).toEqual([])
    }
  })

  it('accepts coordinates at the cap and rejects one beyond', () => {
    expect(validateParcel({ ...parcel('a', ['#']), x: MAX, y: -MAX })).toEqual({ ok: true })
    expect(validateParcel({ ...parcel('a', ['#']), x: MAX + 1 })).toMatchObject({ code: 'invalid-coordinate' })
    expect(validateParcel({ ...parcel('a', ['#']), y: -MAX - 1 })).toMatchObject({ code: 'invalid-coordinate' })
    const tile = { ...parcel('a', ['#']), tiles: [{ x: MAX + 1, y: 0, terrain: 'grass' as const }] }
    expect(validateParcel(tile)).toMatchObject({ code: 'invalid-coordinate' })
  })

  it('rejects derived coordinates that leave the safe range after translation', () => {
    const edge: Parcel = { ...parcel('edge', ['##']), x: MAX, y: 0 }
    expect(codeOf(territory(edge))).toBe('invalid-coordinate')
    expect(codeOf(territory({ ...edge, x: MAX - 1 }))).toBe('ok')
    expect(codeOf(territory({ ...edge, x: -MAX }))).toBe('ok')
    expect(codeOf(territory({ ...parcel('edge', ['#', '#']), y: MAX }))).toBe('invalid-coordinate')
  })

  it('rejects a hostile tile list by count before reading it', () => {
    const many: ParcelTile[] = []
    for (let i = 0; i < 256 * 256 + 1; i++) many.push({ x: i % 257, y: Math.floor(i / 257), terrain: 'grass' })
    expect(validateParcel({ id: 'm', tiles: many, x: 0, y: 0, rot: 0, status: 'new' })).toMatchObject({ code: 'tile-limit' })
    expect(enumeratePlacements(territory(parcel('hq', ['#'])), many, { maxWidth: 256, maxHeight: 256 })).toEqual([])
  })

  it('stops a territory whose parcel tiles total more than the hard cap', () => {
    const row = (id: string, y: number): Parcel => ({
      id,
      tiles: Array.from({ length: 256 }, (_, x) => ({ x, y: 0, terrain: 'grass' as const })),
      x: 0,
      y,
      rot: 0,
      status: 'committed',
    })
    const t: Territory = { startingTileCount: 0, parcels: Array.from({ length: 257 }, (_, i) => row(`r${i}`, i)) }
    expect(validateTerritory(t, { maxWidth: 256, maxHeight: 256 })).toMatchObject({ code: 'tile-limit' })
  })

  it('keeps enumeration within the limits on a large territory', () => {
    const big = territory(parcel('hq', Array.from({ length: 12 }, () => '#'.repeat(12))))
    const got = enumeratePlacements(big, tiles(['#']), { maxWidth: 13, maxHeight: 12 })
    expect(got).toHaveLength(12 * 2)
    expect(got.every((p) => p.x === -1 || p.x === 12)).toBe(true)
  })
})

describe('enumeration at the coordinate boundary', () => {
  const MAX = 2 ** 30
  const lim = { maxWidth: 16, maxHeight: 16 }
  const shapes = [tiles(['##']), tiles(['#.', '##']), tiles(['###', '.#.']), tiles(['#', '#', '#'])]
  const anchors: Array<[string, number, number]> = [
    ['positive x', MAX - 2, 0],
    ['negative x', -MAX, 0],
    ['positive y', 0, MAX - 2],
    ['negative y', 0, -MAX],
    ['positive corner', MAX - 2, MAX - 2],
    ['negative corner', -MAX, -MAX],
  ]

  it.each(anchors)('matches attachParcel exactly near %s, including rotated parcels', (_n, ax, ay) => {
    const base = territory(parcel('hq', ['###', '###', '###'], ax, ay))
    expect(validateTerritory(base, lim)).toEqual({ ok: true })
    for (const shape of shapes) {
      const got = enumeratePlacements(base, shape, lim)
      for (const p of got) {
        expect(attachParcel(base, { id: 'q', tiles: shape, status: 'new', ...p }, lim).ok).toBe(true)
      }
      const expected = new Set<string>()
      for (const rot of [0, 1, 2, 3] as const) {
        for (let y = ay - 8; y <= ay + 12; y++) {
          for (let x = ax - 8; x <= ax + 12; x++) {
            const cand: Parcel = { id: 'q', tiles: shape, x, y, rot, status: 'new' }
            if (attachParcel(base, cand, lim).ok) {
              expected.add(parcelTiles(cand).map((t) => `${t.x},${t.y},${t.terrain}`).join(';'))
            }
          }
        }
      }
      const found = new Set(got.map((p) => parcelTiles({ tiles: shape, ...p }).map((t) => `${t.x},${t.y},${t.terrain}`).join(';')))
      expect([...found].sort()).toEqual([...expected].sort())
      expect(found.size).toBe(got.length)
    }
  })

  it('omits only placements past the boundary and keeps the last legal one', () => {
    const base = territory(parcel('hq', ['###', '###', '###'], MAX - 2, 0))
    const bar = tiles(['##'])
    const xs = enumeratePlacements(base, bar, lim).filter((p) => p.rot === 0).map((p) => p.x)
    expect(Math.max(...xs)).toBeLessThanOrEqual(MAX - 1)
    expect(xs).toContain(MAX - 4)
    const tall = enumeratePlacements(base, tiles(['#', '#']), lim).filter((p) => p.rot === 0)
    expect(tall.some((p) => p.x === MAX + 1)).toBe(false)
    const lone = enumeratePlacements(base, tiles(['#']), lim)
    expect(lone.some((p) => p.x === MAX + 1)).toBe(false)
    expect(lone.some((p) => p.x === MAX - 3)).toBe(true)
  })
})
