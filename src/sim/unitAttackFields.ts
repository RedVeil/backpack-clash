import type { UnitRole } from '../balance'
import type { UnitAttackKind, UnitConfig } from '../config/types'
import { unitAttackFieldsDeclared } from '../config/unitAttackValidation'
import { engageRangeFor } from './catalog'
import type { SimRules } from './rules'

export type ResolvedUnitAttackFields = Readonly<{
  attackKind: UnitAttackKind
  attackRange: number
  acquisitionRange: number
}>

/** Legacy melee gate and peel radii when attack fields are omitted from a stored document. */
export function legacyUnitAttackDefaults(rules: SimRules, role: UnitRole): ResolvedUnitAttackFields {
  return {
    attackKind: 'melee',
    attackRange: 1,
    acquisitionRange: engageRangeFor(rules, role),
  }
}

export function resolveUnitAttackFields(
  rules: SimRules,
  spec: UnitConfig,
  role: UnitRole,
): ResolvedUnitAttackFields {
  if (unitAttackFieldsDeclared(spec as unknown as Record<string, unknown>)) {
    return {
      attackKind: spec.attackKind!,
      attackRange: spec.attackRange!,
      acquisitionRange: spec.acquisitionRange!,
    }
  }
  return legacyUnitAttackDefaults(rules, role)
}