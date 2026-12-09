import { BATTLEFIELD_LIMITS, type NeutralTerrain } from '..'

export const NEUTRAL_KINDS = Object.freeze(['grass', 'forest', 'rock', 'water'] as const)
export type NeutralRegion = 'central-neutral' | 'extra-neutral'
export type TerrainRule = Readonly<{ weight: number; minFraction: number; maxFraction: number }>
export type NeutralTerrainParams = Readonly<{
  regions: readonly NeutralRegion[]
  terrain: Readonly<Record<NeutralTerrain, TerrainRule>>
  cluster: Readonly<{ probability: number; minSize: number; maxSize: number }>
  minTraversableFraction: number
  minRoutes: number
  maxAttempts: number
}>

export const PROVISIONAL_NEUTRAL_TERRAIN_PARAMS: NeutralTerrainParams = Object.freeze({
  regions: Object.freeze(['central-neutral'] as const),
  terrain: Object.freeze({
    grass: Object.freeze({ weight: 55, minFraction: 0, maxFraction: 1 }),
    forest: Object.freeze({ weight: 25, minFraction: 0, maxFraction: 0.55 }),
    rock: Object.freeze({ weight: 12, minFraction: 0, maxFraction: 0.30 }),
    water: Object.freeze({ weight: 8, minFraction: 0, maxFraction: 0.25 }),
  }),
  cluster: Object.freeze({ probability: 0.75, minSize: 2, maxSize: 7 }),
  minTraversableFraction: 0.65,
  minRoutes: 2,
  maxAttempts: 8,
})

export type InputFailure = Readonly<{ ok: false; code: 'invalid-parameters' | 'invalid-route-input'; message: string }>
type Validation = { ok: true } | InputFailure

function invalid(field: string): InputFailure {
  return { ok: false, code: 'invalid-parameters', message: `Invalid neutral terrain parameter: ${field}.` }
}

function fraction(n: number): boolean {
  return Number.isFinite(n) && n >= 0 && n <= 1
}

function integer(n: number, max: number): boolean {
  return Number.isSafeInteger(n) && n > 0 && n <= max
}

export function validateNeutralTerrainParams(params: NeutralTerrainParams): Validation {
  if (!Array.isArray(params?.regions) || new Set(params.regions).size !== params.regions.length ||
      params.regions.some(region => region !== 'central-neutral' && region !== 'extra-neutral')) {
    return invalid('regions')
  }
  if (!integer(params.minRoutes, BATTLEFIELD_LIMITS.maxHeight)) return invalid('minRoutes')
  if (!integer(params.maxAttempts, 8)) return invalid('maxAttempts')
  if (!fraction(params.minTraversableFraction)) return invalid('minTraversableFraction')
  const cluster = params.cluster
  if (!cluster || !fraction(cluster.probability) || !integer(cluster.minSize, 256) ||
      !integer(cluster.maxSize, 256) || cluster.minSize > cluster.maxSize) return invalid('cluster')

  for (const kind of NEUTRAL_KINDS) {
    const rule = params.terrain?.[kind]
    if (!rule || !Number.isFinite(rule.weight) || rule.weight < 0 || rule.weight > 1e9 ||
        !fraction(rule.minFraction) || !fraction(rule.maxFraction) || rule.minFraction > rule.maxFraction ||
        (rule.weight === 0 && rule.minFraction > 0)) return invalid(`terrain.${kind}`)
  }
  const rules = NEUTRAL_KINDS.map(kind => params.terrain[kind])
  const maxima = rules.map(rule => rule.weight > 0 ? rule.maxFraction : 0)
  const min = rules.reduce((sum, rule) => sum + rule.minFraction, 0)
  const max = maxima.reduce((sum, value) => sum + value, 0)
  const traversable = Math.max(params.minTraversableFraction, rules[0].minFraction + rules[1].minFraction)
  const tolerance = 1e-12
  if (min > 1 + tolerance || max < 1 - tolerance ||
      traversable > maxima[0] + maxima[1] + tolerance ||
      traversable + rules[2].minFraction + rules[3].minFraction > 1 + tolerance) {
    return invalid('terrain composition')
  }
  return { ok: true }
}
