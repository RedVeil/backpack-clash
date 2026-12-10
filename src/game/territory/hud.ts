import { tileCount, territoryBounds } from '../../territory'
import type { RunState } from '../../sim/types'
import type { TerritoryFixture } from './fixtures'
import type { HudSlot, ModuleId } from './interaction'

export function createTerritoryHud(fixture: TerritoryFixture) {
  const root = document.createElement('div')
  root.className = 'territory-ui'
  const header = document.createElement('header')
  header.className = 'bar top-bar territory-bar'
  const heading = document.createElement('h1')
  heading.textContent = 'Procedural territory'
  const fixtures = document.createElement('nav')
  fixtures.className = 'territory-fixtures'
  fixtures.setAttribute('aria-label', 'Territory fixtures')
  for (const [id, title] of [['small', 'Small start'], ['expanded', 'Expanded']] as const) {
    const link = document.createElement('a')
    const params = new URLSearchParams(location.search)
    params.set('procedural-territory', id)
    link.href = `?${params}`
    link.textContent = title
    if (id === fixture) link.setAttribute('aria-current', 'page')
    fixtures.append(link)
  }
  const summary = document.createElement('span')
  summary.className = 'territory-summary'
  const tools = document.createElement('div')
  tools.className = 'tools territory-tools'
  const fit = document.createElement('button')
  fit.textContent = 'Fit territory'
  const pan = document.createElement('button')
  pan.textContent = 'Pan mode'
  pan.setAttribute('aria-pressed', 'false')
  const help = document.createElement('span')
  help.className = 'territory-help'
  help.textContent = 'Scroll to zoom · Drag with right mouse to pan'
  const status = document.createElement('div')
  status.className = 'territory-status'
  status.role = 'status'
  tools.append(fit, pan)
  const panels = document.createElement('div')
  panels.className = 'territory-panels'
  header.append(heading, fixtures, summary, tools, help, status)
  root.append(header, panels)
  document.getElementById('hud')!.append(root)

  const slots = new Map<ModuleId, Map<HudSlot, HTMLElement>>()
  return {
    root, header, fit, pan,
    update({ city }: RunState) {
      const bounds = territoryBounds(city.territory)
      summary.textContent = bounds
        ? `${tileCount(city.territory)} owned tiles · ${bounds.w} × ${bounds.h} · Origin (${bounds.x}, ${bounds.y})`
        : '0 owned tiles'
    },
    status(message: string | null) { status.textContent = message ?? '' },
    mount(owner: ModuleId, slot: HudSlot): HTMLElement {
      const owned = slots.get(owner) ?? new Map<HudSlot, HTMLElement>()
      const existing = owned.get(slot)
      if (existing) return existing
      const node = document.createElement('div')
      node.className = slot === 'tools' ? 'tools territory-module-tools' : 'territory-module-panel'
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
    dispose() { root.remove() },
  }
}
