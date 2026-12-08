import { formatSeed } from '../sim/rng'

/** Entropy for a new human run. Simulation code does not call this. */
export function freshRunSeed(): string {
  const words = new Uint32Array(1)
  crypto.getRandomValues(words)
  return formatSeed(words[0] ?? 0)
}
