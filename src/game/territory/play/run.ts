import { proceduralCombatDevelopmentConfig } from '../../../config'
import { createRun } from '../../../sim/run'
import type { RunState } from '../../../sim/types'
import { freshRunSeed } from '../../runSeed'

/** Fresh human procedural run: starting territory, shop and land market only. */
export function createProceduralPlayRun(): RunState {
  return createRun({
    config: proceduralCombatDevelopmentConfig(),
    seed: freshRunSeed(),
    runKey: crypto.randomUUID(),
  })
}