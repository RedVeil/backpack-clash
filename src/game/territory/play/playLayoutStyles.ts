const STYLE_ID = 'territory-play-layout-styles'

const CSS = `
.territory-play-body {
  display: flex;
  align-items: stretch;
  gap: 0;
  width: 100%;
  pointer-events: none;
}
.territory-play-panels {
  flex: 1 1 auto;
  pointer-events: auto;
}
.territory-play-terrain-sidebar {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(17rem, 32vw);
  z-index: 25;
  display: flex;
  flex-direction: column;
  pointer-events: auto;
  background: rgba(22, 24, 20, 0.96);
  border-left: 1px solid rgba(200, 203, 184, 0.25);
  padding: 0.35rem 0.5rem 4.5rem;
  overflow: hidden;
}
.territory-play-terrain-sidebar[data-collapsed='true'] {
  width: auto;
  min-width: 2.75rem;
  padding: 0.35rem 0.25rem;
}
.territory-play-terrain-sidebar-toggle {
  align-self: flex-end;
  flex: 0 0 auto;
  font-size: 0.75rem;
  padding: 4px 8px;
  margin-bottom: 0.35rem;
}
.territory-play-terrain-sidebar-body {
  flex: 1 1 auto;
  overflow: auto;
  font-size: 0.8125rem;
}
.territory-play-terrain-sidebar .terrain-panel {
  max-width: none;
}
.territory-play-actions a {
  color: #e0be75;
}
.territory-play .territory-status:empty {
  display: block;
  min-height: 1em;
}
.territory-shop-land-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  align-items: center;
  padding: 0 4px 4px;
}
.territory-buildings-shop-expanded-row[hidden],
.territory-shop-land-toolbar[hidden] {
  display: none;
}
.territory-shop-land-hint {
  margin: 0 4px 4px;
  font-size: 0.8rem;
}
.territory-shop-land-offers {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  align-items: stretch;
}
.territory-shop-land-offer {
  flex: 0 0 auto;
  min-width: 8rem;
  max-width: 11rem;
}
.territory-shop-land-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.territory-shop-category-active {
  box-shadow: inset 0 -2px #e0be75;
}
`

export function ensurePlayLayoutStyles(signal: AbortSignal) {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.append(style)
  signal.addEventListener('abort', () => style.remove(), { once: true })
}