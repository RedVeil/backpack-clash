import { fullMapDevelopmentConfig } from '../../../config'
import { createRun } from '../../../sim/run'
import type { RunState } from '../../../sim/types'
import { freshRunSeed } from '../../runSeed'

export type ProceduralPlayRunOptions = {
  seed?: string
  runKey?: string
}

/** Fresh human procedural run: complete geography, starting territory and building shop. */
export function createProceduralPlayRun(options?: ProceduralPlayRunOptions): RunState {
  return createRun({
    config: fullMapDevelopmentConfig(),
    seed: options?.seed ?? freshRunSeed(),
    runKey: options?.runKey ?? crypto.randomUUID(),
  })
}