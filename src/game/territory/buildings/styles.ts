const STYLE_ID = 'territory-buildings-styles'

const CSS = `
.territory-buildings-shop {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: flex-start;
  max-width: min(70vw, 56rem);
  max-height: 28vh;
  overflow: auto;
  pointer-events: auto;
}
.territory-buildings-gold {
  font-size: 0.875rem;
  color: #e0be75;
  min-width: 5rem;
}
.territory-buildings-shop-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  flex: 1 1 auto;
}
.territory-buildings-shop-group h2 {
  margin: 0 0 4px;
  font-size: 0.75rem;
  font-weight: 600;
  color: #c2c4b6;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.territory-buildings-shop-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.territory-buildings-shop-item {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 4px 6px;
  max-width: 11rem;
  text-align: left;
}
.territory-buildings-shop-item[data-unaffordable='true'] {
  opacity: 0.55;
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
.territory-buildings-shop-stats {
  color: #b8baa8;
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