import { executeCommand, type RejectionCode } from './commands'
import { resolveSiege } from './fight'
import { battleSeed } from './rng'
import { createRun, type CreateRunOptions } from './run'
import type { FightResult, RunState } from './types'

/**
 * One build, a short battle, and the next build phase.
 * No Phaser, no DOM, and no snapshot library. Recording stays in the commit controller.
 * The fight asks for one simulated second and no replay frames.
 * The game's Ready path uses the run's full duration and records frames.
 */
export type HeadlessSample = {
  run: RunState
  fight: FightResult
  wallId: string
  barracksId: string
  farmId: string
  rejected: RejectionCode[]
}

export function playHeadlessSample(options?: CreateRunOptions): HeadlessSample {
  const rejected: RejectionCode[] = []
  let run = createRun(options)
  run = take(run, { type: 'beginBuildPhase' })

  run = take(run, { type: 'placeBuilding', kind: 'wall', x: 0, y: 0, rot: 0, facing: 0 })
  const wallId = run.city.buildings.find((building) => building.kind === 'wall')?.id
  if (!wallId) throw new Error('The wall was not placed.')

  rejected.push(refuse(run, { type: 'placeBuilding', kind: 'wall', x: 0, y: 0, rot: 0, facing: 0 }))
  rejected.push(refuse(run, { type: 'moveBuilding', buildingId: 'keep-1', x: 0, y: 0, rot: 0 }))

  run = take(run, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 16, rot: 0, facing: 0 })
  const barracksId = run.city.buildings.find((building) => building.kind === 'barracks')?.id
  if (!barracksId) throw new Error('The barracks was not placed.')

  rejected.push(refuse(run, { type: 'setOutputDirection', buildingId: barracksId, facing: 2 }))
  run = take(run, { type: 'setOutputDirection', buildingId: barracksId, facing: 1 })

  run = take(run, { type: 'placeBuilding', kind: 'farm', x: 16, y: 16, rot: 0, facing: 0 })
  const farmId = run.city.buildings.find((building) => building.kind === 'farm')?.id
  if (!farmId) throw new Error('The farm was not placed.')
  run = take(run, { type: 'upgradeBuilding', buildingId: farmId, into: 'plantation' })
  run = take(run, { type: 'moveBuilding', buildingId: wallId, x: 2, y: 0, rot: 0 })

  run = take(run, { type: 'commitCity' })
  const battleId = run.commitment?.id
  if (!battleId) throw new Error('commitCity did not name the battle.')
  const enemy = createRun({ config: run.rules.config, seed: run.seed }).city
  const fight = resolveSiege(run.city, enemy, {
    replay: false,
    duration: 1,
    rules: run.rules,
    seed: battleSeed(run.seed, run.round),
  })
  run = take(run, { type: 'beginBattle' })
  run = take(run, { type: 'applyBattleResult', fight, battleId })
  run = take(run, { type: 'beginBuildPhase' })
  return { run, fight, wallId, barracksId, farmId, rejected }
}

function take(run: RunState, command: Parameters<typeof executeCommand>[1]): RunState {
  const result = executeCommand(run, command)
  if (!result.ok) throw new Error(`${command.type} ${result.code}: ${result.message}`)
  return result.run
}

function refuse(run: RunState, command: Parameters<typeof executeCommand>[1]): RejectionCode {
  const result = executeCommand(run, command)
  if (result.ok) throw new Error(`${command.type} was expected to fail.`)
  return result.code
}
