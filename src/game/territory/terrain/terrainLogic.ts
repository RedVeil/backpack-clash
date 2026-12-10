import { mapTileAt, type MapTile } from '../../../territory/fullMap'
import { TERRAIN_FILL } from '../../draw'
import type { ReadonlyRunState } from '../interaction'
import { footprintAt } from '../coordinates'
import { blocksMovement, movementSpeedModifier } from '../../../terrain/movement'
import { rangedBlocks, isDirectionalCover } from '../../../terrain/ranged'
import { constructionIssue, checkConstruction } from '../../../terrain/construction'
import type { TerrainBlockReason } from '../../../terrain/construction'
import {
  buildOccupancyIndex,
  ownedTiles,
  TERRAIN_KINDS,
  type Coord,
  type OccupancyIndex,
  type OwnedTile,
  type TerrainKind,
} from '../../../territory'
import type { TerrainProperties, TerrainTable } from '../../../terrain/types'
import type { TerritoryOverlay } from '../overlays'

export type SuitabilityClass =
  | 'buildable'
  | 'requires-clearing'
  | 'blocked'
  | 'fertile-bonus'
  | 'mineral-special'

export type TileInspection =
  | { readonly owned: false; readonly tile: Coord; readonly mapTile?: MapTile }
  | {
      readonly owned: true
      readonly tile: Coord
      readonly terrain: TerrainKind
      readonly parcelId: string
      readonly fullMap?: boolean
      readonly parcelStatus: 'new' | 'committed'
      readonly suitability: SuitabilityClass
      readonly construction: TerrainProperties['construction']
      readonly movementLabel: string
      readonly rangedLabel: string
      readonly clearingLabel: string
      readonly bonusLabel: string | null
      readonly occupiedBy: string | null
      readonly buildingNote: string | null
    }

export type OverlayToggles = Readonly<{
  suitability: boolean
  movement: boolean
  ranged: boolean
  economic: boolean
}>

export type LegendEntry = Readonly<{
  kind: TerrainKind
  color: string
  lines: readonly string[]
}>

const SUITABILITY_COLORS: Readonly<Record<SuitabilityClass, number>> = {
  buildable: 0xa7d398,
  'requires-clearing': 0xe0be75,
  blocked: 0xe07a5f,
  'fertile-bonus': 0xb8c86a,
  'mineral-special': 0xc49a6c,
}

const MOVEMENT_BLOCKED = 0xe07a5f
const MOVEMENT_SLOW = 0xd4a574
const RANGED_OBSTRUCT = 0x9a7bb8
const ECONOMIC_TINT = 0xc4b454

export function terrainHex(kind: TerrainKind): string {
  return `#${TERRAIN_FILL[kind].toString(16).padStart(6, '0')}`
}

export function suitabilityForKind(table: TerrainTable, kind: TerrainKind): SuitabilityClass {
  const rule = table[kind].construction
  if (rule === 'blocked') return 'blocked'
  if (rule === 'requires-clearing') return 'requires-clearing'
  if (kind === 'fertile' && table[kind].foodBonus > 0) return 'fertile-bonus'
  if (kind === 'mineral') return 'mineral-special'
  return 'buildable'
}

function movementLabel(table: TerrainTable, kind: TerrainKind): string {
  if (blocksMovement(table, kind)) return 'Impassable'
  const mod = movementSpeedModifier(table, kind)
  if (mod < 1) return `Slowed to ${Math.round(mod * 100)}% speed`
  return 'Normal movement'
}

function rangedLabel(table: TerrainTable, kind: TerrainKind): string {
  if (rangedBlocks(table, kind, 'origin')
    && rangedBlocks(table, kind, 'target')
    && rangedBlocks(table, kind, 'intermediate')) {
    return 'Blocks ranged shots'
  }
  if (isDirectionalCover(table, kind)) {
    return 'Blocks incoming and crossing shots; outgoing permitted'
  }
  if (rangedBlocks(table, kind, 'target') || rangedBlocks(table, kind, 'intermediate')) {
    return 'Blocks some ranged lines'
  }
  return 'Open for ranged attacks'
}

function clearingLabel(table: TerrainTable, kind: TerrainKind): string {
  const rule = table[kind].clearing
  if (!rule.clearable) return 'Cannot be cleared'
  return `Clearable for ${rule.cost} gold → ${rule.becomes}`
}

function bonusLabel(table: TerrainTable, kind: TerrainKind): string | null {
  if (kind === 'fertile' && table.fertile.foodBonus > 0) {
    const pct = Math.round(table.fertile.foodBonus * 100)
    return `Proportional +${pct}% food for eligible buildings at full coverage (production rules pending)`
  }
  if (kind === 'mineral') {
    return 'Supports mine placement (mineral thresholds per building)'
  }
  return null
}

function constructionLine(table: TerrainTable, kind: TerrainKind): string {
  switch (table[kind].construction) {
    case 'allowed':
      return kind === 'mineral'
        ? 'Ordinary construction allowed (mine rules vary by building)'
        : 'Buildable terrain'
    case 'requires-clearing':
      return 'Requires clearing before ordinary construction'
    case 'blocked':
      return 'Permanent construction block'
  }
}

export function buildLegend(table: TerrainTable): LegendEntry[] {
  return TERRAIN_KINDS.map((kind) => ({
    kind,
    color: terrainHex(kind),
    lines: [
      constructionLine(table, kind),
      movementLabel(table, kind),
      rangedLabel(table, kind),
      clearingLabel(table, kind),
      ...(bonusLabel(table, kind) ? [bonusLabel(table, kind)!] : []),
    ],
  }))
}

export function inspectTile(
  run: ReadonlyRunState,
  tile: Coord,
  index: OccupancyIndex = buildOccupancyIndex(run.city.territory),
): TileInspection {
  const owned = index.tileAt(tile.x, tile.y)
  if (!owned) return { owned: false, tile, ...(run.city.territory.map ? { mapTile: mapTileAt(run.city.territory.map, tile) } : {}) }
  const table = run.rules.territory.terrain
  const parcel = run.city.territory.parcels.find((p) => p.id === owned.parcelId)
  const building = footprintAt(run.city.buildings, tile)
  return {
    owned: true,
    tile,
    terrain: owned.terrain,
    parcelId: owned.parcelId,
    ...(run.city.territory.map ? { fullMap: true } : {}),
    parcelStatus: parcel?.status ?? 'committed',
    suitability: suitabilityForKind(table, owned.terrain),
    construction: table[owned.terrain].construction,
    movementLabel: movementLabel(table, owned.terrain),
    rangedLabel: rangedLabel(table, owned.terrain),
    clearingLabel: clearingLabel(table, owned.terrain),
    bonusLabel: bonusLabel(table, owned.terrain),
    occupiedBy: building?.kind ?? null,
    buildingNote: building
      ? `Tile occupied by ${building.kind}; terrain rules still apply to the cell`
      : null,
  }
}

export function terrainIssueForTile(
  index: OccupancyIndex,
  tile: Coord,
  table: TerrainTable,
): TerrainBlockReason | 'not-owned' | null {
  if (!index.owns(tile.x, tile.y)) return 'not-owned'
  const code = constructionIssue(index, [tile], table)
  if (code === 'terrain-blocked') {
    const check = checkConstruction(index, [tile], table)
    return check.ok ? null : check.reason ?? 'blocked'
  }
  return code === 'not-owned' ? 'not-owned' : null
}

export function buildTerrainOverlays(
  territory: ReadonlyRunState['city']['territory'],
  table: TerrainTable,
  toggles: OverlayToggles,
): TerritoryOverlay[] {
  const tiles = ownedTiles(territory)
  const overlays: TerritoryOverlay[] = []
  if (toggles.suitability) {
    const buckets = new Map<SuitabilityClass, Coord[]>()
    for (const t of tiles) {
      const kind = t.terrain
      const bucket = suitabilityForKind(table, kind)
      const list = buckets.get(bucket) ?? []
      list.push({ x: t.x, y: t.y })
      buckets.set(bucket, list)
    }
    for (const [kind, cells] of buckets) {
      if (cells.length) overlays.push({ type: 'tiles', cells, color: SUITABILITY_COLORS[kind], alpha: 0.34 })
    }
  }
  if (toggles.movement) {
    const blocked: Coord[] = []
    const slow: Coord[] = []
    for (const t of tiles) {
      if (blocksMovement(table, t.terrain)) blocked.push({ x: t.x, y: t.y })
      else if (movementSpeedModifier(table, t.terrain) < 1) slow.push({ x: t.x, y: t.y })
    }
    if (blocked.length) overlays.push({ type: 'tiles', cells: blocked, color: MOVEMENT_BLOCKED, alpha: 0.38 })
    if (slow.length) overlays.push({ type: 'tiles', cells: slow, color: MOVEMENT_SLOW, alpha: 0.32 })
  }
  if (toggles.ranged) {
    const obstruct: Coord[] = []
    for (const t of tiles) {
      if (rangedBlocks(table, t.terrain, 'target') || rangedBlocks(table, t.terrain, 'intermediate')) {
        obstruct.push({ x: t.x, y: t.y })
      }
    }
    if (obstruct.length) overlays.push({ type: 'tiles', cells: obstruct, color: RANGED_OBSTRUCT, alpha: 0.3 })
  }
  if (toggles.economic) {
    const special: OwnedTile[] = tiles.filter((t) => t.terrain === 'fertile' || t.terrain === 'mineral')
    if (special.length) {
      overlays.push({
        type: 'terrain',
        tiles: special.map((t) => ({ x: t.x, y: t.y, terrain: t.terrain })),
        alpha: 0.55,
      })
      overlays.push({ type: 'tiles', cells: special, color: ECONOMIC_TINT, alpha: 0.18 })
    }
  }
  return overlays
}