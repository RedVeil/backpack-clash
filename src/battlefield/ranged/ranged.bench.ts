import { describe, expect, it } from 'vitest'
import { assembleBattlefield, BATTLEFIELD_LIMITS, type NeutralTerrainAssignment } from '..'
import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import { legacySquareTerritory } from '../../territory'
import {
  checkRangedEligibility,
  PROVISIONAL_FOREST_POLICY,
  rangedCellCenter,
  type RangedBuilding,
} from '.'

const terrainRules = { table: PROVISIONAL_TERRAIN_TABLE, forestPolicy: PROVISIONAL_FOREST_POLICY } as const

describe.skipIf(import.meta.env.MODE !== 'bench')('ranged eligibility benchmark', () => {
  it('measures warm queries with live terrain and occupancy lookups', () => {
    const side = legacySquareTerritory(1)
    const assembled = assembleBattlefield(side, side, { ...BATTLEFIELD_LIMITS, minHeight: 30, neutralTiles: 64 })
    if (!assembled.ok) throw new Error(assembled.message)
    const { battlefield } = assembled
    const rays = Array.from({ length: 128 }, (_, i) => {
      const y = 2 + i % 26
      return {
        origin: rangedCellCenter({ x: 1 + i % 7, y }),
        target: rangedCellCenter({ x: 42 + i % 22, y: y + (i % 5 - 2) }),
      }
    })
    const counts: { scenario: string; clear: number; terrain: number; building: number; p50Ns: number; p95Ns: number }[] = []
    for (const scenario of ['unobstructed', 'forest-heavy', 'obstacle-heavy']) {
      const assignments: NeutralTerrainAssignment[] = []
      const occupied: (RangedBuilding | undefined)[] = new Array(battlefield.width * battlefield.height)
      const building: RangedBuilding = { id: 'obstacle', side: 1, isWall: false, alive: true }
      for (let y = 7; y < battlefield.height; y++) {
        for (let x = 1; x <= 64; x++) {
          const index = y * battlefield.width + x
          const pattern = (19 * x + 31 * y + 7 * x * y) % 37
          if (scenario === 'forest-heavy' && pattern < 12) assignments.push({ index, terrain: 'forest' })
          if (scenario === 'obstacle-heavy' && x >= 12) {
            if (pattern < 5) assignments.push({ index, terrain: 'rock' })
            else if (pattern < 11) occupied[index] = building
          }
        }
      }
      const assigned = battlefield.withNeutralTerrain(assignments)
      if (!assigned.ok) throw new Error(assigned.message)
      const map = assigned.battlefield
      const buildings = { shooterSide: 0, buildingAt: (index: number) => occupied[index] } as const
      const count = { scenario, clear: 0, terrain: 0, building: 0 }
      for (const shot of rays) {
        const result = checkRangedEligibility(map, shot, terrainRules, buildings)
        if (result.eligible) count.clear++
        else if (result.reason === 'terrain') count.terrain++
        else if (result.reason === 'building') count.building++
      }
      expect(count.clear + count.terrain + count.building).toBe(rays.length)
      if (scenario === 'unobstructed') expect(count.clear).toBe(rays.length)
      if (scenario === 'forest-heavy') expect(count.terrain).toBeGreaterThan(0)
      if (scenario === 'obstacle-heavy') expect(Math.min(count.terrain, count.building)).toBeGreaterThan(0)

      const queries = rays.length * 128
      let clear = 0
      const samples: number[] = []
      for (let sample = -5; sample < 30; sample++) {
        const start = performance.now()
        for (let i = 0; i < queries; i++) {
          if (checkRangedEligibility(map, rays[i % rays.length]!, terrainRules, buildings).eligible) clear++
        }
        const nsPerQuery = (performance.now() - start) * 1e6 / queries
        if (sample >= 0) samples.push(nsPerQuery)
      }
      expect(clear).toBe(count.clear * 128 * 35)
      samples.sort((a, b) => a - b)
      counts.push({ ...count, p50Ns: Math.round(samples[14]!), p95Ns: Math.round(samples[28]!) })
    }
    console.table(counts)
  }, 60_000)
})
