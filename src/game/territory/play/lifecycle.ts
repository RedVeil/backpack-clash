import type { CommitController } from '../../../recording'
import { recordingFailureMessage } from '../../../recording/messages'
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

export type FailedCommitOutcome = {
  readonly run: RunState
  readonly failure: string
  readonly clearEditableSnapshot: boolean
}

/**
 * Scene transition after `status === 'failed'`.
 * Preparation failures clear `pending`; recorder-open and storage failures keep it.
 */
export function resolveFailedCommitOutcome(input: {
  readonly error: unknown
  readonly run: RunState
  readonly pending: boolean
  readonly editableBeforeReady: RunState | null
}): FailedCommitOutcome {
  const preparationFailed = !input.pending
  if (preparationFailed && input.editableBeforeReady) {
    return {
      run: input.editableBeforeReady,
      failure: input.error instanceof Error ? input.error.message : String(input.error),
      clearEditableSnapshot: true,
    }
  }
  return {
    run: input.run,
    failure: recordingFailureMessage(input.error),
    clearEditableSnapshot: true,
  }
}