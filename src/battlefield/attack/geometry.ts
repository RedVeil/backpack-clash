/** Logical occupied tile used by attack-range geometry. Whole cells only. */
export type LogicalCell = Readonly<{ x: number; y: number }>

export function minManhattanBetweenFootprints(
  attacker: readonly LogicalCell[],
  target: readonly LogicalCell[],
): number {
  let best = Number.POSITIVE_INFINITY
  for (const from of attacker) {
    for (const to of target) {
      const d = Math.abs(from.x - to.x) + Math.abs(from.y - to.y)
      if (d < best) best = d
    }
  }
  return best
}

/** Minimum squared Euclidean distance between cell indices (not centres). */
export function minSquaredCellDistance(
  attacker: readonly LogicalCell[],
  target: readonly LogicalCell[],
): number {
  let best = Number.POSITIVE_INFINITY
  for (const from of attacker) {
    for (const to of target) {
      const dx = from.x - to.x
      const dy = from.y - to.y
      const d = dx * dx + dy * dy
      if (d < best) best = d
    }
  }
  return best
}

export type MeleeFootprintPolicy = Readonly<{
  /** Hard obstruction: impassable terrain or a building tile. */
  readonly blocksTile: (x: number, y: number) => boolean
  /**
   * Living enemy unit on a strictly intermediate tile blocks extended reach.
   * Friendly units do not block, so pikemen may strike from behind allied infantry.
   */
  readonly enemyOnIntermediate: (x: number, y: number) => boolean
}>

/**
 * Whether one attacker cell may strike one target cell at melee range.
 * Range 1 is orthogonal adjacency only and cannot cross a vacant tile.
 * Extended reach uses a cardinal line: vacant intermediates are allowed,
 * but hard tiles and intervening enemies block the swing.
 */
export function canMeleeStrikePair(
  from: LogicalCell,
  to: LogicalCell,
  range: number,
  policy: MeleeFootprintPolicy,
): boolean {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const manhattan = Math.abs(dx) + Math.abs(dy)
  if (manhattan === 0 || manhattan > range) return false
  if (range === 1) return manhattan === 1
  if (dx !== 0 && dy !== 0) return false
  const sx = dx === 0 ? 0 : Math.sign(dx)
  const sy = dy === 0 ? 0 : Math.sign(dy)
  let x = from.x
  let y = from.y
  const steps = manhattan
  for (let step = 1; step < steps; step++) {
    x += sx
    y += sy
    if (policy.blocksTile(x, y)) return false
    if (policy.enemyOnIntermediate(x, y)) return false
  }
  return true
}

export function canMeleeStrikeFootprints(
  attacker: readonly LogicalCell[],
  target: readonly LogicalCell[],
  range: number,
  policy: MeleeFootprintPolicy,
): boolean {
  for (const from of attacker) {
    for (const to of target) {
      if (canMeleeStrikePair(from, to, range, policy)) return true
    }
  }
  return false
}

export function squaredAttackRangeLimit(range: number): number {
  return range * range
}

export function withinRangedAttackDistance(
  attacker: readonly LogicalCell[],
  target: readonly LogicalCell[],
  attackRange: number,
): boolean {
  return minSquaredCellDistance(attacker, target) <= squaredAttackRangeLimit(attackRange)
}