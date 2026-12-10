import type { Rng } from '../../sim/rng'
import { randomInt } from './random'

/** Grow around a randomly sampled orthogonal frontier, bypassing already claimed entries. */
export function growCluster(
  rng: Rng, target: number, frontier: number[], available: (i: number) => boolean, claim: (i: number) => void,
): void {
  for (let placed = 1; placed < target && frontier.length;) {
    const pick = randomInt(rng, frontier.length)
    const id = frontier[pick]
    frontier[pick] = frontier[frontier.length - 1]
    frontier.pop()
    if (!available(id)) continue
    claim(id)
    placed++
  }
}
