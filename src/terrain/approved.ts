import { validateTerrainTable } from './table'
import type { TerrainTable, TerrainTableCheck } from './types'

function violation(terrain: string, message: string): TerrainTableCheck {
  return { ok: false, code: 'approved-rule-violation', terrain, message: `${terrain}: ${message}` }
}

/**
 * Gameplay configuration check. `validateTerrainTable` only proves a table is
 * well formed; this also enforces the structural terrain rules the GDD
 * approves, so a configuration cannot, for example, make rock buildable.
 * Numbers stay free: speed modifiers (apart from forest being slower than
 * normal), clearing costs and food bonuses. Open decisions are not enforced:
 * ordinary construction on mineral, ranged rules of fertile and mineral
 * terrain, and the forest line-of-sight cases `evaluateRangedShot` leaves
 * unresolved.
 *
 * The integration layer must run this one on loaded configuration.
 */
export function validateApprovedTerrainRules(input: unknown): TerrainTableCheck {
  const generic = validateTerrainTable(input)
  if (!generic.ok) return generic
  const t = input as TerrainTable

  for (const kind of ['rock', 'water'] as const) {
    if (t[kind].construction !== 'blocked') return violation(kind, 'must block construction')
    if (!t[kind].movement.blocksMovement) return violation(kind, 'must block movement')
  }
  const rock = t.rock.ranged
  if (!(rock.blocksOutgoing && rock.blocksIncoming && rock.blocksThrough)) return violation('rock', 'must block ranged attacks')
  const water = t.water.ranged
  if (water.blocksOutgoing || water.blocksIncoming || water.blocksThrough) return violation('water', 'must allow ranged attacks across it')

  const forest = t.forest
  if (forest.movement.blocksMovement || forest.movement.speedModifier >= 1)
    return violation('forest', 'must be traversable at reduced speed (modifier below 1)')
  if (forest.construction !== 'requires-clearing') return violation('forest', 'ordinary construction must require clearing')
  if (!forest.clearing.clearable || forest.clearing.becomes !== 'grass') return violation('forest', 'must be clearable and clear to grass')
  if (!forest.ranged.blocksIncoming || !forest.ranged.blocksThrough) return violation('forest', 'must block incoming and intermediate ranged attacks')
  if (forest.ranged.blocksOutgoing) return violation('forest', 'must allow outgoing ranged attacks')

  if (t.grass.construction !== 'allowed' || t.grass.movement.blocksMovement) return violation('grass', 'must be buildable and traversable')
  const g = t.grass.ranged
  if (g.blocksOutgoing || g.blocksIncoming || g.blocksThrough) return violation('grass', 'must not restrict ranged attacks')
  for (const kind of ['fertile', 'mineral'] as const)
    if (t[kind].movement.blocksMovement) return violation(kind, 'must be traversable')
  if (t.fertile.construction !== 'allowed') return violation('fertile', 'must be buildable')

  for (const kind of ['grass', 'rock', 'water', 'fertile', 'mineral'] as const)
    if (t[kind].clearing.clearable) return violation(kind, 'only forest is clearable')
  return { ok: true }
}
