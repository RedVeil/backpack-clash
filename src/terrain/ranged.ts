import type { RangedRole, TerrainTable } from './types'
import type { TerrainKind } from '../territory'

/** True when a tile in this role stops a shot. Directional terrain such as forest differs by role. */
export function rangedBlocks(table: TerrainTable, kind: TerrainKind, role: RangedRole): boolean {
  const r = table[kind].ranged
  if (role === 'origin') return r.blocksOutgoing
  if (role === 'target') return r.blocksIncoming
  return r.blocksThrough
}

/**
 * Directional terrain protects what is inside it but does not stop its own
 * shots (forest). Several rules about it are undecided; see TERRAIN.md.
 */
export function isDirectionalCover(table: TerrainTable, kind: TerrainKind): boolean {
  const r = table[kind].ranged
  return !r.blocksOutgoing && (r.blocksIncoming || r.blocksThrough)
}

export type RangedUnresolvedReason = 'origin-and-target-directional' | 'consecutive-directional'

export type RangedShotResult =
  | { result: 'permitted' }
  | { result: 'blocked'; index: number; role: RangedRole; terrain: TerrainKind }
  | { result: 'unresolved'; reason: RangedUnresolvedReason; index: number }
  | { result: 'invalid' }

/**
 * Terrain along one shot, ordered from the shooter's tile to the target's
 * tile (at least two). Producing that list is the caller's line-of-sight
 * algorithm. Only the terrain rules are applied here.
 *
 * Definite blockers (rock, anything non-directional) are decided first, so a
 * shot behind rock is `blocked` even when forest is also involved. A shot the
 * approved rules do not decide returns `unresolved` instead of a guess:
 * shooter and target both in directional cover, or two directional tiles in a
 * row anywhere along the shot.
 */
export function evaluateRangedShot(table: TerrainTable, kinds: readonly TerrainKind[]): RangedShotResult {
  const n = kinds.length
  if (n < 2) return { result: 'invalid' }
  const last = n - 1
  const roleAt = (i: number): RangedRole => (i === 0 ? 'origin' : i === last ? 'target' : 'intermediate')

  const directional: number[] = []
  for (let i = 0; i < n; i++) {
    if (isDirectionalCover(table, kinds[i])) {
      directional.push(i)
      continue
    }
    const role = roleAt(i)
    if (rangedBlocks(table, kinds[i], role)) return { result: 'blocked', index: i, role, terrain: kinds[i] }
  }

  if (directional.length > 0) {
    if (directional[0] === 0 && directional[directional.length - 1] === last)
      return { result: 'unresolved', reason: 'origin-and-target-directional', index: last }
    for (let k = 1; k < directional.length; k++) {
      if (directional[k] === directional[k - 1] + 1)
        return { result: 'unresolved', reason: 'consecutive-directional', index: directional[k] }
    }
    for (const i of directional) {
      const role = roleAt(i)
      if (rangedBlocks(table, kinds[i], role)) return { result: 'blocked', index: i, role, terrain: kinds[i] }
    }
  }
  return { result: 'permitted' }
}
