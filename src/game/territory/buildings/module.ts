import type { ShopKind } from '../../../balance'
import { isHeadquartersKind, isMilitaryKind } from '../../../sim/catalog'
import type { CommandPreview } from '../../../sim/commands'
import { facingLabel, hasAuthoredOutput, nextFacing, resolvedOutput } from '../../../sim/facing'
import { footprintAt } from '../coordinates'
import type { InteractionContext, InteractionHooks, InteractionModule, ModuleMode } from '../interaction'
import { mountBuildingInspector, type InspectorTool } from './inspectorView'
import { overlaysForPreview, selectionOverlays } from './previewOverlays'
import { mountBuildingShop } from './shopView'
import { applyPending, placeTool, type PendingSession } from './session'
import { ensureBuildingStyles } from './styles'
import {
  cycleFacingOnTool,
  PlacementTool,
  previewCommand,
  rotateTool,
  toolOrigin,
} from './toolState'

function findSelected(context: InteractionContext<'buildings'>) {
  const selection = context.selection
  if (!selection || selection.type !== 'building') return null
  return context.run.city.buildings.find((b) => b.id === selection.id) ?? null
}

function buildingForTool(context: InteractionContext<'buildings'>, tool: PlacementTool | null) {
  if (tool?.mode === 'move') {
    return context.run.city.buildings.find((b) => b.id === tool.buildingId) ?? null
  }
  return findSelected(context)
}

function ownsBuildMode(mode: string): mode is ModuleMode<'buildings'> {
  return mode === 'inspect' || mode === 'building-placement'
}

function priceLine(preview: CommandPreview): string | null {
  if (preview.goldDelta === null || preview.goldDelta >= 0) return null
  return `Cost ${-preview.goldDelta}g`
}

const module: InteractionModule<'buildings'> = {
  id: 'buildings',
  mount(context) {
    ensureBuildingStyles(context.signal)
    const toolsRoot = context.mountHud('tools')
    toolsRoot.classList.add('territory-buildings-tools')
    const panelRoot = context.mountHud('panel')
    panelRoot.classList.add('territory-buildings-panel')
    const panelSlot = panelRoot

    let armed: ShopKind | null = null
    let tool: PlacementTool | null = null
    let pending: PendingSession | null = null
    let localHint: string | null = null
    let previewAnchor: { x: number; y: number } | null = null
    let pointerOnMap = false
    let lastPreviewKey = ''
    let lastInspectorHint: string | null = null
    const proceduralPlay = context.playUi?.proceduralPlay ?? false

    const rotateBtn = document.createElement('button')
    rotateBtn.type = 'button'
    rotateBtn.textContent = 'Rotate (R)'
    rotateBtn.addEventListener('click', () => rotateActive(), { signal: context.signal })
    const facingBtn = document.createElement('button')
    facingBtn.type = 'button'
    facingBtn.textContent = 'Facing (F)'
    facingBtn.addEventListener('click', () => cycleFacingActive(), { signal: context.signal })
    const placeBtn = document.createElement('button')
    placeBtn.type = 'button'
    placeBtn.textContent = 'Place building'
    placeBtn.addEventListener('click', () => context.activate('building-placement'), { signal: context.signal })
    const inspectBtn = document.createElement('button')
    inspectBtn.type = 'button'
    inspectBtn.textContent = 'Inspect'
    inspectBtn.addEventListener('click', () => {
      pending = null
      resetTool()
      context.activate('inspect')
    }, { signal: context.signal })
    if (!proceduralPlay) toolsRoot.append(placeBtn, inspectBtn, rotateBtn, facingBtn)
    else toolsRoot.append(rotateBtn, facingBtn)

    function armKind(kind: ShopKind) {
      if (armed === kind && tool?.mode === 'place') {
        disarm()
        return
      }
      if (context.mode === 'building-placement' && ownsBuildMode(context.mode)) {
        armed = kind
        tool = placeTool(kind)
        previewAnchor = null
        lastPreviewKey = ''
        syncHud()
        syncPreview(true)
        return
      }
      pending = { type: 'place', kind }
      context.activate('building-placement')
    }

    const shop = proceduralPlay
      ? null
      : mountBuildingShop({ onSelect: armKind }, context.signal)

    if (!proceduralPlay && shop) {
      const playRoot = typeof document !== 'undefined' ? document.querySelector('.territory-play') : null
      const shopParent = playRoot ?? (typeof document !== 'undefined' ? document.body : panelRoot)
      shopParent.append(shop.dock)
      context.signal.addEventListener('abort', () => shop.dock.remove(), { once: true })
    }

    if (proceduralPlay && context.playUi) {
      context.playUi.buildings = {
        arm: armKind,
        armedKind: () => armed,
      }
      context.signal.addEventListener('abort', () => {
        if (context.playUi) context.playUi.buildings = null
      }, { once: true })
    }

    const inspectorHost = document.createElement('div')
    panelRoot.append(inspectorHost)
    const inspector = mountBuildingInspector(inspectorHost, {
      onUpgrade(into) {
        const selected = findSelected(context)
        if (!selected) return
        const result = context.execute({ type: 'upgradeBuilding', buildingId: selected.id, into })
        if (!result.ok) localHint = result.message
        else {
          localHint = null
          context.select({ type: 'building', id: selected.id })
        }
        syncHud()
        syncPreview(true)
      },
      onReposition() {
        const selected = findSelected(context)
        if (!selected || isHeadquartersKind(selected.kind)) return
        const anchor = context.pointer?.tile ?? { x: selected.x, y: selected.y }
        pending = { type: 'move', buildingId: selected.id, anchor }
        context.activate('building-placement')
      },
      onCycleFacing() {
        cycleFacingActive()
      },
      onCancelMove() {
        pending = null
        resetTool()
        context.activate('inspect')
      },
    }, context.signal)

    function resetTool() {
      tool = null
      localHint = null
      lastPreviewKey = ''
      context.preview.clear()
    }

    function disarm() {
      pending = null
      armed = null
      resetTool()
      context.activate('inspect')
    }

    function applySessionFromPending() {
      if (!pending) return
      const applied = applyPending(pending, context.run.city.buildings)
      pending = null
      if (!applied) return
      armed = applied.armed
      tool = applied.tool
      if (applied.buildingId) context.select({ type: 'building', id: applied.buildingId })
    }

    function inspectorTool(): InspectorTool {
      if (tool?.mode === 'place') return { mode: 'place', kind: tool.kind }
      if (tool?.mode === 'move') return { mode: 'move', buildingId: tool.buildingId }
      return { mode: 'none' }
    }

    function previewTile() {
      return context.pointer?.tile ?? previewAnchor
    }

    function syncHud() {
      if (shop) shop.sync(context.run, armed, !panelSlot.hidden)
      else if (context.playUi?.unifiedShop) {
        const editing = context.playUi.proceduralPlay && !panelSlot.hidden
        context.playUi.unifiedShop.sync(context.run, editing)
      }
      const selected = buildingForTool(context, tool)
      const hint = lastInspectorHint ?? localHint
      inspector.sync(context.run, selected, inspectorTool(), hint)
      const placement = context.mode === 'building-placement' && tool
      rotateBtn.hidden = !placement
      const facingAllowed =
        placement &&
        tool?.mode === 'place' &&
        !hasAuthoredOutput(tool.kind, context.run.rules)
      facingBtn.hidden = !facingAllowed
      placeBtn.setAttribute('aria-pressed', context.mode === 'building-placement' ? 'true' : 'false')
      inspectBtn.setAttribute('aria-pressed', context.mode === 'inspect' ? 'true' : 'false')
    }

    function syncPreview(force = false) {
      if (!ownsBuildMode(context.mode)) return
      const overlays = []
      const selected = buildingForTool(context, tool)
      let previewMessage: string | null = localHint
      if (selected && context.mode === 'inspect' && !tool) {
        overlays.push(...selectionOverlays(selected.cells))
      }
      const tile = previewTile()
      if (tool && tile && pointerOnMap) {
        const origin = toolOrigin(tile, tool)
        if (origin) {
          const preview = previewCommand(context, tool, origin)
          const facing = tool.mode === 'place' ? tool.facing : selected?.facing ?? 0
          const facingKey = tool.mode === 'place' ? tool.facing : selected?.facing ?? 0
          const key = `${tile.x},${tile.y},${tool.mode},${tool.kind},${tool.rot},${facingKey},${preview.legal},${preview.code}`
          if (!force && key === lastPreviewKey) return
          lastPreviewKey = key
          overlays.push(
            ...overlaysForPreview(context.run, preview, {
              kind: tool.kind,
              rot: tool.rot,
              facing: facing as 0 | 1 | 2 | 3,
              cells: preview.footprint ?? [],
            }, tool.mode === 'move' ? tool.buildingId : undefined),
          )
          const price = priceLine(preview)
          if (!preview.legal && preview.message) {
            previewMessage = preview.message
            if (ownsBuildMode(context.mode)) context.status(preview.message)
          } else if (price) {
            previewMessage = price
            if (ownsBuildMode(context.mode) && !localHint) context.status(null)
          } else if (!localHint && ownsBuildMode(context.mode)) {
            context.status(null)
          }
        }
      } else if (!localHint && ownsBuildMode(context.mode)) {
        lastPreviewKey = ''
        context.status(null)
      }
      lastInspectorHint = previewMessage
      if (overlays.length) context.preview.replace(overlays)
      else context.preview.clear()
      const selectedForHud = buildingForTool(context, tool)
      inspector.sync(context.run, selectedForHud, inspectorTool(), previewMessage)
    }

    function rotateActive(): boolean {
      if (!tool) return false
      const tile = previewTile()
      if (!tile) return false
      tool = rotateTool(context.run.rules, tool, tile)
      syncPreview(true)
      return true
    }

    function cycleFacingActive(): boolean {
      if (!ownsBuildMode(context.mode)) return false
      if (tool?.mode === 'move') return false
      if (tool?.mode === 'place') {
        if (hasAuthoredOutput(tool.kind, context.run.rules)) {
          localHint = 'This building turns its output with its rotation. Press R to rotate.'
          syncHud()
          return true
        }
        tool = cycleFacingOnTool(tool)
        syncPreview(true)
        return true
      }
      const selected = findSelected(context)
      if (!selected || !isMilitaryKind(context.run.rules, selected.kind)) {
        localHint = 'Select a military building first.'
        syncHud()
        return true
      }
      if (hasAuthoredOutput(selected.kind, context.run.rules)) {
        localHint = 'This building turns its output with its rotation. Press R to rotate.'
        syncHud()
        return true
      }
      const facing = nextFacing(selected.facing)
      const result = context.execute({ type: 'setOutputDirection', buildingId: selected.id, facing })
      if (!result.ok) localHint = result.message
      else {
        localHint = `Facing ${facingLabel(facing)}.`
        const output = resolvedOutput(
          context.run.city.buildings.find((b) => b.id === selected.id)!,
          context.run.rules,
        )
        if (output) localHint += ` Output at (${output.cell.x}, ${output.cell.y}).`
      }
      syncHud()
      syncPreview(true)
      return true
    }

    const hooks: InteractionHooks<'buildings'> = {
      onEnter(mode) {
        if (mode === 'building-placement') applySessionFromPending()
        syncHud()
        syncPreview(true)
      },
      onExit(exitedMode) {
        if (exitedMode === 'building-placement') {
          pending = null
          armed = null
          resetTool()
        }
        lastInspectorHint = null
        syncHud()
      },
      onPointer(pointer) {
        if (!pointer) {
          pointerOnMap = false
          if (ownsBuildMode(context.mode)) {
            lastPreviewKey = ''
            context.preview.clear()
            syncHud()
          }
          return
        }
        const restoring = !pointerOnMap
        pointerOnMap = true
        previewAnchor = { ...pointer.tile }
        if (proceduralPlay && context.mode === 'inspect') {
          context.playUi?.terrain?.inspectTile(pointer?.tile ?? null)
        }
        if (!ownsBuildMode(context.mode)) return
        syncPreview(restoring)
      },
      onClick(pointer) {
        previewAnchor = { ...pointer.tile }
        if (context.mode === 'building-placement' && tool) {
          const origin = toolOrigin(pointer.tile, tool)
          if (!origin) return
          const preview = previewCommand(context, tool, origin)
          if (!preview.legal) {
            localHint = preview.message
            syncPreview(true)
            return
          }
          if (tool.mode === 'place') {
            const result = context.execute({
              type: 'placeBuilding',
              kind: tool.kind,
              x: origin.x,
              y: origin.y,
              rot: tool.rot,
              facing: tool.facing,
            })
            if (!result.ok) {
              localHint = result.message
              syncPreview(true)
              return
            }
            localHint = null
            if (tool.kind !== 'wall') {
              armed = null
              tool = null
              context.activate('inspect')
            }
            syncPreview(true)
            return
          }
          const move = context.execute({
            type: 'moveBuilding',
            buildingId: tool.buildingId,
            x: origin.x,
            y: origin.y,
            rot: tool.rot,
          })
          if (!move.ok) {
            localHint = move.message
            syncPreview(true)
            return
          }
          tool = null
          armed = null
          context.activate('inspect')
          context.select({ type: 'building', id: move.preview.buildingId! })
          localHint = null
          syncPreview(true)
          return
        }
        if (context.mode === 'inspect') {
          const hit = footprintAt(context.run.city.buildings, pointer.tile)
          if (hit) {
            context.select({ type: 'building', id: hit.id })
            localHint = null
            context.playUi?.terrain?.inspectTile(pointer.tile)
          } else {
            context.select(null)
            localHint = null
            context.playUi?.terrain?.inspectTile(pointer.tile)
          }
          syncPreview(true)
        }
      },
      onKey(key) {
        if (key.key === 'r' || key.key === 'R') return rotateActive()
        if (key.key === 'f' || key.key === 'F') return cycleFacingActive()
        return false
      },
      onRunChange(run) {
        if (context.selection?.type === 'building') {
          const id = context.selection.id
          const still = run.city.buildings.find((b) => b.id === id)
          if (!still) context.select(null)
        }
        const moveToolState = tool?.mode === 'move' ? tool : null
        if (moveToolState) {
          const moving = run.city.buildings.find((b) => b.id === moveToolState.buildingId)
          if (!moving) resetTool()
        }
        syncHud()
        if (ownsBuildMode(context.mode)) syncPreview(true)
      },
      dispose() {
        pending = null
        resetTool()
      },
    }

    syncHud()
    return hooks
  },
}

export default module