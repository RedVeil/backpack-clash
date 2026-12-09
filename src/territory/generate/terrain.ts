import type { Rng } from '../../sim/rng'
import { compareCoords, coordKey } from '../geometry'
import type { Coord, ParcelTile, TerrainKind } from '../types'
import { TERRAIN_KINDS } from '../types'
import { pickWeighted, randomInt } from './random'
import { MAX_WEIGHT } from './types'
import type { TerrainParams } from './types'

/** Message for the first problem in the terrain parameters, or `null`. */
export function terrainParamsIssue(terrain: TerrainParams | undefined, label: string): string | null {
  if (!terrain || typeof terrain !== 'object') return `${label} is required.`
  const weights = terrain.weights as Record<string, unknown> | undefined
  if (!weights || typeof weights !== 'object') return `${label}.weights is required.`
  let positive = false
  for (const [kind, value] of Object.entries(weights)) {
    if (!TERRAIN_KINDS.includes(kind as TerrainKind)) return `${label}.weights has unknown terrain "${kind}".`
    if (value === undefined) continue
    if (typeof value !== 'number' || !(value >= 0 && value <= MAX_WEIGHT)) {
      return `${label}.weights.${kind} must be a number from 0 to ${MAX_WEIGHT}.`
    }
    if (value > 0) positive = true
  }
  if (!positive) return `${label}.weights needs at least one positive weight.`
  if (typeof terrain.clustering !== 'number' || !(terrain.clustering >= 0 && terrain.clustering <= 1)) {
    return `${label}.clustering must be a number from 0 to 1.`
  }
  const jitter = terrain.weightJitter
  if (jitter !== undefined && (typeof jitter !== 'number' || !(jitter >= 0 && jitter <= 1))) {
    return `${label}.weightJitter must be a number from 0 to 1.`
  }
  return null
}

/**
 * Weights aligned with `TERRAIN_KINDS`, after any per-call jitter. Draws once
 * per terrain kind when jitter is on and not at all otherwise.
 */
export function resolveWeights(rng: Rng, terrain: TerrainParams): number[] {
  const base = baseWeights(terrain)
  const jitter = terrain.weightJitter ?? 0
  if (jitter === 0) return base
  const scaled = base.map((w) => w * (1 + jitter * (2 * rng.nextFloat() - 1)))
  return scaled.some((w) => w > 0) ? scaled : base
}

/** The configured weights aligned with `TERRAIN_KINDS`, before any jitter. */
export function baseWeights(terrain: TerrainParams): number[] {
  return TERRAIN_KINDS.map((kind) => terrain.weights[kind] ?? 0)
}

export function drawTerrain(rng: Rng, weights: readonly number[]): TerrainKind {
  return TERRAIN_KINDS[pickWeighted(rng, weights)]
}

/** Weights with every kind outside `kinds` set to 0. */
export function restrictWeights(weights: readonly number[], kinds: readonly TerrainKind[]): number[] {
  return weights.map((w, i) => (kinds.includes(TERRAIN_KINDS[i]) ? w : 0))
}

/**
 * Weights for terrain that must be buildable: the jittered weights restricted
 * to `kinds`, or, when jitter has left none of them positive, the configured
 * weights restricted the same way. Parameter validation guarantees that
 * fallback has a positive weight, so a draw from the result always succeeds.
 */
export function buildableWeights(effective: readonly number[], configured: readonly number[], kinds: readonly TerrainKind[]): number[] {
  const restricted = restrictWeights(effective, kinds)
  return restricted.some((w) => w > 0) ? restricted : restrictWeights(configured, kinds)
}

/**
 * Terrain for every tile, visited row-major. A tile copies its west or north
 * neighbour (when one exists) with probability `clustering` and otherwise
 * draws from the weights. The result is row-major.
 */
export function assignTerrain(rng: Rng, coords: readonly Coord[], weights: readonly number[], clustering: number): ParcelTile[] {
  const ordered = [...coords].sort(compareCoords)
  const placed = new Map<string, TerrainKind>()
  const out: ParcelTile[] = []
  for (const { x, y } of ordered) {
    const copy = rng.nextFloat() < clustering
    const neighbours: TerrainKind[] = []
    const west = placed.get(coordKey(x - 1, y))
    const north = placed.get(coordKey(x, y - 1))
    if (west) neighbours.push(west)
    if (north) neighbours.push(north)
    const terrain =
      copy && neighbours.length > 0
        ? neighbours[neighbours.length === 1 ? 0 : randomInt(rng, neighbours.length)]
        : drawTerrain(rng, weights)
    placed.set(coordKey(x, y), terrain)
    out.push({ x, y, terrain })
  }
  return out
}
