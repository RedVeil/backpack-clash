/**
 * Distance fill value in `src/sim/fight.ts`. A stored distance greater than or
 * equal to this is treated as unreachable. The constant is private there, so
 * this copy has to stay in step with it.
 */
export const FLOW_UNREACHABLE = 1_000_000_000

/** Largest finite value an Int32Array element can hold. Flow distances use that array. */
export const FLOW_INT32_MAX = 2_147_483_647

/** Empty-tile step in `enemyStepCost`. Building steps use the configured break costs. */
export const OPEN_TILE_COST = 1

/**
 * Largest `Math.round(duration / tick)` the tick loop may be asked to run.
 * This is a ceiling on iterations of the current per-tick body, not a rule
 * about how long a battle should last.
 */
export const MAX_SIM_TICKS = 100_000

/**
 * Schema 1 safety bounds. These are not balance targets and they are not GDD
 * tuning. The shipped balance sits inside them. A value outside them is
 * rejected so a Balance Lab edit cannot be non-finite, negative where the
 * simulation assumes a magnitude, or large enough to overflow a city grid.
 * Break costs and the duration/tick pair have further joint checks in the validator.
 */
export const CONFIG_LIMITS = {
  grid: { min: 1, max: 128 },
  origin: { min: 0, max: 128 },
  gold: { min: 0, max: 1_000_000_000 },
  fraction: { min: 0, max: 1 },
  caps: { min: 1, max: 10_000 },
  tick: { minExclusive: 0 },
  duration: { minExclusive: 0 },
  stepCost: { min: 1, max: FLOW_INT32_MAX },
  neutralTiles: { min: 0, max: 64 },
  unitSize: { minExclusive: 0, max: 10 },
  distance: { minExclusive: 0, max: 10_000 },
  reach: { min: 0, max: 64 },
  stat: { min: 0, max: 1_000_000_000 },
  hp: { minExclusive: 0, max: 1_000_000_000 },
  speed: { minExclusive: 0, max: 1_000 },
  interval: { minExclusive: 0, max: 100_000 },
  footprint: { min: 1, max: 128 },
  label: 64,
  spawnCount: { min: 1, max: 100 },
} as const
