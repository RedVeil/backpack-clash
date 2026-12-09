import { footprintBounds, type Quadrant } from '../geometry/footprint'
import type { Coord, Rect } from '../territory'

export type BattlefieldSide = 0 | 1

export type CityRegion = {
  /** 0 = player (left), 1 = opponent (right, reflected). */
  readonly side: BattlefieldSide
  readonly localBounds: Readonly<Rect>
  readonly worldBounds: Readonly<Rect>
}

/** Reflect an integer tile column across an envelope of the given width. */
export function reflectCell(x: number, width: number): number {
  return width - 1 - x
}

/** Reflect a continuous x coordinate measured from tile edges. */
export function reflectPoint(x: number, width: number): number {
  return width - x
}

/** East and west swap. South and north stay the same. */
export function reflectFacing(facing: Quadrant): Quadrant {
  return facing === 0 ? 2 : facing === 2 ? 0 : facing
}

export function transformFacing(city: CityRegion, facing: Quadrant): Quadrant {
  return city.side === 0 ? facing : reflectFacing(facing)
}

/** Affine transforms also apply outside the source rectangle. */
export function localToWorldCell(city: CityRegion, cell: Readonly<Coord>): Coord {
  const { localBounds, worldBounds } = city
  const x = cell.x - localBounds.x
  return {
    x: worldBounds.x + (city.side === 0 ? x : reflectCell(x, localBounds.w)),
    y: worldBounds.y + (cell.y - localBounds.y),
  }
}

export function worldToLocalCell(city: CityRegion, cell: Readonly<Coord>): Coord {
  const { localBounds, worldBounds } = city
  const x = cell.x - worldBounds.x
  return {
    x: localBounds.x + (city.side === 0 ? x : reflectCell(x, localBounds.w)),
    y: localBounds.y + (cell.y - worldBounds.y),
  }
}

export function localToWorldPoint(city: CityRegion, point: Readonly<Coord>): Coord {
  const { localBounds, worldBounds } = city
  const x = point.x - localBounds.x
  return {
    x: worldBounds.x + (city.side === 0 ? x : reflectPoint(x, localBounds.w)),
    y: worldBounds.y + (point.y - localBounds.y),
  }
}

export function worldToLocalPoint(city: CityRegion, point: Readonly<Coord>): Coord {
  const { localBounds, worldBounds } = city
  const x = point.x - worldBounds.x
  return {
    x: localBounds.x + (city.side === 0 ? x : reflectPoint(x, localBounds.w)),
    y: localBounds.y + (point.y - worldBounds.y),
  }
}

/** Transform the actual occupied cells of a non-empty placed footprint in input order. */
export function localToWorldBuilding(city: CityRegion, occupied: readonly Readonly<Coord>[]): Rect & { cells: Coord[] } {
  const cells = occupied.map((cell) => localToWorldCell(city, cell))
  return { ...footprintBounds(cells), cells }
}

export type MilitaryOutput = { readonly cell: Readonly<Coord>; readonly facing: Quadrant }

/** Transform an output already resolved in city space, including its facing. */
export function localToWorldOutput(city: CityRegion, output: MilitaryOutput | null): MilitaryOutput | null {
  if (!output) return null
  return { cell: localToWorldCell(city, output.cell), facing: transformFacing(city, output.facing) }
}
