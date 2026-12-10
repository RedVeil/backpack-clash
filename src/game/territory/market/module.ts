import { buildOccupancyIndex, type Parcel } from '../../../territory'
import { parcelAt } from '../coordinates'
import type { InteractionContext, InteractionHooks, InteractionModule } from '../interaction'
import { renderLandOfferStrip } from './landShopStrip'
import { mountOfferPanel } from './offerPanel'
import {
  evaluateSession,
  hintForSession,
  overlaysForSession,
  placementKey,
  quotePrice,
  type Session,
} from './sessionPreview'
import { stepRotation } from './parcelFootprint'
import type { OfferRow } from './offers'
import './market.css'

type Tool = 'buy' | 'move'

function parcelById(run: InteractionContext<'market'>['run'], parcelId: string): Parcel | null {
  return run.city.territory.parcels.find(({ id }) => id === parcelId) ?? null
}

const marketModule: InteractionModule<'market'> = {
  id: 'market',
  mount(context) {
    const proceduralPlay = context.playUi?.proceduralPlay ?? false
    const toolsRoot = context.mountHud('tools')
    const panelRoot = context.mountHud('panel')
    if (proceduralPlay) {
      toolsRoot.hidden = true
      panelRoot.hidden = true
    }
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

    let tool: Tool = 'buy'
    let session: Session | null = null
    let occupancy = buildOccupancyIndex(context.run.city.territory)
    let previewCache: { key: string; evaluated: NonNullable<ReturnType<typeof evaluateSession>> } | null = null
    let pointerVisible = false
    let pointerLeftMap = false
    let idleHint: string | null = null
    let placementHintText: string | null = null

    const active = () => context.mode === 'parcel-placement'

    const selectedOfferId = () => (session?.kind === 'offer' ? session.offerId : null)

    const invalidatePreviewCache = () => {
      previewCache = null
    }

    const syncToolbar = () => {
      const engaged = active()
      buyTool.setAttribute('aria-pressed', String(engaged && tool === 'buy'))
      moveTool.setAttribute('aria-pressed', String(engaged && tool === 'move'))
    }

    const panel = mountOfferPanel(shell, context.signal, (row) => selectOffer(row))

    const refreshMarketData = () => {
      panel.refresh(context.run, selectedOfferId())
    }

    const syncPlacementPreview = () => {
      if (!active() || !session || !pointerVisible) {
        context.preview.clear()
        return
      }
      const key = placementKey(session)
      let evaluated = previewCache?.key === key ? previewCache.evaluated : null
      if (!evaluated) {
        const next = evaluateSession(context, session)
        if (!next) {
          context.preview.clear()
          panel.setPlacementHint('This offer is no longer available.')
          invalidatePreviewCache()
          return
        }
        evaluated = next
        previewCache = { key, evaluated }
      }
      context.preview.replace(overlaysForSession(context, session, evaluated))
      const hint = hintForSession(context, session, evaluated)
      panel.setPlacementHint(hint)
      placementHintText = hint
    }

    const applyIdleUi = () => {
      context.preview.clear()
      invalidatePreviewCache()
      if (active()) {
        panel.setIdleHint(tool)
        idleHint = tool === 'move' ? 'Click a new parcel to reposition it.' : 'Select a land offer to place.'
        placementHintText = idleHint
        context.status(null)
      }
      refreshMarketData()
      syncToolbar()
    }

    const setTool = (next: Tool) => {
      tool = next
      if (next === 'buy') {
        if (session?.kind === 'reposition') session = null
      } else if (session?.kind === 'offer') {
        session = null
      }
      invalidatePreviewCache()
      if (!session) applyIdleUi()
      else {
        syncToolbar()
        refreshMarketData()
        syncPlacementPreview()
      }
    }

    const clearSession = () => {
      session = null
      invalidatePreviewCache()
      if (active()) {
        context.status(null)
        applyIdleUi()
      } else {
        refreshMarketData()
      }
    }

    const selectOffer = (row: OfferRow) => {
      if (row.state !== 'placeable' || row.price === null) return
      tool = 'buy'
      const pointer = context.pointer
      session = {
        kind: 'offer',
        offerId: row.offerId,
        x: pointer?.tile.x ?? 0,
        y: pointer?.tile.y ?? 0,
        rot: 0,
      }
      pointerVisible = pointer !== null
      invalidatePreviewCache()
      if (context.mode !== 'parcel-placement') context.activate('parcel-placement')
      syncToolbar()
      refreshMarketData()
      syncPlacementPreview()
    }

    const beginReposition = (parcel: Parcel) => {
      if (parcel.status !== 'new') {
        if (active()) context.status('Only new parcels can be moved this phase.')
        return
      }
      tool = 'move'
      session = { kind: 'reposition', parcelId: parcel.id, x: parcel.x, y: parcel.y, rot: parcel.rot }
      pointerVisible = true
      invalidatePreviewCache()
      syncToolbar()
      refreshMarketData()
      syncPlacementPreview()
    }

    const rotateSession = () => {
      if (!session || !active()) return
      if (session.kind === 'offer') {
        const current = session
        const offer = context.run.market.state.offers.find(({ id }) => id === current.offerId)
        if (!offer) return
        session = { ...current, rot: stepRotation(offer.tiles, current.rot) }
      } else {
        const current = session
        const parcel = parcelById(context.run, current.parcelId)
        if (!parcel) return
        session = { ...current, rot: stepRotation(parcel.tiles, current.rot) }
      }
      invalidatePreviewCache()
      syncPlacementPreview()
    }

    const reconcileSession = (run: InteractionContext<'market'>['run']) => {
      if (!session) return
      if (session.kind === 'offer') {
        const current = session
        const offer = run.market.state.offers.find(({ id }) => id === current.offerId)
        if (!offer || offer.status !== 'available') {
          session = null
          invalidatePreviewCache()
          return
        }
      } else {
        const current = session
        const parcel = run.city.territory.parcels.find(({ id }) => id === current.parcelId)
        if (!parcel || parcel.status !== 'new') {
          session = null
          invalidatePreviewCache()
        }
      }
    }

    const onMarketRunChange = (run: InteractionContext<'market'>['run']) => {
      occupancy = buildOccupancyIndex(run.city.territory)
      reconcileSession(run)
      refreshMarketData()
      panel.refreshReroll(run, () => {
        const result = context.execute({ type: 'rerollLandMarket' })
        if (!result.ok) return
        clearSession()
      })
      if (!active()) {
        context.preview.clear()
        invalidatePreviewCache()
        return
      }
      if (session) syncPlacementPreview()
      else applyIdleUi()
    }

    buyTool.addEventListener('click', () => {
      context.activate('parcel-placement')
      setTool('buy')
    }, { signal: context.signal })
    moveTool.addEventListener('click', () => {
      context.activate('parcel-placement')
      setTool('move')
      if (session?.kind === 'offer') session = null
      invalidatePreviewCache()
      applyIdleUi()
    }, { signal: context.signal })
    rotateBtn.addEventListener('click', () => rotateSession(), { signal: context.signal })

    panel.refreshReroll(context.run, () => {
      const result = context.execute({ type: 'rerollLandMarket' })
      if (!result.ok) return
      clearSession()
    })

    const hooks: InteractionHooks<'market'> = {
      onEnter(mode) {
        if (mode !== 'parcel-placement') return
        syncToolbar()
        refreshMarketData()
        if (session) syncPlacementPreview()
        else applyIdleUi()
      },
      onExit() {
        clearSession()
        pointerVisible = false
      },
      onRunChange(run) {
        onMarketRunChange(run)
      },
      onPointer(pointer) {
        if (!active() || !session) return
        if (!pointer) {
          pointerVisible = false
          pointerLeftMap = true
          context.preview.clear()
          return
        }
        const restoring = pointerLeftMap
        pointerVisible = true
        pointerLeftMap = false
        const next = { ...session, x: pointer.tile.x, y: pointer.tile.y }
        if (!restoring && placementKey(next) === placementKey(session)) return
        session = next
        syncPlacementPreview()
      },
      onClick(pointer) {
        if (!active()) return
        const tile = pointer.tile
        if (tool === 'move' && !session) {
          const hit = parcelAt(context.run.city.territory, tile, occupancy)
          if (hit) beginReposition(hit)
          return
        }
        if (!session) return
        session = { ...session, x: tile.x, y: tile.y }
        invalidatePreviewCache()
        if (session.kind === 'offer') {
          const price = quotePrice(session, context.run)
          if (price === null) {
            context.status('This offer is no longer available.')
            clearSession()
            return
          }
          const evaluated = evaluateSession(context, session)
          if (!evaluated?.legal) {
            context.status(evaluated?.message ?? 'Illegal placement.')
            syncPlacementPreview()
            return
          }
          const result = context.execute({
            type: 'buyParcel',
            offerId: session.offerId,
            x: tile.x,
            y: tile.y,
            rot: session.rot,
            expectedPrice: price,
          })
          if (result.ok) {
            session = null
            tool = 'move'
            invalidatePreviewCache()
            syncToolbar()
            refreshMarketData()
            applyIdleUi()
          }
          return
        }
        const evaluated = evaluateSession(context, session)
        if (!evaluated?.legal) {
          context.status(evaluated?.message ?? 'Illegal placement.')
          syncPlacementPreview()
          return
        }
        context.execute({
          type: 'repositionParcel',
          parcelId: session.parcelId,
          x: tile.x,
          y: tile.y,
          rot: session.rot,
        })
        clearSession()
      },
      onKey(key) {
        if (!active()) return false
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

    if (proceduralPlay && context.playUi) {
      context.playUi.market = {
        selectOffer,
        setMoveTool: () => {
          context.activate('parcel-placement')
          setTool('move')
        },
        rotateSession,
        reroll: () => {
          const result = context.execute({ type: 'rerollLandMarket' })
          if (!result.ok) return
          clearSession()
        },
        selectedOfferId,
        renderLandCategory(root, run) {
          renderLandOfferStrip(root, run, selectedOfferId(), selectOffer, context.signal)
        },
        placementHint: () => placementHintText ?? idleHint,
      }
      context.signal.addEventListener('abort', () => {
        if (context.playUi) context.playUi.market = null
      }, { once: true })
    }

    syncToolbar()
    refreshMarketData()
    return hooks
  },
}

export default marketModule