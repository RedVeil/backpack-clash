import type { BattlefieldSide } from '../../battlefield'
import type { SandCombatField } from './types'

export type SandBattlefieldRegion = 'own-town' | 'neutral' | 'enemy-town'

function belongsToCity(
  cell: NonNullable<ReturnType<SandCombatField['battlefield']['cellAt']>>,
  city: BattlefieldSide,
): boolean {
  if (cell.region === 'owned-city') return cell.owner === city
  if (cell.region === 'locked-city' || cell.region === 'city-gap' || cell.region === 'extra-neutral') {
    return cell.city === city
  }
  return false
}

/** Own town, permanent neutral strip, or the opposing city including locked purchasable tiles. */
export function battlefieldRegion(
  field: SandCombatField,
  side: BattlefieldSide,
  x: number,
  y: number,
): SandBattlefieldRegion {
  const cell = field.battlefield.cellAt({ x, y })
  if (!cell || cell.region === 'central-neutral') return 'neutral'
  const enemy = (1 - side) as BattlefieldSide
  if (belongsToCity(cell, side)) return 'own-town'
  if (belongsToCity(cell, enemy)) return 'enemy-town'
  return 'neutral'
}