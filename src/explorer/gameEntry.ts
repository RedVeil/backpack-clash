import type { SnapshotLibrary } from '../persistence/types'
import { openGameLibrary } from '../game/snapshotLibrary'
import { APP_VERSION } from '../recording/version'
import { eventButton } from './events'
import { escapeHtml } from './html'
import { mountSnapshotExplorer, type ExplorerController } from './mount'

const failureListeners = new WeakMap<object, (event: Event) => void>()

export type ExplorerOpenHost = {
  root: HTMLElement
  openLibrary: () => Promise<SnapshotLibrary>
  isActive: () => boolean
  appVersion: string
  onClose: () => void
  now?: () => string
}

/**
 * Opens the library into `root`. A failed open leaves no controller, so the next
 * call tries `openLibrary` again. Retry and Back to game are on the failure screen.
 */
export function createExplorerOpener(host: ExplorerOpenHost): {
  open: () => Promise<void>
  unmount: () => void
} {
  let view: ExplorerController | null = null
  let pending: Promise<void> | null = null

  function open(): Promise<void> {
    if (view) return view.reload()
    if (!pending) {
      pending = start().finally(() => {
        pending = null
      })
    }
    return pending
  }

  function unmount(): void {
    clearFailureListener(host.root)
    view?.unmount()
    view = null
  }

  async function start(): Promise<void> {
    clearFailureListener(host.root)
    host.root.innerHTML = '<p data-state="loading">Opening the snapshot library…</p>'
    try {
      const library = await host.openLibrary()
      if (!host.isActive()) return
      clearFailureListener(host.root)
      view = mountSnapshotExplorer({
        root: host.root,
        library,
        appVersion: host.appVersion,
        onClose: host.onClose,
        now: host.now,
      })
    } catch (error) {
      view = null
      if (!host.isActive()) return
      const message = error instanceof Error ? error.message : 'The snapshot library did not open.'
      showOpenFailure(host.root, message, {
        retry: () => {
          void open()
        },
        close: host.onClose,
      })
    }
  }

  return { open, unmount }
}

let opener: ReturnType<typeof createExplorerOpener> | null = null
let ignoreHash = false

/** Opens the explorer from the HUD or from `#explorer`. Safe to call more than once. */
export function openSnapshotExplorer(): Promise<void> {
  reveal()
  return gameOpener().open()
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

function gameOpener(): ReturnType<typeof createExplorerOpener> {
  if (!opener) {
    opener = createExplorerOpener({
      root: ensureRoot(),
      openLibrary: openGameLibrary,
      isActive: () => document.body.dataset.screen === 'explorer',
      appVersion: APP_VERSION,
      onClose: requestClose,
    })
  }
  return opener
}

function requestClose(): void {
  clearFailureListener(ensureRoot())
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

function showOpenFailure(root: HTMLElement, message: string, actions: { retry: () => void; close: () => void }): void {
  clearFailureListener(root)
  root.innerHTML = `
    <p data-state="error">The snapshot library did not open.</p>
    <p>${escapeHtml(message)}</p>
    <div class="tools">
      <button type="button" data-action="retry">Retry</button>
      <button type="button" data-action="close">Back to game</button>
    </div>
  `
  const onClick = (event: Event) => {
    const button = eventButton(event)
    if (!button) return
    if (button.dataset.action === 'retry') actions.retry()
    if (button.dataset.action === 'close') {
      clearFailureListener(root)
      actions.close()
    }
  }
  failureListeners.set(root, onClick)
  root.addEventListener('click', onClick)
}

function clearFailureListener(root: object): void {
  const previous = failureListeners.get(root)
  if (!previous) return
  if ('removeEventListener' in root && typeof root.removeEventListener === 'function') {
    root.removeEventListener('click', previous)
  }
  failureListeners.delete(root)
}
