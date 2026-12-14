import { describe, expect, it } from 'vitest'
import { prepareBattle } from '../../sim/battlePreparation'
import { proceduralCombatDevelopmentConfig } from '../../config'
import { buildProceduralFixture } from '../../content/proceduralRivals'
import { createRun } from '../../sim/run'
import { createRng } from '../../sim/rng'
import { createNavigationMaskManager } from '.'
import { NAVIGATION_DEV_TERRAIN_TABLE } from './devFixtures'
import { generatedNavigationFixture } from './devFixtures'

function stats(samples: number[]): Readonly<{ p50: number; p95: number }> {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]!
  return { p50: at(0.5), p95: at(0.95) }
}

function time(fn: () => void, repeats: number): number[] {
  const samples: number[] = []
  for (let i = 0; i < repeats; i++) {
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }
  return samples
}

describe('navigation mask benchmarks', () => {
  it.skipIf(import.meta.env.MODE !== 'navigation-bench')('reports generation cost on 54×21 and regeneration after building removal', () => {
    const fullMap = generatedNavigationFixture('full-map')
    const initSamples = time(() => {
      createNavigationMaskManager(fullMap.battlefield, NAVIGATION_DEV_TERRAIN_TABLE).initialize([])
    }, 200)

    const seed = 'mulberry32-1:42371'
    const run = createRun({ config: proceduralCombatDevelopmentConfig(), seed, runKey: 'bench' })
    const fixture = buildProceduralFixture(run, 'mixed', createRng(seed))
    if (!fixture.ok) throw new Error(fixture.message)
    const prepared = prepareBattle(fixture.run.city, fixture.run.city, fixture.run.rules, seed)
    if (!prepared.ok) throw new Error(prepared.message)
    const context = prepared.context
    const buildings = context.buildings.flatMap((sideBuildings, side) =>
      sideBuildings.map((building) => ({
        side: side as 0 | 1,
        cells: building.cells.map((cell) => context.battlefield.indexOf(cell)!),
      })),
    )
    const manager = createNavigationMaskManager(context.battlefield, NAVIGATION_DEV_TERRAIN_TABLE)
    const preparedInit = time(() => manager.initialize(buildings), 50)
    const afterDestroy = buildings.map((building, index) => (
      index === 0 ? { ...building, alive: false } : building
    ))
    const regenSamples = time(() => manager.regenerate(afterDestroy, 2), 50)

    const report = {
      'grass 54x21 init ms': stats(initSamples),
      'procedural representative init ms': stats(preparedInit),
      'single destruction regen ms': stats(regenSamples),
      cells: context.width * context.height,
    }
    console.table(report)
    expect(fullMap.masks.width * fullMap.masks.height).toBe(54 * 21)
    expect(report.cells).toBeGreaterThan(0)
  })
})