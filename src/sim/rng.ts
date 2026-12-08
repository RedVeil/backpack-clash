/**
 * Deterministic PRNG for a run or a battle.
 * The algorithm id is part of the seed string stored on a battle record.
 * A historical record with a null seed has no algorithm. It stays null.
 *
 * `mulberry32-1` is Tommy Ettinger's Mulberry32. The seed's integer is the
 * generator state before the first draw. `nextUint32` returns the 32-bit
 * output. `nextFloat` is that output divided by 2^32, in [0, 1).
 * Deriving a stream mixes the parent seed with a label. It does not draw
 * from the parent, and it does not read or write any module-level state.
 */

export const RNG_ALGORITHM = 'mulberry32-1' as const

const SEED_TEXT = /^mulberry32-1:(\d{1,10})$/

export type Rng = {
  readonly algorithm: typeof RNG_ALGORITHM
  /** Canonical seed this generator was created with. Drawing does not change it. */
  readonly seed: string
  nextUint32(): number
  /** Half-open unit interval, [0, 1). */
  nextFloat(): number
  /** Child stream. The parent sequence is unchanged. */
  derive(label: string): Rng
}

/** Stable seed used when a caller does not supply one. The browser supplies its own. */
export const DEFAULT_RUN_SEED = formatSeed(1)

export function formatSeed(state: number): string {
  if (!Number.isInteger(state) || state < 0 || state > 0xffffffff) {
    throw new Error(`RNG state must be a uint32. Received ${state}.`)
  }
  return `${RNG_ALGORITHM}:${state >>> 0}`
}

export function parseSeedState(seed: string): number {
  const match = SEED_TEXT.exec(seed)
  if (!match) throw new Error(`Seed must look like ${RNG_ALGORITHM}:<uint32>.`)
  const value = Number(match[1])
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error(`Seed state is outside uint32: ${seed}`)
  }
  return value >>> 0
}

export function createRng(seed: string): Rng {
  const canonical = formatSeed(parseSeedState(seed))
  let state = parseSeedState(canonical)
  return {
    algorithm: RNG_ALGORITHM,
    seed: canonical,
    nextUint32() {
      const stepped = stepMulberry32(state)
      state = stepped.state
      return stepped.value
    },
    nextFloat() {
      return this.nextUint32() / 4294967296
    },
    derive(label: string) {
      return createRng(deriveSeed(canonical, label))
    },
  }
}

/** Child seed. The same parent seed and label always produce the same child. */
export function deriveSeed(seed: string, label: string): string {
  if (label.length === 0) throw new Error('A derived stream needs a label.')
  const mixed = mix32(parseSeedState(seed), fnv1a(label))
  return formatSeed(mixed)
}

/** Battle seed for one round. Combat does not draw from it until a mechanic asks. */
export function battleSeed(runSeed: string, round: number): string {
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new Error('Battle round must be a positive integer.')
  }
  return deriveSeed(runSeed, `battle:${round}`)
}

function stepMulberry32(state: number): { state: number; value: number } {
  let t = (state + 0x6d2b79f5) | 0
  const next = t
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return { state: next, value: (t ^ (t >>> 14)) >>> 0 }
}

function mix32(state: number, salt: number): number {
  let z = (state + salt + 0x9e3779b9) >>> 0
  z = Math.imul(z ^ (z >>> 16), 0x7feb352d) >>> 0
  z = Math.imul(z ^ (z >>> 15), 0x846ca68b) >>> 0
  return (z ^ (z >>> 16)) >>> 0
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}
