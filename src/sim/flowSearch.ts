import type { BuildingKind } from '../balance'
import type { FlowKind } from './observe'

/**
 * Neighbor tables for one battlefield size.
 * Shared by every grid of that size. The arrays are not written after construction.
 * `neighbors` holds four indices per cell, in east, west, south, north order. -1 is off the map.
 * `x` and `y` are the tile coordinates of each cell. They use the same Int16 range as the flow fields.
 */
export type MapGeometry = {
  width: number
  height: number
  cells: number
  neighbors: Int32Array
  x: Int16Array
  y: Int16Array
}

const geometries = new Map<string, MapGeometry>()

export function mapGeometry(width: number, height: number): MapGeometry {
  const key = `${width}x${height}`
  const cached = geometries.get(key)
  if (cached) return cached
  const cells = width * height
  const neighbors = new Int32Array(cells * 4)
  neighbors.fill(-1)
  const x = new Int16Array(cells)
  const y = new Int16Array(cells)
  for (let cy = 0; cy < height; cy++) {
    const row = cy * width
    for (let cx = 0; cx < width; cx++) {
      const index = row + cx
      x[index] = cx
      y[index] = cy
      const base = index * 4
      if (cx + 1 < width) neighbors[base] = index + 1
      if (cx > 0) neighbors[base + 1] = index - 1
      if (cy + 1 < height) neighbors[base + 2] = index + width
      if (cy > 0) neighbors[base + 3] = index - width
    }
  }
  const geometry: MapGeometry = { width, height, cells, neighbors, x, y }
  geometries.set(key, geometry)
  return geometry
}

export type StepBuilding = {
  side: 0 | 1
  kind: BuildingKind
  alive: boolean
  /** True when this building is a loot goal. Other field kinds ignore it. */
  lootTarget: boolean
}

/**
 * Cost of entering a cell. -1 means impassable.
 * A null or dead building is an empty tile and costs 1 until a terrain layer replaces that.
 * The caller caches the result for a topology revision. A terrain or cost change has to bump
 * that same revision, or the cached field and this table both go stale.
 */
export function traversalStepCost(
  kind: FlowKind,
  goalSide: 0 | 1,
  building: StepBuilding | null,
  smashBreakCost: number,
  avoidBreakCost: number,
): number {
  if (!building || !building.alive) return 1
  if (building.side !== goalSide) return -1
  if ((kind === 'smash' || kind === 'rush') && building.kind === 'keep') return -1
  if (kind === 'loot' && building.lootTarget) return -1
  if (kind === 'siege') return -1
  if (kind === 'rush') return -1
  if (kind === 'loot') return avoidBreakCost
  return smashBreakCost
}
