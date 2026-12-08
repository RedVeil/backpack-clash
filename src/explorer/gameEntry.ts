import { openGameLibrary } from '../game/snapshotLibrary'
import { APP_VERSION } from '../recording/version'
import { escapeHtml } from './html'
import { mountSnapshotExplorer, type ExplorerController } from './mount'

let controller: ExplorerController | null = null
let pending: Promise<void> | null = null
let ignoreHash = false

/** Opens the explorer from the HUD or from `#explorer`. Safe to call more than once. */
export function openSnapshotExplorer(): Promise<void> {
  reveal()
  if (controller) return controller.reload()
  if (!pending) pending = start().finally(() => {
    pending = null
  })
  return pending
}

export function installGameExplorer(): void {
  window.addEventListener('hashchange', () => {
    if (ignoreHash) {
      ignoreHash = false
      return
    }
    if (location.hash === '#explorer') {
      void openSnapshotExplorer()
      return
    }
    if (document.body.dataset.screen === 'explorer') hide()
  })
  const params = new URLSearchParams(location.search)
  if (location.hash === '#explorer' || params.get('explorer') === '1') {
    void openSnapshotExplorer()
  }
}

async function start(): Promise<void> {
  const root = ensureRoot()
  root.innerHTML = '<p data-state="loading">Opening the snapshot library…</p>'
  try {
    const library = await openGameLibrary()
    if (document.body.dataset.screen !== 'explorer') return
    controller = mountSnapshotExplorer({
      root,
      library,
      appVersion: APP_VERSION,
      onClose: requestClose,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The snapshot library did not open.'
    root.innerHTML = `<p data-state="error">The snapshot library did not open.</p><p>${escapeHtml(message)}</p>`
  }
}

function requestClose(): void {
  if (location.hash === '#explorer') {
    ignoreHash = true
    location.hash = ''
  }
  hide()
}

function reveal(): void {
  const root = ensureRoot()
  root.hidden = false
  document.body.dataset.screen = 'explorer'
  if (location.hash !== '#explorer') {
    ignoreHash = true
    location.hash = 'explorer'
  }
}

function hide(): void {
  const root = document.getElementById('explorer')
  if (root) root.hidden = true
  if (document.body.dataset.screen === 'explorer') document.body.dataset.screen = 'game'
}

function ensureRoot(): HTMLElement {
  const existing = document.getElementById('explorer')
  if (existing) return existing
  const root = document.createElement('div')
  root.id = 'explorer'
  root.hidden = true
  document.getElementById('app')?.appendChild(root)
  return root
}
