import { FLOW_UNREACHABLE } from '../../config/limits'
import type { BattlefieldSide } from '../geometry'

export type FlowField = Readonly<{
  dist: Int32Array
  nextX: Int16Array
  nextY: Int16Array
  aroundX: Int16Array
  aroundY: Int16Array
}>

// East, west, south, north. Side 1 reflects the horizontal preference.
const SIDE_ORDER = [[0, 1, 2, 3], [1, 0, 2, 3]] as const

export function createField(cells: number): FlowField {
  return {
    dist: new Int32Array(cells),
    nextX: new Int16Array(cells),
    nextY: new Int16Array(cells),
    aroundX: new Int16Array(cells),
    aroundY: new Int16Array(cells),
  }
}

export class FlowSearch {
  private readonly neighbors: Int32Array
  private readonly x: Int16Array
  private readonly y: Int16Array
  private readonly heap: Int32Array
  private heapSize = 0

  constructor(width: number, height: number) {
    const cells = width * height
    this.neighbors = new Int32Array(4 * cells).fill(-1)
    this.x = new Int16Array(cells)
    this.y = new Int16Array(cells)
    this.heap = new Int32Array(cells)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x
        const base = index * 4
        this.x[index] = x
        this.y[index] = y
        if (x + 1 < width) this.neighbors[base] = index + 1
        if (x > 0) this.neighbors[base + 1] = index - 1
        if (y + 1 < height) this.neighbors[base + 2] = index + width
        if (y > 0) this.neighbors[base + 3] = index - width
      }
    }
  }

  private push(index: number, distance: number, dist: Int32Array): void {
    const heap = this.heap
    let pos = this.heapSize++
    while (pos > 0) {
      const parent = (pos - 1) >> 1
      const prior = heap[parent]
      if (dist[prior] <= distance) break
      heap[pos] = prior
      pos = parent
    }
    heap[pos] = index
  }

  private pop(dist: Int32Array): number {
    const heap = this.heap
    const top = heap[0]
    const size = --this.heapSize
    const last = heap[size]
    const distance = dist[last]
    let pos = 0
    for (let left = 1; left < size; left = 2 * pos + 1) {
      const right = left + 1
      const child = right < size && dist[heap[right]] < dist[heap[left]] ? right : left
      if (dist[heap[child]] >= distance) break
      heap[pos] = heap[child]
      pos = child
    }
    heap[pos] = last
    return top
  }

  /** Costs are -1 for a block, 0 for a goal, or a positive cost to leave the tile. */
  build(
    field: FlowField,
    side: BattlefieldSide,
    costs: Int32Array,
    occupied: Int32Array,
    mask?: Uint8Array,
  ): void {
    const { dist, nextX, nextY, aroundX, aroundY } = field
    const neighbors = this.neighbors
    const x = this.x
    const y = this.y
    dist.fill(FLOW_UNREACHABLE)
    nextX.fill(-1)
    nextY.fill(-1)
    aroundX.fill(-1)
    aroundY.fill(-1)
    for (let index = 0; index < costs.length; index++) {
      if (costs[index] !== 0) continue
      dist[index] = 0
      this.push(index, 0, dist)
    }

    while (this.heapSize > 0) {
      const index = this.pop(dist)
      const base = index * 4
      for (let direction = 0; direction < 4; direction++) {
        const prior = neighbors[base + direction]
        if (prior < 0 || dist[prior] !== FLOW_UNREACHABLE || mask?.[prior]) continue
        const cost = costs[prior]
        if (cost < 0) continue
        // Every edge leaving prior has the same cost. The first neighbor popped
        // is optimal, so each cell enters the heap once and needs no stale node.
        const distance = dist[index] + cost
        dist[prior] = distance
        this.push(prior, distance, dist)
      }
    }

    const order = SIDE_ORDER[side]
    for (let index = 0; index < costs.length; index++) {
      const distance = dist[index]
      if (distance === 0 || distance === FLOW_UNREACHABLE) continue
      const base = index * 4
      let next = -1
      let best = distance
      for (let step = 0; step < 4; step++) {
        const neighbor = neighbors[base + order[step]]
        if (neighbor < 0 || dist[neighbor] >= best) continue
        best = dist[neighbor]
        next = neighbor
      }
      if (next < 0) continue
      nextX[index] = x[next]
      nextY[index] = y[next]
      if (occupied[next] === 0) continue

      // Legacy around hint: prefer an unoccupied neighbor that still makes progress.
      let around = -1
      best = distance
      for (let step = 0; step < 4; step++) {
        const neighbor = neighbors[base + order[step]]
        if (neighbor < 0 || occupied[neighbor] !== 0 || dist[neighbor] >= best) continue
        best = dist[neighbor]
        around = neighbor
      }
      if (around < 0) continue
      aroundX[index] = x[around]
      aroundY[index] = y[around]
    }
  }
}
