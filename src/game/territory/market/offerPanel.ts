import type { InteractionContext } from '../interaction'
import { createTerrainMiniature } from './miniature'
import { listOfferRows, rerollCost, type OfferRow } from './offers'
import { rotateTiles } from './parcelFootprint'

export type OfferPanel = {
  element: HTMLElement
  refresh(run: InteractionContext<'market'>['run'], selectedOfferId: string | null): void
  refreshReroll(run: InteractionContext<'market'>['run'], onReroll: () => void): void
  setIdleHint(tool: 'buy' | 'move'): void
  setPlacementHint(text: string): void
}

type OfferNodes = {
  button: HTMLButtonElement
  price: HTMLElement
  state: HTMLElement
  miniHost: HTMLElement
}

export function mountOfferPanel(
  shell: HTMLElement,
  signal: AbortSignal,
  onSelect: (row: OfferRow) => void,
): OfferPanel {
  const hint = document.createElement('p')
  hint.className = 'market-placement-hint'
  const offerList = document.createElement('ul')
  offerList.className = 'market-offers'
  const rerollRow = document.createElement('div')
  rerollRow.className = 'market-reroll'
  shell.append(hint, offerList, rerollRow)

  const rowById = new Map<string, OfferRow>()
  const nodesById = new Map<string, OfferNodes>()

  const upsertOffer = (row: OfferRow, selectedOfferId: string | null) => {
    let nodes = nodesById.get(row.offerId)
    if (!nodes) {
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'market-offer'
      button.dataset.offerId = row.offerId
      const miniHost = document.createElement('div')
      miniHost.append(createTerrainMiniature({
        tiles: rotateTiles(row.offer.tiles, 0),
        title: `${row.tileCount} tiles`,
      }))
      const meta = document.createElement('div')
      meta.className = 'market-offer-meta'
      const title = document.createElement('strong')
      title.textContent = `${row.tileCount} tiles`
      const state = document.createElement('span')
      state.className = 'market-offer-state'
      const price = document.createElement('span')
      price.className = 'market-offer-price'
      meta.append(title, state)
      button.append(miniHost, meta, price)
      item.append(button)
      offerList.append(item)
      button.addEventListener('click', () => {
        const latest = rowById.get(row.offerId)
        if (latest && !button.disabled) onSelect(latest)
      }, { signal })
      nodes = { button, price, state, miniHost }
      nodesById.set(row.offerId, nodes)
    }
    const { button, price, state } = nodes
    button.classList.toggle('market-offer-unavailable', row.state !== 'placeable')
    button.classList.toggle('market-offer-selected', selectedOfferId === row.offerId)
    button.disabled = row.state !== 'placeable'
    state.textContent = row.state === 'purchased'
      ? 'Purchased'
      : row.state === 'unplaceable'
        ? 'No legal placement'
        : 'Available'
    price.className = 'market-offer-price'
    if (row.price === null) {
      price.textContent = '—'
    } else {
      price.textContent = `${row.price}g`
      if (!row.affordable) price.classList.add('unaffordable')
    }
  }

  return {
    element: shell,
    refresh(run, selectedOfferId) {
      const rows = listOfferRows(run)
      rowById.clear()
      for (const row of rows) rowById.set(row.offerId, row)
      if (rows.length === 0) {
        if (offerList.dataset.empty !== '1') {
          offerList.replaceChildren()
          const empty = document.createElement('p')
          empty.className = 'market-empty'
          empty.textContent = 'No land offers right now. The market refreshes when a new build phase opens.'
          offerList.append(empty)
          offerList.dataset.empty = '1'
          nodesById.clear()
        }
        return
      }
      if (offerList.dataset.empty === '1') {
        offerList.replaceChildren()
        delete offerList.dataset.empty
        nodesById.clear()
      }
      const keep = new Set(rows.map((row) => row.offerId))
      for (const id of [...nodesById.keys()]) {
        if (!keep.has(id)) {
          nodesById.get(id)?.button.closest('li')?.remove()
          nodesById.delete(id)
        }
      }
      for (const row of rows) upsertOffer(row, selectedOfferId)
    },
    refreshReroll(run, onReroll) {
      rerollRow.replaceChildren()
      const cost = rerollCost(run)
      if (cost === null) return
      const label = document.createElement('span')
      const affordable = run.city.gold >= cost
      label.textContent = `Reroll offers: ${cost}g`
      if (!affordable) label.classList.add('unaffordable')
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Reroll'
      button.disabled = !affordable
      button.addEventListener('click', onReroll, { signal })
      rerollRow.append(label, button)
    },
    setIdleHint(tool) {
      hint.textContent = tool === 'move'
        ? 'Click a dashed gold parcel to reposition it.'
        : 'Select an offer, then click the map to place it.'
    },
    setPlacementHint(text) {
      hint.textContent = text
    },
  }
}