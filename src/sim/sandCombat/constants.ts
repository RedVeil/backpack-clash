/**
 * Consecutive movement-ready pursuit attempts that make no approach-distance progress
 * before that target is temporarily deprioritized.
 * Ticks spent waiting on movement budget are not attempts.
 */
export const SAND_TARGET_FAIL_THRESHOLD = 3

/**
 * Ticks a deprioritized target stays quiet.
 * An immediate attack, an open approach, a change of the target's cell, or the quiet expiring restores it.
 */
export const SAND_TARGET_QUIET_TICKS = 8

/** Same tolerance the flow-field fight uses when comparing movement budget. */
export const SAND_MOVE_BUDGET_TOLERANCE = 1e-9
