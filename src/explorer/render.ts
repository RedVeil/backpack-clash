import type { ArchivedRecord, SnapshotOccurrence } from '../snapshot/types'
import type { CityInspection, InspectedBuilding, MilitaryOutput } from './city'
import { escapeHtml, formatCapturedAt, formatScan } from './html'
import {
  participantOutcome,
  type BattleLink,
  type BattleView,
  type BrowserPage,
  type BrowserQuery,
  type HumanRun,
  type Overview,
  type RunPage,
  type RunStep,
} from './model'

const PALETTE = [
  '#7d9a62',
  '#d2b56b',
  '#6ea0b5',
  '#c4846a',
  '#8d7bb5',
  '#b56b84',
  '#6aab96',
  '#b5a48d',
  '#7f8c4a',
  '#4f7f8a',
  '#a36b4a',
  '#8a8f6a',
]

const CELL = 18

const TERRAIN_COLOR: Record<string, string> = {
  grass: '#46603a',
  forest: '#24402a',
  rock: '#74726a',
  water: '#2f5f8f',
  fertile: '#7a8f2e',
  mineral: '#8a6a3a',
}

export function renderOverview(overview: Overview, scanMs: number): string {
  return `
    <dl class="explorer-stats">
      ${stat('contents', 'Unique city contents', overview.contents)}
      ${stat('occurrences', 'Snapshot occurrences', overview.occurrences)}
      ${stat('battles', 'Recorded battles', overview.battles)}
      ${stat('runs', 'Unique runs', overview.runs)}
      ${stat('human', 'Human occurrences', overview.human)}
      ${stat('scripted', 'Scripted occurrences', overview.scripted)}
      ${stat('ai', 'AI occurrences', overview.ai)}
      ${stat('balances', 'Stored balance configurations', overview.balances)}
      ${stat('archived', 'Archived records', overview.archived)}
      ${stat('unbattled', 'Occurrences without a battle', overview.unbattled)}
    </dl>
    <p class="explorer-note">Unique runs are human and AI run ids. Scripted opponents are not runs, even when they share a run id with a player.</p>
    <p class="explorer-note" data-stat="scan">Library scan ${escapeHtml(formatScan(scanMs))}. Filters sort this copy and do not scan again.</p>
  `
}

export function renderArchive(records: readonly ArchivedRecord[]): string {
  if (records.length === 0) return ''
  const shown = records.slice(0, 20)
  const extra = records.length - shown.length
  const rows = shown
    .map((record) => {
      const schema = record.schemaVersion === null ? 'whole file' : `schema ${record.schemaVersion}`
      return `<li data-archive="${escapeHtml(record.archiveId)}">${escapeHtml(record.reason)} · ${escapeHtml(schema)} · ${escapeHtml(formatCapturedAt(record.storedAt))}</li>`
    })
    .join('')
  const more = extra > 0 ? `<li>${extra} more archived records are stored and not listed here.</li>` : ''
  return `<section class="explorer-archive"><h2>Archive</h2><ul>${rows}${more}</ul><p class="explorer-note">Archived payloads are kept and are not read as cities.</p></section>`
}

export function renderBrowser(page: BrowserPage, query: BrowserQuery, selectedId: string | null): string {
  const rangeStart = page.total === 0 ? 0 : (page.page - 1) * page.pageSize + 1
  const rangeEnd = Math.min(page.total, page.page * page.pageSize)
  const empty =
    page.total === 0
      ? `<p class="explorer-empty" data-empty="filters">No snapshots match these filters.</p>`
      : ''
  const body = page.rows.map((row) => renderRow(row, selectedId)).join('')
  return `
    <p class="explorer-page" data-page="${page.page}" data-pages="${page.pageCount}" data-total="${page.total}">
      Showing ${rangeStart}–${rangeEnd} of ${page.total}
      ${query.origin === 'human' && !hasExtraFilters(query) ? ' recent human snapshots.' : ' matching snapshots.'}
    </p>
    <div class="explorer-pager">
      <button type="button" data-page="prev" ${page.page <= 1 ? 'disabled' : ''}>Previous</button>
      <span>Page ${page.page} of ${page.pageCount}</span>
      <button type="button" data-page="next" ${page.page >= page.pageCount ? 'disabled' : ''}>Next</button>
    </div>
    ${empty}
    <div class="explorer-table-wrap">
      <table class="explorer-table">
        <thead>
          <tr>
            ${sortHeader('capturedAt', 'Captured', query)}
            ${sortHeader('origin', 'Origin', query)}
            <th>Run</th>
            ${sortHeader('round', 'Round', query)}
            ${sortHeader('wins', 'Wins', query)}
            ${sortHeader('gold', 'Gold', query)}
            ${sortHeader('buildings', 'Buildings', query)}
            <th>Rules</th>
            <th>Balance</th>
            <th>This city</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  `
}

export function renderEmptyLibrary(): string {
  return `<p class="explorer-empty" data-empty="library">No snapshots recorded yet.</p>`
}

export function renderCityPanel(input: {
  inspection: CityInspection
  occurrence: SnapshotOccurrence
  copies: number
  battles: BattleLink[]
}): string {
  const { inspection, occurrence } = input
  const battles =
    input.battles.length === 0
      ? '<p data-recording="incomplete">No battle recorded for this occurrence.</p>'
      : `<ul class="explorer-links">${input.battles
          .map(
            (battle) =>
              `<li><button type="button" data-battle="${escapeHtml(battle.battleId)}">Open battle ${escapeHtml(battle.battleId)}</button> <span data-participant-outcome="${escapeHtml(battle.participantOutcome)}">${escapeHtml(participantText(battle))}</span></li>`,
          )
          .join('')}</ul>`
  return `
    <article class="explorer-detail" data-panel="city" data-occurrence="${escapeHtml(occurrence.occurrenceId)}">
      <h2>City ${escapeHtml(occurrence.occurrenceId)}</h2>
      <p class="explorer-note">Buildings are drawn from the captured cells. Land is the stored territory, or for older records the stored balance grid.</p>
      ${renderCitySvg(inspection)}
      <h3>Composition</h3>
      ${renderComposition(inspection)}
      ${definitionNote(inspection)}
      <dl class="explorer-facts">
        ${fact('Captured', formatCapturedAt(occurrence.capturedAt))}
        ${fact('Run', occurrence.runId)}
        ${fact('Origin', originLabel(occurrence))}
        ${fact('Round', String(inspection.round))}
        ${fact('Record', `${inspection.wins} wins · ${inspection.losses} losses`)}
        ${fact('Gold', String(inspection.gold))}
        ${fact('Next id', String(inspection.nextId))}
        ${fact('Rules version', inspection.rulesVersion)}
        ${fact('Balance fingerprint', inspection.balanceFingerprint)}
        ${fact('App version', occurrence.appVersion)}
        ${fact('Copies of this city', String(input.copies))}
      </dl>
      <h3>Buildings</h3>
      ${renderBuildingTable(inspection.buildings)}
      <h3>Battle</h3>
      ${battles}
    </article>
  `
}

export function renderBattlePanel(view: BattleView): string {
  const metrics = view.metrics
    .map(
      (metric) =>
        `<div><dt>${escapeHtml(metric.label)}</dt><dd data-metric="${escapeHtml(metric.id)}" data-available="${metric.available ? 'true' : 'false'}">${escapeHtml(metric.text)}</dd></div>`,
    )
    .join('')
  return `
    <article class="explorer-detail" data-panel="battle" data-battle="${escapeHtml(view.battle.battleId)}">
      <h2>Battle ${escapeHtml(view.battle.battleId)}</h2>
      <p><a href="?battle-replay=${escapeHtml(encodeURIComponent(view.battle.battleId))}">Reconstruct replay</a></p>
      <div class="explorer-sides">
        ${renderSide('Player city', view.player, view.battle.playerOccurrenceId, view.battle.outcome)}
        ${renderSide('Enemy city', view.enemy, view.battle.enemyOccurrenceId, participantOutcome('enemy', view.battle.outcome))}
      </div>
      <dl class="explorer-facts">${metrics}</dl>
    </article>
  `
}

export function renderRuns(page: RunPage, selected: HumanRun | null): string {
  if (page.total === 0) {
    return `<p class="explorer-empty" data-empty="runs">No human runs are recorded. Scripted opponents are opened from their battles.</p>`
  }
  const rangeStart = (page.page - 1) * page.pageSize + 1
  const rangeEnd = Math.min(page.total, page.page * page.pageSize)
  const list = page.runs
    .map((run) => {
      const last = run.steps[run.steps.length - 1]
      const pressed = run.runId === selected?.runId ? 'true' : 'false'
      const record = last ? `${last.wins}–${last.losses}` : ''
      return `<li><button type="button" data-run="${escapeHtml(run.runId)}" aria-pressed="${pressed}">${escapeHtml(run.runId)}</button> <span>${run.steps.length} cities · ${escapeHtml(record)}</span></li>`
    })
    .join('')
  return `
    <p class="explorer-page" data-run-page="${page.page}" data-run-pages="${page.pageCount}" data-run-total="${page.total}">
      Showing runs ${rangeStart}–${rangeEnd} of ${page.total}.
    </p>
    <div class="explorer-pager">
      <button type="button" data-run-page="prev" ${page.page <= 1 ? 'disabled' : ''}>Previous</button>
      <span>Page ${page.page} of ${page.pageCount}</span>
      <button type="button" data-run-page="next" ${page.page >= page.pageCount ? 'disabled' : ''}>Next</button>
    </div>
    <div class="explorer-runs-layout">
      <ul class="explorer-run-list">${list}</ul>
      <div class="explorer-run-detail">${selected ? renderRun(selected) : '<p>Select a run.</p>'}</div>
    </div>
  `
}

export function renderImportFailure(title: string, issues: readonly { code: string; path: string; message: string }[]): string {
  const items = issues
    .map((issue) => {
      const path = issue.path ? ` (${issue.path})` : ''
      return `<li data-import-issue="${escapeHtml(issue.code)}"><span>${escapeHtml(issue.code)}</span>${escapeHtml(path)} ${escapeHtml(issue.message)}</li>`
    })
    .join('')
  return `<p data-import="error">${escapeHtml(title)}</p><ul class="explorer-issues">${items}</ul>`
}

export function renderStatus(kind: 'loading' | 'error', message: string): string {
  if (kind === 'loading') return `<p data-state="loading">${escapeHtml(message)}</p>`
  return `<p data-state="error">${escapeHtml(message)}</p><button type="button" data-action="retry">Retry</button>`
}

function renderRun(run: HumanRun): string {
  const steps = run.steps.map((step, index) => renderStep(step, index === 0)).join('')
  return `
    <article data-run-open="${escapeHtml(run.runId)}">
      <h2>Run ${escapeHtml(run.runId)}</h2>
      <p class="explorer-note">Human cities in capture order. Scripted opponents are not steps in this run.</p>
      <ol class="explorer-steps">${steps}</ol>
    </article>
  `
}

function renderStep(step: RunStep, first: boolean): string {
  const composition = step.composition.map((entry) => `${entry.kind} ${entry.count}`).join(', ') || 'none'
  const changes = first
    ? 'First capture in this run.'
    : step.changes.length === 0
      ? 'Composition unchanged.'
      : step.changes.map((change) => `${change.kind} ${change.before} → ${change.after}`).join(', ')
  const battles =
    step.battles.length === 0
      ? '<p data-recording="incomplete">No battle recorded.</p>'
      : step.battles
          .map(
            (battle) =>
              `<p><button type="button" data-battle="${escapeHtml(battle.battleId)}">Battle ${escapeHtml(battle.participantOutcome)}</button> as ${escapeHtml(battle.role)} · ${escapeHtml(battle.endReason)}</p>`,
          )
          .join('')
  return `
    <li data-occurrence="${escapeHtml(step.occurrenceId)}">
      <h3>${escapeHtml(formatCapturedAt(step.capturedAt))}</h3>
      <p>Round ${step.round} · ${step.wins} wins · ${step.losses} losses · gold ${escapeHtml(String(step.gold))}</p>
      <p data-composition="${escapeHtml(composition)}">${escapeHtml(composition)}</p>
      <p data-changes="${escapeHtml(changes)}">${escapeHtml(changes)}</p>
      ${battles}
      <button type="button" data-occurrence-open="${escapeHtml(step.occurrenceId)}">Inspect city</button>
    </li>
  `
}

function renderSide(title: string, side: BattleView['player'], occurrenceId: string, outcome: string): string {
  const result = `<p data-participant-outcome="${escapeHtml(outcome)}">This city's outcome: ${escapeHtml(outcome)}</p>`
  if (!side) {
    return `<section><h3>${escapeHtml(title)}</h3>${result}<p data-available="false">City unavailable</p></section>`
  }
  return `
    <section>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(originLabel(side.occurrence))} · ${escapeHtml(side.occurrence.occurrenceId)}</p>
      ${result}
      <button type="button" data-occurrence-open="${escapeHtml(occurrenceId)}">Open this snapshot</button>
      ${renderCitySvg(side.inspection)}
      ${renderComposition(side.inspection)}
    </section>
  `
}

function participantText(link: BattleLink): string {
  return `${link.participantOutcome} as ${link.role}`
}

function renderComposition(inspection: CityInspection): string {
  if (inspection.composition.length === 0) return '<p>No buildings captured.</p>'
  const items = inspection.composition
    .map((entry) => {
      const label = entry.label === null ? 'label unavailable' : entry.label
      return `<li data-kind="${escapeHtml(entry.kind)}" data-label="${escapeHtml(entry.label ?? 'unavailable')}"><span class="swatch" style="background:${kindColor(entry.kind)}"></span>${escapeHtml(entry.kind)} · ${escapeHtml(label)} · ${entry.count}</li>`
    })
    .join('')
  return `<ul class="explorer-composition">${items}</ul>`
}

function renderBuildingTable(buildings: readonly InspectedBuilding[]): string {
  if (buildings.length === 0) return '<p>No buildings captured.</p>'
  const rows = buildings
    .map((building) => {
      const label = building.label === null ? 'unavailable' : building.label
      return `
        <tr data-building="${escapeHtml(building.id)}">
          <td>${escapeHtml(building.id)}</td>
          <td>${escapeHtml(building.kind)}</td>
          <td data-label="${escapeHtml(label)}">${escapeHtml(label)}</td>
          <td>${building.x}, ${building.y}</td>
          <td>${building.w}×${building.h}</td>
          <td>rot ${building.rot}</td>
          <td>facing ${building.facing} (${building.facingName})</td>
          <td>${building.cells.length} tiles</td>
          <td>${building.scarred ? 'scarred' : 'not scarred'}</td>
          <td>${building.locked ? 'locked' : 'unlocked'}</td>
          <td>${militaryText(building.military)}</td>
        </tr>
      `
    })
    .join('')
  return `
    <div class="explorer-table-wrap">
      <table class="explorer-table">
        <thead>
          <tr>
            <th>Id</th><th>Kind</th><th>Label</th><th>Position</th><th>Stored size</th><th>Rotation</th><th>Facing</th><th>Footprint</th><th>Scar</th><th>Lock</th><th>Military output</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `
}

function militaryText(output: MilitaryOutput): string {
  if (output.status === 'unavailable') return 'unavailable'
  if (output.status === 'none') return 'none'
  return `${output.facing} at ${output.x}, ${output.y}`
}

export function renderCitySvg(inspection: CityInspection): string {
  if (inspection.layoutUnavailable) {
    return `${unavailableTerritoryNote(inspection)}<p class="explorer-note" data-city-svg="unavailable">The captured tiles lie farther apart than any territory can be, so the layout is not drawn. The building list below is complete.</p>`
  }
  if (!inspection.bounds) return `${unavailableTerritoryNote(inspection)}<p data-city-svg="empty">No captured tiles to draw.</p>`
  const { minX, minY, maxX, maxY } = inspection.bounds
  const width = (maxX - minX + 1) * CELL
  const height = (maxY - minY + 1) * CELL
  const inFrame = inspection.territory.tiles.filter((tile) => tile.x >= minX && tile.x <= maxX && tile.y >= minY && tile.y <= maxY)
  const owned = new Set(inFrame.filter(tile => !tile.state || tile.state === 'owned').map((tile) => `${tile.x},${tile.y}`))
  const land = inFrame
    .map(
      (tile) =>
        `<rect data-tile="${tile.x},${tile.y}" data-terrain="${tile.terrain}"${tile.state ? ` data-ownership="${tile.state}"` : ''} data-parcel="${escapeHtml(tile.parcelId)}" data-approximate="${inspection.territory.approximate ? 'true' : 'false'}" x="${(tile.x - minX) * CELL}" y="${(tile.y - minY) * CELL}" width="${CELL}" height="${CELL}" fill="${TERRAIN_COLOR[tile.terrain] ?? '#444'}" ${inspection.territory.approximate ? 'fill-opacity="0.45" stroke="#c9b458" stroke-dasharray="2 2" stroke-width="1"' : tile.state === 'locked' ? 'fill-opacity="0.66"' : tile.state === 'neutral'
          ? 'stroke="#d0d7cd" stroke-opacity="0.6" stroke-dasharray="2 2"' : ''}></rect>`,
    )
    .join('')
  const unowned = unownedCount(inspection, owned)
  const cells = inspection.buildings
    .flatMap((building) =>
      building.cells.map(
        (cell) =>
          `<rect data-cell="${cell.x},${cell.y}" data-kind="${escapeHtml(building.kind)}" data-building="${escapeHtml(building.id)}" data-scarred="${building.scarred ? 'true' : 'false'}" data-locked="${building.locked ? 'true' : 'false'}" data-facing="${building.facing}" x="${(cell.x - minX) * CELL + 1}" y="${(cell.y - minY) * CELL + 1}" width="${CELL - 2}" height="${CELL - 2}" fill="${kindColor(building.kind)}" stroke="${building.locked ? '#f4f1e8' : '#171a14'}" stroke-width="${building.locked ? 2 : 1}" ${building.scarred ? 'stroke-dasharray="3 2"' : ''}><title>${escapeHtml(building.kind)} ${escapeHtml(building.id)}</title></rect>`,
      ),
    )
    .join('')
  const outputs = inspection.buildings
    .filter((building) => building.military.status === 'direction')
    .map((building) => {
      const output = building.military
      if (output.status !== 'direction') return ''
      const x = (output.x - minX) * CELL + CELL / 2
      const y = (output.y - minY) * CELL + CELL / 2
      return `<circle data-output="${output.x},${output.y}" data-building="${escapeHtml(building.id)}" cx="${x}" cy="${y}" r="4" fill="#f4f1e8" stroke="#171a14"></circle>`
    })
    .join('')
  const outside =
    inspection.cellsOutsideGrid === null
      ? ''
      : inspection.cellsOutsideGrid > 0
        ? `<p>${inspection.cellsOutsideGrid} captured tiles lie outside the stored ${inspection.fullMap?.width ?? inspection.storedGrid}×${inspection.fullMap?.height ?? inspection.storedGrid} grid. They are still drawn.</p>`
        : ''
  const map = inspection.fullMap
  const gridText = map
    ? `<p data-grid="${map.width}x${map.height}">Map ${map.width}×${map.height} · ${map.neutralWidth} neutral columns</p>`
    : inspection.storedGrid === null
      ? '<p data-grid="unavailable">Stored grid: unavailable</p>'
      : `<p data-grid="${inspection.storedGrid}">Stored grid: ${inspection.storedGrid}</p>`
  const clip = inspection.clippedToOccupied
    ? '<p>The stored grid is too large to draw in full. The frame is the captured tiles.</p>'
    : ''
  return `
    ${gridText}
    ${territoryNote(inspection, unowned)}
    ${outside}
    ${clip}
    <svg class="explorer-city" data-city-svg="drawn" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Captured city layout">
      <defs>
        <pattern id="explorer-unowned" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="#12140f"></rect>
          <line x1="0" y1="0" x2="0" y2="6" stroke="#2a2d24" stroke-width="2"></line>
        </pattern>
      </defs>
      <rect data-unowned-background="true" x="0" y="0" width="${width}" height="${height}" fill="url(#explorer-unowned)"></rect>
      ${land}
      ${cells}
      ${outputs}
    </svg>
  `
}

function unownedCount(inspection: CityInspection, owned: ReadonlySet<string>): number {
  if (!inspection.bounds) return 0
  const { minX, minY, maxX, maxY } = inspection.bounds
  const total = (maxX - minX + 1) * (maxY - minY + 1)
  let inside = 0
  for (const tile of inspection.territory.tiles) {
    if (tile.x >= minX && tile.x <= maxX && tile.y >= minY && tile.y <= maxY && owned.has(`${tile.x},${tile.y}`)) inside += 1
  }
  return total - inside
}

function unavailableTerritoryNote(inspection: CityInspection): string {
  const land = inspection.territory
  if (land.status !== 'unavailable') return ''
  return `<p class="explorer-note" data-territory="unavailable" data-source="${land.source}">Territory unavailable: ${escapeHtml(land.unavailableReason ?? 'it could not be rebuilt safely')} No land is drawn and no ownership is assumed.</p>`
}

function territoryNote(inspection: CityInspection, unowned: number): string {
  const land = inspection.territory
  if (land.status === 'unavailable') return unavailableTerritoryNote(inspection)
  const tiles = land.tiles.length
  if (land.tiles[0]?.state) {
    const owned = land.tiles.filter(tile => tile.state === 'owned').length
    const neutral = land.tiles.filter(tile => tile.state === 'neutral').length
    return `<p class="explorer-note" data-territory="exact" data-source="stored" data-tiles="${tiles}">${owned} owned (${land.startingTileCount} starting, ${owned - land.startingTileCount} acquired) · ${tiles - owned - neutral} locked · ${neutral} neutral</p>`
  }
  const parcels = land.parcels.length
  const fresh = land.parcels.filter((parcel) => parcel.status === 'new').length
  if (land.approximate) {
    return `<p class="explorer-note" data-territory="approximate" data-source="${land.source}">Territory is approximate: no stored grid was available, so the rectangle covering the captured buildings stands in for the land. It is drawn dashed and is never used for simulation.</p>`
  }
  const origin =
    land.source === 'stored'
      ? 'stored with this city'
      : 'rebuilt from the stored grid of the balance document (this record predates territory)'
  return `<p class="explorer-note" data-territory="exact" data-source="${land.source}" data-tiles="${tiles}" data-parcels="${parcels}" data-unowned="${unowned}">Territory: ${tiles} tiles in ${parcels} parcel${parcels === 1 ? '' : 's'} (${land.startingTileCount} starting, ${fresh} uncommitted), ${origin}. Hatched cells in the frame are not owned.</p>`
}

function renderRow(
  row: {
    occurrence: SnapshotOccurrence
    content: { round: number; wins: number; losses: number; gold: number; rulesVersion: string; balanceFingerprint: string }
    originLabel: string
    buildingCount: number
    battles: BattleLink[]
    recording: 'complete' | 'incomplete'
  },
  selectedId: string | null,
): string {
  const id = row.occurrence.occurrenceId
  const selected = id === selectedId ? 'true' : 'false'
  const battle = row.battles.length === 0 ? 'no battle' : row.battles.map((link) => participantText(link)).join(', ')
  const fingerprint = row.content.balanceFingerprint
  const short = fingerprint.length > 12 ? `${fingerprint.slice(0, 12)}…` : fingerprint
  return `
    <tr data-occurrence="${escapeHtml(id)}" data-recording="${row.recording}" aria-selected="${selected}">
      <td><button type="button" data-occurrence-open="${escapeHtml(id)}"><time datetime="${escapeHtml(row.occurrence.capturedAt)}">${escapeHtml(formatCapturedAt(row.occurrence.capturedAt))}</time></button></td>
      <td>${escapeHtml(row.originLabel)}</td>
      <td>${escapeHtml(row.occurrence.runId)}</td>
      <td>${row.content.round}</td>
      <td>${row.content.wins}–${row.content.losses}</td>
      <td>${escapeHtml(String(row.content.gold))}</td>
      <td>${row.buildingCount}</td>
      <td>${escapeHtml(row.content.rulesVersion)}</td>
      <td title="${escapeHtml(fingerprint)}">${escapeHtml(short)}</td>
      <td data-participant-outcome="${escapeHtml(row.battles.map((link) => link.participantOutcome).join(' '))}">${escapeHtml(battle)}</td>
    </tr>
  `
}

function sortHeader(key: BrowserQuery['sort'], label: string, query: BrowserQuery): string {
  const active = query.sort === key
  const mark = active ? (query.direction === 'asc' ? ' ↑' : ' ↓') : ''
  return `<th><button type="button" data-sort="${key}" aria-pressed="${active ? 'true' : 'false'}">${label}${mark}</button></th>`
}

function definitionNote(inspection: CityInspection): string {
  if (inspection.definitions === 'ready') {
    return '<p class="explorer-note" data-definitions="ready">Labels and military output use the stored balance document for this fingerprint.</p>'
  }
  if (inspection.definitions === 'missing') {
    return '<p class="explorer-note" data-definitions="missing">No balance document is stored for this fingerprint. Labels and military output are unavailable. Captured cells, facing, scars, and locks are shown as recorded.</p>'
  }
  return '<p class="explorer-note" data-definitions="unreadable">The stored balance document is not a readable configuration for this explorer. Labels and military output are unavailable. Captured cells are not replaced with the current catalogue.</p>'
}

function stat(id: string, label: string, value: number): string {
  return `<div><dt>${escapeHtml(label)}</dt><dd data-stat="${id}">${value}</dd></div>`
}

function fact(label: string, value: string): string {
  return `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`
}

function originLabel(occurrence: SnapshotOccurrence): string {
  const origin = occurrence.origin
  if (origin.type === 'human') return 'human'
  const agent = origin.agent ? ` · ${origin.agent}` : ''
  const profile = origin.profile ? ` · ${origin.profile}` : ''
  return `${origin.type}${agent}${profile}`
}

function kindColor(kind: string): string {
  let hash = 0
  for (let index = 0; index < kind.length; index += 1) {
    hash = (hash * 33 + kind.charCodeAt(index)) >>> 0
  }
  return PALETTE[hash % PALETTE.length]!
}

function hasExtraFilters(query: BrowserQuery): boolean {
  return (
    query.search !== '' ||
    query.round !== null ||
    query.wins !== null ||
    query.losses !== null ||
    query.runId !== '' ||
    query.rulesVersion !== '' ||
    query.balanceFingerprint !== '' ||
    query.outcome !== '' ||
    query.recording !== ''
  )
}
