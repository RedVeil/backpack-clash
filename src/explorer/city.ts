import { mapTiles, MAX_NEUTRAL_HALF_WIDTH, type MapTile } from '../territory/fullMap'
import { placedOutput, resolveFootprint } from '../geometry/footprint'
import { readCityTerritory, type ReadTerritory, type TerritorySource } from '../snapshot/territory'
import type { BuildingSnapshot, CitySnapshotContent } from '../snapshot/types'
import { ownedTiles } from '../territory/geometry'
import { MAX_TERRITORY_DIMENSION } from '../territory/types'
import type { ParcelStatus, TerrainKind } from '../territory/types'
import type { BuildingDefinition, HistoricalDefinitions } from './definitions'

/**
 * Schema 1 stores facing as 0 east, 1 south, 2 west, 3 north.
 * These names are the stored field's meaning. They are not read from the live balance table.
 */
const STORED_FACING = [
  { name: 'east', dx: 1, dy: 0 },
  { name: 'south', dx: 0, dy: 1 },
  { name: 'west', dx: -1, dy: 0 },
  { name: 'north', dx: 0, dy: -1 },
] as const

export type FacingName = (typeof STORED_FACING)[number]['name']

export type MilitaryOutput =
  | { status: 'unavailable' }
  | { status: 'none' }
  | { status: 'direction'; facing: FacingName; x: number; y: number }

export type InspectedBuilding = {
  id: string
  kind: string
  /** Null when the stored document has no usable label for this kind. */
  label: string | null
  x: number
  y: number
  w: number
  h: number
  rot: 0 | 1 | 2 | 3
  facing: 0 | 1 | 2 | 3
  facingName: FacingName
  scarred: boolean
  locked: boolean
  cells: readonly { x: number; y: number }[]
  military: MilitaryOutput
}

export type GridBounds = {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type InspectedTile = { x: number; y: number; terrain: TerrainKind; parcelId: string; state?: MapTile['state'] }

export type InspectedTerritory = {
  source: TerritorySource
  /**
   * `unavailable`: the land could not be rebuilt within the technical limits or is not legal.
   * No tiles are drawn and none are invented; `unavailableReason` says why.
   */
  status: 'available' | 'unavailable'
  unavailableReason: string | null
  /** The land is a guess. It is drawn marked and never simulated. */
  approximate: boolean
  startingTileCount: number
  /** Derived from the stored parcels, in row order. Not a second stored list. */
  tiles: readonly InspectedTile[]
  parcels: readonly { id: string; status: ParcelStatus; tileCount: number }[]
  bounds: GridBounds | null
}

export type CityInspection = {
  /** `missing` is no stored document. `unreadable` failed schema validation. */
  definitions: 'ready' | 'unreadable' | 'missing'
  storedGrid: number | null
  fullMap?: { width: number; height: number; neutralWidth: number }
  territory: InspectedTerritory
  /** Null when the stored grid itself is unavailable. Not reported as zero. */
  cellsOutsideGrid: number | null
  bounds: GridBounds | null
  /** The captured cells span more than the technical territory limit, so no layout is drawn. */
  layoutUnavailable: boolean
  /** The stored grid was too large to draw in full, so the frame is the captured cells. */
  clippedToOccupied: boolean
  buildings: InspectedBuilding[]
  composition: { kind: string; label: string | null; count: number }[]
  gold: number
  round: number
  wins: number
  losses: number
  nextId: number
  rulesVersion: string
  balanceFingerprint: string
}

const MAX_DRAW_SPAN = 64

/**
 * Midpoint of the open edge in front of the captured cells.
 * Same rule as the prototype output tile, applied only to stored cells.
 * This file does not import placement, which sizes footprints from the live catalogue.
 */
export function storedOutputCell(
  cells: readonly { x: number; y: number }[],
  facing: 0 | 1 | 2 | 3,
): { x: number; y: number } | null {
  const { dx, dy } = STORED_FACING[facing]
  const owned = new Set(cells.map((cell) => `${cell.x},${cell.y}`))
  const candidates: { x: number; y: number }[] = []
  for (const cell of cells) {
    const next = { x: cell.x + dx, y: cell.y + dy }
    if (owned.has(`${next.x},${next.y}`)) continue
    candidates.push(next)
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.y - b.y || a.x - b.x)
  return candidates[Math.floor(candidates.length / 2)] ?? null
}

export function inspectCity(
  content: CitySnapshotContent,
  definitions: HistoricalDefinitions | null,
  document: 'ready' | 'unreadable' | 'missing',
): CityInspection {
  const state = definitions && document === 'ready' ? 'ready' : document === 'missing' ? 'missing' : 'unreadable'
  const usable = state === 'ready' ? definitions : null
  const buildings = content.buildings.map((building) => inspectBuilding(building, usable, state))
  const captured = buildings.flatMap((building) => [...building.cells])
  const markers = buildings.flatMap((building) =>
    building.military.status === 'direction' ? [{ x: building.military.x, y: building.military.y }] : [],
  )
  const read = readCityTerritory(content, usable?.grid ?? null)
  const territory = inspectTerritory(read)
  const map = read.status === 'available' ? read.territory.map : undefined
  const frame = drawBounds(captured, markers, usable?.grid ?? null, read.source === 'stored' ? territory.bounds : null)
  const drawable = frame.bounds === null || fitsTechnicalLimits(frame.bounds, Boolean(map))
  return {
    definitions: state,
    storedGrid: usable && !map ? usable.grid : null,
    ...(map ? { fullMap: { width: map.width, height: map.height, neutralWidth: map.neutralWidth } } : {}),
    territory,
    cellsOutsideGrid: map ? cellsOutside(captured, map.width, map.height) : usable ? cellsOutside(captured, usable.grid) : null,
    bounds: drawable ? frame.bounds : null,
    layoutUnavailable: !drawable,
    clippedToOccupied: frame.clippedToOccupied,
    buildings,
    composition: composition(buildings),
    gold: content.gold,
    round: content.round,
    wins: content.wins,
    losses: content.losses,
    nextId: content.nextId,
    rulesVersion: content.rulesVersion,
    balanceFingerprint: content.balanceFingerprint,
  }
}

function inspectTerritory(read: ReadTerritory): InspectedTerritory {
  if (read.status === 'unavailable') {
    return {
      source: read.source,
      status: 'unavailable',
      unavailableReason: read.reason,
      approximate: false,
      startingTileCount: 0,
      tiles: [],
      parcels: [],
      bounds: null,
    }
  }
  const map = read.territory.map
  const tiles = map ? mapTiles(map).map(tile => ({ ...tile, parcelId: '' })) : ownedTiles(read.territory).map((tile) => ({ x: tile.x, y: tile.y, terrain: tile.terrain, parcelId: tile.parcelId }))
  return {
    source: read.source,
    status: 'available',
    unavailableReason: null,
    approximate: read.approximate,
    startingTileCount: read.territory.startingTileCount,
    tiles,
    parcels: read.territory.parcels.map((parcel) => ({ id: parcel.id, status: parcel.status, tileCount: parcel.tiles.length })),
    bounds: span(tiles),
  }
}

/** A frame wider than any territory can be is a malformed record, not something to draw. */
function fitsTechnicalLimits(bounds: GridBounds, completeMap: boolean): boolean {
  return bounds.maxX - bounds.minX < MAX_TERRITORY_DIMENSION + (completeMap ? MAX_NEUTRAL_HALF_WIDTH : 0) && bounds.maxY - bounds.minY < MAX_TERRITORY_DIMENSION
}

function inspectBuilding(
  building: BuildingSnapshot,
  definitions: HistoricalDefinitions | null,
  state: CityInspection['definitions'],
): InspectedBuilding {
  const definition = definitions?.buildings.get(building.kind) ?? null
  const facingName = STORED_FACING[building.facing].name
  return {
    id: building.id,
    kind: building.kind,
    label: definition ? definition.label : null,
    x: building.x,
    y: building.y,
    w: building.w,
    h: building.h,
    rot: building.rot,
    facing: building.facing,
    facingName,
    scarred: building.scarred,
    locked: building.locked,
    cells: building.cells.map((cell) => ({ x: cell.x, y: cell.y })),
    military: militaryOutput(building, definition, state),
  }
}

function militaryOutput(
  building: BuildingSnapshot,
  definition: BuildingDefinition | null,
  state: CityInspection['definitions'],
): MilitaryOutput {
  if (state !== 'ready' || !definition) return { status: 'unavailable' }
  if (!definition.military) return { status: 'none' }
  const authored = definition.footprint?.output
  if (authored && definition.footprint) {
    const placed = placedOutput(resolveFootprint(definition.footprint), building.rot, building.x, building.y)
    if (!placed) return { status: 'unavailable' }
    return { status: 'direction', facing: STORED_FACING[placed.facing].name, x: placed.cell.x, y: placed.cell.y }
  }
  const cell = storedOutputCell(building.cells, building.facing)
  const facing = STORED_FACING[building.facing].name
  if (!cell) return { status: 'unavailable' }
  return { status: 'direction', facing, x: cell.x, y: cell.y }
}

function composition(buildings: readonly InspectedBuilding[]): CityInspection['composition'] {
  const counts = new Map<string, { label: string | null; count: number }>()
  for (const building of buildings) {
    const current = counts.get(building.kind) ?? { label: building.label, count: 0 }
    current.count += 1
    if (current.label === null) current.label = building.label
    counts.set(building.kind, current)
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([kind, value]) => ({ kind, label: value.label, count: value.count }))
}

function cellsOutside(cells: readonly { x: number; y: number }[], grid: number, height = grid): number {
  let outside = 0
  for (const cell of cells) {
    if (cell.x < 0 || cell.y < 0 || cell.x >= grid || cell.y >= height) outside += 1
  }
  return outside
}

function drawBounds(
  captured: readonly { x: number; y: number }[],
  markers: readonly { x: number; y: number }[],
  grid: number | null,
  land: GridBounds | null,
): { bounds: GridBounds | null; clippedToOccupied: boolean } {
  const occupied = span(captured)
  const withMarkers = span([...captured, ...markers])
  if (land) {
    const framed = union(withMarkers, land)
    const wide = framed.maxX - framed.minX > MAX_DRAW_SPAN || framed.maxY - framed.minY > MAX_DRAW_SPAN
    return wide ? { bounds: withMarkers ?? framed, clippedToOccupied: true } : { bounds: framed, clippedToOccupied: false }
  }
  if (!withMarkers && grid === null) return { bounds: null, clippedToOccupied: false }
  const occupiedTooWide =
    occupied !== null && (occupied.maxX - occupied.minX > MAX_DRAW_SPAN || occupied.maxY - occupied.minY > MAX_DRAW_SPAN)
  if (occupiedTooWide) {
    return { bounds: withMarkers, clippedToOccupied: true }
  }
  if (grid === null) return { bounds: withMarkers, clippedToOccupied: false }
  const framed = union(withMarkers, { minX: 0, minY: 0, maxX: grid - 1, maxY: grid - 1 })
  const wide = framed.maxX - framed.minX > MAX_DRAW_SPAN || framed.maxY - framed.minY > MAX_DRAW_SPAN
  if (wide) return { bounds: withMarkers ?? framed, clippedToOccupied: true }
  return { bounds: framed, clippedToOccupied: false }
}

function span(cells: readonly { x: number; y: number }[]): GridBounds | null {
  if (cells.length === 0) return null
  let minX = cells[0]!.x
  let minY = cells[0]!.y
  let maxX = minX
  let maxY = minY
  for (const cell of cells) {
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
  }
  return { minX, minY, maxX, maxY }
}

function union(left: GridBounds | null, right: GridBounds): GridBounds {
  if (!left) return right
  return {
    minX: Math.min(left.minX, right.minX),
    minY: Math.min(left.minY, right.minY),
    maxX: Math.max(left.maxX, right.maxX),
    maxY: Math.max(left.maxY, right.maxY),
  }
}
