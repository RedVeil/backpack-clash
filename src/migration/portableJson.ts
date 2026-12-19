/**
 * Portable JSON for Godot/C# consumers. Object keys are sorted. Typed arrays
 * become number arrays. Maps become arrays of [key, value] pairs sorted by key.
 * Functions and undefined fields are omitted. NaN and Infinity are rejected.
 */

export function toPortable(value: unknown): unknown {
  return convert(value, new WeakSet())
}

export function portableJson(value: unknown): string {
  return `${JSON.stringify(toPortable(value), null, 2)}\n`
}

function convert(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Fixture JSON cannot contain NaN or Infinity.')
    return value === 0 ? 0 : value
  }
  if (typeof value !== 'object') {
    throw new Error(`Fixture JSON cannot contain ${typeof value}.`)
  }
  if (seen.has(value)) throw new Error('Fixture JSON cannot contain a cycle.')
  seen.add(value)
  try {
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
      return Array.from(value as unknown as ArrayLike<number>)
    }
    if (value instanceof Map) {
      return [...value.entries()]
        .map(([key, entry]) => [convert(key, seen), convert(entry, seen)] as const)
        .sort((left, right) => String(left[0]).localeCompare(String(right[0]), 'en'))
    }
    if (Array.isArray(value)) return value.map((entry) => convert(entry, seen))
    const record = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      const entry = record[key]
      if (entry === undefined || typeof entry === 'function') continue
      out[key] = convert(entry, seen)
    }
    return out
  } finally {
    seen.delete(value)
  }
}
