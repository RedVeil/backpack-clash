import { SnapshotLibraryError } from '../snapshot/errors'

function detail(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return 'The storage operation failed.'
}

/** Player-facing text. A failed save must not look like a success. */
export function recordingFailureMessage(error: unknown): string {
  const reason = detail(error)
  if (error instanceof SnapshotLibraryError && error.code === 'conflict') {
    return `This battle is already stored with different data (${reason}). The existing record was kept.`
  }
  if (error instanceof SnapshotLibraryError && error.code === 'validation') {
    return `This city could not be recorded (${reason}). The battle was not started.`
  }
  return `Couldn't save this battle (${reason}). Cities already in the library were kept. Retry save.`
}

export function exportFailureMessage(error: unknown): string {
  return `Couldn't export the snapshot library (${detail(error)}). Saved cities are still in this browser.`
}
