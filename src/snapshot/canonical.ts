import { SnapshotValidationError } from './errors'

const MAX_DEPTH = 40

/**
 * Deterministic JSON. Object keys are sorted. Array order is preserved.
 * Shared with equality checks: a matching hash is not enough to treat two cities as the same.
 */
export function canonicalJson(value: unknown): string {
  return encode(value, new WeakSet(), 0)
}

export function canonicalEqual(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right)
}

function encode(value: unknown, seen: WeakSet<object>, depth: number): string {
  if (depth > MAX_DEPTH) {
    throw new SnapshotValidationError('Snapshot JSON is nested too deeply.')
  }
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new SnapshotValidationError('Snapshot JSON cannot contain NaN or Infinity.')
    }
    return JSON.stringify(value === 0 ? 0 : value)
  }
  if (typeof value !== 'object') {
    throw new SnapshotValidationError('Snapshot JSON cannot contain this value.')
  }
  if (seen.has(value)) throw new SnapshotValidationError('Snapshot JSON cannot contain a cycle.')
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      if (!isDense(value)) throw new SnapshotValidationError('Snapshot JSON cannot contain a sparse array.')
      return `[${value.map((entry) => encode(entry, seen, depth + 1)).join(',')}]`
    }
    if (!isPlainObject(value)) {
      throw new SnapshotValidationError('Snapshot JSON only stores plain objects and arrays.')
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new SnapshotValidationError('Snapshot JSON cannot contain symbol keys.')
    }
    const keys = Object.keys(value).sort()
    const body = keys
      .map((key) => `${JSON.stringify(key)}:${encode(value[key], seen, depth + 1)}`)
      .join(',')
    return `{${body}}`
  } finally {
    seen.delete(value)
  }
}

function isDense(value: unknown[]): boolean {
  return value.every((_, index) => Object.prototype.hasOwnProperty.call(value, index))
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
