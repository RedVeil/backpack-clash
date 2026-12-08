import { balance } from '../balance'
import { loadConfig } from './document'
import type { BuildingConfig, CombatConfig, GameConfig, UnitConfig, UpgradeOptionConfig, ValidatedConfig } from './types'

type Assert<T extends true> = T
type AllMatch<T, Value> = { [K in keyof T]: T[K] extends Value ? true : false }[keyof T] extends true ? true : false

/** Compile-time proof that the shipped balance object fits the wide schema. */
export type CurrentBalanceCompatibility = Assert<typeof balance.fight extends CombatConfig ? true : false> &
  Assert<AllMatch<typeof balance.units, UnitConfig>> &
  Assert<AllMatch<typeof balance.buildings, BuildingConfig>> &
  Assert<AllMatch<typeof balance.upgrades, readonly UpgradeOptionConfig[]>> &
  Assert<typeof balance extends Omit<GameConfig, 'buildings' | 'units' | 'upgrades'> ? true : false>

/** Clone and validate the shipped table. Does not freeze or copy back into `balance`. */
export function loadCurrentConfig(): ValidatedConfig {
  return loadConfig(balance)
}
