import type { BuildingKind, Facing, ShopKind } from '../../../balance'
import type { CommandPreview } from '../../../sim/commands'
import { hasAuthoredOutput, nextFacing, originKeepingSpawn, outputCell } from '../../../sim/facing'
import { cellsFor, facingAt, nextRot } from '../../../sim/placement'
import type { Cell } from '../../../sim/types'
import type { InteractionContext } from '../interaction'

export type PlacementTool =
  | { mode: 'place'; kind: ShopKind; rot: 0 | 1 | 2 | 3; facing: Facing; biasX: number; biasY: number }
  | { mode: 'move'; buildingId: string; kind: BuildingKind; rot: 0 | 1 | 2 | 3; biasX: number; biasY: number }

export function toolOrigin(pointer: Cell | null, tool: PlacementTool | null): Cell | null {
  if (!tool || !pointer) return null
  return { x: pointer.x + tool.biasX, y: pointer.y + tool.biasY }
}

export function previewCommand(
  context: InteractionContext<'buildings'>,
  tool: PlacementTool,
  origin: Cell,
): CommandPreview {
  if (tool.mode === 'place') {
    return context.evaluate({
      type: 'placeBuilding',
      kind: tool.kind,
      x: origin.x,
      y: origin.y,
      rot: tool.rot,
      facing: tool.facing,
    })
  }
  return context.evaluate({
    type: 'moveBuilding',
    buildingId: tool.buildingId,
    x: origin.x,
    y: origin.y,
    rot: tool.rot,
  })
}

export function rotateTool(
  rules: InteractionContext<'buildings'>['run']['rules'],
  tool: PlacementTool,
  pointer: Cell | null,
): PlacementTool {
  const next = nextRot(tool.kind, tool.rot, rules)
  if (next === tool.rot) return tool
  if (!pointer) return { ...tool, rot: next }
  const origin = toolOrigin(pointer, tool)
  if (
    origin &&
    tool.mode === 'place' &&
    isMilitaryRotatable(tool.kind, rules) &&
    !hasAuthoredOutput(tool.kind, rules)
  ) {
    const facing = facingAt(tool.kind, tool.rot, tool.facing, rules)
    const spawn = outputCell({
      cells: cellsFor(tool.kind, origin.x, origin.y, tool.rot, rules),
      facing,
    })
    if (spawn) {
      const kept = originKeepingSpawn(tool.kind, next, facing, spawn, rules)
      return { ...tool, rot: next, biasX: kept.x - pointer.x, biasY: kept.y - pointer.y }
    }
  }
  return { ...tool, rot: next }
}

function isMilitaryRotatable(kind: string, rules: InteractionContext<'buildings'>['run']['rules']): boolean {
  return rules.config.buildings[kind]?.spawns !== undefined
}

export function cycleFacingOnTool(tool: PlacementTool): PlacementTool {
  if (tool.mode !== 'place') return tool
  return { ...tool, facing: nextFacing(tool.facing) }
}

export function moveToolFromBuilding(building: {
  id: string
  kind: BuildingKind
  rot: 0 | 1 | 2 | 3
  x: number
  y: number
}, pointer: Cell): PlacementTool {
  return {
    mode: 'move',
    buildingId: building.id,
    kind: building.kind,
    rot: building.rot,
    biasX: building.x - pointer.x,
    biasY: building.y - pointer.y,
  }
}