import type { Rng } from '../../sim/rng'
import { minCount, maxCount } from '../../territory/generate/composition'
import { NEUTRAL_KINDS, type NeutralTerrainParams } from './params'

type Bound = { min: number; max: number; weight: number }
type Group = readonly [Bound, Bound]

export type Quotas = { singles: number[]; pairs: number[] }
export type OrbitCounts = { singles: number; pairs: number }

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

function ratio(a: number, b: number): number {
  return a + b > 0 ? a / (a + b) : 0
}

function weightedCount(total: number, share: number, rng: Rng): number {
  return Math.floor(total * share + rng.nextFloat())
}

function firstPairRange([a, b]: Group, pairs: number) {
  return { low: Math.max(0, pairs - Math.floor(b.max / 2)), high: Math.min(pairs, Math.floor(a.max / 2)) }
}

/** Singles needed after placing all pairs. The hinge nearest a.min / 2 minimizes the sum of deficits. */
function singleRange(group: Group, pairs: number) {
  const [a, b] = group
  const { low, high } = firstPairRange(group, pairs)
  const first = clamp(Math.floor(a.min / 2), low, high)
  const next = clamp(Math.ceil(a.min / 2), low, high)
  const need = (p: number) => Math.max(0, a.min - 2 * p) + Math.max(0, b.min - 2 * (pairs - p))
  return { low: Math.min(need(first), need(next)), high: a.max + b.max - 2 * pairs }
}

function split(group: Group, pairs: number, singles: number, rng: Rng) {
  const [a, b] = group
  const share = ratio(a.weight, b.weight)
  const { low, high } = firstPairRange(group, pairs)
  const firstPairs = clamp(weightedCount(pairs, share, rng),
    Math.max(low, Math.ceil((a.min - singles) / 2)),
    Math.min(high, pairs - Math.ceil((b.min - singles) / 2)))
  const secondPairs = pairs - firstPairs
  const firstSingles = clamp(weightedCount(singles + 2 * pairs, share, rng) - 2 * firstPairs,
    Math.max(0, a.min - 2 * firstPairs, singles - (b.max - 2 * secondPairs)),
    Math.min(singles, a.max - 2 * firstPairs, singles - Math.max(0, b.min - 2 * secondPairs)))
  return { pairs: [firstPairs, secondPairs], singles: [firstSingles, singles - firstSingles] }
}

/** Intersect integer bounds, symmetry parity and the number of reserved passable orbits. */
export function planQuotas(params: NeutralTerrainParams, counts: OrbitCounts, reserved: OrbitCounts, rng: Rng): Quotas | undefined {
  const { pairs, singles } = counts
  const size = 2 * pairs + singles
  function bound(kind: (typeof NEUTRAL_KINDS)[number]): Bound {
    const { weight, minFraction, maxFraction } = params.terrain[kind]
    return {
      weight,
      min: minCount(minFraction, size),
      max: weight === 0 ? 0 : maxCount(maxFraction, size),
    }
  }
  const pass = [bound('grass'), bound('forest')] as const
  const block = [bound('rock'), bound('water')] as const
  if ([...pass, ...block].some(rule => rule.min > rule.max)) return undefined
  const minPass = minCount(params.minTraversableFraction, size)
  const share = ratio(pass[0].weight + pass[1].weight, block[0].weight + block[1].weight)
  const target = weightedCount(size, share, rng)
  const targetPairs = weightedCount(pairs, share, rng)
  const targetSingles = weightedCount(singles, share, rng)
  const capacity = ([a, b]: Group) => Math.floor(a.max / 2) + Math.floor(b.max / 2)
  let best: { pairs: number; singles: number; score: number } | undefined
  for (let p = Math.max(reserved.pairs, pairs - capacity(block)); p <= Math.min(pairs, capacity(pass)); p++) {
    const passRange = singleRange(pass, p)
    const blockRange = singleRange(block, pairs - p)
    const low = Math.max(reserved.singles, minPass - 2 * p, passRange.low, singles - blockRange.high)
    const high = Math.min(passRange.high, singles - blockRange.low)
    if (low > high) continue
    const s = clamp(target - 2 * p, low, high)
    const score = (size + 1) * Math.abs(2 * p + s - target) + Math.abs(p - targetPairs) + Math.abs(s - targetSingles)
    if (!best || score < best.score) best = { pairs: p, singles: s, score }
  }
  if (!best) return undefined
  const a = split(pass, best.pairs, best.singles, rng)
  const b = split(block, pairs - best.pairs, singles - best.singles, rng)
  return { pairs: [...a.pairs, ...b.pairs], singles: [...a.singles, ...b.singles] }
}
