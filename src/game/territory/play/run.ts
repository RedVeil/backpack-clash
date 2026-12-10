import { proceduralCombatDevelopmentConfig } from '../../../config'
import { createRun } from '../../../sim/run'
import type { RunState } from '../../../sim/types'
import { freshRunSeed } from '../../runSeed'

export type ProceduralPlayRunOptions = {
  seed?: string
  runKey?: string
}

/** Fresh human procedural run: starting territory, shop and land market only. */
export function createProceduralPlayRun(options?: ProceduralPlayRunOptions): RunState {
  return createRun({
    config: proceduralCombatDevelopmentConfig(),
    seed: options?.seed ?? freshRunSeed(),
    runKey: options?.runKey ?? crypto.randomUUID(),
  })
}