import type { CommandPreview } from '../../../sim/commands'
import {
  buildOccupancyIndex,
  parcelAttachmentTiles,
  parcelTiles,
  rotateShape,
  territoryWithoutParcel,
  type Parcel,
  type Rotation,
} from '../../../territory'
import type { InteractionContext } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import { quotePriceForOffer } from './offers'

export type OfferSession = {
  kind: 'offer'
  offerId: string
  x: number
  y: number
  rot: Rotation
}

export type RepositionSession = {
  kind: 'reposition'
  parcelId: string
  x: number
  y: number
  rot: Rotation
}

export type Session = OfferSession | RepositionSession

export type PlacementKey = string

export function placementKey(session: Session): PlacementKey {
  return `${session.kind}:${session.kind === 'offer' ? session.offerId : session.parcelId}:${session.x},${session.y},${session.rot}`
}

type SessionContext = Pick<InteractionContext<'market'>, 'run' | 'evaluate'>

function offerById(run: InteractionContext<'market'>['run'], offerId: string) {
  return run.market.state.offers.find(({ id }) => id === offerId) ?? null
}

function parcelById(run: InteractionContext<'market'>['run'], parcelId: string): Parcel | null {
  return run.city.territory.parcels.find(({ id }) => id === parcelId) ?? null
}

export function evaluateSession(context: SessionContext, session: Session): CommandPreview | null {
  if (session.kind === 'offer') {
    const price = quotePriceForOffer(context.run, session.offerId)
    if (price === null) return null
    return context.evaluate({
      type: 'buyParcel',
      offerId: session.offerId,
      x: session.x,
      y: session.y,
      rot: session.rot,
      expectedPrice: price,
    })
  }
  return context.evaluate({
    type: 'repositionParcel',
    parcelId: session.parcelId,
    x: session.x,
    y: session.y,
    rot: session.rot,
  })
}

export function overlaysForSession(
  context: SessionContext,
  session: Session,
  evaluated: CommandPreview,
): TerritoryOverlay[] {
  const overlays: TerritoryOverlay[] = []
  if (session.kind === 'offer') {
    const offer = offerById(context.run, session.offerId)
    if (!offer) return overlays
    const terrainTiles = parcelTiles({ tiles: offer.tiles, x: session.x, y: session.y, rot: session.rot })
    overlays.push({ type: 'terrain', tiles: terrainTiles, alpha: 0.82 })
  } else {
    const parcel = parcelById(context.run, session.parcelId)
    if (!parcel) return overlays
    overlays.push({ type: 'parcel-outline', cells: parcelTiles(parcel) })
    const terrainTiles = parcelTiles({ tiles: parcel.tiles, x: session.x, y: session.y, rot: session.rot })
    overlays.push({ type: 'terrain', tiles: terrainTiles, alpha: 0.82 })
  }
  if (evaluated.footprint) {
    overlays.push({
      type: 'placement',
      cells: evaluated.footprint,
      valid: evaluated.legal,
      shape: 'parcel',
    })
  }
  if (!evaluated.legal && evaluated.footprint?.length) {
    overlays.push({ type: 'rejection', tiles: evaluated.footprint })
  }
  const attachment = attachmentOverlayCells(context, session)
  if (attachment.length) {
    overlays.push({ type: 'tiles', cells: attachment, color: 0xc4e3b8, alpha: 0.45 })
  }
  return overlays
}

function attachmentOverlayCells(context: SessionContext, session: Session) {
  const territory = context.run.city.territory
  const base = session.kind === 'reposition'
    ? territoryWithoutParcel(territory, session.parcelId)
    : territory
  const index = buildOccupancyIndex(base)
  if (index.size === 0) return []
  if (session.kind === 'offer') {
    const offer = offerById(context.run, session.offerId)
    if (!offer) return []
    return parcelAttachmentTiles(index, rotateShape(offer.tiles, session.rot), session.x, session.y)
  }
  const parcel = parcelById(context.run, session.parcelId)
  if (!parcel) return []
  return parcelAttachmentTiles(index, rotateShape(parcel.tiles, session.rot), session.x, session.y)
}

export function hintForSession(context: SessionContext, session: Session, evaluated: CommandPreview): string {
  if (session.kind === 'offer') {
    const price = quotePriceForOffer(context.run, session.offerId)
    if (price === null) return 'This offer is no longer available.'
    if (evaluated.legal) return `Place for ${price} gold · Click the map to buy · R to rotate · Esc to cancel`
    return evaluated.message ?? 'Illegal placement.'
  }
  if (evaluated.legal) return 'Click the map to move · R to rotate · Esc to cancel'
  return evaluated.message ?? 'Illegal placement.'
}

export function quotePrice(session: Session, run: InteractionContext<'market'>['run']): number | null {
  if (session.kind !== 'offer') return null
  return quotePriceForOffer(run, session.offerId)
}