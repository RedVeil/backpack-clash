import { tileCount, territoryBounds } from '../../../territory'
import type { RunState } from '../../../sim/types'
import type { PlayUiState } from './lifecycle'
import { ensurePlayLayoutStyles } from './playLayoutStyles'

export type PlayHudSnapshot = PlayUiState & {
  readonly run: RunState
  readonly recordingDetail: string
}

export function createPlayHud(actions: {
  onReady(): void
  onNewRun(): void
  onExplorer(): void
}, signal?: AbortSignal) {
  if (signal) ensurePlayLayoutStyles(signal)

  const root = document.createElement('div')
  root.className = 'territory-ui territory-play'
  const header = document.createElement('header')
  header.className = 'bar top-bar territory-bar territory-play-bar'

  const heading = document.createElement('h1')
  heading.textContent = 'Procedural play'

  const runInfo = document.createElement('span')
  runInfo.className = 'territory-play-run'

  const territorySummary = document.createElement('span')
  territorySummary.className = 'territory-summary'

  const tools = document.createElement('div')
  tools.className = 'tools territory-tools territory-play-tools'

  const fit = document.createElement('button')
  fit.type = 'button'
  fit.textContent = 'Fit territory'
  const pan = document.createElement('button')
  pan.type = 'button'
  pan.textContent = 'Pan mode'
  pan.setAttribute('aria-pressed', 'false')

  const cameraActions = document.createElement('div')
  cameraActions.className = 'territory-play-camera'
  cameraActions.append(fit, pan)

  const playActions = document.createElement('div')
  playActions.className = 'territory-play-actions'
  const ready = document.createElement('button')
  ready.type = 'button'
  ready.className = 'primary'
  ready.textContent = 'Ready'
  const newRun = document.createElement('button')
  newRun.type = 'button'
  newRun.className = 'secondary'
  newRun.textContent = 'New run'
  const explorer = document.createElement('a')
  explorer.href = `${location.pathname}${location.search}#explorer`
  explorer.textContent = 'Snapshot Explorer'
  playActions.append(ready, newRun, explorer)

  const recording = document.createElement('div')
  recording.className = 'territory-play-recording'
  recording.role = 'status'

  const status = document.createElement('div')
  status.className = 'territory-status'
  status.role = 'status'

  const help = document.createElement('span')
  help.className = 'territory-help'
  help.textContent = 'Scroll to zoom · Right-drag to pan · Esc cancels tools'

  const body = document.createElement('div')
  body.className = 'territory-play-body'

  const panels = document.createElement('div')
  panels.className = 'territory-panels territory-play-panels'

  const sidebarHost = document.createElement('div')
  sidebarHost.className = 'territory-play-sidebar-host'

  body.append(panels, sidebarHost)
  header.append(heading, runInfo, territorySummary, cameraActions, tools, playActions, help, recording, status)
  root.append(header, body)
  document.getElementById('hud')!.append(root)

  ready.addEventListener('click', () => actions.onReady())
  newRun.addEventListener('click', () => actions.onNewRun())

  const slots = new Map<string, Map<'tools' | 'panel', HTMLElement>>()

  function setModuleInteractionLocked(locked: boolean) {
    tools.inert = locked
    panels.inert = locked
    sidebarHost.inert = locked
  }

  return {
    root,
    header,
    body,
    fit,
    pan,
    panels,
    tools,
    sidebarHost,
    ready,
    newRun,
    mount(owner: string, slot: 'tools' | 'panel'): HTMLElement {
      const owned = slots.get(owner) ?? new Map()
      const existing = owned.get(slot)
      if (existing) return existing
      const node = document.createElement('div')
      node.className = slot === 'tools'
        ? 'tools territory-module-tools territory-play-module-tools'
        : 'territory-module-panel territory-play-module-panel'
      node.dataset.territoryModule = owner
      const parent = slot === 'tools' ? tools : panels
      parent.append(node)
      owned.set(slot, node)
      slots.set(owner, owned)
      return node
    },
    unmount(owner: string) {
      for (const node of slots.get(owner)?.values() ?? []) node.remove()
      slots.delete(owner)
    },
    update(snapshot: PlayHudSnapshot) {
      const { run } = snapshot
      runInfo.textContent = `Round ${run.round} · ${run.city.gold} gold · W ${run.wins} / L ${run.losses}`
      fit.textContent = run.city.territory.map ? 'Fit full map' : 'Fit territory'
      const bounds = territoryBounds(run.city.territory)
      territorySummary.textContent = bounds
        ? `${tileCount(run.city.territory)} tiles · origin (${bounds.x}, ${bounds.y})`
        : ''
      for (const id of ['market', 'terrain'] as const) {
        for (const slot of slots.get(id)?.values() ?? []) slot.hidden = true
      }
      for (const slot of slots.get('buildings')?.values() ?? []) slot.hidden = false
      ready.textContent = snapshot.readyLabel
      ready.disabled = !snapshot.readyEnabled
      newRun.disabled = !snapshot.newRunEnabled
      recording.textContent = snapshot.recordingDetail
      root.dataset.locked = snapshot.editingAllowed ? 'false' : 'true'
      setModuleInteractionLocked(!snapshot.editingAllowed)
    },
    status(message: string | null) { status.textContent = message ?? '' },
    dispose() { root.remove() },
  }
}