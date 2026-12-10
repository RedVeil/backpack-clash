import { cellsFootprint, distinctRotations, nextRotation, type Footprint } from '../../../geometry/footprint'
import { rotateShape, type ParcelTile, type Rotation } from '../../../territory'

export function footprintFromTiles(tiles: readonly ParcelTile[]): Footprint {
  return cellsFootprint(tiles.map(({ x, y }) => ({ x, y })))
}

export function rotationsForTiles(tiles: readonly ParcelTile[]): Rotation[] {
  return distinctRotations(footprintFromTiles(tiles)) as Rotation[]
}

export function rotateTiles(tiles: readonly ParcelTile[], rot: Rotation): ParcelTile[] {
  return rotateShape(tiles, rot)
}

export function stepRotation(tiles: readonly ParcelTile[], rot: Rotation): Rotation {
  return nextRotation(footprintFromTiles(tiles), rot) as Rotation
}