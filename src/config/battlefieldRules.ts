import { BATTLEFIELD_LIMITS, PROVISIONAL_BATTLEFIELD_PARAMS } from '../battlefield'
import {
  PROVISIONAL_NEUTRAL_TERRAIN_PARAMS, validateNeutralTerrainParams, type NeutralTerrainParams,
} from '../battlefield/neutral'
import { isPlainObject } from '../snapshot/canonical'
import type { ConfigIssue } from './errors'

export const PROCEDURAL_COMBAT_RULES = 'procedural-combat:v1' as const

export const FULL_MAP_COMBAT_RULES = 'procedural-combat:full-map-v1' as const
export const FULL_MAP_COMBAT_RULES_V2 = 'procedural-combat:full-map-v2' as const

export type FullMapCombatRules =
  | typeof FULL_MAP_COMBAT_RULES
  | typeof FULL_MAP_COMBAT_RULES_V2

export function isFullMapCombatRules(
  value: string | undefined,
): value is FullMapCombatRules {
  return value === FULL_MAP_COMBAT_RULES || value === FULL_MAP_COMBAT_RULES_V2
}

/** E06.1 unit attack ranges on the historical compact full-map dev setup. */
export const UNIT_ATTACK_RANGES_COMBAT_RULES = 'procedural-combat:unit-attack-ranges-v1' as const

/** E02.9 revised-grid full map with E06.1 unit attack ranges. Kept for comparison and historical replay. */
export const FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES = 'procedural-combat:full-map-v2-attack-ranges-v1' as const

/**
 * E06.1d sand-inspired movement on the revised full map, with E06.1 attack geometry.
 * Recorded battles keep this id and its original targeting and bypass ties.
 */
export const SAND_MOVEMENT_COMBAT_RULES = 'procedural-combat:full-map-v2-sand-movement-v1' as const

/**
 * E06.1e.1 corrections on the E06.1d movement architecture.
 * Local building fallback and HQ-band advancement. Procedural-play default.
 */
export const SAND_MOVEMENT_COMBAT_RULES_V2 = 'procedural-combat:full-map-v2-sand-movement-v2' as const

/**
 * E06.1e.2 conditional HQ attraction and open-field lane preservation.
 * Procedural-play default. v2 recordings keep their prior movement bias.
 */
export const SAND_MOVEMENT_COMBAT_RULES_V3 = 'procedural-combat:full-map-v2-sand-movement-v3' as const

export type SandMovementCombatRules =
  | typeof SAND_MOVEMENT_COMBAT_RULES
  | typeof SAND_MOVEMENT_COMBAT_RULES_V2
  | typeof SAND_MOVEMENT_COMBAT_RULES_V3

export type SupportedCombatRules =
  | typeof PROCEDURAL_COMBAT_RULES
  | typeof FULL_MAP_COMBAT_RULES
  | typeof FULL_MAP_COMBAT_RULES_V2
  | typeof UNIT_ATTACK_RANGES_COMBAT_RULES
  | typeof FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES
  | typeof SAND_MOVEMENT_COMBAT_RULES
  | typeof SAND_MOVEMENT_COMBAT_RULES_V2
  | typeof SAND_MOVEMENT_COMBAT_RULES_V3

export function isUnitAttackRangesCombatRules(
  value: string | undefined,
): value is typeof UNIT_ATTACK_RANGES_COMBAT_RULES | typeof FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES {
  return value === UNIT_ATTACK_RANGES_COMBAT_RULES || value === FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES
}

export function isSandMovementCombatRules(
  value: string | undefined,
): value is SandMovementCombatRules {
  return value === SAND_MOVEMENT_COMBAT_RULES
    || value === SAND_MOVEMENT_COMBAT_RULES_V2
    || value === SAND_MOVEMENT_COMBAT_RULES_V3
}

/** 1 keeps E06.1d targeting and the downward bypass tie. 2 is E06.1e.1. 3 gates HQ bias to the enemy town. */
export function sandMovementRevision(value: string | undefined): 1 | 2 | 3 | null {
  if (value === SAND_MOVEMENT_COMBAT_RULES_V3) return 3
  if (value === SAND_MOVEMENT_COMBAT_RULES_V2) return 2
  if (value === SAND_MOVEMENT_COMBAT_RULES) return 1
  return null
}

export type ProceduralBattlefieldConfig = Readonly<{
  combatRules?: SupportedCombatRules
  separation: Readonly<{ min: number; max: number }>
  minHeight: number
  maxWidth: number
  maxHeight: number
  neutral: NeutralTerrainParams
}>

export const PROVISIONAL_PROCEDURAL_BATTLEFIELD: ProceduralBattlefieldConfig = Object.freeze({
  separation: Object.freeze({ min: PROVISIONAL_BATTLEFIELD_PARAMS.neutralTiles, max: 12 }),
  minHeight: PROVISIONAL_BATTLEFIELD_PARAMS.minHeight,
  maxWidth: PROVISIONAL_BATTLEFIELD_PARAMS.maxWidth,
  maxHeight: PROVISIONAL_BATTLEFIELD_PARAMS.maxHeight,
  neutral: PROVISIONAL_NEUTRAL_TERRAIN_PARAMS,
})

function supportedCombatRulesValue(value: unknown): value is SupportedCombatRules {
  return value === PROCEDURAL_COMBAT_RULES
    || isFullMapCombatRules(value as string)
    || isUnitAttackRangesCombatRules(value as string)
    || isSandMovementCombatRules(value as string)
}

export function validateBattlefieldSection(value: unknown, issues: ConfigIssue[]): void {
  const path = 'territory.battlefield'
  const section = object(value, ['combatRules', 'separation', 'minHeight', 'maxWidth', 'maxHeight', 'neutral'], path, issues)
  if (!section) return
  if (Object.hasOwn(section, 'combatRules') && !supportedCombatRulesValue(section.combatRules)) {
    issues.push({ code: 'type', path: `${path}.combatRules`, message: 'Unsupported procedural combat rules.' })
  }
  const width = integer(section.maxWidth, 2, BATTLEFIELD_LIMITS.maxWidth, `${path}.maxWidth`, issues)
  const height = integer(section.maxHeight, 1, BATTLEFIELD_LIMITS.maxHeight, `${path}.maxHeight`, issues)
  integer(section.minHeight, 1, height ?? BATTLEFIELD_LIMITS.maxHeight, `${path}.minHeight`, issues)

  const separationPath = `${path}.separation`
  const separation = object(section.separation, ['min', 'max'], separationPath, issues)
  if (separation) {
    const max = integer(separation.max, 0, (width ?? BATTLEFIELD_LIMITS.maxWidth) - 2, `${separationPath}.max`, issues)
    integer(separation.min, 0, max ?? BATTLEFIELD_LIMITS.maxWidth - 2, `${separationPath}.min`, issues)
  }

  const neutralPath = `${path}.neutral`
  const neutral = object(section.neutral, [
    'regions', 'terrain', 'cluster', 'minTraversableFraction', 'minRoutes', 'maxAttempts',
  ], neutralPath, issues)
  if (!neutral) return
  object(neutral.cluster, ['probability', 'minSize', 'maxSize'], `${neutralPath}.cluster`, issues)
  const terrain = object(neutral.terrain, ['grass', 'forest', 'rock', 'water'], `${neutralPath}.terrain`, issues)
  if (terrain) {
    for (const kind of ['grass', 'forest', 'rock', 'water']) {
      object(terrain[kind], ['weight', 'minFraction', 'maxFraction'], `${neutralPath}.terrain.${kind}`, issues)
    }
  }
  const result = validateNeutralTerrainParams(neutral as unknown as NeutralTerrainParams)
  if (!result.ok) issues.push({ code: 'range', path: neutralPath, message: result.message })
  else if (height !== null && (neutral.minRoutes as number) > height) {
    issues.push({
      code: 'contradiction', path: `${neutralPath}.minRoutes`,
      message: 'Route redundancy cannot exceed the maximum battlefield height.',
    })
  }
}

function object(value: unknown, keys: readonly string[], path: string, issues: ConfigIssue[]) {
  if (!isPlainObject(value)) {
    issues.push({ code: 'type', path, message: `${path} must be an object.` })
    return null
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      issues.push({ code: 'unknown-field', path: `${path}.${key}`, message: `${key} is not a supported field.` })
    }
  }
  return value
}

function integer(value: unknown, min: number, max: number, path: string, issues: ConfigIssue[]): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max) return value
  issues.push({ code: 'range', path, message: `${path} must be an integer from ${min} to ${max}.` })
  return null
}