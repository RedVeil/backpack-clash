import { describe, expect, it } from 'vitest'
import { SnapshotConflictError, SnapshotStorageError } from '../snapshot/errors'
import { captureCityContent, RULES_VERSION } from '../snapshot/index'
import type { CitySnapshotContent } from '../snapshot/types'
import { resolveBalanceWrite, resolveContentWrite, resolveRecordWrite } from './dedupe'
import { legacySquareTerritory } from '../territory/legacy'

const BALANCE = 'a'.repeat(64)

describe('content dedupe', () => {
  it('reuses equal bodies, reports corruption, and refuses a fingerprint collision', () => {
    const existing = city(1)
    const incoming = city(2)
    const id = 'ab'.repeat(32)
    expect(
      resolveContentWrite({
        existing: null,
        storedId: null,
        storedHash: null,
        incoming,
        incomingId: id,
      }),
    ).toBe('insert')
    expect(
      resolveContentWrite({
        existing,
        storedId: id,
        storedHash: id,
        incoming: city(1),
        incomingId: id,
      }),
    ).toBe('reuse')
    expect(() =>
      resolveContentWrite({
        existing,
        storedId: id,
        storedHash: 'cd'.repeat(32),
        incoming,
        incomingId: id,
      }),
    ).toThrow(SnapshotStorageError)
    expect(() =>
      resolveContentWrite({
        existing,
        storedId: id,
        storedHash: id,
        incoming,
        incomingId: id,
      }),
    ).toThrow(SnapshotConflictError)
    expect(resolveRecordWrite(null, { id: 'a' }, 'Occurrence a')).toBe('insert')
    expect(resolveRecordWrite({ id: 'a' }, { id: 'a' }, 'Occurrence a')).toBe('reuse')
    expect(() => resolveRecordWrite({ id: 'a', run: 1 }, { id: 'a', run: 2 }, 'Occurrence a')).toThrow(SnapshotConflictError)
  })

  it('reuses an equal balance document and leaves a corrupted one in place', () => {
    const fingerprint = 'ab'.repeat(32)
    const document = { fingerprint, config: { stipend: 12 } }
    expect(resolveBalanceWrite({ existing: null, storedHash: null, incoming: document })).toBe('insert')
    expect(resolveBalanceWrite({ existing: document, storedHash: fingerprint, incoming: { ...document } })).toBe('reuse')
    expect(() =>
      resolveBalanceWrite({ existing: document, storedHash: 'cd'.repeat(32), incoming: { fingerprint, config: { stipend: 1 } } }),
    ).toThrow(SnapshotStorageError)
    expect(() =>
      resolveBalanceWrite({
        existing: document,
        storedHash: fingerprint,
        incoming: { fingerprint, config: { stipend: 1 } },
      }),
    ).toThrow(SnapshotConflictError)
  })
})

function city(gold: number): CitySnapshotContent {
  return captureCityContent({
    city: {
      territory: legacySquareTerritory(30),
      gold,
      nextId: 2,
      buildings: [
        {
          id: 'keep-1',
          kind: 'keep',
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          rot: 0,
          facing: 0,
          cells: [{ x: 0, y: 0 }],
          scarred: false,
          locked: true,
        },
      ],
    },
    round: 1,
    wins: 0,
    losses: 0,
    rulesVersion: RULES_VERSION,
    balanceFingerprint: BALANCE,
  })
}
