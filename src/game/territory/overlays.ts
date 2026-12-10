import type { Facing } from '../../balance'
import type { Coord, ParcelTile } from '../../territory'

export type TerritoryOverlay =
  | { type: 'tiles'; cells: readonly Coord[]; color?: number; alpha?: number }
  | { type: 'placement'; cells: readonly Coord[]; valid: boolean; shape: 'building' | 'parcel' }
  | { type: 'building-outline' | 'parcel-outline' | 'selection'; cells: readonly Coord[]; color?: number }
  | { type: 'output'; tile: Coord; facing: Facing; color?: number }
  | { type: 'terrain'; tiles: readonly ParcelTile[]; alpha?: number }
  | { type: 'rejection'; tiles: readonly Coord[] }

export type PreviewLayer = {
  replace(overlays: readonly TerritoryOverlay[]): void
  clear(): void
}

/** An owner receives a handle to its own layer only. Releasing it also invalidates the handle. */
export class PreviewLayers<Owner> {
  private readonly layers = new Map<Owner, readonly TerritoryOverlay[]>()

  constructor(private readonly changed: (layers: Iterable<readonly TerritoryOverlay[]>) => void) {}

  open(owner: Owner): PreviewLayer {
    if (this.layers.has(owner)) throw new Error('A preview layer already exists for this owner.')
    const initial: readonly TerritoryOverlay[] = []
    this.layers.set(owner, initial)
    let current = initial
    const replace = (overlays: readonly TerritoryOverlay[]) => {
      if (this.layers.get(owner) !== current || (current.length === 0 && overlays.length === 0)) return
      current = [...overlays]
      this.layers.set(owner, current)
      this.changed(this.layers.values())
    }
    return { replace, clear: () => replace([]) }
  }

  release(owner: Owner): void {
    const current = this.layers.get(owner)
    this.layers.delete(owner)
    if (current?.length) this.changed(this.layers.values())
  }
}
