import { createRng } from '../../sim/rng'
import { ownedTiles } from '../geometry'
import { TERRAIN_KINDS } from '../types'
import type { TerrainKind } from '../types'
import { measureParcel } from './metrics'
import type { TerrainCounts } from './metrics'
import { generateParcelDetailed } from './parcel'
import { PARCEL_SHAPE_KINDS } from './types'
import type { ParcelParams, ParcelShapeKind, StartingTerritoryParams } from './types'
import { generateStartingTerritoryDetailed } from './starting'

export type Summary = { min: number; mean: number; p50: number; p95: number; max: number }

export function summarize(values: readonly number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length
  return { min: sorted[0], mean, p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] }
}

export type StartingAnalysis = {
  name: string
  seeds: number
  tileCount: Summary
  width: Summary
  height: Summary
  compactness: Summary
  perimeter: Summary
  buildableTiles: Summary
  largestBuildableRectArea: Summary
  frontierTiles: Summary
  attempts: Summary
  /** Mean share of the territory, per terrain kind. */
  terrainShare: Record<TerrainKind, number>
  distinctSilhouettes: number
  /** (max - min) / mean across seeds. A spread, not a fairness verdict. */
  buildableSpread: number
  largestRectSpread: number
  runtimeMs: Summary
}

export type ParcelAnalysis = {
  seeds: number
  kindShare: Record<ParcelShapeKind, number>
  tiles: Summary
  width: Summary
  height: Summary
  compactness: Summary
  terrainShare: Record<TerrainKind, number>
  distinctShapes: number
  runtimeMs: Summary
}

export type GenerationReport = {
  starting: StartingAnalysis[]
  parcels: ParcelAnalysis
}

const seedOf = (n: number) => `mulberry32-1:${n}`

function shares(counts: TerrainCounts[], total: number): Record<TerrainKind, number> {
  const out = Object.fromEntries(TERRAIN_KINDS.map((k) => [k, 0])) as Record<TerrainKind, number>
  for (const c of counts) for (const k of TERRAIN_KINDS) out[k] += c[k]
  for (const k of TERRAIN_KINDS) out[k] /= total
  return out
}

function spread(values: readonly number[]): number {
  const s = summarize(values)
  return s.mean === 0 ? 0 : (s.max - s.min) / s.mean
}

/** Timing uses the host clock here and nowhere in the generators. */
function timed<T>(run: () => T): { value: T; ms: number } {
  const start = performance.now()
  const value = run()
  return { value, ms: performance.now() - start }
}

export function analyzeStarting(name: string, params: StartingTerritoryParams, seeds: number): StartingAnalysis {
  const rows = []
  const runtime: number[] = []
  const silhouettes = new Set<string>()
  for (let i = 1; i <= seeds; i++) {
    const { value, ms } = timed(() => generateStartingTerritoryDetailed(createRng(seedOf(i)), params))
    runtime.push(ms)
    rows.push(value)
    silhouettes.add(
      ownedTiles(value.territory)
        .map((t) => `${t.x},${t.y}`)
        .join(';'),
    )
  }
  const m = rows.map((r) => r.metrics)
  return {
    name,
    seeds,
    tileCount: summarize(m.map((x) => x.totalTiles)),
    width: summarize(m.map((x) => x.width)),
    height: summarize(m.map((x) => x.height)),
    compactness: summarize(m.map((x) => x.compactness)),
    perimeter: summarize(m.map((x) => x.perimeter)),
    buildableTiles: summarize(m.map((x) => x.buildableTiles)),
    largestBuildableRectArea: summarize(m.map((x) => (x.largestBuildableRect ? x.largestBuildableRect.w * x.largestBuildableRect.h : 0))),
    frontierTiles: summarize(m.map((x) => x.expansion.frontierTiles)),
    attempts: summarize(rows.map((r) => r.attempts)),
    terrainShare: shares(
      m.map((x) => x.terrain),
      m.reduce((n, x) => n + x.totalTiles, 0),
    ),
    distinctSilhouettes: silhouettes.size,
    buildableSpread: spread(m.map((x) => x.buildableTiles)),
    largestRectSpread: spread(m.map((x) => (x.largestBuildableRect ? x.largestBuildableRect.w * x.largestBuildableRect.h : 0))),
    runtimeMs: summarize(runtime),
  }
}

export function analyzeParcels(params: ParcelParams, seeds: number): ParcelAnalysis {
  const kinds = Object.fromEntries(PARCEL_SHAPE_KINDS.map((k) => [k, 0])) as Record<ParcelShapeKind, number>
  const runtime: number[] = []
  const metrics = []
  const shapes = new Set<string>()
  for (let i = 1; i <= seeds; i++) {
    const { value, ms } = timed(() => generateParcelDetailed(createRng(seedOf(i)), params))
    runtime.push(ms)
    kinds[value.kind]++
    metrics.push(measureParcel(value.parcel))
    shapes.add(value.parcel.tiles.map((t) => `${t.x},${t.y}`).join(';'))
  }
  for (const k of PARCEL_SHAPE_KINDS) kinds[k] /= seeds
  return {
    seeds,
    kindShare: kinds,
    tiles: summarize(metrics.map((x) => x.tiles)),
    width: summarize(metrics.map((x) => x.width)),
    height: summarize(metrics.map((x) => x.height)),
    compactness: summarize(metrics.map((x) => x.compactness)),
    terrainShare: shares(
      metrics.map((x) => x.terrain),
      metrics.reduce((n, x) => n + x.tiles, 0),
    ),
    distinctShapes: shapes.size,
    runtimeMs: summarize(runtime),
  }
}

export function analyzeGeneration(
  startingConfigs: Record<string, StartingTerritoryParams>,
  parcel: ParcelParams,
  seeds: number,
): GenerationReport {
  return {
    starting: Object.entries(startingConfigs).map(([name, params]) => analyzeStarting(name, params, seeds)),
    parcels: analyzeParcels(parcel, seeds),
  }
}

const f = (n: number, digits = 2) => n.toFixed(digits)
const row = (label: string, s: Summary, digits = 2) =>
  `| ${label} | ${f(s.min, digits)} | ${f(s.mean, digits)} | ${f(s.p50, digits)} | ${f(s.p95, digits)} | ${f(s.max, digits)} |`
const share = (record: Record<string, number>) =>
  Object.entries(record)
    .map(([k, v]) => `${k} ${f(v * 100, 1)}%`)
    .join(', ')

export function formatGenerationReport(report: GenerationReport): string {
  const out: string[] = [
    '# Generation analysis',
    '',
    'Provisional test configurations only. These are not approved gameplay defaults. Runtime is wall-clock on the machine that ran the report.',
    '',
  ]
  for (const s of report.starting) {
    out.push(
      `## Starting territory: ${s.name} (${s.seeds} seeds)`,
      '',
      '| Metric | min | mean | p50 | p95 | max |',
      '|---|---:|---:|---:|---:|---:|',
      row('tiles', s.tileCount, 0),
      row('width', s.width, 0),
      row('height', s.height, 0),
      row('compactness', s.compactness, 3),
      row('perimeter', s.perimeter, 1),
      row('buildable tiles', s.buildableTiles, 1),
      row('largest buildable rectangle (tiles)', s.largestBuildableRectArea, 1),
      row('frontier tiles', s.frontierTiles, 1),
      row('attempts', s.attempts, 2),
      row('runtime ms', s.runtimeMs, 3),
      '',
      `Terrain share (mean): ${share(s.terrainShare)}.`,
      `Distinct silhouettes: ${s.distinctSilhouettes} of ${s.seeds}. Spread across seeds (max minus min over mean): buildable tiles ${f(s.buildableSpread, 3)}, largest buildable rectangle ${f(s.largestRectSpread, 3)}.`,
      '',
    )
  }
  const p = report.parcels
  out.push(
    `## Parcels (${p.seeds} seeds)`,
    '',
    '| Metric | min | mean | p50 | p95 | max |',
    '|---|---:|---:|---:|---:|---:|',
    row('tiles', p.tiles, 1),
    row('width', p.width, 0),
    row('height', p.height, 0),
    row('compactness', p.compactness, 3),
    row('runtime ms', p.runtimeMs, 4),
    '',
    `Shape kind share: ${share(p.kindShare)}.`,
    `Terrain share (mean): ${share(p.terrainShare)}.`,
    `Distinct parcel shapes with terrain positions ignored: ${p.distinctShapes} of ${p.seeds}.`,
    '',
  )
  return out.join('\n')
}
