export type GridNeighborhood = Readonly<{
  width: number
  height: number
  size: number
  neighbors: Int32Array
  x: Int16Array
  y: Int16Array
}>

export function createGridNeighborhood(width: number, height: number): GridNeighborhood {
  const size = width * height
  const neighbors = new Int32Array(4 * size).fill(-1)
  const x = new Int16Array(size)
  const y = new Int16Array(size)
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const index = row * width + col
      const base = index * 4
      x[index] = col
      y[index] = row
      if (col + 1 < width) neighbors[base] = index + 1
      if (col > 0) neighbors[base + 1] = index - 1
      if (row + 1 < height) neighbors[base + 2] = index + width
      if (row > 0) neighbors[base + 3] = index - width
    }
  }
  return { width, height, size, neighbors, x, y }
}

export function forEachOpenNeighbor(
  grid: GridNeighborhood,
  index: number,
  open: Uint8Array,
  visit: (neighbor: number) => void,
): void {
  const base = index * 4
  for (let slot = 0; slot < 4; slot++) {
    const neighbor = grid.neighbors[base + slot]
    if (neighbor >= 0 && open[neighbor]) visit(neighbor)
  }
}

export function floodOpen(
  grid: GridNeighborhood,
  open: Uint8Array,
  seeds: readonly number[],
  mark: Uint8Array,
): void {
  const queue = new Int32Array(grid.size)
  let length = 0
  for (const index of seeds) {
    if (!open[index] || mark[index]) continue
    mark[index] = 1
    queue[length++] = index
  }
  for (let head = 0; head < length; head++) {
    const index = queue[head]
    forEachOpenNeighbor(grid, index, open, (neighbor) => {
      if (mark[neighbor]) return
      mark[neighbor] = 1
      queue[length++] = neighbor
    })
  }
}

export function collectEdgeSeeds(
  grid: GridNeighborhood,
  open: Uint8Array,
  edge: 'west' | 'east' | 'north' | 'south',
): number[] {
  const seeds: number[] = []
  const { width, height } = grid
  if (edge === 'west') {
    for (let row = 0; row < height; row++) {
      const index = row * width
      if (open[index]) seeds.push(index)
    }
  } else if (edge === 'east') {
    for (let row = 0; row < height; row++) {
      const index = row * width + (width - 1)
      if (open[index]) seeds.push(index)
    }
  } else if (edge === 'north') {
    for (let col = 0; col < width; col++) {
      const index = col
      if (open[index]) seeds.push(index)
    }
  } else {
    for (let col = 0; col < width; col++) {
      const index = (height - 1) * width + col
      if (open[index]) seeds.push(index)
    }
  }
  return seeds
}