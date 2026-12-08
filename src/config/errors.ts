/** Field-level failure a Balance Lab can point at. The path is relative to the config body. */
export type ConfigIssueCode =
  | 'syntax'
  | 'schema'
  | 'required'
  | 'type'
  | 'finite'
  | 'integer'
  | 'range'
  | 'reference'
  | 'duplicate'
  | 'contradiction'
  | 'unknown-field'

export type ConfigIssue = {
  readonly code: ConfigIssueCode
  readonly path: string
  readonly message: string
}

/** The document is not a valid schema 1 configuration. Nothing was sealed. */
export class ConfigValidationError extends Error {
  readonly issues: readonly ConfigIssue[]

  constructor(issues: readonly ConfigIssue[]) {
    super(issues.map((issue) => issue.message).join(' '))
    this.name = 'ConfigValidationError'
    this.issues = Object.freeze(issues.map((issue) => Object.freeze({ ...issue })))
  }
}
