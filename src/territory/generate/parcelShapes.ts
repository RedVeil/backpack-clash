import type { Rng } from '../../sim/rng'
import type { Coord } from '../types'
import { carveBox } from './carve'
import { parcelCountOk, parcelRectFor } from './parcelConstraints'
import { randomInt } from './random'
import type { ParcelParams, ParcelShapeKind } from './types'

/** Random tile counts tried before `chooseCount` scans the whole range. */
const RANDOM_COUNT_TRIES = 16
/** Boxes the stepped carve tries before the call gives up. */
const STEPPED_ATTEMPTS = 32

export type LSolution = { w: number; h: number; a: number; b: number }

/** Width and height pairs of rectangles with exactly `n` tiles that fit the limits and the kind's aspect rule. */
export function rectanglePairsFor(kind: 'rectangle' | 'elongated', n: number, params: ParcelParams): Array<[number, number]> {
  const out: Array<[number, number]> = []
  const { maxWidth, maxHeight, shape } = params
  for (let w = 1; w <= Math.min(maxWidth, n); w++) {
    if (n % w !== 0) continue
    const h = n / w
    if (h > maxHeight) continue
    const long = Math.max(w, h)
    const short = Math.min(w, h)
    const ok = kind === 'rectangle' ? long <= shape.compactMaxAspect * short : long >= shape.elongatedMinAspect * short
    const rect = parcelRectFor(params, n)
    const holds = !rect || (w >= rect.width && h >= rect.height) || (w >= rect.height && h >= rect.width)
    if (ok && holds) out.push([w, h])
  }
  return out
}

/**
 * L shapes with exactly `n` tiles: a `w` x `h` box minus an `a` x `b` notch in
 * one corner, with both arms at least one tile thick. `limit` stops the search early.
 */
export function lSolutionsFor(n: number, params: ParcelParams, limit = Infinity): LSolution[] {
  const out: LSolution[] = []
  for (let w = 2; w <= params.maxWidth; w++) {
    for (let h = Math.max(2, Math.ceil((n + 1) / w)); h <= Math.min(params.maxHeight, n - w + 1); h++) {
      const notch = w * h - n
      for (let a = 1; a < w; a++) {
        if (notch % a !== 0 || notch / a > h - 1) continue
        out.push({ w, h, a, b: notch / a })
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

/** Boxes a stepped parcel of `n` tiles can be carved from: at least one tile removed, fill at least `steppedMinFill`. */
export function steppedBoxesFor(n: number, params: ParcelParams): Array<[number, number]> {
  const out: Array<[number, number]> = []
  if (n < 3) return out
  const fill = params.shape.steppedMinFill
  for (let w = 2; w <= params.maxWidth; w++) {
    for (let h = Math.max(2, Math.ceil((n + 1) / w)); h <= params.maxHeight; h++) {
      if (n < fill * w * h) break
      out.push([w, h])
    }
  }
  return out
}

/**
 * A tile count in [min, max] that satisfies `feasible`, or `null`. Tries a few
 * uniform draws, then scans the range from a random start, so the result is
 * uniform over feasible counts whenever most counts are feasible and the call
 * is bounded by the size of the range otherwise.
 */
export function chooseCount(rng: Rng, min: number, max: number, feasible: (n: number) => boolean): number | null {
  const span = max - min + 1
  for (let i = 0; i < RANDOM_COUNT_TRIES; i++) {
    const n = min + randomInt(rng, span)
    if (feasible(n)) return n
  }
  const start = randomInt(rng, span)
  for (let i = 0; i < span; i++) {
    const n = min + ((start + i) % span)
    if (feasible(n)) return n
  }
  return null
}

function box(w: number, h: number): Coord[] {
  const out: Coord[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push({ x, y })
  return out
}

/**
 * Shape of one parcel of the given kind, row-major, or `null` when the kind
 * has no shape for any tile count in range (or, for `stepped`, when the carve
 * is blocked `STEPPED_ATTEMPTS` times in a row).
 */
export function sampleShape(rng: Rng, kind: ParcelShapeKind, params: ParcelParams): Coord[] | null {
  const { minTiles, maxTiles } = params
  switch (kind) {
    case 'rectangle':
    case 'elongated': {
      const n = chooseCount(rng, minTiles, maxTiles, (c) => parcelCountOk(params, c) && rectanglePairsFor(kind, c, params).length > 0)
      if (n === null) return null
      const pairs = rectanglePairsFor(kind, n, params)
      const [w, h] = pairs[randomInt(rng, pairs.length)]
      return box(w, h)
    }
    case 'lShaped': {
      const n = chooseCount(rng, minTiles, maxTiles, (c) => parcelCountOk(params, c) && lSolutionsFor(c, params, 1).length > 0)
      if (n === null) return null
      const options = lSolutionsFor(n, params)
      const { w, h, a, b } = options[randomInt(rng, options.length)]
      const corner = randomInt(rng, 4)
      const xs = corner & 1 ? [w - a, w] : [0, a]
      const ys = corner & 2 ? [h - b, h] : [0, b]
      return box(w, h).filter((t) => !(t.x >= xs[0] && t.x < xs[1] && t.y >= ys[0] && t.y < ys[1]))
    }
    case 'stepped': {
      const n = chooseCount(rng, minTiles, maxTiles, (c) => parcelCountOk(params, c) && steppedBoxesFor(c, params).length > 0)
      if (n === null) return null
      const boxes = steppedBoxesFor(n, params)
      for (let attempt = 0; attempt < STEPPED_ATTEMPTS && boxes.length > 0; attempt++) {
        const pick = randomInt(rng, boxes.length)
        const [w, h] = boxes[pick]
        const carved = carveBox(rng, w, h, w * h - n, 1)
        if (carved) return carved
        boxes.splice(pick, 1)
      }
      return null
    }
  }
}
