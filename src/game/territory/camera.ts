import type { Coord, Rect } from '../../territory'
import { screenToWorld, viewportBounds, type CameraView } from './coordinates'

export type CameraOptions = { minZoom?: number; maxZoom?: number; fitPadding?: number }

/** Camera state is independent of Phaser and the input device. */
export class TerritoryCamera {
  private center: Coord = { x: 0, y: 0 }
  private viewport: Rect
  private zoom: number
  private readonly minZoom: number
  private readonly maxZoom: number
  private readonly fitPadding: number

  constructor(viewport: Rect, options: CameraOptions = {}) {
    this.viewport = { ...viewport }
    this.minZoom = options.minZoom ?? 0.12
    this.maxZoom = options.maxZoom ?? 4
    this.fitPadding = options.fitPadding ?? 28
    if (!Number.isFinite(this.minZoom) || !Number.isFinite(this.maxZoom)
        || this.minZoom <= 0 || this.maxZoom < this.minZoom
        || !Number.isFinite(this.fitPadding) || this.fitPadding < 0) {
      throw new RangeError('Invalid territory camera bounds or fit padding.')
    }
    this.zoom = this.clamp(1)
  }

  get view(): CameraView {
    return { viewport: { ...this.viewport }, center: { ...this.center }, zoom: this.zoom }
  }

  get worldBounds(): Rect {
    return viewportBounds(this.view)
  }

  resize(viewport: Rect): void {
    this.viewport = { ...viewport }
  }

  fit(bounds: Rect): void {
    const width = Math.max(1, this.viewport.w - this.fitPadding * 2)
    const height = Math.max(1, this.viewport.h - this.fitPadding * 2)
    this.zoom = this.clamp(Math.min(width / bounds.w, height / bounds.h))
    this.center = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }
  }

  pan(delta: Coord): void {
    this.center.x -= delta.x / this.zoom
    this.center.y -= delta.y / this.zoom
  }

  zoomBy(factor: number, anchor?: Coord): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    const before = anchor && screenToWorld(anchor, this.view)
    this.zoom = this.clamp(this.zoom * factor)
    if (anchor && before) {
      const after = screenToWorld(anchor, this.view)
      this.center.x += before.x - after.x
      this.center.y += before.y - after.y
    }
  }

  private clamp(zoom: number): number {
    return Math.max(this.minZoom, Math.min(this.maxZoom, zoom))
  }
}
