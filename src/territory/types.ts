/**
 * Territory model. Pure data: no Phaser, DOM, clock, or randomness.
 *
 * Conventions: x grows right, y grows down. Rotation `rot` is a number of
 * clockwise quarter turns (0..3). Every list of tiles is ordered row-major:
 * by y, then by x.
 */

/** Largest absolute coordinate accepted, input or derived. Keeps every sum in the safe-integer range. */
export const MAX_COORDINATE = 2 ** 30
/** Largest configurable maximum width or height. Bounds flood fills and enumeration. */
export const MAX_TERRITORY_DIMENSION = 256

export const TERRAIN_KINDS = ['grass', 'forest', 'rock', 'water', 'fertile', 'mineral'] as const
export type TerrainKind = (typeof TERRAIN_KINDS)[number]

export type Coord = { x: number; y: number }
export type Rotation = 0 | 1 | 2 | 3
export type Rect = { x: number; y: number; w: number; h: number }

/** A tile of a parcel shape, in the parcel's own local coordinates. */
export type ParcelTile = { x: number; y: number; terrain: TerrainKind }

/** An owned tile in city coordinates, derived from a parcel. */
export type OwnedTile = { x: number; y: number; terrain: TerrainKind; parcelId: string }

/** `new` parcels may still be repositioned this build phase. `committed` parcels are permanent. */
export type ParcelStatus = 'new' | 'committed'

/**
 * A parcel is the only authoritative record of owned land. `tiles` is the
 * shape at rotation 0 in local coordinates. The tiles in the city are the
 * shape turned `rot` quarter turns clockwise, shifted so its bounding
 * rectangle starts at (0, 0), then translated by (`x`, `y`).
 */
export type Parcel = {
  id: string
  tiles: readonly ParcelTile[]
  x: number
  y: number
  rot: Rotation
  status: ParcelStatus
}

export type Territory = {
  /** Present only for full-map rules, with no parcels. */
  map?: import('./fullMap').FullMap
  /** Tiles owned before any purchase or reward. Fixed for the run. */
  startingTileCount: number
  parcels: readonly Parcel[]
}

/** Configurable maximum territory dimensions, in tiles. */
export type TerritoryLimits = {
  maxWidth: number
  maxHeight: number
  /** Minimum distinct parcel tiles orthogonally touching existing owned land when expanding. Procedural default: 3. */
  minAttachmentTiles?: number
}

export type TerritoryRejectionCode =
  | 'invalid-coordinate'
  | 'invalid-rotation'
  | 'invalid-terrain'
  | 'invalid-parcel'
  | 'invalid-limits'
  | 'parcel-disconnected'
  | 'tile-limit'
  | 'invalid-starting-size'
  | 'empty-parcel'
  | 'duplicate-tile'
  | 'duplicate-parcel-id'
  | 'unknown-parcel'
  | 'committed-parcel'
  | 'overlap'
  | 'disconnected'
  | 'enclosed-hole'
  | 'insufficient-attachment'
  | 'row-gap'
  | 'column-gap'
  | 'max-width'
  | 'max-height'

export type TerritoryRejection = {
  ok: false
  code: TerritoryRejectionCode
  message: string
  /** First offending tile, row (y) or column (x) when the code has one. */
  at?: Coord
}

export type TerritoryResult = { ok: true; territory: Territory } | TerritoryRejection
export type TerritoryCheck = { ok: true } | TerritoryRejection

/** A legal way to place a parcel shape next to a territory. */
export type Placement = { x: number; y: number; rot: Rotation }
