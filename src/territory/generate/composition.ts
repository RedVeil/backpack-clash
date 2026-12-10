import type { Rng } from '../../sim/rng'
import { compareCoords, coordKey } from '../geometry'
import type { Coord, ParcelTile, TerrainKind } from '../types'
import { TERRAIN_KINDS } from '../types'
import { drawTerrain, resolveWeights } from './terrain'
import { pickWeighted, randomInt } from './random'
import type { CompositionConstraints, TerrainParams } from './types'

/** Absorbs binary floating point error, so 0.15 of 40 tiles is 6 and not 6.000000000000001. */
const EPSILON = 1e-9
/** Search nodes the integer solver may visit per call. An algorithm bound, not a gameplay value. */
const NODE_BUDGET = 20_000

/** Smallest tile count whose share of `total` is at least `fraction`. */
export const minCount = (fraction: number, total: number): number => Math.max(0, Math.ceil(fraction * total - EPSILON))
/** Largest tile count whose share of `total` is at most `fraction`. */
export const maxCount = (fraction: number, total: number): number => Math.min(total, Math.floor(fraction * total + EPSILON))

type Group = { idx: number[]; lo: number; hi: number; label: string }

/** Integer constraints on per-kind tile counts, indexed like `TERRAIN_KINDS`. */
export type CountConstraints = { lo: number[]; hi: number[]; groups: Group[]; total: number }

export type BuildableNeed = {
  terrains: readonly TerrainKind[]
  /** Fewest buildable tiles, already an integer for this tile count. */
  minTiles: number
  minFraction?: number
}

/**
 * Integer constraints for exactly `total` tiles. A kind with weight 0 is capped
 * at 0 tiles: weights say what may occur, constraints say what must. Fractions
 * round inward: a minimum rounds up and a maximum rounds down, so the count
 * always satisfies the stated fraction.
 */
export function buildCountConstraints(total: number, terrain: TerrainParams, buildable?: BuildableNeed): CountConstraints {
  const lo = TERRAIN_KINDS.map(() => 0)
  const hi = TERRAIN_KINDS.map((kind) => ((terrain.weights[kind] ?? 0) > 0 ? total : 0))
  const groups: Group[] = []
  const c = terrain.composition
  TERRAIN_KINDS.forEach((kind, i) => {
    const min = c?.min?.[kind]
    const max = c?.max?.[kind]
    if (min !== undefined) lo[i] = Math.max(lo[i], minCount(min, total))
    if (max !== undefined) hi[i] = Math.min(hi[i], maxCount(max, total))
  })
  for (const g of c?.groups ?? []) {
    groups.push({
      idx: [...new Set(g.kinds.map((k) => TERRAIN_KINDS.indexOf(k)))],
      lo: g.min === undefined ? 0 : minCount(g.min, total),
      hi: g.max === undefined ? total : maxCount(g.max, total),
      label: g.kinds.join('+'),
    })
  }
  if (buildable) {
    const need = Math.max(buildable.minTiles, buildable.minFraction === undefined ? 0 : minCount(buildable.minFraction, total))
    groups.push({ idx: [...new Set(buildable.terrains.map((k) => TERRAIN_KINDS.indexOf(k)))], lo: need, hi: total, label: 'buildable' })
  }
  return { lo, hi, groups, total }
}

type Bounds = { lo: number[]; hi: number[] }

/** Interval propagation over every sum constraint. Returns a reason when some range empties. */
function propagate(b: Bounds, groups: readonly Group[], total: number): string | null {
  const all: Group = { idx: TERRAIN_KINDS.map((_, i) => i), lo: total, hi: total, label: 'total tiles' }
  const every = [all, ...groups]
  for (let pass = 0; pass < 1000; pass++) {
    let changed = false
    for (let i = 0; i < TERRAIN_KINDS.length; i++) {
      if (b.lo[i] > b.hi[i]) return `${TERRAIN_KINDS[i]} needs at least ${b.lo[i]} tiles but allows at most ${b.hi[i]}`
    }
    for (const g of every) {
      let sumLo = 0
      let sumHi = 0
      for (const i of g.idx) {
        sumLo += b.lo[i]
        sumHi += b.hi[i]
      }
      if (sumLo > g.hi) return `${g.label} needs at least ${sumLo} tiles but allows at most ${g.hi}`
      if (sumHi < g.lo) return `${g.label} can reach at most ${sumHi} tiles but needs at least ${g.lo}`
      for (const i of g.idx) {
        const lo = Math.max(b.lo[i], g.lo - (sumHi - b.hi[i]))
        const hi = Math.min(b.hi[i], g.hi - (sumLo - b.lo[i]))
        if (lo !== b.lo[i] || hi !== b.hi[i]) {
          b.lo[i] = lo
          b.hi[i] = hi
          changed = true
          if (lo > hi) return `${TERRAIN_KINDS[i]} needs at least ${lo} tiles but allows at most ${hi} (${g.label})`
        }
      }
    }
    if (!changed) return null
  }
  return null
}

export type SolveResult = { ok: true; counts: number[] } | { ok: false; reason: string; proven: boolean }

function* nearestFirst(target: number, lo: number, hi: number): Generator<number> {
  const mid = Math.min(hi, Math.max(lo, Math.round(target)))
  yield mid
  for (let d = 1; mid - d >= lo || mid + d <= hi; d++) {
    const up = target >= mid
    if (up && mid + d <= hi) yield mid + d
    if (mid - d >= lo) yield mid - d
    if (!up && mid + d <= hi) yield mid + d
  }
}

/**
 * Integer counts that satisfy every constraint and lie as close to `target`
 * (one value per kind) as the search finds. Bounded depth-first search over the
 * six kinds with interval propagation at every node. `proven: true` means the
 * constraints are provably infeasible; `proven: false` means the node budget
 * ended first, which the caller must not report as a proof.
 */
export function solveCounts(c: CountConstraints, target: readonly number[], allowed?: (kind: number, count: number) => boolean): SolveResult {
  const root: Bounds = { lo: [...c.lo], hi: [...c.hi] }
  const rootIssue = propagate(root, c.groups, c.total)
  if (rootIssue) return { ok: false, reason: rootIssue, proven: true }
  let nodes = 0
  const dfs = (b: Bounds, i: number): number[] | null => {
    if (i === TERRAIN_KINDS.length) return [...b.lo]
    for (const v of nearestFirst(target[i], b.lo[i], b.hi[i])) {
      if (++nodes > NODE_BUDGET) return null
      if (allowed && !allowed(i, v)) continue
      const next: Bounds = { lo: [...b.lo], hi: [...b.hi] }
      next.lo[i] = v
      next.hi[i] = v
      if (propagate(next, c.groups, c.total)) continue
      const found = dfs(next, i + 1)
      if (found) return found
      if (nodes > NODE_BUDGET) return null
    }
    return null
  }
  const counts = dfs(root, 0)
  if (counts) return { ok: true, counts }
  return nodes > NODE_BUDGET
    ? { ok: false, reason: `the integer search budget of ${NODE_BUDGET} nodes ended before a composition was found`, proven: false }
    : { ok: false, reason: 'no integer composition satisfies every constraint', proven: true }
}

/** A multinomial draw of `total` tiles from the (jittered) weights: the composition an unconstrained generator would have produced. */
export function sampleTargetCounts(rng: Rng, terrain: TerrainParams, total: number): number[] {
  const weights = resolveWeights(rng, terrain)
  const counts = TERRAIN_KINDS.map(() => 0)
  for (let t = 0; t < total; t++) counts[pickWeighted(rng, weights)]++
  return counts
}

/** Proportional-to-weights target, for feasibility checks that must not draw random numbers. */
export function expectedCounts(terrain: TerrainParams, total: number): number[] {
  const weights = TERRAIN_KINDS.map((k) => terrain.weights[k] ?? 0)
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map((w) => (w / sum) * total)
}

/**
 * Terrain for every tile with exactly `counts[k]` tiles of kind k. When
 * `reserved` is given, those tiles are filled first with buildable kinds. Then
 * the rest are visited row-major: a tile copies its west or north neighbour
 * with probability `clustering` (if that kind has tiles left) and otherwise
 * draws from the remaining counts. Returns tiles row-major.
 */
export function assignCounted(
  rng: Rng,
  coords: readonly Coord[],
  counts: readonly number[],
  clustering: number,
  reserved?: { rect: { x: number; y: number; w: number; h: number }; kinds: readonly TerrainKind[] },
): ParcelTile[] {
  const left = [...counts]
  const ordered = [...coords].sort(compareCoords)
  const placed = new Map<string, TerrainKind>()
  const take = (kind: TerrainKind) => {
    left[TERRAIN_KINDS.indexOf(kind)]--
    return kind
  }
  if (reserved) {
    const { rect, kinds } = reserved
    for (const { x, y } of ordered) {
      if (x < rect.x || x >= rect.x + rect.w || y < rect.y || y >= rect.y + rect.h) continue
      if (kinds.length === 1) {
        placed.set(coordKey(x, y), take(kinds[0]!))
        continue
      }
      const only = TERRAIN_KINDS.map((k, i) => (kinds.includes(k) ? left[i] : 0))
      const kind = drawTerrain(rng, only)
      only[TERRAIN_KINDS.indexOf(kind)]--
      placed.set(coordKey(x, y), take(kind))
    }
  }
  return ordered.map(({ x, y }) => {
    let terrain = placed.get(coordKey(x, y))
    if (!terrain) {
      const options: TerrainKind[] = []
      if (rng.nextFloat() < clustering) {
        for (const near of [placed.get(coordKey(x - 1, y)), placed.get(coordKey(x, y - 1))]) {
          if (near && left[TERRAIN_KINDS.indexOf(near)] > 0) options.push(near)
        }
      }
      terrain = take(options.length > 0 ? options[options.length === 1 ? 0 : randomInt(rng, options.length)] : drawTerrain(rng, left))
      placed.set(coordKey(x, y), terrain)
    }
    return { x, y, terrain }
  })
}

/** Reasons the tiles break the integer constraints. Empty when they all hold. Used as a self-check. */
export function compositionViolations(tiles: readonly { terrain: TerrainKind }[], c: CountConstraints): string[] {
  const counts = TERRAIN_KINDS.map(() => 0)
  for (const t of tiles) counts[TERRAIN_KINDS.indexOf(t.terrain)]++
  const out: string[] = []
  if (tiles.length !== c.total) out.push(`${tiles.length} tiles, expected ${c.total}`)
  TERRAIN_KINDS.forEach((kind, i) => {
    if (counts[i] < c.lo[i] || counts[i] > c.hi[i]) out.push(`${kind} has ${counts[i]} tiles, allowed ${c.lo[i]}..${c.hi[i]}`)
  })
  for (const g of c.groups) {
    const sum = g.idx.reduce((a, i) => a + counts[i], 0)
    if (sum < g.lo || sum > g.hi) out.push(`${g.label} has ${sum} tiles, allowed ${g.lo}..${g.hi}`)
  }
  return out
}

/** Message for the first problem in the composition constraints, or `null`. */
export function compositionIssue(composition: CompositionConstraints | undefined, label: string): string | null {
  if (composition === undefined) return null
  if (!composition || typeof composition !== 'object' || Array.isArray(composition)) return `${label} must be an object.`
  const fraction = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
  for (const side of ['min', 'max'] as const) {
    const table = composition[side]
    if (table === undefined) continue
    if (!table || typeof table !== 'object' || Array.isArray(table)) return `${label}.${side} must be an object of terrain fractions.`
    for (const [kind, value] of Object.entries(table)) {
      if (!TERRAIN_KINDS.includes(kind as TerrainKind)) return `${label}.${side} has unknown terrain "${kind}".`
      if (value !== undefined && !fraction(value)) return `${label}.${side}.${kind} must be a number from 0 to 1.`
    }
  }
  for (const kind of TERRAIN_KINDS) {
    const min = composition.min?.[kind]
    const max = composition.max?.[kind]
    if (min !== undefined && max !== undefined && min > max) return `${label}: ${kind} min ${min} exceeds max ${max}.`
  }
  if (composition.groups !== undefined) {
    if (!Array.isArray(composition.groups)) return `${label}.groups must be an array.`
    for (const [n, g] of composition.groups.entries()) {
      const at = `${label}.groups[${n}]`
      if (!g || typeof g !== 'object') return `${at} must be an object.`
      if (!Array.isArray(g.kinds) || g.kinds.length === 0 || g.kinds.some((k: TerrainKind) => !TERRAIN_KINDS.includes(k)) || new Set(g.kinds).size !== g.kinds.length) {
        return `${at}.kinds must list at least one distinct known terrain kind.`
      }
      if (g.min !== undefined && !fraction(g.min)) return `${at}.min must be a number from 0 to 1.`
      if (g.max !== undefined && !fraction(g.max)) return `${at}.max must be a number from 0 to 1.`
      if (g.min !== undefined && g.max !== undefined && g.min > g.max) return `${at}: min ${g.min} exceeds max ${g.max}.`
    }
  }
  return null
}
