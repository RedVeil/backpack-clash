import { describe, expect, it } from 'vitest'
import { fullMapDevelopmentConfig, proceduralCombatDevelopmentConfig } from '../../config'
import { buildProceduralFixture } from '../../content/proceduralRivals'
import { prepareBattle } from '../../sim/battlePreparation'
import { createRun } from '../../sim/run'
import { createRng } from '../../sim/rng'
import { createNavigationMaskManager } from '.'
import { NAVIGATION_DEV_TERRAIN_TABLE, generatedNavigationFixture } from './devFixtures'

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

function navBuildingsFromPrepared(context: Extract<ReturnType<typeof prepareBattle>, { ok: true }>['context']) {
  return context.buildings.flatMap((sideBuildings, side) =>
    sideBuildings.map((building) => ({
      side: side as 0 | 1,
      cells: building.cells.map((cell) => context.battlefield.indexOf(cell)!),
    })),
  )
}

describe('navigation mask benchmarks', () => {
  it.skipIf(import.meta.env.MODE !== 'navigation-bench')('reports generation cost on representative battlefields', () => {
    const grass = generatedNavigationFixture('full-map')
    const obstacle = generatedNavigationFixture('obstacle-heavy')
    const grassInit = time(() => {
      createNavigationMaskManager(grass.battlefield, NAVIGATION_DEV_TERRAIN_TABLE).initialize([])
    }, 200)
    const obstacleInit = time(() => {
      createNavigationMaskManager(obstacle.battlefield, NAVIGATION_DEV_TERRAIN_TABLE).initialize([])
    }, 80)

    const seed = 'mulberry32-1:42371'
    const compactRun = createRun({ config: proceduralCombatDevelopmentConfig(), seed, runKey: 'bench' })
    const built = buildProceduralFixture(compactRun, 'mixed', createRng(seed))
    if (!built.ok) throw new Error(built.message)
    const prepared = prepareBattle(built.run.city, built.run.city, built.run.rules, seed)
    if (!prepared.ok) throw new Error(prepared.message)

    const fullRun = createRun({ config: fullMapDevelopmentConfig(), seed: 'mulberry32-1:54021', runKey: 'bench-full' })
    const fullPrepared = prepareBattle(fullRun.city, fullRun.city, fullRun.rules, 'mulberry32-1:54021')
    if (!fullPrepared.ok) throw new Error(fullPrepared.message)

    const fullBuildings = navBuildingsFromPrepared(fullPrepared.context)
    const fullManager = createNavigationMaskManager(fullPrepared.context.battlefield, NAVIGATION_DEV_TERRAIN_TABLE)
    const fullInit = time(() => fullManager.initialize(fullBuildings), 40)
    const fullRegen = time(() => fullManager.regenerate(
      fullBuildings.map((building, index) => (index === 0 ? { ...building, alive: false } : building)),
      2,
    ), 40)

    const buildings = navBuildingsFromPrepared(prepared.context)
    const manager = createNavigationMaskManager(prepared.context.battlefield, NAVIGATION_DEV_TERRAIN_TABLE)
    const compactInit = time(() => manager.initialize(buildings), 50)
    const compactRegen = time(() => manager.regenerate(
      buildings.map((building, index) => (index === 0 ? { ...building, alive: false } : building)),
      2,
    ), 50)

    const report = {
      '54x21 grass init ms': stats(grassInit),
      '54x21 obstacle-heavy init ms': stats(obstacleInit),
      '54x21 full-map prepared init ms': stats(fullInit),
      '54x21 full-map regen ms': stats(fullRegen),
      'compact prepared init ms': stats(compactInit),
      'compact regen ms': stats(compactRegen),
      grassCells: grass.masks.width * grass.masks.height,
      fullMapCells: fullPrepared.context.width * fullPrepared.context.height,
    }
    console.table(report)
    expect(grass.masks.width * grass.masks.height).toBe(54 * 21)
    expect(report.fullMapCells).toBe(54 * 21)
  })
})