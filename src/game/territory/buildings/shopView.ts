import type { ShopKind } from '../../../balance'
import { canAffordShopPrice } from '../../../sim/commands'
import { requireBuilding } from '../../../sim/catalog'
import type { RunState } from '../../../sim/types'
import type { ReadonlyRunState } from '../interaction'
import { groupedShopKinds } from './categories'
import { footprintGlyph, renderFootprintSvg } from './footprintGlyph'
import { buildingStatLine } from './stats'

export type ShopViewCallbacks = {
  onSelect(kind: ShopKind | null): void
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

  const render = (run: ReadonlyRunState, armed: ShopKind | null) => {
    gold.textContent = `Gold ${run.city.gold}`
    const groups = groupedShopKinds(run.rules, run.shop.kinds)
    list.replaceChildren()
    for (const group of groups) {
      const section = document.createElement('section')
      section.className = 'territory-buildings-shop-group'
      const heading = document.createElement('h2')
      heading.textContent = group.label
      section.append(heading)
      const row = document.createElement('div')
      row.className = 'territory-buildings-shop-row'
      for (const kind of group.kinds) {
        const spec = requireBuilding(run.rules, kind)
        const affordable = canAffordShopPrice(run as RunState, kind)
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'territory-buildings-shop-item'
        btn.dataset.kind = kind
        btn.setAttribute('aria-pressed', armed === kind ? 'true' : 'false')
        btn.disabled = run.over || !affordable
        if (!affordable) btn.dataset.unaffordable = 'true'
        const glyph = footprintGlyph(run.rules, kind)
        btn.innerHTML = `
          <span class="territory-buildings-shop-glyph">${renderFootprintSvg(glyph)}</span>
          <span class="territory-buildings-shop-meta">
            <span class="territory-buildings-shop-name">${spec.label}</span>
            <span class="territory-buildings-shop-cost">${spec.cost}g</span>
            <span class="territory-buildings-shop-stats">${buildingStatLine(run.rules, kind)}</span>
          </span>`
        btn.addEventListener('click', () => callbacks.onSelect(armed === kind ? null : kind), { signal })
        row.append(btn)
      }
      section.append(row)
      list.append(section)
    }
  }

  return { sync: render }
}