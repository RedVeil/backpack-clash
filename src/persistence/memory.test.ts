import { describe, expect, it } from 'vitest'
import { SnapshotStorageError } from '../snapshot/errors'
import { captureCityContent, contentFingerprint, createOccurrence, RULES_VERSION } from '../snapshot/index'
import { bindSnapshotLibraryContract } from './library.contract'
import { createMemoryDatabase, openMemoryLibrary } from './index'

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
      balanceFingerprint: 'a'.repeat(64),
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
    await expect(library.commitSnapshot(content, occurrence)).rejects.toBeInstanceOf(SnapshotStorageError)
    expect(database.contents.get(contentId)?.gold).toBe(99)
    await expect(library.getContent(contentId)).rejects.toBeInstanceOf(SnapshotStorageError)
    await library.close()
  })
})
