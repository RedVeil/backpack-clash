import type { UnitRole } from '../balance'
import type { BuildingConfig, UnitConfig } from '../config/types'
import { HEADQUARTERS_KIND, WALL_KIND } from '../config/version'
import type { SimRules } from './rules'

export function requireBuilding(rules: SimRules, kind: string): BuildingConfig {
  const spec = rules.config.buildings[kind]
  if (!spec) throw new Error(`Unknown building kind ${kind}.`)
  return spec
}

export function requireUnit(rules: SimRules, kind: string): UnitConfig {
  const spec = rules.config.units[kind]
  if (!spec) throw new Error(`Unknown unit kind ${kind}.`)
  return spec
}

export function isWallKind(kind: string): boolean {
  return kind === WALL_KIND
}

export function isHeadquartersKind(kind: string): boolean {
  return kind === HEADQUARTERS_KIND
}

export function isTowerKind(rules: SimRules, kind: string): boolean {
  const spec = rules.config.buildings[kind]
  if (!spec) return false
  return spec.range !== undefined && spec.spawns === undefined
}

export function isEcoKind(rules: SimRules, kind: string): boolean {
  const spec = rules.config.buildings[kind]
  if (!spec) return false
  return spec.goldPulse !== undefined
}

export function isMilitaryKind(rules: SimRules, kind: string): boolean {
  const spec = rules.config.buildings[kind]
  if (!spec) return false
  return spec.spawns !== undefined
}

/** Units filed out when a military pulse completes. Omitted counts as one. */
export function spawnBatchSize(rules: SimRules, kind: string): number {
  const spec = rules.config.buildings[kind]
  if (!spec || spec.spawnCount === undefined) return 1
  return spec.spawnCount
}

export function engageRangeFor(rules: SimRules, role: UnitRole): number {
  return role === 'ranged' ? rules.rangedEngageRange : rules.engageRange
}

/** Shop bases, in document key order. The headquarters is not a base. */
export function shopKindIds(rules: SimRules): string[] {
  const ids: string[] = []
  for (const kind of Object.keys(rules.config.buildings)) {
    if (rules.config.buildings[kind]?.base === true) ids.push(kind)
  }
  return ids
}

/** Whole-number percent cut shown for a scar. 0.75 is a 25% cut. */
export function scarCutPercent(rules: SimRules): number {
  return Math.round((1 - rules.scarYield) * 100)
}
