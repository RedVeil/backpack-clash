import type { ReadonlyRunState } from '../interaction'
import { createTerrainMiniature } from './miniature'
import { listOfferRows, rerollCost, type OfferRow } from './offers'
import { rotateTiles } from './parcelFootprint'

/** Horizontal land-offer buttons for the procedural unified shop. */
export function renderLandOfferStrip(
  row: HTMLElement,
  run: ReadonlyRunState,
  selectedOfferId: string | null,
  onSelect: (row: OfferRow) => void,
  signal: AbortSignal,
): void {
  row.classList.add('territory-shop-land-offers')
  const rows = listOfferRows(run)
  const rowById = new Map(rows.map((entry) => [entry.offerId, entry]))
  if (rows.length === 0) {
    row.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'market-empty',
      textContent: 'No land offers right now. The market refreshes when a new build phase opens.',
    }))
    return
  }
  const keep = new Set<string>()
  for (const entry of rows) {
    keep.add(entry.offerId)
    let button = row.querySelector<HTMLButtonElement>(`[data-offer-id="${entry.offerId}"]`)
    if (!button) {
      button = document.createElement('button')
      button.type = 'button'
      button.className = 'market-offer territory-shop-land-offer'
      button.dataset.offerId = entry.offerId
      const miniHost = document.createElement('div')
      miniHost.className = 'territory-shop-land-mini'
      const meta = document.createElement('div')
      meta.className = 'market-offer-meta'
      const title = document.createElement('strong')
      title.className = 'territory-shop-land-tiles'
      const state = document.createElement('span')
      state.className = 'market-offer-state'
      const price = document.createElement('span')
      price.className = 'market-offer-price'
      meta.append(title, state)
      button.append(miniHost, meta, price)
      button.addEventListener('click', () => {
        const latest = rowById.get(entry.offerId)
        if (latest && !button!.disabled) onSelect(latest)
      }, { signal })
      row.append(button)
    }
    const miniHost = button.querySelector('.territory-shop-land-mini')!
    miniHost.replaceChildren(createTerrainMiniature({
      tiles: rotateTiles(entry.offer.tiles, 0),
      title: `${entry.tileCount} tiles`,
    }))
    const title = button.querySelector('.territory-shop-land-tiles')!
    title.textContent = `${entry.tileCount} tiles`
    const state = button.querySelector('.market-offer-state')!
    const price = button.querySelector('.market-offer-price')!
    button.classList.toggle('market-offer-unavailable', entry.state !== 'placeable')
    button.classList.toggle('market-offer-selected', selectedOfferId === entry.offerId)
    button.disabled = entry.state !== 'placeable'
    state.textContent = entry.state === 'purchased'
      ? 'Purchased'
      : entry.state === 'unplaceable'
        ? 'No legal placement'
        : 'Available'
    price.className = 'market-offer-price'
    price.textContent = entry.price === null ? '—' : `${entry.price}g`
    if (entry.price !== null && !entry.affordable) price.classList.add('unaffordable')
  }
  for (const child of [...row.children]) {
    if (child instanceof HTMLButtonElement && child.dataset.offerId && !keep.has(child.dataset.offerId)) {
      child.remove()
    }
  }
}

export function rerollLabel(run: ReadonlyRunState): string {
  const cost = rerollCost(run)
  return cost === null ? 'Reroll market' : `Reroll (${cost}g)`
}