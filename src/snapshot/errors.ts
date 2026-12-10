/** Failures of the snapshot library. Storage failures use `storage` and must not be ignored. */
export class SnapshotLibraryError extends Error {
  readonly code: string

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = new.target.name
    this.code = code
  }
}

/** The value is not a legal snapshot, occurrence, or battle record. */
export class SnapshotValidationError extends SnapshotLibraryError {
  constructor(message: string) {
    super('validation', message)
  }
}

/**
 * An id is already stored and the bodies differ.
 * The existing record is left as it was.
 */
export class SnapshotConflictError extends SnapshotLibraryError {
  constructor(message: string) {
    super('conflict', message)
  }
}

/** The database rejected the operation or a stored row does not match its id. */
export class SnapshotStorageError extends SnapshotLibraryError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('storage', message, options)
  }
}

/** A stored record points to a missing configuration or city body. */
export class SnapshotReferenceError extends SnapshotStorageError {
  constructor(readonly missing: 'config' | 'snapshot', message: string) {
    super(message)
  }
}

export type ImportIssueCode = 'malformed' | 'conflict' | 'fingerprint-mismatch' | 'missing-reference'

export type ImportIssue = {
  code: ImportIssueCode
  path: string
  message: string
}

/** The file was not imported. Nothing from that attempt was written. */
export class ImportRejectedError extends SnapshotLibraryError {
  readonly issues: readonly ImportIssue[]

  constructor(issues: readonly ImportIssue[]) {
    super(
      'import-rejected',
      issues.map((issue) => issue.message).join(' '),
    )
    this.issues = issues
  }
}
