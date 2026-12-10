import type { RejectionCode } from '../../../sim/commands'
import type { ReadonlyRunState } from '../interaction'
import { constructionBlock } from '../../../sim/landCheck'
import { buildingAt } from '../../../sim/placement'
import type { Coord } from '../../../territory'

export function rejectionTiles(
  run: ReadonlyRunState,
  code: RejectionCode | null,
  cells: readonly Coord[],
  kind: string,
  ignoreBuildingId?: string,
  output?: Coord | null,
): readonly Coord[] {
  if (!code) return []
  if (code === 'output-blocked' || code === 'output-out-of-bounds' || code === 'output-impassable') {
    return output ? [output] : []
  }
  if (code === 'overlap') {
    const hits: Coord[] = []
    for (const cell of cells) {
      const other = buildingAt(run.city.buildings, cell.x, cell.y)
      if (other && other.id !== ignoreBuildingId) hits.push(cell)
    }
    return hits
  }
  const block = constructionBlock(run.city.territory, kind, cells, run.rules)
  if (block?.at) return [block.at]
  return []
}