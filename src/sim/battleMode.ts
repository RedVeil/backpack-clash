import { isLegacySquare } from '../territory/legacy'
import type { SimRules } from './rules'
import type { City } from './types'

type BattleTerritory = Pick<City, 'territory'>

/**
 * Raised when a battle is requested on land the combat code cannot handle.
 * Gameplay uses the legacy lane. Prepared procedural movement has a separate
 * development harness while ranged eligibility and replay are integrated.
 */
export class UnsupportedBattleModeError extends Error {
  readonly code = 'unsupported-battle-mode'
  constructor(message: string) {
    super(message)
    this.name = 'UnsupportedBattleModeError'
  }
}

/**
 * Whether the combat code can fight on these rules and cities. True only for
 * the legacy rectangular mode with a square, all-grass, fully owned territory.
 * Activation requires the assembled field to reach all combat and replay consumers.
 */
export function battleModeSupported(rules: SimRules, ...cities: readonly BattleTerritory[]): boolean {
  if (rules.territory.mode !== 'legacy') return false
  return cities.every((city) => isLegacySquare(city.territory, rules.config.grid))
}

export function assertBattleSupported(rules: SimRules, ...cities: readonly BattleTerritory[]): void {
  if (rules.territory.mode !== 'legacy') {
    throw new UnsupportedBattleModeError(
      'Battles are not available in procedural territory mode. Variable battlefields and terrain-aware combat arrive with E02.5.',
    )
  }
  if (!battleModeSupported(rules, ...cities)) {
    throw new UnsupportedBattleModeError('Battles need the legacy square territory. This city has a different territory.')
  }
}
