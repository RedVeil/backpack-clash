import type { BuildingKind, ShopKind } from '../../../balance'
import {
  isHeadquartersKind,
  isMilitaryKind,
  requireBuilding,
} from '../../../sim/catalog'
import { evaluateCommand } from '../../../sim/commands'
import { facingLabel, hasAuthoredOutput, resolvedOutput } from '../../../sim/facing'
import { upgradeOptions } from '../../../sim/upgrade'
import type { RunState } from '../../../sim/types'
import type { ReadonlyRunState } from '../interaction'
import { buildingStatLine } from './stats'

type InspectedBuilding = ReadonlyRunState['city']['buildings'][number]

export type InspectorCallbacks = {
  onUpgrade(into: BuildingKind): void
  onReposition(): void
  onCycleFacing(): void
  onCancelMove(): void
}

export type InspectorTool =
  | { mode: 'none' }
  | { mode: 'place'; kind: ShopKind }
  | { mode: 'move'; buildingId: string }

export function mountBuildingInspector(
  root: HTMLElement,
  callbacks: InspectorCallbacks,
  signal: AbortSignal,
): {
  sync(
    run: ReadonlyRunState,
    building: InspectedBuilding | null,
    tool: InspectorTool,
    previewMessage: string | null,
  ): void
} {
  root.className = 'territory-buildings-inspector territory-module-panel'
  const title = document.createElement('h2')
  const body = document.createElement('div')
  body.className = 'territory-buildings-inspector-body'
  const actions = document.createElement('div')
  actions.className = 'territory-buildings-inspector-actions'
  root.append(title, body, actions)

  let structureKey = ''

  const render = (
    run: ReadonlyRunState,
    building: InspectedBuilding | null,
    tool: InspectorTool,
    previewMessage: string | null,
  ) => {
    const key = JSON.stringify({
      buildingId: building?.id ?? null,
      buildingKind: building?.kind ?? null,
      locked: building?.locked ?? null,
      tool,
      over: run.over,
      gold: run.city.gold,
    })
    if (key !== structureKey) {
      structureKey = key
      actions.replaceChildren()
      body.replaceChildren()
      if (tool.mode === 'place') {
        const spec = requireBuilding(run.rules, tool.kind)
        title.textContent = `Placing ${spec.label}`
        const help = document.createElement('p')
        help.className = 'territory-buildings-inspector-help'
        help.textContent = 'Click a tile to place. R rotates. F changes facing when allowed. Esc cancels.'
        body.append(help)
        return
      }
      if (tool.mode === 'move' && building) {
        title.textContent = `Move ${requireBuilding(run.rules, building.kind).label}`
        const help = document.createElement('p')
        help.className = 'territory-buildings-inspector-help'
        help.textContent = 'R rotates. Click to confirm. Esc cancels.'
        body.append(help)
        const cancel = document.createElement('button')
        cancel.type = 'button'
        cancel.textContent = 'Cancel move'
        cancel.addEventListener('click', () => callbacks.onCancelMove(), { signal })
        actions.append(cancel)
        return
      }
      if (!building) {
        title.textContent = 'Buildings'
        body.textContent = 'Select a placed building or choose one from the shop.'
        return
      }
      const spec = requireBuilding(run.rules, building.kind)
      title.textContent = spec.label
      const lines = [
        buildingStatLine(run.rules, building.kind),
        building.locked ? 'Committed for battle' : 'Not committed',
        `Facing ${facingLabel(building.facing)} · rotation ${building.rot}`,
      ]
      const output = resolvedOutput(building, run.rules)
      if (output && isMilitaryKind(run.rules, building.kind)) {
        lines.push(`Output ${facingLabel(output.facing)} at (${output.cell.x}, ${output.cell.y})`)
      }
      const p = document.createElement('p')
      p.textContent = lines.join(' · ')
      body.append(p)

      if (!run.over && !isHeadquartersKind(building.kind)) {
        const move = document.createElement('button')
        move.type = 'button'
        move.textContent = 'Reposition'
        move.addEventListener('click', () => callbacks.onReposition(), { signal })
        actions.append(move)
      }
      if (isMilitaryKind(run.rules, building.kind) && !hasAuthoredOutput(building.kind, run.rules)) {
        const face = document.createElement('button')
        face.type = 'button'
        face.textContent = 'Cycle output facing (F)'
        face.addEventListener('click', () => callbacks.onCycleFacing(), { signal })
        actions.append(face)
      }
      const options = upgradeOptions(building.kind, run.rules)
      if (options.length > 0) {
        const group = document.createElement('div')
        group.className = 'territory-buildings-upgrades'
        const label = document.createElement('span')
        label.textContent = 'Upgrade'
        group.append(label)
        for (const option of options) {
          const legal = evaluateCommand(run as RunState, {
            type: 'upgradeBuilding',
            buildingId: building.id,
            into: option.into,
          }).legal
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.textContent = `${option.label} (${option.cost}g)`
          btn.disabled = !legal || run.over
          btn.addEventListener('click', () => callbacks.onUpgrade(option.into), { signal })
          group.append(btn)
        }
        actions.append(group)
      }
    }

    let note = body.querySelector<HTMLElement>('.territory-buildings-note')
    if (previewMessage) {
      if (!note) {
        note = document.createElement('p')
        note.className = 'territory-buildings-note'
        body.append(note)
      }
      note.textContent = previewMessage
      note.hidden = false
    } else if (note) {
      note.hidden = true
    }
  }

  return { sync: render }
}