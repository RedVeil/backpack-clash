/** Ids and timestamps supplied by the caller so retries stay stable. */
export type Clock = {
  newId: () => string
  /** UTC timestamp with a Z suffix. */
  now: () => string
}

export function systemClock(): Clock {
  return {
    newId: () => crypto.randomUUID(),
    now: () => new Date().toISOString(),
  }
}
