import type { ShopKind } from '../../../balance'
import { landPrice } from '../../../sim/tileLand'
import { canAffordShopPrice } from '../../../sim/commands'
import { requireBuilding } from '../../../sim/catalog'
import type { RunState } from '../../../sim/types'
import { groupedShopKinds, type ShopCategoryId } from '../buildings/categories'
import { footprintGlyph, renderFootprintSvg } from '../buildings/footprintGlyph'
import { ensureBuildingStyles } from '../buildings/styles'
import type { ReadonlyRunState } from '../interaction'
import type { PlayUiBridge, UnifiedCategoryId, UnifiedShopMount } from './playUi'
import '../market/market.css'

const BAR_ORDER: UnifiedCategoryId[] = ['eco', 'army', 'defense', 'support', 'land']

const BAR_LABELS: Record<UnifiedCategoryId, string> = {
  eco: 'Economy',
  army: 'Military',
  defense: 'Defense',
  support: 'Support',
  land: 'Land',
}

function toUnifiedId(id: ShopCategoryId): UnifiedCategoryId | null {
  if (id === 'other') return null
  return id
}

export function mountUnifiedShop(bridge: PlayUiBridge, signal: AbortSignal): UnifiedShopMount {
  ensureBuildingStyles(signal)

  const dock = document.createElement('div')
  dock.className = 'territory-buildings-shop-dock'
  dock.dataset.shopDock = 'true'

  const expanded = document.createElement('div')
  expanded.className = 'territory-buildings-shop-expanded'
  expanded.hidden = true

  const expandedRow = document.createElement('div')
  expandedRow.className = 'territory-buildings-shop-expanded-row'

  const landHint = document.createElement('p')
  landHint.className = 'market-placement-hint territory-shop-land-hint'
  landHint.hidden = true

  const landToolbar = document.createElement('div')
  landToolbar.className = 'territory-shop-land-toolbar'
  landToolbar.hidden = true

  const bar = document.createElement('div')
  bar.className = 'territory-buildings-shop-bar'

  const gold = document.createElement('span')
  gold.className = 'territory-buildings-gold'

  const categories = document.createElement('div')
  categories.className = 'territory-buildings-shop-categories'
  bar.append(gold, categories)
  expanded.append(landHint, landToolbar, expandedRow)
  dock.append(expanded, bar)

  const stopMapClick = (event: Event) => event.stopPropagation()
  dock.addEventListener('pointerdown', stopMapClick, { signal })
  dock.addEventListener('click', stopMapClick, { signal })
  dock.addEventListener('wheel', (event) => event.stopPropagation(), { signal, passive: true })

  const itemButtons = new Map<ShopKind, HTMLButtonElement>()
  const categoryButtons = new Map<UnifiedCategoryId, HTMLButtonElement>()
  let catalogKey = ''
  let expandedCategory: UnifiedCategoryId | null = null
  let groups: ReturnType<typeof groupedShopKinds> = []

  const toggleCategory = (id: UnifiedCategoryId) => {
    expandedCategory = expandedCategory === id ? null : id
    for (const [catId, button] of categoryButtons) {
      button.setAttribute('aria-expanded', catId === expandedCategory ? 'true' : 'false')
    }
    renderExpanded()
    bridge.requestViewportResize()
  }

  const renderExpanded = () => {
    expandedRow.replaceChildren()
    expandedRow.hidden = false
    landToolbar.replaceChildren()
    landToolbar.hidden = true
    landHint.hidden = true
    if (!expandedCategory) {
      expanded.hidden = true
      return
    }
    expanded.hidden = false
    if (expandedCategory === 'land' && lastRun.city.territory.map) {
      expandedRow.hidden = true
      const { acquired, remaining, price, freeUnlocks } = landPrice(lastRun)
      const active = bridge.land?.active() ?? false
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.dataset.landTool = 'true'
      toggle.textContent = active ? 'Cancel purchase' : 'Buy land'
      toggle.setAttribute('aria-pressed', String(active))
      toggle.addEventListener('click', () => bridge.land?.toggle(), { signal })
      const details = document.createElement('span')
      details.dataset.landPrice = 'true'
      details.textContent = `${price} gold per tile · ${acquired} acquired · ${remaining} until price rises${freeUnlocks ? ` · ${freeUnlocks} free` : ''}`
      landToolbar.hidden = false
      landToolbar.append(toggle, details)
      if (active) {
        landHint.hidden = false
        bridge.land?.bindHover(landHint)
      }
      return
    }
    if (expandedCategory === 'land') {
      landHint.hidden = false
      landToolbar.hidden = false
      const hint = bridge.market?.placementHint() ?? null
      landHint.textContent = hint ?? 'Select a parcel offer, then click the map to place it.'
      bridge.market?.renderLandCategory(expandedRow, lastRun)
      const controls = document.createElement('div')
      controls.className = 'territory-shop-land-controls'
      const moveBtn = document.createElement('button')
      moveBtn.type = 'button'
      moveBtn.textContent = 'Move new parcel'
      moveBtn.addEventListener('click', () => bridge.market?.setMoveTool(), { signal })
      const rotateBtn = document.createElement('button')
      rotateBtn.type = 'button'
      rotateBtn.textContent = 'Rotate (R)'
      rotateBtn.addEventListener('click', () => bridge.market?.rotateSession(), { signal })
      const rerollBtn = document.createElement('button')
      rerollBtn.type = 'button'
      rerollBtn.textContent = 'Reroll market'
      rerollBtn.addEventListener('click', () => bridge.market?.reroll(), { signal })
      controls.append(moveBtn, rotateBtn, rerollBtn)
      landToolbar.append(controls)
      return
    }
    const shopId = expandedCategory as ShopCategoryId
    const group = groups.find((g) => g.id === shopId)
    if (!group) {
      expanded.hidden = true
      return
    }
    for (const kind of group.kinds) {
      const button = itemButtons.get(kind)
      if (button) expandedRow.append(button)
    }
  }

  let lastRun: ReadonlyRunState = null as unknown as ReadonlyRunState

  const ensureCatalog = (run: ReadonlyRunState) => {
    const key = run.shop.kinds.join('\0')
    if (key === catalogKey) return
    catalogKey = key
    itemButtons.clear()
    categoryButtons.clear()
    categories.replaceChildren()
    groups = groupedShopKinds(run.rules, run.shop.kinds)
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
    }
    for (const id of BAR_ORDER) {
      if (id === 'land') {
        const catBtn = document.createElement('button')
        catBtn.type = 'button'
        catBtn.className = 'territory-buildings-shop-category'
        catBtn.dataset.category = id
        catBtn.textContent = BAR_LABELS.land
        catBtn.addEventListener('click', () => toggleCategory(id), { signal })
        categoryButtons.set(id, catBtn)
        categories.append(catBtn)
        continue
      }
      const group = groups.find((g) => toUnifiedId(g.id) === id)
      if (!group) continue
      const catBtn = document.createElement('button')
      catBtn.type = 'button'
      catBtn.className = 'territory-buildings-shop-category'
      catBtn.dataset.category = id
      catBtn.textContent = BAR_LABELS[id]
      catBtn.addEventListener('click', () => toggleCategory(id), { signal })
      categoryButtons.set(id, catBtn)
      categories.append(catBtn)
    }
    if (expandedCategory && !categoryButtons.has(expandedCategory)) expandedCategory = null
    renderExpanded()
  }

  dock.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest<HTMLButtonElement>('[data-kind]')
    if (!button?.dataset.kind) return
    bridge.buildings?.arm(button.dataset.kind as ShopKind)
  }, { signal })

  const sync = (run: ReadonlyRunState, visible: boolean) => {
    lastRun = run
    dock.hidden = !visible
    gold.textContent = `Gold ${run.city.gold}`
    ensureCatalog(run)
    const armed = bridge.buildings?.armedKind() ?? null
    const selectedOffer = bridge.market?.selectedOfferId() ?? null
    for (const [kind, button] of itemButtons) {
      const affordable = canAffordShopPrice(run as RunState, kind)
      button.disabled = run.over || !affordable
      if (affordable) delete button.dataset.unaffordable
      else button.dataset.unaffordable = 'true'
      button.setAttribute('aria-pressed', armed === kind ? 'true' : 'false')
    }
    renderExpanded()
    for (const [id, button] of categoryButtons) {
      button.setAttribute('aria-expanded', id === expandedCategory ? 'true' : 'false')
      if (id === 'land' && (selectedOffer || bridge.land?.active())) button.classList.add('territory-shop-category-active')
      else button.classList.remove('territory-shop-category-active')
    }
  }

  return {
    dock,
    sync,
    expandedCategory: () => expandedCategory,
    setExpandedCategory: (id) => {
      expandedCategory = id
      for (const [catId, button] of categoryButtons) {
        button.setAttribute('aria-expanded', catId === expandedCategory ? 'true' : 'false')
      }
      renderExpanded()
    },
  }
}