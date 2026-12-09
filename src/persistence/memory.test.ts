import { describe, expect, it } from 'vitest'
import { SnapshotStorageError } from '../snapshot/errors'
import { captureCityContent, contentFingerprint, createOccurrence, fingerprintBalance, RULES_VERSION } from '../snapshot/index'
import { bindSnapshotLibraryContract } from './library.contract'
import { createMemoryDatabase, openMemoryLibrary } from './index'
import { legacySquareTerritory } from '../territory/legacy'

const CONFIG = { id: 'balance-a', stipend: 12 }
const BALANCE = fingerprintBalance(CONFIG)

bindSnapshotLibraryContract('memory snapshot library', () => {
  const database = createMemoryDatabase()
  const persistFault = { failNext: false }
  return {
    open: async () => openMemoryLibrary(database, { persistFault }),
    failNextPersist: () => {
      persistFault.failNext = true
    },
  }
})

describe('memory database corruption', () => {
  it('does not replace a stored city whose id does not match its body', async () => {
    const database = createMemoryDatabase()
    const library = openMemoryLibrary(database)
    const content = captureCityContent({
      city: {
        territory: legacySquareTerritory(30),
        gold: 10,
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
    const contentId = await contentFingerprint(content)
    database.contents.set(contentId, { ...structuredClone(content), gold: 99 })
    const occurrence = createOccurrence({
      occurrenceId: 'occ-1',
      contentId,
      runId: 'run-1',
      capturedAt: '2026-12-07T12:00:00Z',
      origin: { type: 'human' },
      appVersion: '0.0.1',
    })
    await expect(library.commitSnapshot(content, occurrence, CONFIG)).rejects.toBeInstanceOf(SnapshotStorageError)
    expect(database.contents.get(contentId)?.gold).toBe(99)
    await expect(library.getContent(contentId)).rejects.toBeInstanceOf(SnapshotStorageError)
    await library.close()
  })

  it('does not read or replace records a later commit does not name', async () => {
    const database = createMemoryDatabase()
    const library = openMemoryLibrary(database)
    const first = await save(library, 10, 'occ-a')
    const keptCity = database.contents.get(first.contentId)
    const keptOccurrence = database.occurrences.get('occ-a')
    const keptBalance = database.balances.get(BALANCE)
    database.reads.length = 0
    database.writes.length = 0
    const second = await save(library, 20, 'occ-b')
    expect(database.contents.get(first.contentId)).toBe(keptCity)
    expect(database.occurrences.get('occ-a')).toBe(keptOccurrence)
    expect(database.balances.get(BALANCE)).toBe(keptBalance)
    expect(database.writes.map((write) => write.key).sort()).toEqual([second.contentId, 'occ-b'].sort())
    expect(database.reads.map((read) => read.key)).not.toContain(first.contentId)
    expect(database.reads.map((read) => read.key)).not.toContain('occ-a')
    expect(database.writes.map((write) => write.key)).not.toContain(BALANCE)
    await library.close()
  })
})

async function save(library: ReturnType<typeof openMemoryLibrary>, gold: number, occurrenceId: string) {
  const content = captureCityContent({
    city: {
      territory: legacySquareTerritory(30),
      gold,
      nextId: 2,
      buildings: [
        {
          id: 'keep-1',
          kind: 'keep',
          x: gold,
          y: 0,
          w: 1,
          h: 1,
          rot: 0,
          facing: 0,
          cells: [{ x: gold, y: 0 }],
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
  const contentId = contentFingerprint(content)
  const occurrence = createOccurrence({
    occurrenceId,
    contentId,
    runId: 'run-1',
    capturedAt: '2026-12-07T12:00:00Z',
    origin: { type: 'human' },
    appVersion: '0.0.1',
  })
  await library.commitSnapshot(content, occurrence, CONFIG)
  return { contentId }
}
