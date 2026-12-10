import { landPrice } from '../../../sim/tileLand'
import { isPurchaseFrontier, mapTileAt, mapTiles } from '../../../territory/fullMap'
import type { InteractionModule } from '../interaction'
import type { TerritoryOverlay } from '../overlays'

const landModule: InteractionModule<'land'> = {
  id: 'land',
  mount(context) {
    const bridge = context.playUi
    if (!bridge) return {}
    let hover: HTMLElement | null = null
    let frontier: ReturnType<typeof mapTiles> = []

    function update() {
      const map = context.run.city.territory.map
      const active = context.mode === 'land-purchase'
      const pointer = context.pointer
      const tile = active && map && pointer ? mapTileAt(map, pointer.tile) : undefined
      const eligible = tile && map && isPurchaseFrontier(map, tile)
      const price = landPrice(context.run).price
      if (hover) {
        hover.textContent = !tile ? 'Choose a highlighted tile.' :
          `${tile.terrain} (${tile.x}, ${tile.y}) · ${eligible ? `${price} gold` :
            tile.state === 'neutral' ? 'Neutral territory' : tile.state === 'owned' ? 'Already owned' : 'Requires an owned neighbor'}`
      }
      const overlays: TerritoryOverlay[] = []
      if (active) overlays.push({ type: 'tiles', cells: frontier, color: 0xc6e98a, alpha: 0.37 })
      if (tile) overlays.push({ type: 'selection', cells: [tile], color: eligible ? 0xf5ed8e : 0xff947f })
      context.preview.replace(overlays)
    }

    bridge.land = {
      active: () => context.mode === 'land-purchase',
      toggle() {
        if (context.mode === 'land-purchase') context.cancel()
        else context.activate('land-purchase')
      },
      bindHover(element) {
        hover = element
        if (context.mode === 'land-purchase') update()
      },
    }
    return {
      onEnter: update,
      onPointer: update,
      onRunChange(run) {
        const map = run.city.territory.map
        frontier = map ? mapTiles(map).filter(tile => isPurchaseFrontier(map, tile)) : []
        if (context.mode === 'land-purchase') update()
      },
      onClick({ tile }) {
        const selected = context.run.city.territory.map && mapTileAt(context.run.city.territory.map, tile)
        const quote = landPrice(context.run)
        const result = context.execute({ type: 'buyTile', ...tile, expectedPrice: quote.price })
        if (!result.ok) return
        context.playUi?.terrain?.inspectTile(tile)
        context.status(`${selected?.terrain ?? 'Tile'} acquired for ${quote.price} gold.`)
      },
      dispose() { bridge.land = null },
    }
  },
}

export default landModule
