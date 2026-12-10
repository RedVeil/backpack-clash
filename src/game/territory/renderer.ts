import type Phaser from 'phaser'
import { isMilitaryKind } from '../../sim/catalog'
import { resolvedOutput } from '../../sim/facing'
import type { RunState } from '../../sim/types'
import { mapTiles } from '../../territory/fullMap'
import { ownedTiles, parcelTiles, type Coord, type ParcelTile } from '../../territory'
import {
  BuildingLabels, drawBuildingShell, drawSpawnTriangle, labelEntriesForCity, strokeFor, TERRAIN_FILL, TILE,
  type LabelEntry,
} from '../draw'
import { outlineSegments } from '../footprintDraw'
import { tileBounds, tileCenter, tileToWorld } from './coordinates'
import type { TerritoryOverlay } from './overlays'

const INK = 0x171a14
const LIGHT = 0xf4f1e8
const NEW_PARCEL = 0xe0be75
const VALID = 0xa7d398
const INVALID = 0xe07a5f

function paintCells(
  graphics: Phaser.GameObjects.Graphics, cells: readonly Coord[], color: number, alpha: number,
) {
  graphics.fillStyle(color, alpha)
  for (const cell of cells) {
    const { x, y, w, h } = tileBounds(cell, TILE)
    graphics.fillRect(x, y, w, h)
  }
}

function paintTerrain(graphics: Phaser.GameObjects.Graphics, tiles: readonly ParcelTile[], alpha: number) {
  for (const tile of tiles) {
    const { x, y, w, h } = tileBounds(tile, TILE)
    graphics.fillStyle(TERRAIN_FILL[tile.terrain], alpha)
    graphics.fillRect(x, y, w - 0.8, h - 0.8)
  }
}

function outline(
  graphics: Phaser.GameObjects.Graphics, cells: readonly Coord[],
  color: number, alpha: number, width = 1, inset = 1, dashed = false,
) {
  graphics.lineStyle(width, color, alpha)
  for (const { x1, y1, x2, y2 } of outlineSegments(cells, TILE, inset)) {
    if (!dashed) {
      graphics.lineBetween(x1, y1, x2, y2)
      continue
    }
    // Two short strokes per exposed tile edge. Dash spacing stays legible while zooming.
    graphics.lineBetween(x1, y1, x1 + (x2 - x1) * 0.35, y1 + (y2 - y1) * 0.35)
    graphics.lineBetween(x1 + (x2 - x1) * 0.65, y1 + (y2 - y1) * 0.65, x2, y2)
  }
}

function fitLabel(entry: LabelEntry, cells: readonly Coord[], area: number): LabelEntry {
  if (area === cells.length) return { ...entry, maxWidth: area === 1 ? TILE - 3 : undefined }
  // The widest contiguous run gives an irregular footprint a label without covering an empty corner.
  let span = { x: cells[0]!.x, y: cells[0]!.y, length: 0 }
  let widest = span
  for (const cell of cells) {
    span = cell.y === span.y && cell.x === span.x + span.length
      ? { ...span, length: span.length + 1 }
      : { ...cell, length: 1 }
    if (span.length > widest.length) widest = span
  }
  const anchor = tileToWorld({ x: widest.x + widest.length / 2, y: widest.y + 0.5 }, TILE)
  return { ...entry, ...anchor, maxWidth: widest.length * TILE - 4 }
}

/** World layers derived from the run. Phaser graphics hold drawing commands only. */
export class TerritoryRenderer {
  private readonly base: Phaser.GameObjects.Graphics
  private readonly overlay: Phaser.GameObjects.Graphics
  private readonly labels: BuildingLabels

  constructor(scene: Phaser.Scene) {
    this.base = scene.add.graphics()
    this.overlay = scene.add.graphics().setDepth(10)
    this.labels = new BuildingLabels(scene, 4)
  }

  render({ city, rules }: RunState): void {
    const graphics = this.base.clear()
    const land = ownedTiles(city.territory)
    const map = city.territory.map
    if (map) {
      const tiles = mapTiles(map)
      const locked = tiles.filter(tile => tile.state === 'locked')
      const neutral = tiles.filter(tile => tile.state === 'neutral')
      paintTerrain(graphics, locked, 0.72)
      paintTerrain(graphics, neutral, 0.93)
      graphics.lineStyle(1, LIGHT, 0.28)
      for (const tile of neutral) {
        const { x, y } = tileToWorld(tile, TILE)
        graphics.lineBetween(x + 4, y + TILE - 4, x + TILE - 4, y + 4)
      }
      outline(graphics, neutral, LIGHT, 0.65, 1, 1, true)
    }
    paintTerrain(graphics, land, 1)
    outline(graphics, land, LIGHT, 0.42, 1, 0.5)
    for (const parcel of city.territory.parcels) {
      const fresh = parcel.status === 'new'
      outline(graphics, parcelTiles(parcel), fresh ? NEW_PARCEL : INK, fresh ? 0.87 : 0.43, 1, 1.15, fresh)
    }

    for (const building of city.buildings) {
      paintCells(graphics, building.cells, INK, 0.8)
      drawBuildingShell(graphics, 0, 0, { ...building, facing: undefined }, rules)
    }
    for (const building of city.buildings) {
      if (!isMilitaryKind(rules, building.kind)) continue
      const output = resolvedOutput(building, rules)
      if (!output) continue
      const { x, y } = tileToWorld(output.cell, TILE)
      drawSpawnTriangle(graphics, x, y, output.facing, strokeFor(building.kind))
    }
    const entries = labelEntriesForCity(city.buildings, 0, 0, rules)
    this.labels.sync(entries.map((entry, index) => {
      const { cells, w, h } = city.buildings[index]!
      return fitLabel(entry, cells, w * h)
    }))
  }

  renderOverlays(layers: Iterable<readonly TerritoryOverlay[]>): void {
    this.overlay.clear()
    for (const layer of layers) {
      for (const item of layer) this.paintOverlay(item)
    }
  }

  dispose(): void {
    this.labels.clear()
    this.overlay.destroy()
    this.base.destroy()
  }

  private paintOverlay(item: TerritoryOverlay) {
    const graphics = this.overlay
    switch (item.type) {
      case 'tiles':
        paintCells(graphics, item.cells, item.color ?? LIGHT, item.alpha ?? 0.27)
        break
      case 'placement': {
        const color = item.valid ? VALID : INVALID
        paintCells(graphics, item.cells, color, 0.29)
        outline(graphics, item.cells, color, 1, 1.5, 1.5, item.shape === 'parcel')
        break
      }
      case 'building-outline':
        outline(graphics, item.cells, item.color ?? LIGHT, 1, 1.5, 1.5)
        break
      case 'parcel-outline':
        outline(graphics, item.cells, item.color ?? NEW_PARCEL, 1, 1.5, 1, true)
        break
      case 'selection':
        paintCells(graphics, item.cells, item.color ?? LIGHT, 0.16)
        outline(graphics, item.cells, item.color ?? LIGHT, 1, 1.5, 1.5)
        break
      case 'output': {
        const { x, y } = tileToWorld(item.tile, TILE)
        drawSpawnTriangle(graphics, x, y, item.facing, item.color ?? LIGHT)
        break
      }
      case 'terrain':
        paintTerrain(graphics, item.tiles, item.alpha ?? 0.75)
        break
      case 'rejection':
        graphics.lineStyle(1.5, INVALID, 1)
        for (const tile of item.tiles) {
          const { x, y } = tileCenter(tile, TILE)
          const radius = TILE / 4
          graphics.lineBetween(x - radius, y - radius, x + radius, y + radius)
          graphics.lineBetween(x + radius, y - radius, x - radius, y + radius)
        }
        break
    }
  }
}
