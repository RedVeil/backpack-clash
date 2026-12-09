import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { balanceFingerprint } from '../sim/regression/record'
import { createRun } from '../sim/run'
import type { City, FightResult, PlacedBuilding } from '../sim/types'
import { sha256Hex } from './hash'
import {
  battleRecordFromFight,
  canonicalJson,
  captureCityContent,
  contentFingerprint,
  createOccurrence,
  fingerprintBalance,
  parseCityContent,
  RULES_VERSION,
  SNAPSHOT_SCHEMA_VERSION,
  SnapshotValidationError,
} from './index'
import { legacySquareTerritory } from '../territory/legacy'

const BALANCE = 'a'.repeat(64)

describe('snapshot schema', () => {
  it('round-trips canonical JSON and keeps the same fingerprint', async () => {
    const content = captureCityContent({
      city: sampleCity(),
      round: 2,
      wins: 1,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    })
    const json = canonicalJson(content)
    const restored = parseCityContent(JSON.parse(json) as unknown)
    expect(canonicalJson(restored)).toBe(json)
    expect(await contentFingerprint(restored)).toBe(await contentFingerprint(content))
    expect(restored.schemaVersion).toBe(SNAPSHOT_SCHEMA_VERSION)
  })

  it('freezes a captured city and does not follow later edits', () => {
    const run = createRun()
    const capturedGold = run.city.gold
    const capturedX = run.city.buildings[0]!.x
    const content = captureCityContent({
      city: run.city,
      round: run.round,
      wins: run.wins,
      losses: run.losses,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    })
    run.city.gold = 0
    run.city.buildings[0]!.x = capturedX + 4
    run.city.buildings.push(run.city.buildings[0]!)
    expect(content.gold).toBe(capturedGold)
    expect(content.buildings).toHaveLength(1)
    expect(content.buildings[0]!.x).toBe(capturedX)
    expect(content.buildings[0]!.kind).toBe('keep')
    expect(content.buildings[0]!.locked).toBe(true)
    expect(() => {
      content.gold = 5
    }).toThrow()
  })

  it('keeps captured building order in the city and in its fingerprint', async () => {
    const left = building('a', 0)
    const right = building('b', 4)
    const captured = {
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    }
    const forward = captureCityContent({
      city: { gold: 40, nextId: 8, buildings: [left, right], territory: legacySquareTerritory(30) },
      ...captured,
    })
    const backward = captureCityContent({
      city: { gold: 40, nextId: 8, buildings: [right, left], territory: legacySquareTerritory(30) },
      ...captured,
    })
    const again = captureCityContent({
      city: { gold: 40, nextId: 8, buildings: [left, right], territory: legacySquareTerritory(30) },
      ...captured,
    })
    expect(forward.buildings.map((item) => item.id)).toEqual(['a', 'b'])
    expect(backward.buildings.map((item) => item.id)).toEqual(['b', 'a'])
    expect(await contentFingerprint(forward)).toBe(await contentFingerprint(again))
    expect(await contentFingerprint(forward)).not.toBe(await contentFingerprint(backward))
    const moved = captureCityContent({
      city: { ...sampleCity('a', 'b'), gold: sampleCity().gold + 1 },
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    })
    expect(await contentFingerprint(moved)).not.toBe(await contentFingerprint(forward))
  })

  it('keeps captured cell order', () => {
    const city = sampleCity()
    city.buildings[0]!.cells = [
      { x: 2, y: 1 },
      { x: 1, y: 1 },
    ]
    const content = captureCityContent({
      city,
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    })
    expect(content.buildings[0]!.cells).toEqual([
      { x: 2, y: 1 },
      { x: 1, y: 1 },
    ])
  })

  it('accepts a historical building type and a negative gold balance', () => {
    const city = sampleCity()
    city.gold = -3
    city.buildings[0]!.kind = 'citadel' as PlacedBuilding['kind']
    const content = captureCityContent({
      city,
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    })
    expect(content.gold).toBe(-3)
    expect(content.buildings[0]!.kind).toBe('citadel')
  })

  it('rejects a schema 1 city that already carries a future field', () => {
    const content = captureCityContent({
      city: sampleCity(),
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
    })
    expect(() => parseCityContent({ ...content, parcels: [] })).toThrow(SnapshotValidationError)
  })

  it('rejects duplicate building ids and a profile on a human capture', () => {
    const city = sampleCity('same', 'same')
    expect(() =>
      captureCityContent({
        city,
        round: 1,
        wins: 0,
        losses: 0,
        rulesVersion: RULES_VERSION,
        balanceFingerprint: BALANCE,
      }),
    ).toThrow(/duplicates/)
    expect(() =>
      createOccurrence({
        occurrenceId: 'occ-1',
        contentId: BALANCE,
        runId: 'run-1',
        capturedAt: '2026-12-07T12:00:00Z',
        origin: { type: 'human', profile: 'generalist' } as never,
        appVersion: '0.0.1',
      }),
    ).toThrow(SnapshotValidationError)
  })

  it('copies the fight summary and drops replay frames', () => {
    const record = battleRecordFromFight({
      battleId: 'battle-1',
      playerOccurrenceId: 'occ-1',
      enemyOccurrenceId: 'occ-2',
      rulesVersion: RULES_VERSION,
      balanceFingerprint: BALANCE,
      seed: null,
      fight: {
        outcome: 'loss',
        endReason: 'keeps',
        duration: 60.4,
        playerKeepDestroyedAt: 10.15,
        enemyKeepDestroyedAt: null,
        loot: 4,
        playerEndGold: 11,
        playerSpawned: 2,
        enemySpawned: 5,
        playerDestroyedIds: ['keep-1'],
        enemyDestroyedIds: [],
        frames: [{ marker: 123456 } as never],
      } as FightResult,
    })
    expect(record.duration).toBe(60.4)
    expect(record.playerKeepDestroyedAt).toBe(10.15)
    expect(record.outcome).toBe('loss')
    expect(record.seed).toBeNull()
    expect(JSON.stringify(record)).not.toContain('frames')
    expect(JSON.stringify(record)).not.toContain('123456')
    expect(() => {
      record.loot = 0
    }).toThrow()
  })

  it('hashes UTF-8 with SHA-256 and fingerprints balance independently of key order', async () => {
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const left = await fingerprintBalance({ b: 1, a: { d: true, c: [1, 2] } })
    const right = await fingerprintBalance({ a: { c: [1, 2], d: true }, b: 1 })
    expect(left).toBe(right)
    expect(left).toHaveLength(64)
    const live = await fingerprintBalance(balance)
    expect(live).toHaveLength(64)
    expect(balanceFingerprint()).not.toBe(live)
  })

  it('uses stable canonical JSON', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: true }] })).toBe('{"a":[2,{"c":true,"d":1}],"b":1}')
    expect(() => canonicalJson({ a: undefined })).toThrow(SnapshotValidationError)
  })
})

function sampleCity(first = 'keep-1', second?: string): City {
  const buildings = [building(first, 0)]
  if (second) buildings.push(building(second, 4))
  return { gold: 40, nextId: 8, buildings, territory: legacySquareTerritory(30) }
}

function building(id: string, x: number): PlacedBuilding {
  return {
    id,
    kind: 'farm',
    x,
    y: 1,
    w: 2,
    h: 2,
    rot: 0,
    facing: 1,
    cells: [
      { x, y: 1 },
      { x: x + 1, y: 1 },
    ],
    scarred: false,
    locked: true,
  }
}
