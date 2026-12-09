import type { TerrainKind } from '../territory'
import { MAX_SPEED_MODIFIER } from './table'
import type { TerrainTable } from './types'

/*
 * Speed modifier: the fraction of a unit's normal speed while on the tile.
 * It is a physical property of terrain. A pathfinding traversal cost is how
 * much a router dislikes a tile when choosing routes; it is derived by the
 * pathfinding layer (for example as a function of the modifier, or ignoring
 * it) and is deliberately not defined here.
 */

/**
 * Fails closed: terrain is traversable only when it is not marked blocked and
 * carries a valid speed modifier. A corrupt table entry never opens a tile.
 */
export function isTraversable(table: TerrainTable, kind: TerrainKind): boolean {
  const m = table[kind]?.movement
  if (!m || m.blocksMovement) return false
  return Number.isFinite(m.speedModifier) && m.speedModifier > 0 && m.speedModifier <= MAX_SPEED_MODIFIER
}

export function blocksMovement(table: TerrainTable, kind: TerrainKind): boolean {
  return !isTraversable(table, kind)
}

/** Speed fraction in (0, 1] on traversable terrain; 0 on blocked terrain. */
export function movementSpeedModifier(table: TerrainTable, kind: TerrainKind): number {
  if (!isTraversable(table, kind)) return 0
  const m = table[kind].movement
  return m.blocksMovement ? 0 : m.speedModifier
}
