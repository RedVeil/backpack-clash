/**
 * Schema 1 safety bounds. These are not balance targets and they are not GDD
 * tuning. The shipped balance sits inside them. A value outside them is
 * rejected so a Balance Lab edit cannot be non-finite, negative where the
 * simulation assumes a magnitude, or large enough to overflow a city grid.
 */
export const CONFIG_LIMITS = {
  grid: { min: 1, max: 128 },
  origin: { min: 0, max: 128 },
  gold: { min: 0, max: 1_000_000_000 },
  fraction: { min: 0, max: 1 },
  caps: { min: 1, max: 10_000 },
  tick: { minExclusive: 0, max: 60 },
  duration: { minExclusive: 0, max: 3_600 },
  stepCost: { min: 0, max: 1_000_000_000 },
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
