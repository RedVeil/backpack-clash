import type { Coord } from '../../territory'
import type { Battlefield } from '../assembly'

/** Binary subtiles keep grid-crossing comparisons exact at battlefield limits. */
export const RAY_SUBTILES_PER_TILE = 2 ** 16

export type RangedEndpoint = Readonly<Coord & {
  /** Required on a shared edge or corner after snapping. Must touch the point. */
  cell?: Readonly<Coord>
}>

export type RangedRay = Readonly<{ origin: RangedEndpoint; target: RangedEndpoint }>
export type RangedTileRole = 'origin' | 'target' | 'intermediate' | 'both'
export type RangedTraversalResult = 'complete' | 'stopped' | 'invalid-origin' | 'invalid-target'
type Grid = Pick<Battlefield, 'width' | 'height'>
type TileVisitor = (index: number, role: RangedTileRole) => boolean | void

export function rangedCellCenter(cell: Readonly<Coord>): RangedEndpoint {
  return { x: cell.x + 0.5, y: cell.y + 0.5 }
}

function snap(value: number, extent: number): number {
  // Canonicalize both halves through the same reflected coordinate before
  // snapping. A floating-point reflection can lose low bits near the edge.
  const farHalf = value > extent / 2
  const reflected = extent - value
  const canonical = farHalf ? reflected : extent - reflected
  const scaled = canonical * RAY_SUBTILES_PER_TILE
  const lower = Math.floor(scaled)
  const snapped = scaled - lower === 0.5 ? lower + lower % 2 : Math.round(scaled)
  return farHalf ? extent * RAY_SUBTILES_PER_TILE - snapped : snapped
}

function endpointIndex(grid: Grid, endpoint: RangedEndpoint, x: number, y: number): number {
  const { width, height } = grid
  if (!(endpoint.x >= 0 && endpoint.x <= width && endpoint.y >= 0 && endpoint.y <= height)) return -1

  const scale = RAY_SUBTILES_PER_TILE
  const tileX = x / scale
  const tileY = y / scale
  const { cell } = endpoint
  if (cell) {
    const { x: cx, y: cy } = cell
    if (!Number.isInteger(cx) || !Number.isInteger(cy) || cx < 0 || cx >= width || cy < 0 || cy >= height) return -1
    return cx <= tileX && tileX <= cx + 1 && cy <= tileY && tileY <= cy + 1 ? cy * width + cx : -1
  }
  if ((x > 0 && x < width * scale && x % scale === 0) ||
      (y > 0 && y < height * scale && y % scale === 0)) return -1
  return Math.min(height - 1, Math.floor(tileY)) * width + Math.min(width - 1, Math.floor(tileX))
}

/**
 * Visit each in-bounds tile touched by the closed segment once, in crossing
 * order. A visitor returning false stops the walk. Endpoint roles are tied to
 * the chosen cells, even when other tiles touch the same endpoint or corner.
 */
export function traverseRangedTiles(grid: Grid, ray: RangedRay, visit: TileVisitor): RangedTraversalResult {
  const { width, height } = grid
  const { origin, target } = ray
  const scale = RAY_SUBTILES_PER_TILE
  const ax = snap(origin.x, width)
  const ay = snap(origin.y, height)
  const bx = snap(target.x, width)
  const by = snap(target.y, height)
  const originIndex = endpointIndex(grid, origin, ax, ay)
  if (originIndex < 0) return 'invalid-origin'
  const targetIndex = endpointIndex(grid, target, bx, by)
  if (targetIndex < 0) return 'invalid-target'

  const dx = Math.abs(bx - ax)
  const dy = Math.abs(by - ay)
  const stepX = Math.sign(bx - ax)
  const stepY = Math.sign(by - ay)
  const onXEdge = ax % scale === 0
  const onYEdge = ay % scale === 0
  const alongXEdge = onXEdge && stepX === 0
  const alongYEdge = onYEdge && stepY === 0
  // Start on the side entered by the ray. For a ray along an edge, walk
  // both adjacent strips. Extra tiles touching only the start are added below.
  let x = Math.floor(ax / scale) - Number(onXEdge && stepX < 0)
  let y = Math.floor(ay / scale) - Number(onYEdge && stepY < 0)

  function emit(cx: number, cy: number): boolean {
    if (cx < 0 || cx >= width || cy < 0 || cy >= height) return true
    const index = cy * width + cx
    const role = index === originIndex
      ? (index === targetIndex ? 'both' : 'origin')
      : (index === targetIndex ? 'target' : 'intermediate')
    return visit(index, role) !== false
  }

  function emitStrips(cx: number, cy: number): boolean {
    return emit(cx, cy) &&
      (!alongXEdge || emit(cx - 1, cy)) &&
      (!alongYEdge || emit(cx, cy - 1)) &&
      (!alongXEdge || !alongYEdge || emit(cx - 1, cy - 1))
  }

  const touchesBackX = onXEdge && stepX !== 0
  const touchesBackY = onYEdge && stepY !== 0
  if (!emitStrips(x, y) ||
      (touchesBackX && !emitStrips(x - stepX, y)) ||
      (touchesBackY && !emitStrips(x, y - stepY)) ||
      (touchesBackX && touchesBackY && !emit(x - stepX, y - stepY))) return 'stopped'

  // Distances from the origin to the next line on each axis, in subtiles.
  let nextX = stepX === 0 ? Infinity : Math.abs((x + Number(stepX > 0)) * scale - ax)
  let nextY = stepY === 0 ? Infinity : Math.abs((y + Number(stepY > 0)) * scale - ay)
  while (nextX <= dx || nextY <= dy) {
    // Compare nextX/dx with nextY/dy via exact integer cross products.
    const crossX = nextX <= dx ? nextX * dy : Infinity
    const crossY = nextY <= dy ? nextY * dx : Infinity
    if (crossX === crossY) {
      // Both flank tiles touch this exact corner before the diagonal tile.
      if (!emit(x + stepX, y) || !emit(x, y + stepY)) return 'stopped'
    }
    if (crossX <= crossY) {
      x += stepX
      nextX += scale
    }
    if (crossY <= crossX) {
      y += stepY
      nextY += scale
    }
    if (!emitStrips(x, y)) return 'stopped'
  }
  return 'complete'
}
