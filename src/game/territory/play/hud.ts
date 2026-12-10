import { tileCount, territoryBounds } from '../../../territory'
import type { RunState } from '../../../sim/types'
import type { ModuleId } from '../interaction'
import type { PlayUiState } from './lifecycle'

export type PlayHudSnapshot = PlayUiState & {
  readonly run: RunState
  readonly activeModule: ModuleId
  readonly recordingDetail: string
}

export function createPlayHud(onModule: (id: ModuleId) => void, actions: {
  onReady(): void
  onNewRun(): void
  onExplorer(): void
}) {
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

  const moduleTabs = document.createElement('nav')
  moduleTabs.className = 'territory-play-tabs'
  moduleTabs.setAttribute('aria-label', 'Territory tools')
  const tabButtons = new Map<ModuleId, HTMLButtonElement>()
  for (const [id, label] of [
    ['buildings', 'Buildings'],
    ['market', 'Land'],
    ['terrain', 'Terrain'],
  ] as const) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.textContent = label
    btn.dataset.module = id
    btn.addEventListener('click', () => onModule(id))
    moduleTabs.append(btn)
    tabButtons.set(id, btn)
  }

  const tools = document.createElement('div')
  tools.className = 'tools territory-tools territory-play-tools'

  const fit = document.createElement('button')
  fit.type = 'button'
  fit.textContent = 'Fit territory'
  const pan = document.createElement('button')
  pan.type = 'button'
  pan.textContent = 'Pan mode'
  pan.setAttribute('aria-pressed', 'false')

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
  explorer.href = `${location.pathname}#explorer`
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

  const panels = document.createElement('div')
  panels.className = 'territory-panels territory-play-panels'

  header.append(heading, runInfo, territorySummary, moduleTabs, tools, playActions, help, recording, status)
  root.append(header, panels)
  document.getElementById('hud')!.append(root)

  ready.addEventListener('click', () => actions.onReady())
  newRun.addEventListener('click', () => actions.onNewRun())

  const slots = new Map<ModuleId, Map<'tools' | 'panel', HTMLElement>>()

  function setModuleControlsEnabled(editingAllowed: boolean) {
    for (const el of root.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
      '.territory-play-module-panel button, .territory-play-module-panel input, '
      + '.territory-play-module-tools button, .territory-play-module-tools input',
    )) {
      el.disabled = !editingAllowed
    }
  }

  return {
    root,
    header,
    fit,
    pan,
    panels,
    tools,
    ready,
    newRun,
    mount(owner: ModuleId, slot: 'tools' | 'panel'): HTMLElement {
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
    unmount(owner: ModuleId) {
      for (const node of slots.get(owner)?.values() ?? []) node.remove()
      slots.delete(owner)
    },
    update(snapshot: PlayHudSnapshot) {
      const { run } = snapshot
      runInfo.textContent = `Round ${run.round} · ${run.city.gold} gold · W ${run.wins} / L ${run.losses}`
      const bounds = territoryBounds(run.city.territory)
      territorySummary.textContent = bounds
        ? `${tileCount(run.city.territory)} tiles · origin (${bounds.x}, ${bounds.y})`
        : ''
      for (const [id, btn] of tabButtons) {
        btn.disabled = !snapshot.moduleTabsEnabled
        btn.setAttribute('aria-pressed', String(id === snapshot.activeModule))
      }
      for (const id of ['buildings', 'market', 'terrain'] as const) {
        const show = id === snapshot.activeModule
        for (const slot of slots.get(id)?.values() ?? []) {
          slot.hidden = !show
        }
      }
      ready.textContent = snapshot.readyLabel
      ready.disabled = !snapshot.readyEnabled
      newRun.disabled = !snapshot.newRunEnabled
      recording.textContent = snapshot.recordingDetail
      root.dataset.locked = snapshot.editingAllowed ? 'false' : 'true'
      setModuleControlsEnabled(snapshot.editingAllowed)
    },
    status(message: string | null) { status.textContent = message ?? '' },
    dispose() { root.remove() },
  }
}