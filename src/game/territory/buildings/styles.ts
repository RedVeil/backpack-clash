const STYLE_ID = 'territory-buildings-styles'

const CSS = `
.territory-buildings-shop-dock {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 0;
  pointer-events: auto;
  background: linear-gradient(180deg, rgba(14, 16, 12, 0) 0%, rgba(14, 16, 12, 0.92) 28%);
  padding: 0 8px 6px;
}
.territory-buildings-shop-dock[hidden] {
  display: none;
}
.territory-buildings-shop-expanded {
  overflow-x: auto;
  overflow-y: hidden;
  max-width: 100vw;
  padding: 6px 4px 4px;
}
.territory-buildings-shop-expanded-row {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  min-height: 3.25rem;
  align-items: stretch;
}
.territory-buildings-shop-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px;
  border-top: 1px solid rgba(200, 203, 184, 0.25);
  padding: 6px 4px 2px;
  background: rgba(22, 24, 20, 0.96);
}
.territory-buildings-gold {
  font-size: 0.875rem;
  color: #e0be75;
  min-width: 5rem;
  flex: 0 0 auto;
}
.territory-buildings-shop-categories {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  overflow-x: auto;
  flex: 1 1 auto;
}
.territory-buildings-shop-category {
  flex: 0 0 auto;
  padding: 6px 12px;
  font-size: 0.8125rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.territory-buildings-shop-category[aria-expanded='true'] {
  box-shadow: inset 0 -2px #7dce7a;
}
.territory-buildings-shop-item {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 4px 8px;
  min-width: 6.5rem;
  max-width: 10rem;
  text-align: left;
  flex: 0 0 auto;
}
.territory-buildings-shop-item[data-unaffordable='true'] {
  opacity: 0.55;
}
.territory-buildings-shop-item[aria-pressed='true'] {
  outline: 2px solid #7dce7a;
  outline-offset: 1px;
}
.territory-buildings-shop-glyph svg {
  display: block;
  fill: #9db87a;
}
.territory-buildings-shop-glyph svg rect {
  fill: #9db87a;
}
.territory-buildings-shop-meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  font-size: 0.75rem;
  line-height: 1.25;
}
.territory-buildings-shop-name {
  font-size: 0.8125rem;
}
.territory-buildings-shop-cost {
  color: #e0be75;
}
.territory-buildings-inspector h2 {
  margin: 0 0 6px;
  font-size: 0.9375rem;
}
.territory-buildings-inspector-body {
  font-size: 0.8125rem;
  color: #d8dacf;
}
.territory-buildings-inspector-body p {
  margin: 0 0 6px;
}
.territory-buildings-note {
  color: #f0b4a2;
}
.territory-buildings-inspector-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.territory-buildings-upgrades {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  width: 100%;
}
.territory-buildings-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: stretch;
  min-width: min(24rem, 100%);
  max-width: min(22rem, 100%);
}
.territory-buildings-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  pointer-events: auto;
}
`

export function ensureBuildingStyles(signal: AbortSignal): void {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.append(style)
  signal.addEventListener('abort', () => style.remove(), { once: true })
}