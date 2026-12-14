export { SAND_HQ_CENTERWARD_INTERVAL, SAND_TARGET_FAIL_THRESHOLD, SAND_TARGET_QUIET_TICKS } from './constants'
export { opposingHqBands } from './hqBand'
export { stepSandCombat } from './step'
export {
  blankMemory,
  emptySandCounters,
  type SandCombatBuilding,
  type SandCombatField,
  type SandCombatTickResult,
  type SandCombatUnit,
  type SandDebugUnit,
  type SandHqBand,
  type SandMemory,
  type SandTickCounters,
  type SandUnitMemory,
} from './types'

/** Development-only. `/?procedural-play=1&sand-debug=1` records movement diagnostics on replay frames. */
export function sandMovementDebugRequested(): boolean {
  if (typeof location === 'undefined') return false
  return new URLSearchParams(location.search).get('sand-debug') === '1'
}
