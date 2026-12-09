import { describe, expect, it } from 'vitest'
import { TERRAIN_KINDS, buildOccupancyIndex, ownedTiles, parcelTiles } from '../territory'
import type { OccupancyIndex, Parcel, ParcelTile, Rotation, TerrainKind, Territory } from '../territory'
import {
  PROVISIONAL_TERRAIN_TABLE as T,
  blocksMovement,
  checkConstruction,
  clearTerrain,
  constructionIssue,
  evaluateRangedShot,
  footprintProfile,
  foodProductionBonus,
  isTraversable,
  mineralEligibility,
  movementSpeedModifier,
  rangedBlocks,
  terrainProportion,
  terrainTileCount,
  validateApprovedTerrainRules,
  validateTerrainTable,
} from './index'
import type { TerrainTable } from './index'

const territoryOf = (rows: TerrainKind[][], extra: Partial<Parcel> = {}): Territory => {
  const tiles: ParcelTile[] = []
  rows.forEach((row, y) => row.forEach((terrain, x) => tiles.push({ x, y, terrain })))
  return {
    startingTileCount: tiles.length,
    parcels: [{ id: 'p', tiles, x: 0, y: 0, rot: 0, status: 'committed', ...extra }],
  }
}
const cells = (...xy: [number, number][]) => xy.map(([x, y]) => ({ x, y }))
const idx = (rows: TerrainKind[][]) => buildOccupancyIndex(territoryOf(rows))
const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v))
const with_ = (kind: TerrainKind, patch: object) => ({ ...T, [kind]: { ...T[kind], ...patch } })

describe('terrain table', () => {
  it('is complete and valid', () => {
    expect(Object.keys(T).sort()).toEqual([...TERRAIN_KINDS].sort())
    expect(validateTerrainTable(T)).toEqual({ ok: true })
  })

  it('covers all six categories', () => {
    expect(T.grass.construction).toBe('allowed')
    expect(T.forest.construction).toBe('requires-clearing')
    expect(T.rock.construction).toBe('blocked')
    expect(T.water.construction).toBe('blocked')
    expect(T.fertile.foodBonus).toBeGreaterThan(0)
    expect(T.mineral.movement.blocksMovement).toBe(false)
    expect(T.forest.clearing.clearable).toBe(true)
    for (const k of ['grass', 'rock', 'water', 'fertile', 'mineral'] as const) expect(T[k].clearing.clearable).toBe(false)
  })

  const invalid: [string, unknown, string][] = [
    ['missing terrain', (() => { const { water: _w, ...t } = T; return t })(), 'missing-terrain'],
    ['unknown terrain', { ...T, lava: T.grass }, 'unknown-terrain'],
    ['non-object', null, 'missing-terrain'],
    ['bad construction', with_('grass', { construction: 'maybe' }), 'invalid-construction'],
    ['NaN modifier', with_('forest', { movement: { blocksMovement: false, speedModifier: NaN } }), 'invalid-movement'],
    ['infinite modifier', with_('forest', { movement: { blocksMovement: false, speedModifier: Infinity } }), 'invalid-movement'],
    ['zero modifier', with_('forest', { movement: { blocksMovement: false, speedModifier: 0 } }), 'invalid-movement'],
    ['negative modifier', with_('forest', { movement: { blocksMovement: false, speedModifier: -1 } }), 'invalid-movement'],
    ['speed-up modifier', with_('forest', { movement: { blocksMovement: false, speedModifier: 5 } }), 'invalid-movement'],
    ['blocked with modifier', with_('rock', { movement: { blocksMovement: true, speedModifier: 1 } }), 'invalid-movement'],
    ['bad ranged', with_('rock', { ranged: { blocksOutgoing: true } }), 'invalid-ranged'],
    ['negative cost', with_('forest', { clearing: { clearable: true, cost: -1, becomes: 'grass' } }), 'invalid-clearing'],
    ['infinite cost', with_('forest', { clearing: { clearable: true, cost: Infinity, becomes: 'grass' } }), 'invalid-clearing'],
    ['bad becomes', with_('forest', { clearing: { clearable: true, cost: 1, becomes: 'lava' } }), 'invalid-clearing'],
    ['self clearing', with_('forest', { clearing: { clearable: true, cost: 1, becomes: 'forest' } }), 'invalid-clearing'],
    ['NaN bonus', with_('fertile', { foodBonus: NaN }), 'invalid-food-bonus'],
    ['negative bonus', with_('fertile', { foodBonus: -0.1 }), 'invalid-food-bonus'],
  ]
  it.each(invalid)('rejects %s', (_n, table, code) => {
    const r = validateTerrainTable(table)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe(code)
  })

  it('rejects a clearing chain', () => {
    const chain = with_('grass', { clearing: { clearable: true, cost: 1, becomes: 'fertile' } })
    const r = validateTerrainTable(chain)
    expect(r).toMatchObject({ ok: false, code: 'invalid-clearing', terrain: 'forest' })
  })

  it('allows a zero clearing cost', () => {
    expect(validateTerrainTable(with_('forest', { clearing: { clearable: true, cost: 0, becomes: 'grass' } })).ok).toBe(true)
  })
})

describe('movement', () => {
  it('rock and water block, others traverse', () => {
    for (const k of ['rock', 'water'] as const) {
      expect(isTraversable(T, k)).toBe(false)
      expect(blocksMovement(T, k)).toBe(true)
      expect(movementSpeedModifier(T, k)).toBe(0)
    }
    for (const k of ['grass', 'forest', 'fertile', 'mineral'] as const) {
      expect(isTraversable(T, k)).toBe(true)
      expect(blocksMovement(T, k)).toBe(false)
    }
  })

  it('forest is slower than grass', () => {
    expect(movementSpeedModifier(T, 'grass')).toBe(1)
    expect(movementSpeedModifier(T, 'forest')).toBeLessThan(1)
    expect(movementSpeedModifier(T, 'forest')).toBeGreaterThan(0)
  })

  it('follows configured modifiers', () => {
    const t = with_('forest', { movement: { blocksMovement: false, speedModifier: 0.25 } }) as TerrainTable
    expect(movementSpeedModifier(t, 'forest')).toBe(0.25)
  })

  it('fails closed on a corrupt unvalidated table', () => {
    for (const bad of [NaN, Infinity, -Infinity, 0, -3, 9]) {
      const t = with_('forest', { movement: { blocksMovement: false, speedModifier: bad } }) as TerrainTable
      expect(isTraversable(t, 'forest')).toBe(false)
      expect(movementSpeedModifier(t, 'forest')).toBe(0)
    }
    const blockedWithModifier = with_('rock', { movement: { blocksMovement: true, speedModifier: 1 } }) as TerrainTable
    expect(isTraversable(blockedWithModifier, 'rock')).toBe(false)
    expect(movementSpeedModifier(blockedWithModifier, 'rock')).toBe(0)
  })
})

describe('ranged rules', () => {
  it('per-role properties', () => {
    expect(rangedBlocks(T, 'forest', 'origin')).toBe(false)
    expect(rangedBlocks(T, 'forest', 'target')).toBe(true)
    expect(rangedBlocks(T, 'forest', 'intermediate')).toBe(true)
    for (const role of ['origin', 'target', 'intermediate'] as const) {
      expect(rangedBlocks(T, 'rock', role)).toBe(true)
      expect(rangedBlocks(T, 'water', role)).toBe(false)
      expect(rangedBlocks(T, 'grass', role)).toBe(false)
    }
  })

  const shot = (...k: TerrainKind[]) => evaluateRangedShot(T, k)

  it('forest origin leaving to open ground is permitted', () => {
    expect(shot('forest', 'grass', 'grass')).toEqual({ result: 'permitted' })
    expect(shot('forest', 'grass')).toEqual({ result: 'permitted' })
  })
  it('entering forest is blocked', () => {
    expect(shot('grass', 'grass', 'forest')).toEqual({ result: 'blocked', index: 2, role: 'target', terrain: 'forest' })
  })
  it('crossing forest is blocked', () => {
    expect(shot('grass', 'forest', 'grass')).toEqual({ result: 'blocked', index: 1, role: 'intermediate', terrain: 'forest' })
  })
  it('rock blocks and water permits', () => {
    expect(shot('grass', 'rock', 'grass')).toMatchObject({ result: 'blocked', terrain: 'rock' })
    expect(shot('grass', 'water', 'water', 'grass')).toEqual({ result: 'permitted' })
    expect(shot('water', 'grass')).toEqual({ result: 'permitted' })
  })
  it('definite blockers win over undecided forest cases', () => {
    expect(shot('forest', 'rock', 'forest')).toMatchObject({ result: 'blocked', terrain: 'rock' })
  })
  it('does not decide forest to forest or consecutive forest', () => {
    expect(shot('forest', 'grass', 'forest')).toMatchObject({ result: 'unresolved', reason: 'origin-and-target-directional' })
    expect(shot('forest', 'forest', 'grass')).toMatchObject({ result: 'unresolved', reason: 'consecutive-directional' })
    expect(shot('grass', 'forest', 'forest', 'grass')).toMatchObject({ result: 'unresolved', reason: 'consecutive-directional' })
    expect(shot('grass', 'forest', 'forest')).toMatchObject({ result: 'unresolved', reason: 'consecutive-directional' })
  })
  it('separated forests each block', () => {
    expect(shot('grass', 'forest', 'grass', 'forest', 'grass')).toMatchObject({ result: 'blocked', index: 1 })
  })
  it('rejects a line shorter than two tiles', () => {
    expect(shot('grass')).toEqual({ result: 'invalid' })
    expect(shot()).toEqual({ result: 'invalid' })
  })
})

describe('construction validation', () => {
  const G = 'grass', F = 'forest', R = 'rock', W = 'water', E = 'fertile', M = 'mineral'
  const index = idx([
    [G, G, F, R],
    [E, M, W, G],
  ])

  it('accepts owned buildable footprints', () => {
    expect(checkConstruction(index, cells([0, 0], [1, 0], [0, 1], [1, 1]))).toEqual({ ok: true })
    expect(constructionIssue(index, cells([0, 0]))).toBeNull()
  })

  it('rejects unowned tiles with the tile', () => {
    expect(constructionIssue(index, cells([0, 0], [4, 0]))).toBe('not-owned')
    expect(checkConstruction(index, cells([0, 0], [4, 0]))).toMatchObject({ code: 'not-owned', at: { x: 4, y: 0 } })
    expect(constructionIssue(index, cells([-1, 0]))).toBe('not-owned')
  })

  it('unowned wins over later terrain problems only in cell order', () => {
    expect(checkConstruction(index, cells([3, 0], [9, 9]))).toMatchObject({ code: 'terrain-blocked', at: { x: 3, y: 0 } })
    expect(checkConstruction(index, cells([9, 9], [3, 0]))).toMatchObject({ code: 'not-owned', at: { x: 9, y: 9 } })
  })

  it('rock and water block, naming the tile', () => {
    expect(checkConstruction(index, cells([1, 0], [3, 0]))).toMatchObject({ code: 'terrain-blocked', terrain: 'rock', reason: 'blocked', at: { x: 3, y: 0 } })
    expect(checkConstruction(index, cells([2, 1]))).toMatchObject({ code: 'terrain-blocked', terrain: 'water', reason: 'blocked' })
  })

  it('forest needs clearing', () => {
    expect(checkConstruction(index, cells([1, 0], [2, 0]))).toMatchObject({
      code: 'terrain-blocked', terrain: 'forest', reason: 'requires-clearing', at: { x: 2, y: 0 },
    })
  })

  it('a cleared forest tile is buildable', () => {
    const t = territoryOf([[F, G]])
    const r = clearTerrain(t, 0, 0, T)
    expect(r.ok).toBe(true)
    if (r.ok) expect(constructionIssue(buildOccupancyIndex(r.territory), cells([0, 0], [1, 0]))).toBeNull()
  })

  it('mixed footprints: fertile and mineral are buildable by default', () => {
    expect(constructionIssue(index, cells([0, 1], [1, 1], [0, 0]))).toBeNull()
  })

  it('building parameters can narrow terrain', () => {
    const farm = { allowedTerrain: ['grass', 'fertile'] as TerrainKind[] }
    expect(checkConstruction(index, cells([0, 1], [0, 0]), T, farm)).toEqual({ ok: true })
    expect(checkConstruction(index, cells([1, 1]), T, farm)).toMatchObject({ code: 'terrain-blocked', reason: 'not-allowed' })
  })

  it('building parameters can allow forest but never rock', () => {
    const p = { allowedTerrain: ['forest', 'rock', 'grass'] as TerrainKind[] }
    expect(checkConstruction(index, cells([2, 0]), T, p)).toEqual({ ok: true })
    expect(checkConstruction(index, cells([3, 0]), T, p)).toMatchObject({ reason: 'blocked' })
  })

  it('mineral thresholds by count and proportion', () => {
    const idx2 = idx([[M, M, G, G]])
    const row = (n: number) => cells(...[0, 1, 2, 3].slice(0, n).map((x) => [x, 0] as [number, number]))
    expect(constructionIssue(idx2, row(2), T, { minerals: { minTiles: 2 } })).toBeNull()
    expect(constructionIssue(idx2, row(4), T, { minerals: { minTiles: 3 } })).toBe('insufficient-mineral')
    expect(constructionIssue(idx2, row(4), T, { minerals: { minProportion: 0.5 } })).toBeNull()
    expect(constructionIssue(idx2, row(4), T, { minerals: { minProportion: 0.51 } })).toBe('insufficient-mineral')
    expect(constructionIssue(idx2, row(4), T, { minerals: { minTiles: 2, minProportion: 0.75 } })).toBe('insufficient-mineral')
    expect(checkConstruction(idx2, row(4), T, { minerals: { minTiles: 3 } })).toMatchObject({ mineral: { tiles: 2, proportion: 0.5 } })
  })

  it('mineral requirement does not bypass blocked terrain or ownership', () => {
    expect(constructionIssue(index, cells([1, 1], [2, 1]), T, { minerals: { minTiles: 1 } })).toBe('terrain-blocked')
    expect(constructionIssue(index, cells([1, 1], [7, 7]), T, { minerals: { minTiles: 1 } })).toBe('not-owned')
  })

  it('mineral tiles are supported by a mineral-dependent building even if ordinary buildings are excluded', () => {
    const noMineral = with_('mineral', { construction: 'requires-clearing' }) as TerrainTable
    expect(constructionIssue(index, cells([1, 1]), noMineral)).toBe('terrain-blocked')
    expect(constructionIssue(index, cells([1, 1]), noMineral, { minerals: { minTiles: 1 } })).toBeNull()
  })

  it('rejects invalid requirements and footprints', () => {
    for (const minerals of [{}, { minTiles: 0 }, { minTiles: 1.5 }, { minTiles: NaN }, { minProportion: 0 }, { minProportion: 1.1 }, { minProportion: NaN }, { minProportion: -1 }, { minTiles: Infinity }]) {
      expect(constructionIssue(index, cells([0, 0]), T, { minerals })).toBe('invalid-requirements')
    }
    expect(constructionIssue(index, cells([0, 0]), T, { allowedTerrain: ['lava' as TerrainKind] })).toBe('invalid-requirements')
    expect(constructionIssue(index, [])).toBe('invalid-footprint')
    expect(constructionIssue(index, cells([0, 0], [0, 0]))).toBe('invalid-footprint')
    expect(constructionIssue(index, [{ x: 0.5, y: 0 }])).toBe('invalid-footprint')
    expect(constructionIssue(index, [{ x: NaN, y: 0 }])).toBe('invalid-footprint')
  })

  it('does not rebuild the index', () => {
    let lookups = 0
    const counting = { ...index, tileAt: (x: number, y: number) => (lookups++, index.tileAt(x, y)) }
    checkConstruction(counting, cells([0, 0], [1, 0], [0, 1], [1, 1]))
    expect(lookups).toBe(4)
  })
})

describe('footprint queries', () => {
  const G = 'grass', E = 'fertile', M = 'mineral', W = 'water'
  const index = idx([[E, G, G, G, M, W]])
  const row = (...x: number[]) => x.map((v) => ({ x: v, y: 0 }))

  it('counts and proportions', () => {
    const p = footprintProfile(index, row(0, 1, 2, 3))
    expect(terrainTileCount(p, 'fertile')).toBe(1)
    expect(terrainTileCount(p, 'grass')).toBe(3)
    expect(terrainProportion(p, 'fertile')).toBe(0.25)
    expect(p.total).toBe(4)
    expect(p.unowned).toBe(0)
  })

  it('unowned cells count in the denominator', () => {
    const p = footprintProfile(index, row(0, 9))
    expect(p.unowned).toBe(1)
    expect(terrainProportion(p, 'fertile')).toBe(0.5)
  })

  it('25% fertile gets 25% of the full-coverage bonus', () => {
    const table = with_('fertile', { foodBonus: 0.8 }) as TerrainTable
    expect(foodProductionBonus(table, footprintProfile(index, row(0, 1, 2, 3)))).toBeCloseTo(0.2)
    expect(foodProductionBonus(table, footprintProfile(index, row(0)))).toBeCloseTo(0.8)
    expect(foodProductionBonus(table, footprintProfile(index, row(1, 2)))).toBe(0)
  })

  it('empty footprint is zero, not NaN', () => {
    const p = footprintProfile(index, [])
    expect(terrainProportion(p, 'grass')).toBe(0)
    expect(foodProductionBonus(T, p)).toBe(0)
  })

  it('mineral eligibility', () => {
    const p = footprintProfile(index, row(3, 4))
    expect(mineralEligibility(p, { minTiles: 1 })).toEqual({ eligible: true, tiles: 1, proportion: 0.5 })
    expect(mineralEligibility(p, { minProportion: 0.6 }).eligible).toBe(false)
  })
})

describe('clearing', () => {
  const F = 'forest', G = 'grass'

  it('converts owned forest to grass and reports the cost', () => {
    const before = territoryOf([[G, F, G]])
    const snapshot = clone(before)
    const r = clearTerrain(before, 1, 0, T)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.cost).toBe(10)
    expect(r.parcelId).toBe('p')
    expect(r.territory.parcels[0].tiles.map((t) => t.terrain)).toEqual([G, G, G])
    expect(before).toEqual(snapshot)
  })

  it('uses configured cost and result', () => {
    const t = with_('forest', { clearing: { clearable: true, cost: 7.5, becomes: 'fertile' } }) as TerrainTable
    const r = clearTerrain(territoryOf([[F]]), 0, 0, t)
    expect(r.ok && r.cost).toBe(7.5)
    expect(r.ok && r.territory.parcels[0].tiles[0].terrain).toBe('fertile')
  })

  it('preserves parcel identity, position, rotation, status and other parcels', () => {
    const a: Parcel = { id: 'a', tiles: [{ x: 0, y: 0, terrain: F }, { x: 1, y: 0, terrain: G }], x: 3, y: 4, rot: 2, status: 'new' }
    const b: Parcel = { id: 'b', tiles: [{ x: 0, y: 0, terrain: F }], x: 5, y: 4, rot: 0, status: 'committed' }
    const t: Territory = { startingTileCount: 1, parcels: [a, b] }
    const before = clone(t)
    const geometry = (x: Territory) => ownedTiles(x).map(({ x, y, parcelId }) => [x, y, parcelId])
    const r = clearTerrain(t, 5, 4, T)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.territory.startingTileCount).toBe(1)
    expect(r.territory.parcels[0]).toBe(a)
    expect(r.territory.parcels[1]).toMatchObject({ id: 'b', x: 5, y: 4, rot: 0, status: 'committed' })
    expect(geometry(r.territory)).toEqual(geometry(t))
    expect(t).toEqual(before)
  })

  it.each([0, 1, 2, 3] as Rotation[])('maps world tiles to local tiles at rotation %i', (rot) => {
    const terrains: TerrainKind[] = ['forest', 'forest', 'forest', 'forest', 'forest']
    const shape: ParcelTile[] = [
      { x: 0, y: 0, terrain: terrains[0] },
      { x: 1, y: 0, terrain: terrains[1] },
      { x: 2, y: 0, terrain: terrains[2] },
      { x: 0, y: 1, terrain: terrains[3] },
      { x: 0, y: 2, terrain: terrains[4] },
    ]
    const t: Territory = { startingTileCount: 5, parcels: [{ id: 'q', tiles: shape, x: -2, y: 7, rot, status: 'new' }] }
    const world = parcelTiles(t.parcels[0])
    expect(world).toHaveLength(5)
    for (const w of world) {
      const r = clearTerrain(t, w.x, w.y, T)
      expect(r.ok).toBe(true)
      if (!r.ok) continue
      const changed = ownedTiles(r.territory).filter((o) => o.terrain === 'grass')
      expect(changed.map((o) => [o.x, o.y])).toEqual([[w.x, w.y]])
      const localChanged = r.territory.parcels[0].tiles.filter((lt) => lt.terrain === 'grass')
      expect(localChanged).toHaveLength(1)
      const sameLocal = shape.findIndex((lt) => lt.x === localChanged[0].x && lt.y === localChanged[0].y)
      expect(sameLocal).toBeGreaterThanOrEqual(0)
      expect(r.territory.parcels[0].rot).toBe(rot)
    }
  })

  it('distinguishes tiles by terrain after rotation', () => {
    const shape: ParcelTile[] = [
      { x: 0, y: 0, terrain: 'grass' },
      { x: 1, y: 0, terrain: 'forest' },
      { x: 0, y: 1, terrain: 'rock' },
    ]
    for (const rot of [0, 1, 2, 3] as Rotation[]) {
      const t: Territory = { startingTileCount: 3, parcels: [{ id: 'q', tiles: shape, x: 0, y: 0, rot, status: 'new' }] }
      const forestWorld = parcelTiles(t.parcels[0]).find((w) => w.terrain === 'forest')!
      const r = clearTerrain(t, forestWorld.x, forestWorld.y, T)
      expect(r.ok).toBe(true)
      if (r.ok) expect(r.territory.parcels[0].tiles.find((l) => l.x === 1 && l.y === 0)?.terrain).toBe('grass')
      for (const w of parcelTiles(t.parcels[0]).filter((x) => x.terrain !== 'forest')) {
        expect(clearTerrain(t, w.x, w.y, T)).toMatchObject({ ok: false, code: 'not-clearable' })
      }
    }
  })

  it('rejects unowned, non-forest and invalid input without changing state', () => {
    const t = territoryOf([[F, 'rock', 'water', 'fertile', 'mineral', G]])
    const before = clone(t)
    expect(clearTerrain(t, 9, 9, T)).toMatchObject({ ok: false, code: 'not-owned', at: { x: 9, y: 9 } })
    for (const x of [1, 2, 3, 4, 5]) expect(clearTerrain(t, x, 0, T)).toMatchObject({ ok: false, code: 'not-clearable' })
    expect(clearTerrain(t, NaN, 0, T)).toMatchObject({ ok: false, code: 'invalid-coordinate' })
    expect(clearTerrain(t, 0.5, 0, T)).toMatchObject({ ok: false, code: 'invalid-coordinate' })
    expect(clearTerrain(t, 0, 2 ** 31, T)).toMatchObject({ ok: false, code: 'invalid-coordinate' })
    const badCost = with_('forest', { clearing: { clearable: true, cost: -1, becomes: 'grass' } }) as TerrainTable
    expect(clearTerrain(t, 0, 0, badCost)).toMatchObject({ ok: false, code: 'invalid-table' })
    expect(t).toEqual(before)
  })

  it('clearing twice rejects the second time', () => {
    const t = territoryOf([[F]])
    const r = clearTerrain(t, 0, 0, T)
    expect(r.ok).toBe(true)
    if (r.ok) expect(clearTerrain(r.territory, 0, 0, T)).toMatchObject({ ok: false, code: 'not-clearable' })
  })

  it('accepts a caller-supplied index', () => {
    const t = territoryOf([[F]])
    expect(clearTerrain(t, 0, 0, T, buildOccupancyIndex(t)).ok).toBe(true)
  })
})

describe('clearing with a stale index', () => {
  const F = 'forest', G = 'grass'

  it('clearing twice with the original index rejects the second time', () => {
    const t = territoryOf([[F, G]])
    const stale = buildOccupancyIndex(t)
    const first = clearTerrain(t, 0, 0, T, stale)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const second = clearTerrain(first.territory, 0, 0, T, stale)
    expect(second).toMatchObject({ ok: false, code: 'not-clearable' })
  })

  it('uses authoritative terrain, not the index, for cost and result', () => {
    const t = territoryOf([[F]])
    const stale = buildOccupancyIndex(territoryOf([[G]]))
    expect(clearTerrain(t, 0, 0, T, stale)).toMatchObject({ ok: true, cost: 10 })
    const grassNow = territoryOf([[G]])
    const staleForest = buildOccupancyIndex(t)
    expect(clearTerrain(grassNow, 0, 0, T, staleForest)).toMatchObject({ ok: false, code: 'not-clearable' })
  })

  it('does not clear a tile the index claims but the territory no longer owns', () => {
    const t = territoryOf([[F, F]])
    const stale = buildOccupancyIndex(t)
    const smaller = territoryOf([[F]])
    const before = clone(smaller)
    expect(clearTerrain(smaller, 1, 0, T, stale)).toMatchObject({ ok: false, code: 'not-owned' })
    expect(smaller).toEqual(before)
  })

  it.each([0, 1, 2, 3] as Rotation[])('reused index after repositioning at rotation %i', (rot) => {
    const shape: ParcelTile[] = [
      { x: 0, y: 0, terrain: F },
      { x: 1, y: 0, terrain: G },
      { x: 0, y: 1, terrain: G },
    ]
    const at = (x: number, y: number): Territory => ({
      startingTileCount: 3,
      parcels: [{ id: 'q', tiles: shape, x, y, rot, status: 'new' }],
    })
    const old = at(0, 0)
    const stale = buildOccupancyIndex(old)
    const moved = at(10, 20)
    const oldForest = parcelTiles(old.parcels[0]).find((w) => w.terrain === F)!
    const newForest = parcelTiles(moved.parcels[0]).find((w) => w.terrain === F)!
    // the stale index still points at the old position
    expect(clearTerrain(moved, oldForest.x, oldForest.y, T, stale)).toMatchObject({ ok: false, code: 'not-owned' })
    // the new position works through the stale index, from the authoritative tile
    const r = clearTerrain(moved, newForest.x, newForest.y, T, stale)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.territory.parcels[0].tiles.map((l) => l.terrain)).toEqual([G, G, G])
    // a stale index that says forest where the moved parcel has grass is not trusted
    const grass = parcelTiles(moved.parcels[0]).find((w) => w.terrain === G)!
    expect(clearTerrain(moved, grass.x, grass.y, T, buildOccupancyIndex(territoryOf([[F, F], [F, F]], { x: 10, y: 20 })))).toMatchObject({ ok: false, code: 'not-clearable' })
  })

  it('finds the right parcel when the index names the wrong one', () => {
    const a: Parcel = { id: 'a', tiles: [{ x: 0, y: 0, terrain: G }], x: 0, y: 0, rot: 0, status: 'committed' }
    const b: Parcel = { id: 'b', tiles: [{ x: 0, y: 0, terrain: F }], x: 1, y: 0, rot: 0, status: 'committed' }
    const t: Territory = { startingTileCount: 2, parcels: [a, b] }
    const wrong: OccupancyIndex = { tileAt: () => ({ x: 1, y: 0, terrain: F as TerrainKind, parcelId: 'a' }), owns: () => true, size: 1 }
    expect(clearTerrain(t, 1, 0, T, wrong)).toMatchObject({ ok: true, parcelId: 'b' })
  })
})

describe('approved terrain rules', () => {
  it('accepts the provisional table', () => {
    expect(validateApprovedTerrainRules(T)).toEqual({ ok: true })
  })

  it('still rejects malformed tables first', () => {
    expect(validateApprovedTerrainRules(null)).toMatchObject({ ok: false, code: 'missing-terrain' })
    expect(validateApprovedTerrainRules(with_('forest', { foodBonus: NaN }))).toMatchObject({ code: 'invalid-food-bonus' })
  })

  const walk = { blocksMovement: false, speedModifier: 1 }
  const open = { blocksOutgoing: false, blocksIncoming: false, blocksThrough: false }
  const shut = { blocksOutgoing: true, blocksIncoming: true, blocksThrough: true }
  const clearable = (becomes: string) => ({ clearable: true, cost: 1, becomes })
  const violations: [string, TerrainKind, object][] = [
    ['buildable rock', 'rock', { construction: 'allowed' }],
    ['rock needing clearing', 'rock', { construction: 'requires-clearing' }],
    ['walkable rock', 'rock', { movement: walk }],
    ['rock that permits shots', 'rock', { ranged: open }],
    ['rock that blocks only through', 'rock', { ranged: { ...open, blocksThrough: true } }],
    ['clearable rock', 'rock', { clearing: clearable('grass') }],
    ['buildable water', 'water', { construction: 'allowed' }],
    ['walkable water', 'water', { movement: walk }],
    ['water that blocks shots', 'water', { ranged: shut }],
    ['water that blocks through', 'water', { ranged: { ...open, blocksThrough: true } }],
    ['clearable water', 'water', { clearing: clearable('grass') }],
    ['impassable forest', 'forest', { movement: { blocksMovement: true } }],
    ['forest at full speed', 'forest', { movement: walk }],
    ['directly buildable forest', 'forest', { construction: 'allowed' }],
    ['blocked-construction forest', 'forest', { construction: 'blocked' }],
    ['unclearable forest', 'forest', { clearing: { clearable: false } }],
    ['forest clearing to fertile', 'forest', { clearing: clearable('fertile') }],
    ['forest clearing to mineral', 'forest', { clearing: clearable('mineral') }],
    ['forest that permits incoming', 'forest', { ranged: { blocksOutgoing: false, blocksIncoming: false, blocksThrough: true } }],
    ['forest that permits through', 'forest', { ranged: { blocksOutgoing: false, blocksIncoming: true, blocksThrough: false } }],
    ['forest that blocks outgoing', 'forest', { ranged: shut }],
    ['unbuildable grass', 'grass', { construction: 'blocked' }],
    ['impassable grass', 'grass', { movement: { blocksMovement: true } }],
    ['grass that blocks shots', 'grass', { ranged: { ...open, blocksIncoming: true } }],
    ['impassable fertile', 'fertile', { movement: { blocksMovement: true } }],
    ['unbuildable fertile', 'fertile', { construction: 'blocked' }],
    ['clearable fertile', 'fertile', { clearing: clearable('grass') }],
    ['impassable mineral', 'mineral', { movement: { blocksMovement: true } }],
    ['clearable mineral', 'mineral', { clearing: clearable('grass') }],
  ]
  it.each(violations)('rejects %s as structurally valid but not approved', (_n, kind, patch) => {
    const table = with_(kind, patch)
    expect(validateTerrainTable(table)).toEqual({ ok: true })
    expect(validateApprovedTerrainRules(table)).toMatchObject({ ok: false, code: 'approved-rule-violation', terrain: kind })
  })

  it('keeps numeric parameters configurable', () => {
    let t = with_('forest', { movement: { blocksMovement: false, speedModifier: 0.01 }, clearing: clearable('grass') })
    expect(validateApprovedTerrainRules(t).ok).toBe(true)
    t = with_('forest', { movement: { blocksMovement: false, speedModifier: 0.99 }, clearing: { clearable: true, cost: 0, becomes: 'grass' } })
    expect(validateApprovedTerrainRules(t).ok).toBe(true)
    expect(validateApprovedTerrainRules({ ...T, fertile: { ...T.fertile, foodBonus: 3 } }).ok).toBe(true)
    expect(validateApprovedTerrainRules({ ...T, fertile: { ...T.fertile, foodBonus: 0 } }).ok).toBe(true)
    expect(validateApprovedTerrainRules({ ...T, forest: { ...T.forest, clearing: { clearable: true, cost: 1e6, becomes: 'grass' } } }).ok).toBe(true)
  })

  it('leaves open decisions open', () => {
    for (const construction of ['allowed', 'requires-clearing', 'blocked'] as const)
      expect(validateApprovedTerrainRules(with_('mineral', { construction })).ok).toBe(true)
    expect(validateApprovedTerrainRules(with_('mineral', { ranged: shut })).ok).toBe(true)
    expect(validateApprovedTerrainRules(with_('fertile', { ranged: shut })).ok).toBe(true)
  })
})
