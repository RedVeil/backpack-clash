import { validatePricing, validateMarketConfig } from '../market/pricing'
import { MAX_GENERATION_ATTEMPTS, MAX_OFFER_COUNT } from '../market/types'
import type { MarketConfig, PricingParams } from '../market/types'
import { isPlainObject } from '../snapshot/canonical'
import { validateParcelParams, validateStartingParams } from '../territory/generate/params'
import type { ParcelParams, StartingTerritoryParams } from '../territory/generate/types'
import { validateLimits } from '../territory/validate'
import { TERRAIN_KINDS } from '../territory/types'
import type { TerrainKind, TerritoryLimits } from '../territory/types'
import { validateApprovedTerrainRules } from '../terrain/approved'
import type { TerrainTable } from '../terrain/types'
import type { ConfigIssue } from './errors'
import { buildableTerrains, MARKET_PARCEL_PLACEHOLDER_ID, STARTING_PARCEL_ID } from './territoryRules'
import { HEADQUARTERS_KIND } from './version'

const SECTION_KEYS = ['constructionRules', 'limits', 'market', 'mode', 'parcel', 'pricing', 'starting', 'terrain'] as const
const MARKET_KEYS = ['maxGenerationAttempts', 'offerCount', 'refresh', 'reroll'] as const
const REFRESH_POLICIES = ['each-build-phase', 'manual'] as const
const STARTING_KEYS = ['acceptance', 'buildable', 'maxAttempts', 'shape', 'terrain', 'tileCount'] as const
const BUILDABLE_KEYS = ['minRectHeight', 'minRectWidth', 'minTiles'] as const
const PARCEL_KEYS = ['maxHeight', 'maxTiles', 'maxWidth', 'minTiles', 'shape', 'terrain'] as const
const PRICING_KEYS = ['baseTilePrice', 'expansionRate', 'terrainModifiers'] as const

type Footprint = { w: number | null; h: number | null }

/**
 * Validate the schema 2 `territory` section once, when the document is loaded.
 * Generator, pricing, market and terrain-table rules are checked by the modules
 * that own them, so an impossible configuration fails here and not in round 3.
 * `buildings` supplies the headquarters footprint for the placement guarantee.
 */
export function validateTerritorySection(
  value: unknown,
  buildings: ReadonlyMap<string, Footprint> | null,
  issues: ConfigIssue[],
): void {
  if (!isPlainObject(value)) {
    issues.push({ code: 'type', path: 'territory', message: 'territory must be an object.' })
    return
  }
  if (!has(value, 'mode')) {
    issues.push({ code: 'required', path: 'territory.mode', message: 'territory.mode is required.' })
    return
  }
  if (value.mode === 'legacy') {
    unknownKeys(value, ['mode'], 'territory', issues)
    return
  }
  if (value.mode !== 'procedural') {
    issues.push({ code: 'type', path: 'territory.mode', message: 'territory.mode must be "legacy" or "procedural".' })
    return
  }
  unknownKeys(value, SECTION_KEYS, 'territory', issues)

  const limits = readLimits(value, issues)
  const table = readTerrain(value, issues)
  readPricing(value, issues)
  readMarket(value, issues)
  const keep = buildings?.get(HEADQUARTERS_KIND) ?? null
  readStarting(value, limits, table, keep, issues)
  readParcel(value, issues)
  readConstructionRules(value, buildings, issues)
}

function readLimits(section: Record<string, unknown>, issues: ConfigIssue[]): TerritoryLimits | null {
  const path = 'territory.limits'
  const raw = required(section, 'limits', path, issues)
  if (raw === undefined) return null
  if (!isPlainObject(raw)) {
    issues.push({ code: 'type', path, message: `${path} must be an object.` })
    return null
  }
  unknownKeys(raw, ['maxHeight', 'maxWidth'], path, issues)
  const check = validateLimits(raw as unknown as TerritoryLimits)
  if (!check.ok) {
    issues.push({ code: 'range', path, message: `${path}: ${check.message}` })
    return null
  }
  return { maxWidth: raw.maxWidth as number, maxHeight: raw.maxHeight as number }
}

function readTerrain(section: Record<string, unknown>, issues: ConfigIssue[]): TerrainTable | null {
  const path = 'territory.terrain'
  const raw = required(section, 'terrain', path, issues)
  if (raw === undefined) return null
  const check = validateApprovedTerrainRules(raw)
  if (!check.ok) {
    issues.push({ code: check.code === 'approved-rule-violation' ? 'contradiction' : 'range', path, message: `${path}: ${check.message}` })
    return null
  }
  return raw as TerrainTable
}

function readPricing(section: Record<string, unknown>, issues: ConfigIssue[]): void {
  const path = 'territory.pricing'
  const raw = required(section, 'pricing', path, issues)
  if (raw === undefined) return
  if (!isPlainObject(raw)) {
    issues.push({ code: 'type', path, message: `${path} must be an object.` })
    return
  }
  unknownKeys(raw, PRICING_KEYS, path, issues)
  if (isPlainObject(raw.terrainModifiers)) {
    for (const key of Object.keys(raw.terrainModifiers)) {
      if (!(TERRAIN_KINDS as readonly string[]).includes(key)) {
        issues.push({ code: 'unknown-field', path: `${path}.terrainModifiers.${key}`, message: `${key} is not a terrain kind.` })
      }
    }
  }
  const check = validatePricing(raw as unknown as PricingParams)
  if (!check.ok) issues.push({ code: 'range', path, message: `${path}: ${check.message}` })
}

function readMarket(section: Record<string, unknown>, issues: ConfigIssue[]): void {
  const path = 'territory.market'
  const raw = required(section, 'market', path, issues)
  if (raw === undefined) return
  if (!isPlainObject(raw)) {
    issues.push({ code: 'type', path, message: `${path} must be an object.` })
    return
  }
  unknownKeys(raw, MARKET_KEYS, path, issues)
  if (!has(raw, 'refresh')) {
    issues.push({ code: 'required', path: `${path}.refresh`, message: `${path}.refresh is required.` })
  } else if (!REFRESH_POLICIES.includes(raw.refresh as (typeof REFRESH_POLICIES)[number])) {
    issues.push({ code: 'type', path: `${path}.refresh`, message: `${path}.refresh must be one of ${REFRESH_POLICIES.join(', ')}.` })
  }
  if (has(raw, 'reroll') && !isPlainObject(raw.reroll)) {
    issues.push({ code: 'type', path: `${path}.reroll`, message: `${path}.reroll must be an object with a cost.` })
    return
  }
  if (isPlainObject(raw.reroll)) unknownKeys(raw.reroll, ['cost'], `${path}.reroll`, issues)
  const config: MarketConfig = {
    offerCount: raw.offerCount as number,
    maxGenerationAttempts: raw.maxGenerationAttempts as number,
    ...(has(raw, 'reroll') ? { reroll: raw.reroll as { cost: number } } : {}),
  }
  const check = validateMarketConfig(config)
  if (!check.ok) {
    issues.push({
      code: 'range',
      path,
      message: `${path}: ${check.message} (offerCount 0..${MAX_OFFER_COUNT}, maxGenerationAttempts 1..${MAX_GENERATION_ATTEMPTS})`,
    })
  }
}

function readStarting(
  section: Record<string, unknown>,
  limits: TerritoryLimits | null,
  table: TerrainTable | null,
  keep: Footprint | null,
  issues: ConfigIssue[],
): StartingTerritoryParams | null {
  const path = 'territory.starting'
  const raw = required(section, 'starting', path, issues)
  if (raw === undefined) return null
  if (!isPlainObject(raw)) {
    issues.push({ code: 'type', path, message: `${path} must be an object.` })
    return null
  }
  unknownKeys(raw, STARTING_KEYS, path, issues)
  if (isPlainObject(raw.buildable)) {
    unknownKeys(raw.buildable, BUILDABLE_KEYS, `${path}.buildable`, issues)
    if (has(raw.buildable, 'terrains')) {
      issues.push({
        code: 'unknown-field',
        path: `${path}.buildable.terrains`,
        message: 'buildable terrain is derived from territory.terrain and is not stated in the document.',
      })
    }
  }
  if (!limits || !table) return null
  const params = {
    ...(raw as object),
    limits,
    parcelId: STARTING_PARCEL_ID,
    buildable: { ...(isPlainObject(raw.buildable) ? raw.buildable : {}), terrains: buildableTerrains(table) },
  } as unknown as StartingTerritoryParams
  const check = validateStartingParams(params)
  if (!check.ok) {
    issues.push({ code: check.code === 'unsatisfiable' ? 'contradiction' : 'range', path, message: `${path}: ${check.message}` })
    return null
  }
  checkHeadquartersFits(params, keep, issues)
  return params
}

/**
 * The generator reserves a buildable block of minRectWidth x minRectHeight in
 * either orientation. Run creation places the headquarters upright or turned
 * inside the buildable land. This check makes that placement a configuration
 * guarantee instead of a hope.
 */
function checkHeadquartersFits(params: StartingTerritoryParams, keep: Footprint | null, issues: ConfigIssue[]): void {
  if (!keep || keep.w === null || keep.h === null) return
  const { minRectWidth: rw, minRectHeight: rh } = params.buildable
  const upright = rw >= keep.w && rh >= keep.h
  const turned = rw >= keep.h && rh >= keep.w
  if (upright || turned) return
  issues.push({
    code: 'contradiction',
    path: 'territory.starting.buildable',
    message: `The reserved buildable block ${rw}×${rh} cannot hold the headquarters footprint ${keep.w}×${keep.h}, so a procedural run could start without a legal headquarters.`,
  })
}

function readParcel(section: Record<string, unknown>, issues: ConfigIssue[]): void {
  const path = 'territory.parcel'
  const raw = required(section, 'parcel', path, issues)
  if (raw === undefined) return
  if (!isPlainObject(raw)) {
    issues.push({ code: 'type', path, message: `${path} must be an object.` })
    return
  }
  unknownKeys(raw, PARCEL_KEYS, path, issues)
  if (has(raw, 'id')) {
    issues.push({ code: 'unknown-field', path: `${path}.id`, message: 'The market assigns parcel ids; the document has none.' })
  }
  const check = validateParcelParams({ ...raw, id: MARKET_PARCEL_PLACEHOLDER_ID } as unknown as ParcelParams)
  if (!check.ok) {
    issues.push({ code: check.code === 'unsatisfiable' ? 'contradiction' : 'range', path, message: `${path}: ${check.message}` })
  }
}

function readConstructionRules(
  section: Record<string, unknown>,
  buildings: ReadonlyMap<string, Footprint> | null,
  issues: ConfigIssue[],
): void {
  if (!has(section, 'constructionRules')) return
  const path = 'territory.constructionRules'
  const raw = section.constructionRules
  if (!isPlainObject(raw)) {
    issues.push({ code: 'type', path, message: `${path} must be an object keyed by building id.` })
    return
  }
  for (const id of Object.keys(raw)) {
    const rulePath = `${path}.${id}`
    if (buildings && !buildings.has(id)) {
      issues.push({ code: 'reference', path: rulePath, message: `${rulePath} names unknown building "${id}".` })
    }
    if (id === HEADQUARTERS_KIND) {
      issues.push({
        code: 'contradiction',
        path: rulePath,
        message: `${rulePath}: the headquarters uses the terrain table so its starting placement stays guaranteed.`,
      })
    }
    const rule = raw[id]
    if (!isPlainObject(rule)) {
      issues.push({ code: 'type', path: rulePath, message: `${rulePath} must be an object.` })
      continue
    }
    unknownKeys(rule, ['allowedTerrain'], rulePath, issues)
    const kinds = rule.allowedTerrain
    if (!Array.isArray(kinds) || kinds.length === 0 || kinds.some((kind) => !(TERRAIN_KINDS as readonly unknown[]).includes(kind))) {
      issues.push({ code: 'type', path: `${rulePath}.allowedTerrain`, message: `${rulePath}.allowedTerrain must list one or more terrain kinds.` })
    } else if (new Set(kinds as TerrainKind[]).size !== kinds.length) {
      issues.push({ code: 'duplicate', path: `${rulePath}.allowedTerrain`, message: `${rulePath}.allowedTerrain repeats a terrain kind.` })
    }
  }
}

function required(record: Record<string, unknown>, key: string, path: string, issues: ConfigIssue[]): unknown {
  if (!has(record, key)) {
    issues.push({ code: 'required', path, message: `${path} is required.` })
    return undefined
  }
  return record[key]
}

function unknownKeys(record: Record<string, unknown>, allowed: readonly string[], parent: string, issues: ConfigIssue[]): void {
  for (const key of Object.keys(record)) {
    if (allowed.includes(key)) continue
    const path = `${parent}.${key}`
    issues.push({ code: 'unknown-field', path, message: `${path} is not part of the territory section.` })
  }
}

function has(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}
