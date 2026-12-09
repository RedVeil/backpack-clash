import { describe, expect, it } from 'vitest'
import { playTerritoryScenario } from './headlessTerritory'

const SEEDS = ['mulberry32-1:1', 'mulberry32-1:2', 'mulberry32-1:3', 'mulberry32-1:5', 'mulberry32-1:10']

describe('integrated territory scenario', () => {
  it('runs all sixteen steps and gives the same report twice', async () => {
    const first = await playTerritoryScenario({ seed: SEEDS[0]! })
    const second = await playTerritoryScenario({ seed: SEEDS[0]! })
    expect(second).toEqual(first)
    const names = first.steps.map((entry) => entry.step)
    expect(names).toEqual(
      expect.arrayContaining([
        'create-run',
        'market',
        'buy-parcel',
        'reprice',
        'reposition-parcel',
        'reject-invalidating-reposition',
        'clear-forest',
        'build-on-cleared-tile',
        'reject-water',
        'reject-rock',
        'reject-unowned',
        'reject-stale-price',
        'reject-overlapping-purchase',
        'reject-unaffordable-purchase',
        'commit-city',
        'persist',
        'round-trip',
      ]),
    )
    expect(first.finalTiles).toBeGreaterThan(first.startingTiles)
  })

  it('works across seeds and gives each seed its own land', async () => {
    const reports = []
    for (const seed of SEEDS) reports.push(await playTerritoryScenario({ seed }))
    expect(new Set(reports.map((report) => report.contentId)).size).toBe(SEEDS.length)
    expect(new Set(reports.map((report) => report.configFingerprint)).size).toBe(1)
  })

  it('also runs on the small-start configuration, and round-trips its exact territory', async () => {
    // These seeds leave the scenario's preconditions: a building site that straddles the new parcel,
    // a forest tile the wall can stand on once cleared, and both rock and water. The compact 4×4
    // headquarters leaves more of the 48..64 start free than the previous 7×6 did.
    const seeds = ['mulberry32-1:1', 'mulberry32-1:2', 'mulberry32-1:3', 'mulberry32-1:4', 'mulberry32-1:5']
    const reports = []
    for (const seed of seeds) reports.push(await playTerritoryScenario({ seed, profile: 'small-start' }))
    for (const report of reports) {
      expect(report.startingTiles).toBeGreaterThanOrEqual(48)
      expect(report.startingTiles).toBeLessThanOrEqual(64)
      expect(report.finalTiles).toBeGreaterThan(report.startingTiles)
    }
    expect(new Set(reports.map((report) => report.configFingerprint)).size).toBe(1)
    expect(reports[0]!.configFingerprint).not.toBe((await playTerritoryScenario({ seed: seeds[0]! })).configFingerprint)
    expect(await playTerritoryScenario({ seed: seeds[0]!, profile: 'small-start' })).toEqual(reports[0])
  })
})
