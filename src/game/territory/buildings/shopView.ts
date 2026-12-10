import type { ShopKind } from '../../../balance'
import { canAffordShopPrice } from '../../../sim/commands'
import { requireBuilding } from '../../../sim/catalog'
import type { RunState } from '../../../sim/types'
import type { ReadonlyRunState } from '../interaction'
import { type ShopCategoryId, groupedShopKinds } from './categories'
import { footprintGlyph, renderFootprintSvg } from './footprintGlyph'

export type ShopViewCallbacks = {
  onSelect(kind: ShopKind): void
}

export type BuildingShopMount = {
  dock: HTMLElement
  sync(run: ReadonlyRunState, armed: ShopKind | null, visible: boolean): void
}

export function mountBuildingShop(
  callbacks: ShopViewCallbacks,
  signal: AbortSignal,
): BuildingShopMount {
  const dock = document.createElement('div')
  dock.className = 'territory-buildings-shop-dock'
  dock.dataset.shopDock = 'true'

  const expanded = document.createElement('div')
  expanded.className = 'territory-buildings-shop-expanded'
  expanded.hidden = true

  const expandedRow = document.createElement('div')
  expandedRow.className = 'territory-buildings-shop-expanded-row'
  expanded.append(expandedRow)

  const bar = document.createElement('div')
  bar.className = 'territory-buildings-shop-bar'

  const gold = document.createElement('span')
  gold.className = 'territory-buildings-gold'

  const categories = document.createElement('div')
  categories.className = 'territory-buildings-shop-categories'
  bar.append(gold, categories)
  dock.append(expanded, bar)

  const itemButtons = new Map<ShopKind, HTMLButtonElement>()
  const categoryButtons = new Map<ShopCategoryId, HTMLButtonElement>()
  let catalogKey = ''
  let expandedCategory: ShopCategoryId | null = null
  let groups: ReturnType<typeof groupedShopKinds> = []

  const stopMapClick = (event: Event) => {
    event.stopPropagation()
  }
  dock.addEventListener('pointerdown', stopMapClick, { signal })
  dock.addEventListener('click', stopMapClick, { signal })
  dock.addEventListener('wheel', (event) => event.stopPropagation(), { signal, passive: true })

  const renderExpanded = () => {
    expandedRow.replaceChildren()
    if (!expandedCategory) {
      expanded.hidden = true
      return
    }
    const group = groups.find((g) => g.id === expandedCategory)
    if (!group) {
      expanded.hidden = true
      return
    }
    expanded.hidden = false
    for (const kind of group.kinds) {
      const button = itemButtons.get(kind)
      if (button) expandedRow.append(button)
    }
  }

  const ensureCatalog = (run: ReadonlyRunState) => {
    const key = run.shop.kinds.join('\0')
    if (key === catalogKey) return
    catalogKey = key
    itemButtons.clear()
    categoryButtons.clear()
    categories.replaceChildren()
    groups = groupedShopKinds(run.rules, run.shop.kinds)
    expandedCategory = null

    for (const group of groups) {
      for (const kind of group.kinds) {
        const spec = requireBuilding(run.rules, kind)
        const glyph = footprintGlyph(run.rules, kind)
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'territory-buildings-shop-item'
        btn.dataset.kind = kind
        btn.title = spec.label
        btn.innerHTML = `
          <span class="territory-buildings-shop-glyph">${renderFootprintSvg(glyph)}</span>
          <span class="territory-buildings-shop-meta">
            <span class="territory-buildings-shop-name">${spec.label}</span>
            <span class="territory-buildings-shop-cost">${spec.cost}g</span>
          </span>`
        itemButtons.set(kind, btn)
      }
      const catBtn = document.createElement('button')
      catBtn.type = 'button'
      catBtn.className = 'territory-buildings-shop-category'
      catBtn.dataset.category = group.id
      catBtn.textContent = group.label
      catBtn.addEventListener('click', () => {
        expandedCategory = expandedCategory === group.id ? null : group.id
        for (const [id, button] of categoryButtons) {
          button.setAttribute('aria-expanded', id === expandedCategory ? 'true' : 'false')
        }
        renderExpanded()
      }, { signal })
      categoryButtons.set(group.id, catBtn)
      categories.append(catBtn)
    }
    renderExpanded()
  }

  dock.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest<HTMLButtonElement>('[data-kind]')
    if (!button?.dataset.kind) return
    callbacks.onSelect(button.dataset.kind as ShopKind)
  }, { signal })

  const sync = (run: ReadonlyRunState, armed: ShopKind | null, visible: boolean) => {
    dock.hidden = !visible
    gold.textContent = `Gold ${run.city.gold}`
    ensureCatalog(run)
    for (const [kind, button] of itemButtons) {
      const affordable = canAffordShopPrice(run as RunState, kind)
      button.disabled = run.over || !affordable
      if (affordable) delete button.dataset.unaffordable
      else button.dataset.unaffordable = 'true'
      button.setAttribute('aria-pressed', armed === kind ? 'true' : 'false')
    }
    for (const [id, button] of categoryButtons) {
      button.setAttribute('aria-expanded', id === expandedCategory ? 'true' : 'false')
    }
    renderExpanded()
  }

  return { dock, sync }
}