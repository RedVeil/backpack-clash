import { buildOccupancyIndex, ownedTiles, type Coord, type Territory } from '../../../territory'
import type { TerrainTable } from '../../../terrain/types'
import type { InteractionContext, InteractionHooks, InteractionModule, InteractionMode } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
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

const TERRAIN_MODES = ['terrain-inspection', 'terrain-clearing'] as const
type TerrainMode = (typeof TERRAIN_MODES)[number]

type TerrainContext = InteractionContext<'terrain'>

function terrainActive(mode: InteractionMode): mode is TerrainMode {
  return (TERRAIN_MODES as readonly string[]).includes(mode)
}

function territorySnapshot(territory: Territory): string {
  return ownedTiles(territory).map((t) => `${t.x},${t.y}:${t.terrain}`).join(';')
}

function toggleKey(toggles: OverlayToggles): string {
  return [toggles.suitability, toggles.movement, toggles.ranged, toggles.economic].map(String).join('|')
}

function renderInspection(container: HTMLElement, info: TileInspection | null) {
  container.replaceChildren()
  if (!info) {
    container.append(Object.assign(document.createElement('p'), {
      className: 'terrain-hint',
      textContent: 'Hover or select a tile to inspect terrain.',
    }))
    return
  }
  if (!info.owned) {
    container.append(Object.assign(document.createElement('p'), {
      className: 'terrain-unowned',
      textContent: info.mapTile
        ? `(${info.tile.x}, ${info.tile.y}) · ${info.mapTile.terrain} · ${info.mapTile.state === 'neutral' ? 'Permanent neutral territory' : 'Locked land'}`
        : `(${info.tile.x}, ${info.tile.y}) is outside your territory. Unowned space is not buildable terrain.`,
    }))
    return
  }
  const title = document.createElement('h3')
  title.className = 'terrain-inspect-title'
  title.textContent = `(${info.tile.x}, ${info.tile.y}) · ${info.terrain}`
  container.append(title)
  const list = document.createElement('dl')
  list.className = 'terrain-facts'
  const rows: [string, string][] = [
    ['Ownership', info.fullMap ? 'Owned' : `${info.parcelStatus} parcel ${info.parcelId}`],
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
  container.append(list)
}

function paintLegend(root: HTMLElement, table: TerrainTable) {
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
  procedural: boolean,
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
  cancel.hidden = procedural
  for (const btn of procedural ? [clearBtn] : [inspectBtn, clearBtn]) {
    btn.addEventListener('click', () => {
      context.activate(btn.dataset.mode as TerrainMode)
    }, { signal: context.signal })
  }
  cancel.addEventListener('click', () => context.cancel(), { signal: context.signal })
  if (procedural) {
    tools.append(clearBtn, cancel)
    cancel.hidden = true
    cancel.dataset.proceduralCancel = 'true'
  } else tools.append(inspectBtn, clearBtn, cancel)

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
    input.dataset.toggle = key
    input.addEventListener('change', () => {
      toggles[key] = input.checked
      onToggle()
    }, { signal: context.signal })
    wrap.append(input, document.createTextNode(label))
    overlays.append(wrap)
  }
  tools.append(overlays)
}

function syncModeButtons(tools: HTMLElement, mode: InteractionMode) {
  if (typeof tools.querySelector !== 'function') return
  for (const btn of tools.querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode))
  }
}

const terrainModule: InteractionModule<'terrain'> = {
  id: 'terrain',
  mount(context) {
    const proceduralPlay = context.playUi?.proceduralPlay ?? false
    const sidebarBody = proceduralPlay
      ? context.playUi!.sidebarHost.querySelector('.territory-play-terrain-sidebar-body')
      : null
    if (proceduralPlay && !(sidebarBody instanceof HTMLElement)) {
      throw new Error('Procedural play terrain sidebar body is missing.')
    }

    let index = buildOccupancyIndex(context.run.city.territory)
    let selected: Coord | null = null
    let legendTable: TerrainTable | null = null
    let baseOverlayKey = ''
    let cachedBaseOverlays: readonly TerritoryOverlay[] = []
    let cachedClearTile = ''
    let cachedClearPreview: ReturnType<TerrainContext['evaluate']> | null = null
    let activeTerrainMode: TerrainMode | null = null
    const toggles = (proceduralPlay
      ? { suitability: false, movement: false, ranged: false, economic: false }
      : { suitability: true, movement: false, ranged: false, economic: false }) satisfies OverlayToggles

    const panel = proceduralPlay
      ? Object.assign(document.createElement('div'), { className: 'terrain-panel' })
      : context.mountHud('panel')
    panel.classList.add('terrain-panel')
    if (proceduralPlay) sidebarBody!.append(panel)

    const legendRoot = document.createElement('section')
    legendRoot.className = 'terrain-legend-wrap'
    const inspectBody = document.createElement('div')
    inspectBody.className = 'terrain-inspect-body'
    const inspectSection = document.createElement('section')
    inspectSection.className = 'terrain-inspection'
    inspectSection.append(
      Object.assign(document.createElement('h2'), { textContent: 'Tile inspection' }),
      inspectBody,
    )
    panel.append(legendRoot, inspectSection)

    const tools = proceduralPlay ? document.createElement('div') : context.mountHud('tools')
    tools.classList.add('terrain-tools-root')
    if (proceduralPlay) panel.append(tools)

    const syncRunCaches = (run: TerrainContext['run']) => {
      const table = run.rules.territory.terrain
      if (legendTable !== table) {
        paintLegend(legendRoot, table)
        if (run.city.territory.map) {
          legendRoot.append(Object.assign(document.createElement('p'), {
            className: 'terrain-hint',
            textContent: 'Outlined land is owned. Dimmed tiles are locked. Hatched terrain is permanently neutral.',
          }))
        }
        legendTable = table
      }
      const overlayKey = `${territorySnapshot(run.city.territory)}|${toggleKey(toggles)}`
      if (overlayKey !== baseOverlayKey) {
        cachedBaseOverlays = buildTerrainOverlays(run.city.territory, table, toggles)
        baseOverlayKey = overlayKey
      }
    }

    const inspectionTarget = (pointerTile: Coord | null): Coord | null => pointerTile ?? selected

    const updateInspection = (pointerTile: Coord | null) => {
      const target = inspectionTarget(pointerTile)
      renderInspection(inspectBody, target ? inspectTile(context.run, target, index) : null)
    }

    const clearPreviewAt = (pointerTile: Coord) => {
      const key = `${pointerTile.x},${pointerTile.y}`
      if (key !== cachedClearTile) {
        cachedClearTile = key
        cachedClearPreview = context.evaluate({ type: 'clearTerrain', x: pointerTile.x, y: pointerTile.y })
      }
      return cachedClearPreview!
    }

    const transientOverlays = (pointerTile: Coord | null): TerritoryOverlay[] => {
      if (!terrainActive(context.mode) || !pointerTile) return []
      if (context.mode === 'terrain-inspection') {
        return [{ type: 'tiles', cells: [pointerTile], color: HOVER_INSPECT, alpha: 0.22 }]
      }
      if (!index.owns(pointerTile.x, pointerTile.y)) return []
      const preview = clearPreviewAt(pointerTile)
      const overlays: TerritoryOverlay[] = [{
        type: 'tiles',
        cells: [pointerTile],
        color: preview.legal ? VALID_CLEAR : INVALID_CLEAR,
        alpha: 0.4,
      }]
      if (!preview.legal && preview.footprint?.length) {
        overlays.push({ type: 'rejection', tiles: preview.footprint })
      }
      return overlays
    }

    const terrainOwnsInput = () => activeTerrainMode !== null

    const publishOverlays = (pointerTile: Coord | null) => {
      syncRunCaches(context.run)
      if (proceduralPlay && !terrainOwnsInput()) {
        context.preview.replace([...cachedBaseOverlays])
        return
      }
      if (!terrainOwnsInput()) return
      context.preview.replace([...cachedBaseOverlays, ...transientOverlays(pointerTile)])
    }

    const syncPassiveOverlays = () => publishOverlays(context.pointer?.tile ?? null)

    const invalidateBaseOverlays = () => {
      baseOverlayKey = ''
      cachedClearTile = ''
      cachedClearPreview = null
    }

    const onToggleChanged = () => {
      invalidateBaseOverlays()
      syncPassiveOverlays()
    }

    const resetTransientState = () => {
      selected = null
      context.select(null)
    }

    const reconcileAfterRun = (run: TerrainContext['run']) => {
      index = buildOccupancyIndex(run.city.territory)
      if (selected && !index.owns(selected.x, selected.y)) {
        selected = null
        if (context.selection?.type === 'tile') context.select(null)
      }
      invalidateBaseOverlays()
      syncRunCaches(run)
      updateInspection(context.pointer?.tile ?? null)
      syncPassiveOverlays()
    }

    mountTools(tools, context, toggles, onToggleChanged, proceduralPlay)
    syncRunCaches(context.run)
    updateInspection(null)
    syncModeButtons(tools, context.mode)
    if (proceduralPlay) syncPassiveOverlays()

    if (proceduralPlay && context.playUi) {
      context.playUi.terrain = {
        inspectTile(tile) {
          selected = tile ? { ...tile } : null
          updateInspection(tile)
        },
        activateClearing: () => context.activate('terrain-clearing'),
        cancelClearing: () => {
          if (context.mode === 'terrain-clearing') context.cancel()
        },
        isClearingActive: () => context.mode === 'terrain-clearing',
        setOverlaysCollapsed: () => undefined,
      }
      context.signal.addEventListener('abort', () => {
        if (context.playUi) context.playUi.terrain = null
      }, { once: true })
    }

    const hooks: InteractionHooks<'terrain'> = {
      onEnter(mode) {
        activeTerrainMode = mode
        syncModeButtons(tools, mode)
        const proceduralCancel = typeof tools.querySelector === 'function'
          ? tools.querySelector<HTMLButtonElement>('button[data-procedural-cancel]')
          : null
        if (proceduralCancel) proceduralCancel.hidden = mode !== 'terrain-clearing'
        if (mode === 'terrain-clearing') {
          context.status('Click a forest tile to clear it. Camera gestures will not clear terrain.')
        }
        publishOverlays(context.pointer?.tile ?? null)
        updateInspection(context.pointer?.tile ?? null)
      },
      onExit() {
        activeTerrainMode = null
        const proceduralCancel = typeof tools.querySelector === 'function'
          ? tools.querySelector<HTMLButtonElement>('button[data-procedural-cancel]')
          : null
        if (proceduralCancel) proceduralCancel.hidden = true
        if (proceduralPlay) {
          syncModeButtons(tools, context.mode)
          syncPassiveOverlays()
          return
        }
        resetTransientState()
        context.preview.clear()
        updateInspection(null)
      },
      onPointer(pointer) {
        if (!pointer) {
          if (!proceduralPlay) updateInspection(null)
          cachedClearTile = ''
          cachedClearPreview = null
          syncPassiveOverlays()
          return
        }
        if (context.mode === 'terrain-clearing') {
          const preview = clearPreviewAt(pointer.tile)
          context.status(preview.legal
            ? `Clear for ${Math.abs(preview.goldDelta ?? 0)} gold — click to confirm`
            : preview.message ?? 'Cannot clear this tile')
        }
        if (terrainOwnsInput()) updateInspection(pointer.tile)
        syncPassiveOverlays()
      },
      onClick(pointer) {
        if (context.mode === 'terrain-inspection') {
          if (!index.owns(pointer.tile.x, pointer.tile.y)) {
            resetTransientState()
            context.status('That tile is not owned.')
            updateInspection(pointer.tile)
            publishOverlays(pointer.tile)
            return
          }
          selected = { ...pointer.tile }
          context.select({ type: 'tile', tile: selected })
          updateInspection(pointer.tile)
          publishOverlays(pointer.tile)
          return
        }
        if (context.mode === 'terrain-clearing') {
          const preview = clearPreviewAt(pointer.tile)
          if (!preview.legal) {
            context.status(preview.message ?? 'Cannot clear this tile')
            publishOverlays(pointer.tile)
            return
          }
          const result = context.execute({ type: 'clearTerrain', x: pointer.tile.x, y: pointer.tile.y })
          if (!result.ok) context.status(result.message)
          else {
            resetTransientState()
            context.status(`Cleared (${pointer.tile.x}, ${pointer.tile.y})`)
          }
        }
      },
      onRunChange(run) {
        reconcileAfterRun(run)
      },
    }
    return hooks
  },
}

export default terrainModule