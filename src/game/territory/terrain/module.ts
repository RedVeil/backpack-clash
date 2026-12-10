import type { Coord } from '../../../territory'
import { buildOccupancyIndex } from '../../../territory'
import type { TerrainTable } from '../../../terrain/types'
import type { InteractionContext, InteractionHooks, InteractionModule } from '../interaction'
import {
  buildLegend,
  buildTerrainOverlays,
  inspectTile,
  type OverlayToggles,
  type TileInspection,
} from './terrainLogic'
import './terrain.css'

const VALID_CLEAR = 0xa7d398
const INVALID_CLEAR = 0xe07a5f
const HOVER_INSPECT = 0xf4f1e8

type TerrainContext = InteractionContext<'terrain'>

function renderInspection(panel: HTMLElement, info: TileInspection | null) {
  panel.replaceChildren()
  if (!info) {
    panel.append(Object.assign(document.createElement('p'), {
      className: 'terrain-hint',
      textContent: 'Hover or select an owned tile to inspect terrain.',
    }))
    return
  }
  if (!info.owned) {
    panel.append(Object.assign(document.createElement('p'), {
      className: 'terrain-unowned',
      textContent: `(${info.tile.x}, ${info.tile.y}) is outside your territory. Unowned space is not buildable terrain.`,
    }))
    return
  }
  const title = document.createElement('h2')
  title.className = 'terrain-inspect-title'
  title.textContent = `(${info.tile.x}, ${info.tile.y}) · ${info.terrain}`
  panel.append(title)
  const list = document.createElement('dl')
  list.className = 'terrain-facts'
  const rows: [string, string][] = [
    ['Ownership', `${info.parcelStatus} parcel ${info.parcelId}`],
    ['Construction', info.construction],
    ['Movement', info.movementLabel],
    ['Ranged', info.rangedLabel],
    ['Clearing', info.clearingLabel],
  ]
  if (info.bonusLabel) rows.push(['Terrain bonus', info.bonusLabel])
  if (info.buildingNote) rows.push(['Occupancy', info.buildingNote])
  for (const [term, value] of rows) {
    const dt = document.createElement('dt')
    dt.textContent = term
    const dd = document.createElement('dd')
    dd.textContent = value
    list.append(dt, dd)
  }
  panel.append(list)
}

function mountLegend(root: HTMLElement, table: TerrainTable) {
  root.replaceChildren()
  const heading = document.createElement('h2')
  heading.textContent = 'Terrain legend'
  root.append(heading)
  const list = document.createElement('ul')
  list.className = 'terrain-legend'
  for (const entry of buildLegend(table)) {
    const item = document.createElement('li')
    const swatch = document.createElement('span')
    swatch.className = 'terrain-swatch'
    swatch.style.backgroundColor = entry.color
    const body = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = entry.kind
    body.append(name)
    const detail = document.createElement('ul')
    detail.className = 'terrain-legend-lines'
    for (const line of entry.lines) {
      detail.append(Object.assign(document.createElement('li'), { textContent: line }))
    }
    body.append(detail)
    item.append(swatch, body)
    list.append(item)
  }
  root.append(list)
  const note = document.createElement('p')
  note.className = 'terrain-hint'
  note.textContent = 'Suitability overlays mark terrain only. Multi-tile building placement is validated separately.'
  root.append(note)
}

function mountTools(
  tools: HTMLElement,
  context: TerrainContext,
  toggles: { -readonly [K in keyof OverlayToggles]: boolean },
  onToggle: () => void,
) {
  tools.replaceChildren()
  const inspectBtn = document.createElement('button')
  inspectBtn.type = 'button'
  inspectBtn.textContent = 'Inspect terrain'
  inspectBtn.dataset.mode = 'terrain-inspection'
  const clearBtn = document.createElement('button')
  clearBtn.type = 'button'
  clearBtn.textContent = 'Clear forest'
  clearBtn.dataset.mode = 'terrain-clearing'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.className = 'secondary'
  for (const btn of [inspectBtn, clearBtn]) {
    btn.addEventListener('click', () => {
      context.activate(btn.dataset.mode as 'terrain-inspection' | 'terrain-clearing')
      syncModeButtons(tools, context.mode)
    }, { signal: context.signal })
  }
  cancel.addEventListener('click', () => context.cancel(), { signal: context.signal })
  tools.append(inspectBtn, clearBtn, cancel)

  const overlays = document.createElement('div')
  overlays.className = 'terrain-overlay-toggles'
  overlays.setAttribute('role', 'group')
  overlays.setAttribute('aria-label', 'Terrain overlays')
  const labels: [keyof OverlayToggles, string][] = [
    ['suitability', 'Construction'],
    ['movement', 'Movement'],
    ['ranged', 'Ranged cover'],
    ['economic', 'Economic terrain'],
  ]
  for (const [key, label] of labels) {
    const wrap = document.createElement('label')
    wrap.className = 'terrain-toggle'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = toggles[key]
    input.addEventListener('change', () => {
      toggles[key] = input.checked
      onToggle()
    }, { signal: context.signal })
    wrap.append(input, document.createTextNode(label))
    overlays.append(wrap)
  }
  tools.append(overlays)
  syncModeButtons(tools, context.mode)
}

function syncModeButtons(tools: HTMLElement, mode: string) {
  for (const btn of tools.querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode))
  }
}

const terrainModule: InteractionModule<'terrain'> = {
  id: 'terrain',
  mount(context) {
    let index = buildOccupancyIndex(context.run.city.territory)
    let selected: Coord | null = null
    const toggles = {
      suitability: true,
      movement: false,
      ranged: false,
      economic: false,
    } satisfies OverlayToggles
    const panel = context.mountHud('panel')
    panel.classList.add('terrain-panel')
    const tools = context.mountHud('tools')
    tools.classList.add('terrain-tools-root')

    const publishOverlays = (pointerTile: Coord | null) => {
      const overlays = buildTerrainOverlays(context.run.city.territory, context.run.rules.territory.terrain, toggles)
      if (context.mode === 'terrain-inspection' && pointerTile) {
        overlays.push({ type: 'tiles', cells: [pointerTile], color: HOVER_INSPECT, alpha: 0.22 })
      }
      if (context.mode === 'terrain-clearing' && pointerTile && index.owns(pointerTile.x, pointerTile.y)) {
        const preview = context.evaluate({ type: 'clearTerrain', x: pointerTile.x, y: pointerTile.y })
        const color = preview.legal ? VALID_CLEAR : INVALID_CLEAR
        overlays.push({ type: 'tiles', cells: [pointerTile], color, alpha: 0.4 })
        if (!preview.legal && preview.footprint?.length) {
          overlays.push({ type: 'rejection', tiles: preview.footprint })
        }
      }
      context.preview.replace(overlays)
    }

    const refreshHud = (pointerTile: Coord | null) => {
      mountLegend(panel, context.run.rules.territory.terrain)
      const inspectSection = document.createElement('section')
      inspectSection.className = 'terrain-inspection'
      const inspectHeading = document.createElement('h2')
      inspectHeading.textContent = 'Tile inspection'
      inspectSection.append(inspectHeading)
      const inspectBody = document.createElement('div')
      inspectSection.append(inspectBody)
      panel.append(inspectSection)
      const target = selected ?? pointerTile
      renderInspection(inspectBody, target ? inspectTile(context.run, target, index) : null)
      publishOverlays(pointerTile)
      syncModeButtons(tools, context.mode)
    }

    mountTools(tools, context, toggles, () => publishOverlays(context.pointer?.tile ?? null))
    context.activate('terrain-inspection')

    const hooks: InteractionHooks<'terrain'> = {
      onEnter(mode) {
        context.status(mode === 'terrain-clearing'
          ? 'Click a forest tile to clear it. Camera gestures will not clear terrain.'
          : null)
        refreshHud(context.pointer?.tile ?? null)
      },
      onExit() {
        context.status(null)
        context.preview.clear()
      },
      onPointer(pointer) {
        if (!pointer) {
          publishOverlays(null)
          return
        }
        if (context.mode === 'terrain-clearing') {
          const preview = context.evaluate({ type: 'clearTerrain', x: pointer.tile.x, y: pointer.tile.y })
          context.status(preview.legal
            ? `Clear for ${Math.abs(preview.goldDelta ?? 0)} gold — click to confirm`
            : preview.message ?? 'Cannot clear this tile')
        }
        refreshHud(pointer.tile)
      },
      onClick(pointer) {
        if (context.mode === 'terrain-inspection') {
          if (!index.owns(pointer.tile.x, pointer.tile.y)) {
            selected = null
            context.select(null)
            context.status('That tile is not owned.')
            refreshHud(pointer.tile)
            return
          }
          selected = { ...pointer.tile }
          context.select({ type: 'tile', tile: selected })
          refreshHud(pointer.tile)
          return
        }
        if (context.mode === 'terrain-clearing') {
          const preview = context.evaluate({ type: 'clearTerrain', x: pointer.tile.x, y: pointer.tile.y })
          if (!preview.legal) {
            context.status(preview.message ?? 'Cannot clear this tile')
            publishOverlays(pointer.tile)
            return
          }
          const result = context.execute({ type: 'clearTerrain', x: pointer.tile.x, y: pointer.tile.y })
          if (!result.ok) context.status(result.message)
          else {
            selected = null
            context.select(null)
            context.status(`Cleared (${pointer.tile.x}, ${pointer.tile.y})`)
          }
        }
      },
      onRunChange(run) {
        index = buildOccupancyIndex(run.city.territory)
        if (selected && !index.owns(selected.x, selected.y)) selected = null
        refreshHud(context.pointer?.tile ?? null)
      },
    }
    refreshHud(null)
    return hooks
  },
}

export default terrainModule