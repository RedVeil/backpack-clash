import { isPlainObject } from '../snapshot/canonical'
import { isUnitAttackRangesCombatRules } from './battlefieldRules'
import type { UnitConfig } from './types'

export function combatRulesFromUnknownTerritory(territory: unknown): string | null {
  if (!isPlainObject(territory) || territory.mode !== 'procedural') return null
  const battlefield = territory.battlefield
  if (!isPlainObject(battlefield)) return null
  const rules = battlefield.combatRules
  return typeof rules === 'string' ? rules : null
}

export function territoryRequiresUnitAttackFields(territory: unknown): boolean {
  return isUnitAttackRangesCombatRules(combatRulesFromUnknownTerritory(territory) ?? undefined)
}

export function unitAttackFieldsDeclared(spec: Record<string, unknown>): boolean {
  return (
    Object.prototype.hasOwnProperty.call(spec, 'attackKind')
    && Object.prototype.hasOwnProperty.call(spec, 'attackRange')
    && Object.prototype.hasOwnProperty.call(spec, 'acquisitionRange')
  )
}

export function unitAttackFieldsPartial(spec: Record<string, unknown>): boolean {
  const keys = ['attackKind', 'attackRange', 'acquisitionRange'] as const
  const present = keys.filter((key) => Object.prototype.hasOwnProperty.call(spec, key))
  return present.length > 0 && present.length < keys.length
}

export type UnitConfigLoose = UnitConfig & Partial<Pick<UnitConfig, 'attackKind' | 'attackRange' | 'acquisitionRange'>>