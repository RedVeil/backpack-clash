import type { Facing } from '../../../balance'
import type { CommandPreview } from '../../../sim/commands'
import { resolvedOutput } from '../../../sim/facing'
import { facingAt } from '../../../sim/placement'
import type { TerritoryOverlay } from '../overlays'
import type { ReadonlyRunState } from '../interaction'
import { rejectionTiles } from './rejectionTiles'

type Pose = {
  kind: string
  rot: 0 | 1 | 2 | 3
  facing: Facing
  cells: readonly { x: number; y: number }[]
}

export function overlaysForPreview(
  run: ReadonlyRunState,
  preview: CommandPreview,
  pose: Pose,
  ignoreBuildingId?: string,
): readonly TerritoryOverlay[] {
  const cells = preview.footprint ?? pose.cells
  if (!cells.length) return []
  const overlays: TerritoryOverlay[] = [
    { type: 'placement', cells, valid: preview.legal, shape: 'building' },
  ]
  const outputIssue = preview.code?.startsWith('output-') ?? false
  if (preview.output) {
    const facing =
      resolvedOutput(
        {
          kind: pose.kind,
          rot: pose.rot,
          cells,
          facing: facingAt(pose.kind, pose.rot, pose.facing, run.rules),
        },
        run.rules,
      )?.facing ?? facingAt(pose.kind, pose.rot, pose.facing, run.rules)
    overlays.push({ type: 'output', tile: preview.output, facing })
  }
  const markers = rejectionTiles(run, preview.code, cells, pose.kind, ignoreBuildingId, preview.output)
  if (markers.length && !preview.legal) overlays.push({ type: 'rejection', tiles: markers })
  if (outputIssue && preview.code && preview.message) {
    // Footprint may be legal while the door is not; tint stays invalid via preview.legal.
  }
  return overlays
}

export function selectionOverlays(cells: readonly { x: number; y: number }[]): readonly TerritoryOverlay[] {
  return [
    { type: 'selection', cells },
    { type: 'building-outline', cells },
  ]
}