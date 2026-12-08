import { executeCommand, type CommandResult } from '../sim/commands'
import type { FightResult, RunState } from '../sim/types'

/** The fight scene's settlement state. Continue writes the next run here before leaving the scene. */
export type FightSession = {
  run: RunState
  settling: boolean
}

/**
 * Apply the current battle once and open the next build phase.
 * A second call uses the run stored by the first call.
 */
export function pressContinue(session: FightSession, fight: FightResult): CommandResult {
  if (session.settling) {
    return executeCommand(session.run, {
      type: 'applyBattleResult',
      fight,
      battleId: session.run.commitment?.id ?? '',
    })
  }
  session.settling = true
  const battleId = session.run.commitment?.id ?? ''
  const applied = executeCommand(session.run, { type: 'applyBattleResult', fight, battleId })
  if (!applied.ok) {
    session.settling = false
    return applied
  }
  session.run = applied.run
  const opened = executeCommand(applied.run, { type: 'beginBuildPhase' })
  if (!opened.ok) {
    session.settling = false
    return opened
  }
  session.run = opened.run
  return opened
}
