import type { ShopKind } from '../../../balance'
import type { Coord } from '../../../territory'
import type { ReadonlyRunState } from '../interaction'

type Placed = ReadonlyRunState['city']['buildings'][number]
import type { PlacementTool } from './toolState'
import { moveToolFromBuilding } from './toolState'

export type PendingSession =
  | { readonly type: 'place'; readonly kind: ShopKind }
  | { readonly type: 'move'; readonly buildingId: string; readonly anchor: Coord }

export function placeTool(kind: ShopKind): PlacementTool {
  return { mode: 'place', kind, rot: 0, facing: 0, biasX: 0, biasY: 0 }
}

export function applyPending(
  pending: PendingSession,
  buildings: readonly Placed[],
): { armed: ShopKind | null; tool: PlacementTool; buildingId: string | null } | null {
  if (pending.type === 'place') {
    return { armed: pending.kind, tool: placeTool(pending.kind), buildingId: null }
  }
  const building = buildings.find((entry) => entry.id === pending.buildingId)
  if (!building) return null
  return {
    armed: null,
    tool: moveToolFromBuilding(building, pending.anchor),
    buildingId: building.id,
  }
}