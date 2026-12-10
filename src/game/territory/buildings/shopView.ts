import type { ShopKind } from '../../../balance'
import { canAffordShopPrice } from '../../../sim/commands'
import { requireBuilding } from '../../../sim/catalog'
import type { RunState } from '../../../sim/types'
import type { ReadonlyRunState } from '../interaction'
import { groupedShopKinds } from './categories'
import { footprintGlyph, renderFootprintSvg } from './footprintGlyph'
import { buildingStatLine } from './stats'

export type ShopViewCallbacks = {
  onSelect(kind: ShopKind): void
}

export function mountBuildingShop(
  root: HTMLElement,
  callbacks: ShopViewCallbacks,
  signal: AbortSignal,
): { sync(run: ReadonlyRunState, armed: ShopKind | null): void } {
  root.classList.add('territory-buildings-shop')
  const gold = document.createElement('span')
  gold.className = 'territory-buildings-gold'
  const list = document.createElement('div')
  list.className = 'territory-buildings-shop-groups'
  root.append(gold, list)

  const buttons = new Map<ShopKind, HTMLButtonElement>()
  let catalogKey = ''

  root.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest<HTMLButtonElement>('[data-kind]')
    if (!button?.dataset.kind) return
    callbacks.onSelect(button.dataset.kind as ShopKind)
  }, { signal })

  const ensureCatalog = (run: ReadonlyRunState) => {
    const key = run.shop.kinds.join('\0')
    if (key === catalogKey) return
    catalogKey = key
    buttons.clear()
    list.replaceChildren()
    for (const group of groupedShopKinds(run.rules, run.shop.kinds)) {
      const section = document.createElement('section')
      section.className = 'territory-buildings-shop-group'
      const heading = document.createElement('h2')
      heading.textContent = group.label
      section.append(heading)
      const row = document.createElement('div')
      row.className = 'territory-buildings-shop-row'
      for (const kind of group.kinds) {
        const spec = requireBuilding(run.rules, kind)
        const glyph = footprintGlyph(run.rules, kind)
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'territory-buildings-shop-item'
        btn.dataset.kind = kind
        btn.innerHTML = `
          <span class="territory-buildings-shop-glyph">${renderFootprintSvg(glyph)}</span>
          <span class="territory-buildings-shop-meta">
            <span class="territory-buildings-shop-name">${spec.label}</span>
            <span class="territory-buildings-shop-cost">${spec.cost}g</span>
            <span class="territory-buildings-shop-stats">${buildingStatLine(run.rules, kind)}</span>
          </span>`
        buttons.set(kind, btn)
        row.append(btn)
      }
      section.append(row)
      list.append(section)
    }
  }

  const render = (run: ReadonlyRunState, armed: ShopKind | null) => {
    gold.textContent = `Gold ${run.city.gold}`
    ensureCatalog(run)
    for (const [kind, button] of buttons) {
      const affordable = canAffordShopPrice(run as RunState, kind)
      button.disabled = run.over || !affordable
      if (affordable) delete button.dataset.unaffordable
      else button.dataset.unaffordable = 'true'
      button.setAttribute('aria-pressed', armed === kind ? 'true' : 'false')
    }
  }

  return { sync: render }
}