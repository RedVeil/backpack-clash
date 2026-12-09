import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { smallStartDevelopmentConfig } from '../config'
import { distinctRotations, rotateFootprint } from '../geometry/footprint'
import { evaluateCommand } from './commands'
import { footprintFor } from './placement'
import { formatSeed } from './rng'
import { createRun } from './run'
import type { RunState } from './types'
import { ownedTiles } from '../territory'
import type { TerrainKind } from '../territory'

/**
 * Measurement of the compact small-start configuration. It records distributions;
 * it does not treat a thin remainder after the headquarters as a failed seed.
 * The numbers are written for the E02.F report.
 */
const SEEDS = 1000
const BUILDABLE: readonly TerrainKind[] = ['grass', 'fertile', 'mineral']

type Spot = { key: string; cells: string[] }

function summarize(values: readonly number[]): { min: number; max: number; mean: number; p10: number; p50: number; p90: number } {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1)))]!
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return { min: sorted[0]!, max: sorted[sorted.length - 1]!, mean: Math.round(mean * 10) / 10, p10: at(10), p50: at(50), p90: at(90) }
}

function histogram(values: readonly number[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const value of values) out[String(value)] = (out[String(value)] ?? 0) + 1
  return out
}

function classify(tiles: readonly { x: number; y: number }[]): string {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const tile of tiles) {
    minX = Math.min(minX, tile.x)
    minY = Math.min(minY, tile.y)
    maxX = Math.max(maxX, tile.x)
    maxY = Math.max(maxY, tile.y)
  }
  const w = maxX - minX + 1
  const h = maxY - minY + 1
  const fill = tiles.length / (w * h)
  const aspect = Math.max(w, h) / Math.min(w, h)
  if (fill === 1) return aspect + 1e-9 >= 2.5 ? 'elongated' : 'rectangle'
  const occupied = new Set(tiles.map((tile) => `${tile.x - minX},${tile.y - minY}`))
  let hole = true
  for (let y = 0; y < h && hole; y++) for (let x = 0; x < w; x++) if (!occupied.has(`${x},${y}`) && (x === 0 || y === 0 || x === w - 1 || y === h - 1) === false) hole = false
  const missing = w * h - tiles.length
  if (missing > 0 && missing < w * h && hole) return 'lShaped'
  return 'stepped'
}

function spotsFor(run: RunState, kind: 'farm' | 'barracks' | 'archery'): Spot[] {
  const footprint = footprintFor(kind, run.rules)
  const rotations = distinctRotations(footprint)
  const tiles = ownedTiles(run.city.territory)
  const found = new Map<string, Spot>()
  for (const rot of rotations) {
    const local = rotateFootprint(footprint, rot).cells
    const seen = new Set<string>()
    for (const tile of tiles) {
      for (const cell of local) {
        const x = tile.x - cell.x
        const y = tile.y - cell.y
        const key = `${rot}:${x},${y}`
        if (seen.has(key)) continue
        seen.add(key)
        const preview = evaluateCommand(run, { type: 'placeBuilding', kind, x, y, rot })
        if (!preview.legal || !preview.footprint) continue
        const cells = preview.footprint.map((entry) => `${entry.x},${entry.y}`).sort()
        const cellKey = cells.join('|')
        if (!found.has(cellKey)) found.set(cellKey, { key: cellKey, cells })
      }
    }
  }
  return [...found.values()]
}

/** Greedy row-major packing. A lower bound on how many of these footprints fit at once. */
function greedyPack(spots: readonly Spot[]): number {
  const used = new Set<string>()
  let count = 0
  const ordered = [...spots].sort((a, b) => a.cells[0]!.localeCompare(b.cells[0]!))
  for (const spot of ordered) {
    if (spot.cells.some((cell) => used.has(cell))) continue
    for (const cell of spot.cells) used.add(cell)
    count++
  }
  return count
}

describe('small-start construction across 1000 seeds', () => {
  it('measures headquarters, remainder, placements and parcel offers', () => {
    const ownedCounts: number[] = []
    const buildableCounts: number[] = []
    const remainingCounts: number[] = []
    const keepCells: number[] = []
    const farmCandidates: number[] = []
    const farmPacked: number[] = []
    const barracksCandidates: number[] = []
    const barracksPacked: number[] = []
    const offerSizes: number[] = []
    const offerShapes: Record<string, number> = {}
    let needsLand = 0
    for (let n = 1; n <= SEEDS; n++) {
      const run = createRun({ config: smallStartDevelopmentConfig({ startGold: 10_000, offerCount: 3 }), seed: formatSeed(n) })
      const tiles = ownedTiles(run.city.territory)
      const keep = run.city.buildings[0]!
      const keepSet = new Set(keep.cells.map((cell) => `${cell.x},${cell.y}`))
      const buildable = tiles.filter((tile) => BUILDABLE.includes(tile.terrain))
      ownedCounts.push(tiles.length)
      buildableCounts.push(buildable.length)
      keepCells.push(keep.cells.length)
      remainingCounts.push(buildable.filter((tile) => !keepSet.has(`${tile.x},${tile.y}`)).length)
      expect(tiles.length).toBeGreaterThanOrEqual(48)
      expect(tiles.length).toBeLessThanOrEqual(64)
      expect(keep.kind).toBe('keep')
      expect(keep.cells).toHaveLength(16)
      expect(buildable.length / tiles.length).toBeGreaterThanOrEqual(0.65 - 1e-9)

      const rich: RunState = { ...run, city: { ...run.city, gold: 10_000 } }
      const farms = spotsFor(rich, 'farm')
      const barracks = spotsFor(rich, 'barracks')
      farmCandidates.push(farms.length)
      barracksCandidates.push(barracks.length)
      farmPacked.push(greedyPack(farms))
      barracksPacked.push(greedyPack(barracks))
      if (farms.length === 0 || barracks.length === 0) needsLand++
      for (const offer of run.market.state.offers) {
        offerSizes.push(offer.tiles.length)
        const shape = classify(offer.tiles)
        offerShapes[shape] = (offerShapes[shape] ?? 0) + 1
      }
    }
    const report = {
      seeds: SEEDS,
      ownedTiles: summarize(ownedCounts),
      ownedHistogram: histogram(ownedCounts),
      immediatelyBuildable: summarize(buildableCounts),
      headquartersCells: { only: keepCells[0], allSame: keepCells.every((count) => count === 16) },
      remainingBuildableAfterHeadquarters: summarize(remainingCounts),
      standardFarm: { candidates: summarize(farmCandidates), greedySimultaneous: summarize(farmPacked), seedsWithNone: farmCandidates.filter((count) => count === 0).length },
      militaryBarracks: { candidates: summarize(barracksCandidates), greedySimultaneous: summarize(barracksPacked), seedsWithNone: barracksCandidates.filter((count) => count === 0).length },
      seedsNeedingLandBeforeBoth: needsLand,
      offers: { count: offerSizes.length, sizeHistogram: histogram(offerSizes), derivedShapes: offerShapes },
    }
    writeFileSync('/tmp/small-start-stats.json', JSON.stringify(report, null, 2))
    expect(report.headquartersCells.allSame).toBe(true)
    expect(report.offers.count).toBe(SEEDS * 3)
    expect(report.remainingBuildableAfterHeadquarters.min).toBeGreaterThan(0)
  }, 180_000)
})
