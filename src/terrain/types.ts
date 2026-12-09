import type { TerrainKind } from '../territory'

/**
 * Terrain properties. Pure data: no Phaser, DOM, clock, or randomness.
 * `TerrainKind` is owned by `src/territory`; this module only describes what
 * each kind means.
 */

/**
 * `allowed`: ordinary construction may cover the tile.
 * `requires-clearing`: it may not until the tile is cleared.
 * `blocked`: it never may, whatever a building asks for.
 */
export type ConstructionRule = 'allowed' | 'requires-clearing' | 'blocked'

/**
 * A blocked tile has no speed modifier at all, so a blocked terrain cannot
 * become traversable through a bad number. `speedModifier` is a fraction of
 * normal movement speed in (0, 1]. It is not a pathfinding cost.
 */
export type MovementRule = { blocksMovement: true } | { blocksMovement: false; speedModifier: number }

/** Whether a ranged shot is stopped by a tile, by the role the tile plays in the shot. */
export type RangedRule = {
  /** The tile holds the shooter and the shot leaves it. */
  blocksOutgoing: boolean
  /** The tile holds the target. */
  blocksIncoming: boolean
  /** The tile lies between shooter and target. */
  blocksThrough: boolean
}

/** Clearing turns the tile into `becomes` and costs `cost` gold. */
export type ClearingRule = { clearable: false } | { clearable: true; cost: number; becomes: TerrainKind }

export type TerrainProperties = {
  construction: ConstructionRule
  movement: MovementRule
  ranged: RangedRule
  clearing: ClearingRule
  /**
   * Food production bonus a building gets when its whole footprint is this
   * terrain. A footprint covering a fraction gets that fraction of it.
   */
  foodBonus: number
}

/** One definition per `TerrainKind`. */
export type TerrainTable = Readonly<Record<TerrainKind, TerrainProperties>>

/** Role of a tile in a ranged shot. */
export type RangedRole = 'origin' | 'intermediate' | 'target'

export type TerrainRejectionCode =
  | 'missing-terrain'
  | 'unknown-terrain'
  | 'invalid-construction'
  | 'invalid-movement'
  | 'invalid-ranged'
  | 'invalid-clearing'
  | 'invalid-food-bonus'
  | 'approved-rule-violation'

export type TerrainTableCheck =
  | { ok: true }
  | { ok: false; code: TerrainRejectionCode; message: string; terrain?: string }
