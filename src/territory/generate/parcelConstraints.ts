import { buildCountConstraints, expectedCounts, solveCounts } from './composition'
import type { BuildableNeed } from './composition'
import type { ParcelParams, ParcelRectRequirement } from './types'

/** True when the optional composition or construction-space constraints are enabled. Otherwise generation is exactly as before. */
export function parcelIsConstrained(params: ParcelParams): boolean {
  return params.terrain.composition !== undefined || params.buildable !== undefined
}

/** The rectangle a parcel of `n` tiles must contain: the entry with the largest `minParcelTiles` not above `n`. */
export function parcelRectFor(params: ParcelParams, n: number): ParcelRectRequirement | null {
  let best: ParcelRectRequirement | null = null
  for (const r of params.buildable?.rects ?? []) {
    if (r.minParcelTiles <= n && (best === null || r.minParcelTiles > best.minParcelTiles)) best = r
  }
  return best
}

export function parcelBuildableNeed(params: ParcelParams, n: number): BuildableNeed | undefined {
  const b = params.buildable
  if (!b) return undefined
  const rect = parcelRectFor(params, n)
  return { terrains: b.terrains, minTiles: Math.max(b.minTiles ?? 0, rect ? rect.width * rect.height : 0), minFraction: b.minFraction }
}

/** Why no parcel of exactly `n` tiles can satisfy the terrain and construction constraints, or `null`. */
export function parcelCountIssue(params: ParcelParams, n: number): string | null {
  if (!parcelIsConstrained(params)) return null
  const rect = parcelRectFor(params, n)
  if (rect) {
    if (rect.width * rect.height > n) return `${n} tiles cannot hold a ${rect.width}x${rect.height} buildable rectangle`
    const fits =
      (rect.width <= params.maxWidth && rect.height <= params.maxHeight) || (rect.height <= params.maxWidth && rect.width <= params.maxHeight)
    if (!fits) return `a ${rect.width}x${rect.height} buildable rectangle does not fit within ${params.maxWidth}x${params.maxHeight}`
  }
  const solved = solveCounts(buildCountConstraints(n, params.terrain, parcelBuildableNeed(params, n)), expectedCounts(params.terrain, n))
  return !solved.ok && solved.proven ? `${n} tiles: ${solved.reason}` : null
}

export const parcelCountOk = (params: ParcelParams, n: number): boolean => parcelCountIssue(params, n) === null
