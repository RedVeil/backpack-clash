import { HEADQUARTERS_KIND } from '../../config/version'
import type { SandCombatBuilding, SandHqBand } from './types'

/**
 * One band per army, taken from the opposing headquarters footprint.
 * Index 0 is the band side 0 advances toward. Rows are inclusive.
 * A missing keep leaves that side without a band.
 */
export function opposingHqBands(
  buildings: readonly SandCombatBuilding[],
): readonly [SandHqBand | null, SandHqBand | null] {
  const owned: [{ min: number; max: number } | null, { min: number; max: number } | null] = [null, null]
  for (const building of buildings) {
    if (!building.alive || building.kind !== HEADQUARTERS_KIND || building.cells.length === 0) continue
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    for (const cell of building.cells) {
      if (cell.y < min) min = cell.y
      if (cell.y > max) max = cell.y
    }
    const slot = owned[building.side]
    if (!slot) owned[building.side] = { min, max }
    else {
      if (min < slot.min) slot.min = min
      if (max > slot.max) slot.max = max
    }
  }
  const band = (side: 0 | 1): SandHqBand | null => {
    const slot = owned[side]
    return slot ? { minRow: slot.min, maxRow: slot.max } : null
  }
  return [band(1), band(0)]
}

export function bandCenter(band: SandHqBand): number {
  return (band.minRow + band.maxRow) / 2
}

/** Rows outside the band are positive. Inside is 0. */
export function rowsOutsideBand(row: number, band: SandHqBand): number {
  if (row < band.minRow) return band.minRow - row
  if (row > band.maxRow) return row - band.maxRow
  return 0
}

/** +1 moves toward increasing row. 0 means the row is already inside the band. */
export function centerwardDy(row: number, band: SandHqBand): -1 | 0 | 1 {
  if (row < band.minRow) return 1
  if (row > band.maxRow) return -1
  return 0
}
