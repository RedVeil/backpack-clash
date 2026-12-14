import { type GridNeighborhood, forEachOpenNeighbor } from './grid'

/** Undirected edges (u < v) that are bridges in the open-cell graph. */
export function findBridges(grid: GridNeighborhood, open: Uint8Array): Array<readonly [number, number]> {
  const { size } = grid
  const index = new Int32Array(size).fill(-1)
  const low = new Int32Array(size)
  const parent = new Int32Array(size).fill(-1)
  const bridges: Array<readonly [number, number]> = []
  let step = 0

  function dfs(vertex: number): void {
    index[vertex] = step
    low[vertex] = step
    step++
    forEachOpenNeighbor(grid, vertex, open, (neighbor) => {
      if (index[neighbor] < 0) {
        parent[neighbor] = vertex
        dfs(neighbor)
        low[vertex] = Math.min(low[vertex], low[neighbor])
        if (low[neighbor] > index[vertex]) {
          bridges.push([Math.min(vertex, neighbor), Math.max(vertex, neighbor)] as const)
        }
      } else if (neighbor !== parent[vertex]) {
        low[vertex] = Math.min(low[vertex], index[neighbor])
      }
    })
  }

  for (let vertex = 0; vertex < size; vertex++) {
    if (open[vertex] && index[vertex] < 0) dfs(vertex)
  }
  return bridges
}

type ComponentSummary = Readonly<{
  count: number
  westEast: boolean
  northSouth: boolean
}>

function summarizeComponent(
  grid: GridNeighborhood,
  open: Uint8Array,
  mark: Uint8Array,
  seed: number,
): ComponentSummary {
  const { width, height } = grid
  let count = 0
  let west = false
  let east = false
  let north = false
  let south = false
  const queue = new Int32Array(grid.size)
  let length = 0
  mark[seed] = 1
  queue[length++] = seed
  count++
  for (let head = 0; head < length; head++) {
    const index = queue[head]
    const col = index % width
    const row = Math.floor(index / width)
    west ||= col === 0
    east ||= col === width - 1
    north ||= row === 0
    south ||= row === height - 1
    forEachOpenNeighbor(grid, index, open, (neighbor) => {
      if (mark[neighbor]) return
      mark[neighbor] = 1
      queue[length++] = neighbor
      count++
    })
  }
  return { count, westEast: west && east, northSouth: north && south }
}

/** Peel tree-like spurs attached only through a bridge that never touch opposing borders. */
export function removeBridgeSpurs(grid: GridNeighborhood, open: Uint8Array): Uint8Array {
  const kept = new Uint8Array(open)
  let changed = true
  while (changed) {
    changed = false
    for (const [u, v] of findBridges(grid, kept)) {
      const mark = new Uint8Array(grid.size)
      kept[v] = 0
      const sideU = summarizeComponent(grid, kept, mark, u)
      mark.fill(0)
      kept[v] = 1
      kept[u] = 0
      const sideV = summarizeComponent(grid, kept, mark, v)
      kept[u] = 1

      const removeU = !sideU.westEast && !sideU.northSouth
      const removeV = !sideV.westEast && !sideV.northSouth
      if (!removeU && !removeV) continue
      const takeU = removeU && (!removeV || sideU.count <= sideV.count)
      const componentSeed = takeU ? u : v
      const scratch = new Uint8Array(grid.size)
      summarizeComponent(grid, kept, scratch, componentSeed)
      for (let index = 0; index < grid.size; index++) if (scratch[index]) kept[index] = 0
      changed = true
    }
  }
  return kept
}