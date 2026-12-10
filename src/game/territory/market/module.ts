import { parcelTiles, buildOccupancyIndex, type Parcel, type Rotation } from '../../../territory'
import { parcelAt } from '../coordinates'
import type { InteractionContext, InteractionHooks, InteractionModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'
import { createTerrainMiniature } from './miniature'
import { listOfferRows, quotePriceForOffer, rerollCost, type OfferRow } from './offers'
import { rotateTiles, stepRotation } from './parcelFootprint'
import './market.css'

type Tool = 'buy' | 'move'

type OfferSession = {
  kind: 'offer'
  offerId: string
  x: number
  y: number
  rot: Rotation
}

type RepositionSession = {
  kind: 'reposition'
  parcelId: string
  x: number
  y: number
  rot: Rotation
}

type Session = OfferSession | RepositionSession

function sessionPrice(context: InteractionContext<'market'>, session: OfferSession): number | null {
  return quotePriceForOffer(context.run, session.offerId)
}

function offerById(run: InteractionContext<'market'>['run'], offerId: string) {
  return run.market.state.offers.find(({ id }) => id === offerId) ?? null
}

function parcelById(run: InteractionContext<'market'>['run'], parcelId: string): Parcel | null {
  return run.city.territory.parcels.find(({ id }) => id === parcelId) ?? null
}

function previewForSession(context: InteractionContext<'market'>, session: Session): TerritoryOverlay[] {
  const overlays: TerritoryOverlay[] = []
  if (session.kind === 'offer') {
    const offer = offerById(context.run, session.offerId)
    if (!offer) return overlays
    const price = sessionPrice(context, session)
    if (price === null) return overlays
    const preview = context.evaluate({
      type: 'buyParcel',
      offerId: session.offerId,
      x: session.x,
      y: session.y,
      rot: session.rot,
      expectedPrice: price,
    })
    const terrainTiles = parcelTiles({ tiles: offer.tiles, x: session.x, y: session.y, rot: session.rot })
    overlays.push({ type: 'terrain', tiles: terrainTiles, alpha: 0.82 })
    if (preview.footprint) {
      overlays.push({
        type: 'placement',
        cells: preview.footprint,
        valid: preview.legal,
        shape: 'parcel',
      })
    }
    if (!preview.legal && preview.footprint?.length) {
      overlays.push({ type: 'rejection', tiles: preview.footprint })
    }
    return overlays
  }
  const parcel = parcelById(context.run, session.parcelId)
  if (!parcel) return overlays
  const preview = context.evaluate({
    type: 'repositionParcel',
    parcelId: session.parcelId,
    x: session.x,
    y: session.y,
    rot: session.rot,
  })
  overlays.push({
    type: 'parcel-outline',
    cells: parcelTiles(parcel),
  })
  const terrainTiles = parcelTiles({ tiles: parcel.tiles, x: session.x, y: session.y, rot: session.rot })
  overlays.push({ type: 'terrain', tiles: terrainTiles, alpha: 0.82 })
  if (preview.footprint) {
    overlays.push({
      type: 'placement',
      cells: preview.footprint,
      valid: preview.legal,
      shape: 'parcel',
    })
  }
  if (!preview.legal && preview.footprint?.length) {
    overlays.push({ type: 'rejection', tiles: preview.footprint })
  }
  return overlays
}

function placementHint(context: InteractionContext<'market'>, session: Session): string | null {
  if (session.kind === 'offer') {
    const price = sessionPrice(context, session)
    if (price === null) return 'This offer is no longer available.'
    const preview = context.evaluate({
      type: 'buyParcel',
      offerId: session.offerId,
      x: session.x,
      y: session.y,
      rot: session.rot,
      expectedPrice: price,
    })
    if (preview.legal) return `Place for ${price} gold · Click the map to buy · R to rotate · Esc to cancel`
    return preview.message ?? 'Illegal placement.'
  }
  const preview = context.evaluate({
    type: 'repositionParcel',
    parcelId: session.parcelId,
    x: session.x,
    y: session.y,
    rot: session.rot,
  })
  if (preview.legal) return 'Click the map to move · R to rotate · Esc to cancel'
  return preview.message ?? 'Illegal placement.'
}

const marketModule: InteractionModule<'market'> = {
  id: 'market',
  mount(context) {
    const toolsRoot = context.mountHud('tools')
    const panelRoot = context.mountHud('panel')
    const shell = document.createElement('div')
    shell.className = 'market-module'
    panelRoot.append(shell)

    const styleTools = document.createElement('div')
    styleTools.className = 'market-module-tools'
    const buyTool = document.createElement('button')
    buyTool.type = 'button'
    buyTool.textContent = 'Buy land'
    const moveTool = document.createElement('button')
    moveTool.type = 'button'
    moveTool.textContent = 'Move new parcel'
    const rotateBtn = document.createElement('button')
    rotateBtn.type = 'button'
    rotateBtn.textContent = 'Rotate (R)'
    styleTools.append(buyTool, moveTool, rotateBtn)
    toolsRoot.append(styleTools)

    const hint = document.createElement('p')
    hint.className = 'market-placement-hint'
    const offerList = document.createElement('ul')
    offerList.className = 'market-offers'
    const rerollRow = document.createElement('div')
    rerollRow.className = 'market-reroll'
    shell.append(hint, offerList, rerollRow)

    let tool: Tool = 'buy'
    let session: Session | null = null
    let occupancy = buildOccupancyIndex(context.run.city.territory)

    const setTool = (next: Tool) => {
      tool = next
      buyTool.setAttribute('aria-pressed', String(next === 'buy'))
      moveTool.setAttribute('aria-pressed', String(next === 'move'))
      if (next === 'buy') {
        session = session?.kind === 'reposition' ? null : session
      } else {
        session = session?.kind === 'offer' ? null : session
      }
      publish()
    }

    const clearSession = () => {
      session = null
      context.preview.clear()
      context.status(null)
      hint.textContent = ''
      renderOffers()
    }

    const publish = () => {
      if (!session) {
        context.preview.clear()
        hint.textContent = tool === 'move'
          ? 'Click a dashed gold parcel to reposition it.'
          : 'Select an offer, then click the map to place it.'
        context.status(null)
        renderOffers()
        return
      }
      context.preview.replace(previewForSession(context, session))
      hint.textContent = placementHint(context, session) ?? ''
      renderOffers()
    }

    const selectOffer = (row: OfferRow) => {
      if (row.state !== 'placeable' || row.price === null) return
      const pointer = context.pointer
      session = {
        kind: 'offer',
        offerId: row.offerId,
        x: pointer?.tile.x ?? 0,
        y: pointer?.tile.y ?? 0,
        rot: 0,
      }
      if (context.mode !== 'parcel-placement') context.activate('parcel-placement')
      publish()
    }

    const beginReposition = (parcel: Parcel) => {
      if (parcel.status !== 'new') {
        context.status('Only new parcels can be moved this phase.')
        return
      }
      session = { kind: 'reposition', parcelId: parcel.id, x: parcel.x, y: parcel.y, rot: parcel.rot }
      publish()
    }

    const rotateSession = () => {
      if (!session) return
      if (session.kind === 'offer') {
        const offer = offerById(context.run, session.offerId)
        if (!offer) return
        session = { ...session, rot: stepRotation(offer.tiles, session.rot) }
      } else {
        const parcel = parcelById(context.run, session.parcelId)
        if (!parcel) return
        session = { ...session, rot: stepRotation(parcel.tiles, session.rot) }
      }
      publish()
    }

    const renderOffers = () => {
      const rows = listOfferRows(context.run)
      offerList.replaceChildren()
      if (rows.length === 0) {
        const empty = document.createElement('p')
        empty.className = 'market-empty'
        empty.textContent = 'No land offers right now. The market refreshes when a new build phase opens.'
        offerList.append(empty)
        return
      }
      for (const row of rows) {
        const item = document.createElement('li')
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'market-offer'
        if (row.state !== 'placeable') button.classList.add('market-offer-unavailable')
        if (session?.kind === 'offer' && session.offerId === row.offerId) {
          button.classList.add('market-offer-selected')
        }
        button.disabled = row.state !== 'placeable'
        const mini = createTerrainMiniature({
          tiles: rotateTiles(row.offer.tiles, 0),
          title: `${row.tileCount} tiles`,
        })
        const meta = document.createElement('div')
        meta.className = 'market-offer-meta'
        const title = document.createElement('strong')
        title.textContent = `${row.tileCount} tiles`
        const state = document.createElement('span')
        state.className = 'market-offer-state'
        state.textContent = row.state === 'purchased'
          ? 'Purchased'
          : row.state === 'unplaceable'
            ? 'No legal placement'
            : 'Available'
        meta.append(title, state)
        const price = document.createElement('span')
        price.className = 'market-offer-price'
        if (row.price === null) {
          price.textContent = '—'
        } else {
          price.textContent = `${row.price}g`
          if (!row.affordable) price.classList.add('unaffordable')
        }
        button.append(mini, meta, price)
        button.addEventListener('click', () => selectOffer(row), { signal: context.signal })
        item.append(button)
        offerList.append(item)
      }
    }

    const renderReroll = () => {
      rerollRow.replaceChildren()
      const cost = rerollCost(context.run)
      if (cost === null) return
      const label = document.createElement('span')
      const affordable = context.run.city.gold >= cost
      label.textContent = `Reroll offers: ${cost}g`
      if (!affordable) label.classList.add('unaffordable')
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Reroll'
      button.disabled = !affordable
      button.addEventListener('click', () => {
        const result = context.execute({ type: 'rerollLandMarket' })
        if (!result.ok) return
        clearSession()
        occupancy = buildOccupancyIndex(context.run.city.territory)
      }, { signal: context.signal })
      rerollRow.append(label, button)
    }

    const syncHud = () => {
      renderOffers()
      renderReroll()
      publish()
    }

    buyTool.addEventListener('click', () => {
      context.activate('parcel-placement')
      setTool('buy')
    }, { signal: context.signal })
    moveTool.addEventListener('click', () => {
      context.activate('parcel-placement')
      setTool('move')
      clearSession()
    }, { signal: context.signal })
    rotateBtn.addEventListener('click', () => rotateSession(), { signal: context.signal })

    const hooks: InteractionHooks<'market'> = {
      onEnter(mode) {
        if (mode === 'parcel-placement') syncHud()
      },
      onExit() {
        clearSession()
      },
      onRunChange(run) {
        occupancy = buildOccupancyIndex(run.city.territory)
        if (session?.kind === 'offer') {
          const current = session
          const offer = run.market.state.offers.find(({ id }) => id === current.offerId)
          if (!offer || offer.status !== 'available') {
            clearSession()
            syncHud()
            return
          }
        }
        if (session?.kind === 'reposition') {
          const current = session
          const parcel = run.city.territory.parcels.find(({ id }) => id === current.parcelId)
          if (!parcel || parcel.status !== 'new') {
            clearSession()
            syncHud()
            return
          }
        }
        syncHud()
      },
      onPointer(pointer) {
        if (!session || !pointer) return
        session = { ...session, x: pointer.tile.x, y: pointer.tile.y }
        publish()
      },
      onClick(pointer) {
        if (tool === 'move' && !session) {
          const hit = parcelAt(context.run.city.territory, pointer.tile, occupancy)
          if (hit) beginReposition(hit)
          return
        }
        if (!session) return
        if (session.kind === 'offer') {
          const price = sessionPrice(context, session)
          if (price === null) {
            context.status('This offer is no longer available.')
            clearSession()
            return
          }
          const preview = context.evaluate({
            type: 'buyParcel',
            offerId: session.offerId,
            x: session.x,
            y: session.y,
            rot: session.rot,
            expectedPrice: price,
          })
          if (!preview.legal) {
            context.status(preview.message)
            publish()
            return
          }
          const result = context.execute({
            type: 'buyParcel',
            offerId: session.offerId,
            x: session.x,
            y: session.y,
            rot: session.rot,
            expectedPrice: price,
          })
          if (result.ok) {
            session = null
            tool = 'move'
            setTool('move')
          }
          return
        }
        const preview = context.evaluate({
          type: 'repositionParcel',
          parcelId: session.parcelId,
          x: session.x,
          y: session.y,
          rot: session.rot,
        })
        if (!preview.legal) {
          context.status(preview.message)
          publish()
          return
        }
        context.execute({
          type: 'repositionParcel',
          parcelId: session.parcelId,
          x: session.x,
          y: session.y,
          rot: session.rot,
        })
        clearSession()
      },
      onKey(key) {
        if (key.key === 'r' || key.key === 'R') {
          rotateSession()
          return true
        }
        return false
      },
      dispose() {
        shell.remove()
        styleTools.remove()
      },
    }

    syncHud()
    return hooks
  },
}

export default marketModule