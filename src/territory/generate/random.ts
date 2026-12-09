import { createRng, formatSeed } from '../../sim/rng'
import type { Rng } from '../../sim/rng'

/** Uniform integer in [0, n). `n` must be a positive integer. */
export function randomInt(rng: Rng, n: number): number {
  return Math.floor(rng.nextFloat() * n)
}

/**
 * A child stream that consumes exactly one draw from `rng`. Deriving does not
 * advance the parent, so a caller that generates many items from one stream
 * would otherwise get the same item every time. One draw per item also keeps a
 * later item stable when an earlier item's parameters change.
 */
export function takeStream(rng: Rng): Rng {
  return createRng(formatSeed(rng.nextUint32()))
}

/** Index chosen with probability proportional to its weight. At least one weight must be positive. */
export function pickWeighted(rng: Rng, weights: readonly number[]): number {
  let total = 0
  for (const w of weights) total += w
  const target = rng.nextFloat() * total
  let acc = 0
  let last = -1
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] <= 0) continue
    last = i
    acc += weights[i]
    if (target < acc) return i
  }
  if (last < 0) throw new Error('pickWeighted needs at least one positive weight.')
  return last
}

/** In-place Fisher-Yates shuffle. */
export function shuffle<T>(rng: Rng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1)
    const tmp = items[i]
    items[i] = items[j]
    items[j] = tmp
  }
  return items
}
