import type { ShopKind } from '../../../balance'
import type { ReadonlyRunState } from '../interaction'
import type { OfferRow } from '../market/offers'

export type UnifiedCategoryId = 'eco' | 'army' | 'defense' | 'support' | 'land'

export type UnifiedShopMount = {
  dock: HTMLElement
  sync(run: ReadonlyRunState, visible: boolean): void
  expandedCategory(): UnifiedCategoryId | null
  setExpandedCategory(id: UnifiedCategoryId | null): void
}

export type MarketPlayApi = {
  selectOffer(row: OfferRow): void
  setMoveTool(): void
  rotateSession(): void
  reroll(): void
  selectedOfferId(): string | null
  renderLandCategory(root: HTMLElement, run: ReadonlyRunState): void
  placementHint(): string | null
}

export type BuildingsPlayApi = {
  arm(kind: ShopKind): void
  armedKind(): ShopKind | null
}

export type TerrainPlayApi = {
  inspectTile(tile: { x: number; y: number } | null): void
  activateClearing(): void
  cancelClearing(): void
  isClearingActive(): boolean
  setOverlaysCollapsed(collapsed: boolean): void
}

/** Shared procedural-play shell wiring between the scene and territory modules. */
export type PlayUiBridge = {
  readonly proceduralPlay: true
  sidebarHost: HTMLElement
  shopDockHost: HTMLElement
  unifiedShop: UnifiedShopMount | null
  market: MarketPlayApi | null
  land?: { active(): boolean; toggle(): void; bindHover(element: HTMLElement): void } | null
  buildings: BuildingsPlayApi | null
  terrain: TerrainPlayApi | null
  requestViewportResize(): void
}