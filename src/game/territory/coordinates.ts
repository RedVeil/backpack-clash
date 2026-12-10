import { buildingAt } from '../../sim/placement'
import type { Coord, Parcel, Rect, Territory } from '../../territory'
import { buildOccupancyIndex, territoryBounds } from '../../territory'

/** Screen positions and viewport are in logical canvas pixels. World units are unzoomed pixels. */
export type CameraView = Readonly<{ viewport: Readonly<Rect>; center: Readonly<Coord>; zoom: number }>

/** Phaser snaps the projection center to a canvas pixel, including on odd-sized viewports. */
function screenCenter(viewport: Rect): Coord {
  return { x: Math.round(viewport.x + viewport.w / 2), y: Math.round(viewport.y + viewport.h / 2) }
}

export function screenToWorld(screen: Coord, { viewport, center, zoom }: CameraView): Coord {
  const origin = screenCenter(viewport)
  return {
    x: center.x + (screen.x - origin.x) / zoom,
    y: center.y + (screen.y - origin.y) / zoom,
  }
}

export function worldToScreen(world: Coord, { viewport, center, zoom }: CameraView): Coord {
  const origin = screenCenter(viewport)
  return {
    x: origin.x + (world.x - center.x) * zoom,
    y: origin.y + (world.y - center.y) * zoom,
  }
}

/** Browser client coordinates may be CSS-scaled relative to the logical canvas. */
export function clientToScreen(client: Coord, canvas: Rect, logicalSize: { w: number; h: number }): Coord {
  return {
    x: (client.x - canvas.x) * logicalSize.w / canvas.w,
    y: (client.y - canvas.y) * logicalSize.h / canvas.h,
  }
}

export function worldToTile(world: Coord, tileSize: number): Coord {
  return { x: Math.floor(world.x / tileSize), y: Math.floor(world.y / tileSize) }
}

export function tileToWorld(tile: Coord, tileSize: number): Coord {
  return { x: tile.x * tileSize, y: tile.y * tileSize }
}

export function tilesToWorld(tiles: Rect, tileSize: number): Rect {
  return { ...tileToWorld(tiles, tileSize), w: tiles.w * tileSize, h: tiles.h * tileSize }
}

export function tileBounds(tile: Coord, tileSize: number): Rect {
  return tilesToWorld({ ...tile, w: 1, h: 1 }, tileSize)
}

export function tileCenter(tile: Coord, tileSize: number): Coord {
  return tileToWorld({ x: tile.x + 0.5, y: tile.y + 0.5 }, tileSize)
}

export function viewportBounds(view: CameraView): Rect {
  const { viewport, zoom } = view
  return { ...screenToWorld(viewport, view), w: viewport.w / zoom, h: viewport.h / zoom }
}

export function containsPoint(bounds: Rect, point: Coord): boolean {
  return point.x >= bounds.x && point.y >= bounds.y
    && point.x < bounds.x + bounds.w && point.y < bounds.y + bounds.h
}

export function territoryWorldBounds(territory: Territory, tileSize: number): Rect | null {
  const bounds = territoryBounds(territory)
  return bounds && tilesToWorld(bounds, tileSize)
}

/** Hit-test actual, already rotated and placed cells. Empty bounding-box corners miss. */
export function footprintAt<T extends { cells: readonly Coord[] }>(footprints: readonly T[], tile: Coord): T | null {
  return buildingAt(footprints, tile.x, tile.y)
}

export function parcelAt(
  territory: Territory, tile: Coord, index = buildOccupancyIndex(territory),
): Parcel | null {
  const owned = index.tileAt(tile.x, tile.y)
  return owned ? territory.parcels.find(({ id }) => id === owned.parcelId) ?? null : null
}
