import { fullMapDevelopmentConfig, sandMovementDevelopmentConfig } from '../../../config'
import { createRun } from '../../../sim/run'
import type { RunState } from '../../../sim/types'
import { freshRunSeed } from '../../runSeed'

export type ProceduralPlayRunOptions = {
  seed?: string
  runKey?: string
}

/**
 * Development-only comparison switch.
 * `/?procedural-play=1` uses sand movement.
 * `/?procedural-play=1&movement=flow` keeps the previous flow-field combat rules.
 */
export function proceduralPlayUsesFlowMovement(): boolean {
  if (typeof location === 'undefined') return false
  return new URLSearchParams(location.search).get('movement') === 'flow'
}

/** Fresh human procedural run: complete geography, starting territory and building shop. */
export function createProceduralPlayRun(options?: ProceduralPlayRunOptions): RunState {
  return createRun({
    config: proceduralPlayUsesFlowMovement() ? fullMapDevelopmentConfig() : sandMovementDevelopmentConfig(),
    seed: options?.seed ?? freshRunSeed(),
    runKey: options?.runKey ?? crypto.randomUUID(),
  })
}