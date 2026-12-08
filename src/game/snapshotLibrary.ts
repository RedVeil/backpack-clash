import type { GameConfig } from '../config/types'
import { openIndexedDbLibrary, serializeLibraryFile } from '../persistence/index'
import type { SnapshotLibrary } from '../persistence/types'
import { APP_VERSION, BattleRecorder, systemClock } from '../recording/index'
import { RULES_VERSION } from '../snapshot/index'

let opening: Promise<SnapshotLibrary> | null = null

/** One browser database for the page. A failed open can be tried again. */
export function openGameLibrary(): Promise<SnapshotLibrary> {
  if (!opening) {
    opening = openIndexedDbLibrary().catch((error: unknown) => {
      opening = null
      throw error
    })
  }
  return opening
}

export async function gameRecorder(config: GameConfig): Promise<BattleRecorder> {
  const library = await openGameLibrary()
  return new BattleRecorder(library, systemClock(), {
    appVersion: APP_VERSION,
    rulesVersion: RULES_VERSION,
    balanceConfig: config,
  })
}

/** Downloads the current library file. Throws when the database cannot be read. */
export async function downloadSnapshotLibrary(): Promise<void> {
  const library = await openGameLibrary()
  const exportedAt = new Date().toISOString()
  const file = await library.exportLibrary({ appVersion: APP_VERSION, exportedAt })
  const stamp = exportedAt.replace(/[:.]/g, '-')
  downloadTextFile(`backpack-clash-snapshots-${stamp}.json`, serializeLibraryFile(file))
}

function downloadTextFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
