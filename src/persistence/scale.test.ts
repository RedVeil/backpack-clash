import { describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { captureCityContent, contentFingerprint, createOccurrence, fingerprintBalance, RULES_VERSION } from '../snapshot/index'
import { createMemoryDatabase, openIndexedDbLibrary, openMemoryLibrary, type SnapshotLibrary } from './index'
import { legacySquareTerritory } from '../territory/legacy'

const CONFIG = { id: 'scale', stipend: 12 }
const BALANCE = fingerprintBalance(CONFIG)
const SIZES = [100, 1_000, 10_000] as const

describe('snapshot persistence scale', () => {
  for (const count of SIZES) {
    it(`memory stores and reads ${count} snapshots`, async () => {
      const library = openMemoryLibrary(createMemoryDatabase())
      try {
        await measure('memory', count, library)
      } finally {
        await library.close()
      }
    }, 180_000)

    it(`IndexedDB stores and reads ${count} snapshots`, async () => {
      const library = await openIndexedDbLibrary({ factory: new IDBFactory(), name: `scale-${count}` })
      try {
        await measure('indexeddb', count, library)
      } finally {
        await library.close()
      }
    }, 180_000)
  }
})

async function measure(adapter: string, count: number, library: SnapshotLibrary): Promise<void> {
  const ids: string[] = []
  const commitStarted = performance.now()
  for (let index = 0; index < count; index += 1) {
    const content = city(index)
    const contentId = contentFingerprint(content)
    ids.push(contentId)
    await library.commitSnapshot(
      content,
      createOccurrence({
        occurrenceId: `occ-${index}`,
        contentId,
        runId: 'run-scale',
        capturedAt: '2026-12-07T12:00:00Z',
        origin: index % 5 === 0 ? { type: 'scripted', agent: 'rival-0' } : { type: 'human' },
        appVersion: '0.0.1',
      }),
      CONFIG,
    )
  }
  const commitMs = performance.now() - commitStarted
  const readStarted = performance.now()
  const last = await library.getContent(ids[count - 1]!)
  const readMs = performance.now() - readStarted
  const queryStarted = performance.now()
  const entries = await library.query({ runId: 'run-scale' })
  const queryMs = performance.now() - queryStarted
  expect(last?.gold).toBe(count - 1)
  expect((await library.getContent(ids[0]!))?.gold).toBe(0)
  expect(entries).toHaveLength(count)
  expect(await library.getBalance(BALANCE)).toMatchObject({ fingerprint: BALANCE, config: CONFIG })
  console.info(
    `SNAPSHOT_SCALE adapter=${adapter} count=${count} commitMs=${commitMs.toFixed(1)} readMs=${readMs.toFixed(1)} queryMs=${queryMs.toFixed(1)}`,
  )
}

function city(gold: number) {
  return captureCityContent({
    city: {
      territory: legacySquareTerritory(30),
      gold,
      nextId: 2,
      buildings: [
        {
          id: gold % 2 === 0 ? 'keep-1' : 'farm-1',
          kind: 'farm',
          x: gold % 50,
          y: 1,
          w: 2,
          h: 2,
          rot: 0,
          facing: 1,
          cells: [
            { x: gold % 50, y: 1 },
            { x: (gold % 50) + 1, y: 1 },
          ],
          scarred: false,
          locked: true,
        },
      ],
    },
    round: 1 + (gold % 7),
    wins: gold % 3,
    losses: gold % 2,
    rulesVersion: RULES_VERSION,
    balanceFingerprint: BALANCE,
  })
}
