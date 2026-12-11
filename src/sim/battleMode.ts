import {
  FULL_MAP_COMBAT_RULES,
  PROCEDURAL_COMBAT_RULES,
  UNIT_ATTACK_RANGES_COMBAT_RULES,
} from '../config/battlefieldRules'
import { isLegacySquare } from '../territory/legacy'
import type { SimRules } from './rules'
import type { City } from './types'

type BattleTerritory = Pick<City, 'territory'>

export class UnsupportedBattleModeError extends Error {
  readonly code = 'unsupported-battle-mode'

  constructor(message: string) {
    super(message)
    this.name = 'UnsupportedBattleModeError'
  }
}

/** Procedural configuration opt-in. Individual matchups still need preparation. */
export function proceduralCombatEnabled(rules: SimRules): boolean {
  const version = rules.territory.procedural?.battlefield.combatRules
  return (
    version === PROCEDURAL_COMBAT_RULES
    || version === FULL_MAP_COMBAT_RULES
    || version === UNIT_ATTACK_RANGES_COMBAT_RULES
  )
}

export function unitAttackRangesCombatEnabled(rules: SimRules): boolean {
  return rules.territory.procedural?.battlefield.combatRules === UNIT_ATTACK_RANGES_COMBAT_RULES
}

export function battleModeSupported(rules: SimRules, ...cities: readonly BattleTerritory[]): boolean {
  if (rules.territory.mode === 'procedural') return proceduralCombatEnabled(rules)
  return cities.every((city) => isLegacySquare(city.territory, rules.config.grid))
}

export function assertBattleSupported(rules: SimRules, ...cities: readonly BattleTerritory[]): void {
  if (battleModeSupported(rules, ...cities)) return
  throw new UnsupportedBattleModeError(rules.territory.mode === 'procedural'
    ? 'Battles are not available in procedural mode without an explicit supported combat rules version.'
    : 'Battles need the legacy square territory. This city has a different territory.')
}
