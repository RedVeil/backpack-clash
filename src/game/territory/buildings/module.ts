import type { ShopKind } from '../../../balance'
import { isHeadquartersKind, isMilitaryKind } from '../../../sim/catalog'
import { facingLabel, hasAuthoredOutput, nextFacing, resolvedOutput } from '../../../sim/facing'
import { footprintAt } from '../coordinates'
import type { InteractionContext, InteractionHooks, InteractionModule } from '../interaction'
import { mountBuildingInspector, type InspectorTool } from './inspectorView'
import { overlaysForPreview, selectionOverlays } from './previewOverlays'
import { mountBuildingShop } from './shopView'
import { ensureBuildingStyles } from './styles'
import {
  cycleFacingOnTool,
  moveToolFromBuilding,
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

function hintFromPreview(code: string | null, message: string | null): string | null {
  if (!message) return null
  if (code?.startsWith('output-')) return message
  return message
}

const module: InteractionModule<'buildings'> = {
  id: 'buildings',
  mount(context) {
    ensureBuildingStyles(context.signal)
    const toolsRoot = context.mountHud('tools')
    toolsRoot.classList.add('territory-buildings-tools')
    const panelRoot = context.mountHud('panel')
    panelRoot.classList.add('territory-buildings-panel')

    let armed: ShopKind | null = null
    let tool: PlacementTool | null = null
    let localHint: string | null = null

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
      resetTool()
      context.activate('inspect')
    }, { signal: context.signal })
    toolsRoot.append(placeBtn, inspectBtn, rotateBtn, facingBtn)

    const shopHost = document.createElement('div')
    panelRoot.append(shopHost)
    const shop = mountBuildingShop(shopHost, {
      onSelect(kind) {
        if (kind) {
          armed = kind
          tool = { mode: 'place', kind, rot: 0, facing: 0, biasX: 0, biasY: 0 }
          context.activate('building-placement')
        } else {
          armed = null
          resetTool()
        }
        refreshDom()
        paint()
      },
    }, context.signal)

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
        refreshDom()
      },
      onReposition() {
        const selected = findSelected(context)
        if (!selected || isHeadquartersKind(selected.kind)) return
        const tile = context.pointer?.tile ?? { x: selected.x, y: selected.y }
        tool = moveToolFromBuilding(selected, tile)
        context.select({ type: 'building', id: selected.id })
        context.activate('building-placement')
        localHint = null
        paint()
        refreshDom()
      },
      onCycleFacing() {
        cycleFacingActive()
      },
      onCancelMove() {
        resetTool()
        context.activate('inspect')
        paint()
        refreshDom()
      },
    }, context.signal)

    function resetTool() {
      tool = null
      localHint = null
      context.preview.clear()
    }

    function inspectorTool(): InspectorTool {
      if (tool?.mode === 'place') return { mode: 'place', kind: tool.kind }
      if (tool?.mode === 'move') return { mode: 'move', buildingId: tool.buildingId }
      return { mode: 'none' }
    }

    function refreshDom() {
      shop.sync(context.run, armed)
      const selected = buildingForTool(context, tool)
      inspector.sync(context.run, selected, inspectorTool(), localHint)
      const placement = context.mode === 'building-placement' && tool
      rotateBtn.hidden = !placement
      facingBtn.hidden = !placement || (tool?.mode === 'place' && hasAuthoredOutput(tool.kind, context.run.rules))
      placeBtn.setAttribute('aria-pressed', context.mode === 'building-placement' ? 'true' : 'false')
      inspectBtn.setAttribute('aria-pressed', context.mode === 'inspect' ? 'true' : 'false')
    }

    function paint() {
      const overlays = []
      const selected = buildingForTool(context, tool)
      if (selected && context.mode === 'inspect' && !tool) overlays.push(...selectionOverlays(selected.cells))
      if (tool && context.pointer) {
        const origin = toolOrigin(context.pointer.tile, tool)
        if (origin) {
          const preview = previewCommand(context, tool, origin)
          const facing = tool.mode === 'place' ? tool.facing : selected?.facing ?? 0
          const kind = tool.kind
          overlays.push(
            ...overlaysForPreview(context.run, preview, {
              kind,
              rot: tool.rot,
              facing: facing as 0 | 1 | 2 | 3,
              cells: preview.footprint ?? [],
            }, tool.mode === 'move' ? tool.buildingId : undefined),
          )
          const hint = hintFromPreview(preview.code, preview.message)
          if (hint && !preview.legal) context.status(hint)
          else if (!localHint) context.status(null)
        }
      } else if (!localHint) {
        context.status(null)
      }
      if (overlays.length) context.preview.replace(overlays)
      else context.preview.clear()
      refreshDom()
    }

    function rotateActive(): boolean {
      if (!tool || !context.pointer) return false
      tool = rotateTool(context.run.rules, tool, context.pointer.tile)
      paint()
      return true
    }

    function cycleFacingActive(): boolean {
      if (context.mode !== 'building-placement' && context.mode !== 'inspect') return false
      if (tool?.mode === 'place') {
        if (hasAuthoredOutput(tool.kind, context.run.rules)) {
          localHint = 'This building turns its output with its rotation. Press R to rotate.'
          refreshDom()
          return true
        }
        tool = cycleFacingOnTool(tool)
        paint()
        return true
      }
      const selected = findSelected(context)
      if (!selected || !isMilitaryKind(context.run.rules, selected.kind)) {
        localHint = 'Select a military building first.'
        refreshDom()
        return true
      }
      if (hasAuthoredOutput(selected.kind, context.run.rules)) {
        localHint = 'This building turns its output with its rotation. Press R to rotate.'
        refreshDom()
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
      paint()
      return true
    }

    const hooks: InteractionHooks<'buildings'> = {
      onEnter(mode) {
        if (mode === 'inspect') resetTool()
        refreshDom()
        paint()
      },
      onExit() {
        resetTool()
        armed = null
        refreshDom()
      },
      onPointer(pointer) {
        if (pointer && tool) paint()
        else if (context.mode === 'inspect') paint()
        else context.preview.clear()
      },
      onClick(pointer) {
        if (context.mode === 'building-placement' && tool) {
          const origin = toolOrigin(pointer.tile, tool)
          if (!origin) return
          const preview = previewCommand(context, tool, origin)
          if (!preview.legal) {
            localHint = preview.message
            paint()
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
              paint()
              return
            }
            localHint = null
            if (tool.kind !== 'wall') {
              tool = null
              armed = null
              context.activate('inspect')
            }
            paint()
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
            paint()
            return
          }
          tool = null
          context.activate('inspect')
          context.select({ type: 'building', id: move.preview.buildingId! })
          localHint = null
          paint()
          return
        }
        if (context.mode === 'inspect') {
          const hit = footprintAt(context.run.city.buildings, pointer.tile)
          if (!hit || isHeadquartersKind(hit.kind)) {
            context.select(null)
            localHint = null
            paint()
            return
          }
          context.select({ type: 'building', id: hit.id })
          localHint = null
          paint()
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
        const moveTool = tool?.mode === 'move' ? tool : null
        if (moveTool) {
          const moving = run.city.buildings.find((b) => b.id === moveTool.buildingId)
          if (!moving) resetTool()
        }
        refreshDom()
        paint()
      },
      dispose() {
        resetTool()
      },
    }

    refreshDom()
    return hooks
  },
}

export default module