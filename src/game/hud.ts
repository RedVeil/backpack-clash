import type { ShopKind } from '../balance'
import { openSnapshotExplorer } from '../explorer/gameEntry'
import { requireBuilding } from '../sim/catalog'
import type { SimRules } from '../sim/rules'
import type { FightOutcome, RunEnd, ShopState } from '../sim/types'
import type { UpgradeOption } from '../sim/upgrade'

export type Tool = ShopKind

export type HudHandlers = {
  onBuy: (kind: ShopKind) => void
  onUpgrade: (into: string) => void
  onCycleFacing: () => void
  onReady: () => void
  onRestart: () => void
  onContinue: () => void
  onSkip: () => void
  onTogglePaths: () => void
  onToggleFields: () => void
  onExportSnapshots: () => void
  onRetrySnapshot: () => void
}

export type HudUpgrade = UpgradeOption & { affordable: boolean }

export type HudModel = {
  mode: 'build' | 'fight'
  gold: number
  wins: number
  losses: number
  round: number
  tool: Tool | null
  shop: ShopState
  /** Shop kinds the command layer says this gold cannot buy. */
  unaffordable: readonly string[]
  upgrades: HudUpgrade[]
  selectedBuildingLabel: string | null
  canReady: boolean
  hint: string
  over: boolean
  endReason: RunEnd | null
  fighting: boolean
  showPaths: boolean
  showFields: boolean
  result: null | {
    outcome: FightOutcome
    loot: number
    scars: string
  }
  snapshot: {
    state: 'idle' | 'saving' | 'saved' | 'failed'
    detail: string
  }
}

let handlers: HudHandlers | null = null
let wired = false

export function ensureHud(next: HudHandlers) {
  handlers = next
  const root = document.getElementById('hud')
  if (!root || wired) return
  wired = true
  root.innerHTML = `
    <div class="bar top-bar">
      <div class="stats">
        <span id="gold"></span>
        <span id="record"></span>
      </div>
      <div class="tools">
        <button type="button" id="facing">Facing</button>
        <button type="button" id="ready">Ready</button>
        <button type="button" id="snapshot-retry" hidden>Retry save</button>
        <button type="button" id="snapshot-export">Export snapshots</button>
        <button type="button" id="snapshot-explorer">Snapshot Explorer</button>
        <span id="snapshot-status" data-state="idle" aria-live="polite" hidden></span>
        <button type="button" id="paths">Paths</button>
        <button type="button" id="fields">Fields</button>
        <button type="button" id="skip">Skip</button>
      </div>
      <p id="hint"></p>
    </div>
    <div class="bar shop-bar" id="shop-bar">
      <div class="offers" id="offers"></div>
      <div class="upgrade-panel" id="upgrade-panel" hidden>
        <span id="upgrade-label"></span>
        <div class="upgrade-options" id="upgrade-options"></div>
      </div>
    </div>
    <div class="fight-labels" id="fight-labels" hidden>
      <span>Your city</span>
      <span>Their city</span>
    </div>
    <div class="panel" id="result" hidden>
      <h2 id="result-title"></h2>
      <p id="result-body"></p>
      <div class="panel-actions">
        <button type="button" id="continue">Continue</button>
        <button type="button" id="restart">New run</button>
      </div>
    </div>
  `
  document.getElementById('facing')?.addEventListener('click', () => handlers?.onCycleFacing())
  document.getElementById('ready')?.addEventListener('click', () => handlers?.onReady())
  document.getElementById('skip')?.addEventListener('click', () => handlers?.onSkip())
  document.getElementById('paths')?.addEventListener('click', () => handlers?.onTogglePaths())
  document.getElementById('fields')?.addEventListener('click', () => handlers?.onToggleFields())
  document.getElementById('continue')?.addEventListener('click', () => handlers?.onContinue())
  document.getElementById('restart')?.addEventListener('click', () => handlers?.onRestart())
  document.getElementById('snapshot-export')?.addEventListener('click', () => handlers?.onExportSnapshots())
  document.getElementById('snapshot-explorer')?.addEventListener('click', () => {
    void openSnapshotExplorer()
  })
  document.getElementById('snapshot-retry')?.addEventListener('click', () => handlers?.onRetrySnapshot())

  if (!document.getElementById('tooltip')) {
    const tip = document.createElement('div')
    tip.id = 'tooltip'
    tip.hidden = true
    root.appendChild(tip)
  }
}

export function showTooltip(html: string, clientX: number, clientY: number) {
  const tip = document.getElementById('tooltip')
  if (!(tip instanceof HTMLElement)) return
  tip.innerHTML = html
  tip.hidden = false
  const pad = 14
  const maxX = window.innerWidth - tip.offsetWidth - pad
  const maxY = window.innerHeight - tip.offsetHeight - pad
  tip.style.left = `${Math.max(pad, Math.min(clientX + 14, maxX))}px`
  tip.style.top = `${Math.max(pad, Math.min(clientY + 14, maxY))}px`
}

export function hideTooltip() {
  const tip = document.getElementById('tooltip')
  if (tip) tip.hidden = true
}

/** Removes combat overlays from the shared legacy HUD when leaving FightScene. */
export function dismissFightOverlay(): void {
  hideTooltip()
  const panel = document.getElementById('result')
  if (panel) panel.hidden = true
  const labels = document.getElementById('fight-labels')
  if (labels) labels.hidden = true
  for (const id of ['skip', 'paths', 'fields', 'continue'] as const) {
    const el = document.getElementById(id)
    if (el instanceof HTMLElement) el.hidden = true
  }
}

export function placeFightLabels(yourTop: number, theirTop: number) {
  const labels = document.querySelectorAll('#fight-labels span')
  const your = labels[0]
  const their = labels[1]
  if (your instanceof HTMLElement) your.style.top = `${yourTop}px`
  if (their instanceof HTMLElement) their.style.top = `${theirTop}px`
}

export function renderHud(model: HudModel, rules: SimRules) {
  const gold = document.getElementById('gold')
  const record = document.getElementById('record')
  const hint = document.getElementById('hint')
  if (gold) gold.textContent = `Gold ${model.gold}`
  if (record) record.textContent = `Round ${model.round} · ${model.wins} wins · ${model.losses} losses`
  if (hint) hint.textContent = model.hint

  const shopBar = document.getElementById('shop-bar')
  if (shopBar) shopBar.hidden = model.mode !== 'build'

  const offers = document.getElementById('offers')
  if (offers) {
    const kinds = model.shop.kinds
    const existing = offers.querySelectorAll('[data-kind]')
    if (existing.length !== kinds.length) {
      offers.innerHTML = kinds
        .map(
          (kind) => `
        <button type="button" class="offer-buy" data-kind="${kind}" id="buy-${kind}"></button>`,
        )
        .join('')
      for (const kind of kinds) {
        document.getElementById(`buy-${kind}`)?.addEventListener('click', () => handlers?.onBuy(kind))
      }
    }
    for (const kind of kinds) {
      const buy = document.getElementById(`buy-${kind}`)
      if (!(buy instanceof HTMLButtonElement)) continue
      const spec = requireBuilding(rules, kind)
      const cost = spec.cost
      buy.textContent = `${spec.label} ${cost}`
      buy.disabled =
        model.mode !== 'build' || model.over || model.unaffordable.includes(kind) || snapshotLocked(model)
      buy.setAttribute('aria-pressed', model.tool === kind ? 'true' : 'false')
    }
  }

  const upgradePanel = document.getElementById('upgrade-panel')
  const upgradeLabel = document.getElementById('upgrade-label')
  const upgradeOptions = document.getElementById('upgrade-options')
  if (upgradePanel && upgradeOptions && upgradeLabel) {
    const show = model.mode === 'build' && model.upgrades.length > 0
    upgradePanel.hidden = !show
    if (show) {
      upgradeLabel.textContent = model.selectedBuildingLabel
        ? `Upgrade ${model.selectedBuildingLabel}`
        : 'Upgrade'
      upgradeOptions.innerHTML = model.upgrades
        .map(
          (option) =>
            `<button type="button" class="upgrade-buy" data-into="${option.into}">${option.label} ${option.cost}</button>`,
        )
        .join('')
      for (const option of model.upgrades) {
        const btn = upgradeOptions.querySelector(`[data-into="${option.into}"]`)
        if (!(btn instanceof HTMLButtonElement)) continue
        btn.disabled = !option.affordable || model.over || snapshotLocked(model)
        btn.addEventListener('click', () => handlers?.onUpgrade(option.into))
      }
    }
  }

  const facing = document.getElementById('facing')
  if (facing instanceof HTMLButtonElement) {
    facing.hidden = model.mode !== 'build'
    facing.disabled = model.mode !== 'build' || model.over || snapshotLocked(model)
  }

  const status = document.getElementById('snapshot-status')
  if (status) {
    const labels = {
      idle: '',
      saving: 'Saving snapshot…',
      saved: 'Snapshot saved',
      failed: 'Snapshot not saved',
    }
    status.textContent = labels[model.snapshot.state]
    status.dataset.state = model.snapshot.state
    status.title = model.snapshot.detail
    status.hidden = model.snapshot.state === 'idle'
  }
  const retry = document.getElementById('snapshot-retry')
  if (retry instanceof HTMLButtonElement) {
    retry.hidden = model.snapshot.state !== 'failed'
    retry.disabled = model.snapshot.state === 'saving'
  }

  const ready = document.getElementById('ready')
  if (ready instanceof HTMLButtonElement) {
    ready.disabled = model.mode !== 'build' || !model.canReady
    ready.hidden = model.mode !== 'build'
  }

  const labels = document.getElementById('fight-labels')
  if (labels) labels.hidden = model.mode !== 'fight'

  const panel = document.getElementById('result')
  const title = document.getElementById('result-title')
  const body = document.getElementById('result-body')
  const paths = document.getElementById('paths')
  if (paths instanceof HTMLButtonElement) {
    paths.hidden = model.mode !== 'fight'
    paths.setAttribute('aria-pressed', model.showPaths ? 'true' : 'false')
  }
  const fields = document.getElementById('fields')
  if (fields instanceof HTMLButtonElement) {
    fields.hidden = model.mode !== 'fight'
    fields.setAttribute('aria-pressed', model.showFields ? 'true' : 'false')
  }

  const skip = document.getElementById('skip')
  const cont = document.getElementById('continue')
  const restart = document.getElementById('restart')
  const showResult = model.over || model.result !== null
  if (panel) panel.hidden = !showResult
  if (title) {
    title.textContent = model.result
      ? resultTitle(model.result.outcome)
      : model.endReason === 'win-cap'
        ? 'The run ends in victory'
        : 'The run ends'
  }
  if (body) {
    body.textContent = model.result
      ? model.result.scars
      : 'Start a new run to build again.'
  }
  if (skip instanceof HTMLButtonElement) skip.hidden = model.mode !== 'fight' || !model.fighting
  if (cont instanceof HTMLButtonElement) cont.hidden = model.result === null
  if (restart instanceof HTMLButtonElement) restart.hidden = !model.over
}

function snapshotLocked(model: HudModel): boolean {
  return model.snapshot.state === 'saving' || model.snapshot.state === 'failed'
}

function resultTitle(outcome: FightOutcome): string {
  if (outcome === 'win') return 'You took their Keep'
  if (outcome === 'loss') return 'Your Keep fell'
  return 'Both Keeps stand'
}
