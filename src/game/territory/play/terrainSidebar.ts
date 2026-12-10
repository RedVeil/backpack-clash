import { ensurePlayLayoutStyles } from './playLayoutStyles'

export type TerrainSidebarShell = {
  readonly root: HTMLElement
  readonly body: HTMLElement
  readonly toggle: HTMLButtonElement
  collapsed(): boolean
  setCollapsed(collapsed: boolean): void
}

export function mountTerrainSidebarShell(signal: AbortSignal, onResize: () => void): TerrainSidebarShell {
  ensurePlayLayoutStyles(signal)
  const root = document.createElement('aside')
  root.className = 'territory-play-terrain-sidebar'
  root.dataset.terrainSidebar = 'true'

  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'territory-play-terrain-sidebar-toggle'
  toggle.setAttribute('aria-expanded', 'true')
  toggle.title = 'Terrain legend and overlays'
  toggle.textContent = 'Terrain'

  const body = document.createElement('div')
  body.className = 'territory-play-terrain-sidebar-body'
  root.append(toggle, body)

  let collapsed = false
  const apply = () => {
    root.dataset.collapsed = collapsed ? 'true' : 'false'
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
    body.hidden = collapsed
    onResize()
  }

  toggle.addEventListener('click', (event) => {
    event.stopPropagation()
    collapsed = !collapsed
    apply()
  }, { signal })
  root.addEventListener('pointerdown', (event) => event.stopPropagation(), { signal })
  root.addEventListener('click', (event) => event.stopPropagation(), { signal })

  return {
    root,
    body,
    toggle,
    collapsed: () => collapsed,
    setCollapsed(next) {
      collapsed = next
      apply()
    },
  }
}