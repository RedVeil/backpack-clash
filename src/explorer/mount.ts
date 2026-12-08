import { serializeLibraryFile } from '../persistence/index'
import type { SnapshotLibrary } from '../persistence/types'
import { inspectCity } from './city'
import { eventButton } from './events'
import {
  browserQueryFromFields,
  buildCatalog,
  browse,
  documentFor,
  inspectBattle,
  pageForRun,
  pageRuns,
  revealOccurrence,
  RUN_PAGE_SIZE,
  type BrowserFields,
  type BrowserQuery,
  type Catalog,
} from './model'
import {
  renderArchive,
  renderBattlePanel,
  renderBrowser,
  renderCityPanel,
  renderEmptyLibrary,
  renderImportFailure,
  renderOverview,
  renderRuns,
  renderStatus,
} from './render'
import { describeImportError, downloadLibraryFile, importLibraryText, libraryFileName, summarizeImport } from './transfer'

export type ExplorerHost = {
  root: HTMLElement
  library: SnapshotLibrary
  appVersion: string
  onClose?: () => void
  now?: () => string
}

export type ExplorerController = {
  reload: () => Promise<void>
  close: () => void
  /** Drop listeners and ignore results from work already in flight. */
  unmount: () => void
}

type Selection =
  | { type: 'none' }
  | { type: 'occurrence'; occurrenceId: string }
  | { type: 'battle'; battleId: string }

const mounted = new WeakMap<object, () => void>()

/**
 * Mount the explorer into `root`. The same mount can later fill a Balance Lab tab.
 * A second mount on the same root unmounts the previous controller first.
 * Phaser and the live balance table are not imported here.
 */
export function mountSnapshotExplorer(host: ExplorerHost): ExplorerController {
  mounted.get(host.root)?.()
  const now = host.now ?? (() => new Date().toISOString())
  host.root.innerHTML = shell()
  const status = required(host.root, '#explorer-status')
  const overview = required(host.root, '#explorer-overview')
  const archive = required(host.root, '#explorer-archive')
  const list = required(host.root, '#explorer-list')
  const detail = required(host.root, '#explorer-detail')
  const runs = required(host.root, '#explorer-runs')
  const transfer = required(host.root, '#explorer-transfer')
  const snapshots = required(host.root, '#explorer-snapshots')
  const form = requiredForm(host.root, '#explorer-filters')
  let catalog: Catalog | null = null
  let page = 1
  let runPage = 1
  let tab: 'snapshots' | 'runs' = 'snapshots'
  let selection: Selection = { type: 'none' }
  let selectedRun = ''
  let generation = 0
  let disposed = false

  const onSubmit = (event: Event) => event.preventDefault()
  const onInput = () => {
    page = 1
    draw()
  }
  const onClick = (event: Event) => {
    const button = eventButton(event)
    if (!button) return
    const action = button.dataset.action
    if (action === 'retry' || action === 'refresh') {
      void reload()
      return
    }
    if (action === 'export') {
      void exportLibrary()
      return
    }
    if (action === 'close') {
      host.onClose?.()
      return
    }
    if (button.dataset.tab === 'snapshots' || button.dataset.tab === 'runs') {
      tab = button.dataset.tab
      if (tab === 'runs' && catalog && selectedRun) {
        runPage = pageForRun(catalog.humanRuns, selectedRun, currentQuery().pageSize)
      }
      draw()
      return
    }
    if (button.dataset.sort) {
      toggleSort(button.dataset.sort)
      return
    }
    if (button.dataset.page === 'prev' || button.dataset.page === 'next') {
      page += button.dataset.page === 'prev' ? -1 : 1
      draw()
      return
    }
    if (button.dataset.runPage === 'prev' || button.dataset.runPage === 'next') {
      runPage += button.dataset.runPage === 'prev' ? -1 : 1
      draw()
      return
    }
    if (button.dataset.occurrenceOpen) {
      showOccurrence(button.dataset.occurrenceOpen)
      return
    }
    if (button.dataset.battle) {
      selection = { type: 'battle', battleId: button.dataset.battle }
      tab = 'snapshots'
      draw()
      return
    }
    if (button.dataset.run) {
      selectedRun = button.dataset.run
      tab = 'runs'
      draw()
    }
  }
  const file = host.root.querySelector('#explorer-import')
  const onFile = () => {
    if (!isFileInput(file) || !file.files || file.files.length === 0) return
    const picked = file.files[0]
    if (!picked) return
    void importFile(picked)
    file.value = ''
  }
  form.addEventListener('submit', onSubmit)
  form.addEventListener('input', onInput)
  host.root.addEventListener('click', onClick)
  if (isFileInput(file)) file.addEventListener('change', onFile)

  function unmount(): void {
    if (disposed) return
    disposed = true
    generation += 1
    form.removeEventListener('submit', onSubmit)
    form.removeEventListener('input', onInput)
    host.root.removeEventListener('click', onClick)
    if (isFileInput(file)) file.removeEventListener('change', onFile)
    if (mounted.get(host.root) === unmount) mounted.delete(host.root)
  }

  mounted.set(host.root, unmount)
  void reload()

  return { reload, close: () => host.onClose?.(), unmount }

  async function reload(): Promise<void> {
    if (disposed) return
    const token = ++generation
    status.innerHTML = renderStatus('loading', 'Loading the snapshot library…')
    try {
      const started = performance.now()
      const exportedAt = now()
      const fileData = await host.library.exportLibrary({ appVersion: host.appVersion, exportedAt })
      if (disposed || token !== generation) return
      catalog = buildCatalog(fileData, performance.now() - started)
      if (selection.type === 'occurrence' && !catalog.byOccurrence.has(selection.occurrenceId)) selection = { type: 'none' }
      if (selection.type === 'battle' && !catalog.battles.has(selection.battleId)) selection = { type: 'none' }
      if (selectedRun && !catalog.humanRuns.some((run) => run.runId === selectedRun)) selectedRun = ''
      status.replaceChildren()
      draw()
    } catch (error) {
      if (disposed || token !== generation) return
      const message = error instanceof Error ? error.message : 'The snapshot library could not be read.'
      status.innerHTML = renderStatus('error', message)
    }
  }

  async function exportLibrary(): Promise<void> {
    if (disposed) return
    const token = ++generation
    transfer.textContent = 'Exporting the library…'
    try {
      const started = performance.now()
      const exportedAt = now()
      const fileData = await host.library.exportLibrary({ appVersion: host.appVersion, exportedAt })
      if (disposed || token !== generation) return
      downloadLibraryFile(libraryFileName(exportedAt), serializeLibraryFile(fileData))
      catalog = buildCatalog(fileData, performance.now() - started)
      transfer.textContent = `Exported the library at ${exportedAt}.`
      transfer.dataset.import = 'exported'
      status.replaceChildren()
      draw()
    } catch (error) {
      if (disposed || token !== generation) return
      const message = error instanceof Error ? error.message : 'Export failed.'
      transfer.innerHTML = renderImportFailure('Export failed. The stored library was not changed.', [
        { code: 'storage', path: '', message },
      ])
    }
  }

  async function importFile(picked: File): Promise<void> {
    const token = generation
    transfer.textContent = `Reading ${picked.name}…`
    try {
      const text = await picked.text()
      if (disposed || token !== generation) return
      const report = await importLibraryText(host.library, text, now())
      if (disposed || token !== generation) return
      transfer.textContent = summarizeImport(report)
      transfer.dataset.import = 'ok'
      await reload()
    } catch (error) {
      if (disposed || token !== generation) return
      const failure = describeImportError(error)
      transfer.innerHTML = renderImportFailure(failure.title, failure.issues)
    }
  }

  function draw(): void {
    const current = catalog
    if (!current) return
    const query = currentQuery()
    overview.innerHTML = renderOverview(current.overview, current.scanMs)
    archive.innerHTML = renderArchive(current.archive)
    const snapshotTab = requiredButton(host.root, '#explorer-tab-snapshots')
    const runTab = requiredButton(host.root, '#explorer-tab-runs')
    snapshotTab.setAttribute('aria-selected', tab === 'snapshots' ? 'true' : 'false')
    runTab.setAttribute('aria-selected', tab === 'runs' ? 'true' : 'false')
    snapshots.hidden = tab !== 'snapshots'
    runs.hidden = tab !== 'runs'
    if (tab === 'runs') {
      list.innerHTML = ''
      detail.innerHTML = ''
      const view = pageRuns(current.humanRuns, runPage, query.pageSize || RUN_PAGE_SIZE)
      runPage = view.page
      const selected = current.humanRuns.find((run) => run.runId === selectedRun) ?? null
      runs.innerHTML = renderRuns(view, selected)
      return
    }
    runs.innerHTML = ''
    if (current.overview.occurrences === 0) {
      list.innerHTML = renderEmptyLibrary()
    } else {
      const result = browse(current, query)
      page = result.page
      const selectedId = selection.type === 'occurrence' ? selection.occurrenceId : null
      list.innerHTML = renderBrowser(result, query, selectedId)
    }
    detail.innerHTML = renderSelection(current)
  }

  function renderSelection(current: Catalog): string {
    if (selection.type === 'battle') {
      const view = inspectBattle(current, selection.battleId)
      return view ? renderBattlePanel(view) : '<p>That battle is not in the library.</p>'
    }
    if (selection.type === 'occurrence') {
      const row = current.byOccurrence.get(selection.occurrenceId)
      if (!row) return '<p>That snapshot is not in the library.</p>'
      const document = documentFor(current, row.content.balanceFingerprint)
      return renderCityPanel({
        inspection: inspectCity(row.content, document.definitions, document.state),
        occurrence: row.occurrence,
        copies: current.contentCounts.get(row.occurrence.contentId) ?? 1,
        battles: row.battles,
      })
    }
    return '<p class="explorer-note">Select a snapshot to inspect its city. Select a battle from that city to see both sides.</p>'
  }

  function showOccurrence(occurrenceId: string): void {
    selection = { type: 'occurrence', occurrenceId }
    tab = 'snapshots'
    const current = catalog
    if (!current) {
      draw()
      return
    }
    const revealed = revealOccurrence(current, currentQuery(), occurrenceId)
    if (revealed && !revealed.preserved) {
      writeFields(form, fieldsFromQuery(revealed.query))
      page = revealed.page
    }
    draw()
  }

  function toggleSort(sort: string): void {
    const query = currentQuery()
    const direction = query.sort === sort && query.direction === 'desc' ? 'asc' : 'desc'
    const sortField = form.querySelector('[name="sort"]')
    const directionField = form.querySelector('[name="direction"]')
    if (isField(sortField)) sortField.value = sort
    if (isField(directionField)) directionField.value = direction
    page = 1
    draw()
  }

  function currentQuery(): BrowserQuery {
    return browserQueryFromFields(readFields(form), page)
  }
}

function shell(): string {
  return `
    <header class="explorer-bar">
      <div>
        <h1>Snapshot Explorer</h1>
        <p class="explorer-note">Read-only view of recorded cities and battles. It does not resimulate a fight.</p>
      </div>
      <div class="tools">
        <button type="button" data-action="refresh">Refresh</button>
        <button type="button" data-action="export">Export library</button>
        <label class="explorer-import">Import library <input id="explorer-import" type="file" accept="application/json,.json"></label>
        <button type="button" data-action="close">Back to city</button>
      </div>
    </header>
    <p id="explorer-transfer" aria-live="polite"></p>
    <div id="explorer-status" aria-live="polite"></div>
    <div id="explorer-overview"></div>
    <div id="explorer-archive"></div>
    <div class="explorer-tabs" role="tablist">
      <button type="button" id="explorer-tab-snapshots" data-tab="snapshots" role="tab" aria-selected="true">Snapshots</button>
      <button type="button" id="explorer-tab-runs" data-tab="runs" role="tab" aria-selected="false">Runs</button>
    </div>
    <div id="explorer-snapshots">
      <form id="explorer-filters" class="explorer-filters">
        <label>Search <input name="search" type="search" placeholder="Run, id, rules, fingerprint"></label>
        <label>Origin <select name="origin">
          <option value="human" selected>Human</option>
          <option value="ai">AI</option>
          <option value="scripted">Scripted</option>
          <option value="">Any</option>
        </select></label>
        <label>Round <input name="round" inputmode="numeric"></label>
        <label>Wins <input name="wins" inputmode="numeric"></label>
        <label>Losses <input name="losses" inputmode="numeric"></label>
        <label>Run <input name="runId"></label>
        <label>Rules <input name="rulesVersion"></label>
        <label>Balance <input name="balanceFingerprint"></label>
        <label>This city's outcome <select name="outcome">
          <option value="">Any outcome</option>
          <option value="win">Win</option>
          <option value="loss">Loss</option>
          <option value="draw">Draw</option>
        </select></label>
        <label>Recording <select name="recording">
          <option value="">Complete or incomplete</option>
          <option value="complete">Complete</option>
          <option value="incomplete">Incomplete</option>
        </select></label>
        <label>Sort <select name="sort">
          <option value="capturedAt" selected>Captured time</option>
          <option value="round">Round</option>
          <option value="wins">Wins</option>
          <option value="losses">Losses</option>
          <option value="gold">Gold</option>
          <option value="buildings">Buildings</option>
          <option value="origin">Origin</option>
        </select></label>
        <label>Direction <select name="direction">
          <option value="desc" selected>Descending</option>
          <option value="asc">Ascending</option>
        </select></label>
        <label>Page size <select name="pageSize">
          <option value="25">25</option>
          <option value="50" selected>50</option>
          <option value="100">100</option>
        </select></label>
      </form>
      <div id="explorer-list"></div>
      <div id="explorer-detail"></div>
    </div>
    <div id="explorer-runs" hidden></div>
  `
}

function readFields(form: HTMLFormElement): BrowserFields {
  return {
    search: field(form, 'search'),
    origin: field(form, 'origin'),
    round: field(form, 'round'),
    wins: field(form, 'wins'),
    losses: field(form, 'losses'),
    runId: field(form, 'runId'),
    rulesVersion: field(form, 'rulesVersion'),
    balanceFingerprint: field(form, 'balanceFingerprint'),
    outcome: field(form, 'outcome'),
    recording: field(form, 'recording'),
    sort: field(form, 'sort'),
    direction: field(form, 'direction'),
    pageSize: field(form, 'pageSize'),
  }
}

function fieldsFromQuery(query: BrowserQuery): BrowserFields {
  return {
    search: query.search,
    origin: query.origin,
    round: query.round === null ? '' : String(query.round),
    wins: query.wins === null ? '' : String(query.wins),
    losses: query.losses === null ? '' : String(query.losses),
    runId: query.runId,
    rulesVersion: query.rulesVersion,
    balanceFingerprint: query.balanceFingerprint,
    outcome: query.outcome,
    recording: query.recording,
    sort: query.sort,
    direction: query.direction,
    pageSize: String(normalizeSize(query.pageSize)),
  }
}

function writeFields(form: HTMLFormElement, fields: BrowserFields): void {
  for (const [name, value] of Object.entries(fields)) {
    const element = form.elements.namedItem(name)
    if (isField(element)) element.value = value
  }
}

function field(form: HTMLFormElement, name: string): string {
  const element = form.elements.namedItem(name)
  if (isField(element)) return element.value
  return ''
}

function required(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector(selector)
  if (!isNode(element)) throw new Error(`Missing explorer element ${selector}.`)
  return element
}

function requiredForm(root: ParentNode, selector: string): HTMLFormElement {
  const element = root.querySelector(selector)
  if (!isForm(element)) throw new Error(`Missing explorer form ${selector}.`)
  return element
}

function requiredButton(root: ParentNode, selector: string): HTMLButtonElement {
  const element = root.querySelector(selector)
  if (!isButton(element)) throw new Error(`Missing explorer button ${selector}.`)
  return element
}

function isNode(value: unknown): value is HTMLElement {
  if (typeof HTMLElement !== 'undefined' && value instanceof HTMLElement) return true
  return typeof value === 'object' && value !== null && 'querySelector' in value && 'innerHTML' in value
}

function isForm(value: unknown): value is HTMLFormElement {
  if (typeof HTMLFormElement !== 'undefined' && value instanceof HTMLFormElement) return true
  return typeof value === 'object' && value !== null && 'elements' in value && 'addEventListener' in value
}

function isButton(value: unknown): value is HTMLButtonElement {
  if (typeof HTMLButtonElement !== 'undefined' && value instanceof HTMLButtonElement) return true
  return typeof value === 'object' && value !== null && (value as { tagName?: string }).tagName === 'BUTTON'
}

function isField(value: unknown): value is HTMLInputElement | HTMLSelectElement {
  if (typeof HTMLInputElement !== 'undefined' && value instanceof HTMLInputElement) return true
  if (typeof HTMLSelectElement !== 'undefined' && value instanceof HTMLSelectElement) return true
  return typeof value === 'object' && value !== null && typeof (value as { value?: unknown }).value === 'string'
}

function isFileInput(value: unknown): value is HTMLInputElement {
  if (typeof HTMLInputElement !== 'undefined' && value instanceof HTMLInputElement) return true
  return typeof value === 'object' && value !== null && 'files' in value && 'value' in value
}

function normalizeSize(value: number): number {
  if (!Number.isInteger(value) || value < 1) return 50
  return Math.min(value, 100)
}
