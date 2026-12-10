import type { CommitController } from '../../../recording'
import type { RunState } from '../../../sim/types'

export type PlayUiState = {
  readonly editingAllowed: boolean
  readonly readyEnabled: boolean
  readonly readyLabel: 'Ready' | 'Retry save' | 'Saving…'
  readonly newRunEnabled: boolean
  readonly moduleTabsEnabled: boolean
}

const EDIT_LOCKED_MESSAGE = 'City editing is locked while a battle is being prepared or recorded.'

export function editLockedMessage(): string {
  return EDIT_LOCKED_MESSAGE
}

/** Independent UI gates for procedural play (does not replace command-phase rules). */
export function derivePlayUiState(
  run: RunState,
  controller: Pick<CommitController, 'busy' | 'pending'>,
): PlayUiState {
  const busy = controller.busy
  const pending = controller.pending
  const editingAllowed = run.phase === 'build' && !run.over && !busy
  const readyEnabled = !busy && !run.over && (
    (run.phase === 'build' && !pending) ||
    (pending && run.phase === 'committed')
  )
  const readyLabel: PlayUiState['readyLabel'] = busy ? 'Saving…' : pending ? 'Retry save' : 'Ready'
  const newRunEnabled = !busy
  const moduleTabsEnabled = !busy
  return { editingAllowed, readyEnabled, readyLabel, newRunEnabled, moduleTabsEnabled }
}

export function canExecuteBuildEdits(run: RunState, busy: boolean): boolean {
  return run.phase === 'build' && !run.over && !busy
}