import { isLegacySquare } from '../territory/legacy'
import type { SimRules } from './rules'
import type { City } from './types'

/**
 * Raised when a battle is requested on land the combat code cannot handle.
 * Combat assumes a square lane with every tile open. A procedural territory has
 * a ragged edge and blocked terrain, and no battlefield or terrain-aware
 * movement exists for it yet (E02.5). Refusing here means no result, replay or
 * record is ever produced from a battle that did not model the land.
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
 * E02.5 replaces this check with battlefield generation and terrain-aware
 * movement, and then removes it.
 */
export function battleModeSupported(rules: SimRules, ...cities: readonly City[]): boolean {
  if (rules.territory.mode !== 'legacy') return false
  return cities.every((city) => isLegacySquare(city.territory, rules.config.grid))
}

export function assertBattleSupported(rules: SimRules, ...cities: readonly City[]): void {
  if (rules.territory.mode !== 'legacy') {
    throw new UnsupportedBattleModeError(
      'Battles are not available in procedural territory mode. Variable battlefields and terrain-aware combat arrive with E02.5.',
    )
  }
  if (!battleModeSupported(rules, ...cities)) {
    throw new UnsupportedBattleModeError('Battles need the legacy square territory. This city has a different territory.')
  }
}
