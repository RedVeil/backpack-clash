import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { compactDevelopmentConfig, loadConfig } from '../config'
import { executeCommand } from '../sim/commands'
import { formatSeed } from '../sim/rng'
import { createRun } from '../sim/run'
import { buildingFootprintIssue, captureCityContent, parseCityContent } from './index'
import { fingerprintBalance } from './fingerprint'

describe('irregular footprints in snapshots', () => {
  it('records, re-reads and checks the occupied cells of an L without a schema change', () => {
    const run = createRun({ config: loadConfig(compactDevelopmentConfig()).config, seed: formatSeed(4) })
    const placed = executeCommand(run, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, rot: 1 })
    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    const building = placed.run.city.buildings.find((entry) => entry.kind === 'barracks')!
    expect(building.cells.length).toBeLessThan(building.w * building.h)
    expect(buildingFootprintIssue(building)).toBeNull()
    const content = captureCityContent({
      city: placed.run.city,
      round: placed.run.round,
      wins: placed.run.wins,
      losses: placed.run.losses,
      rulesVersion: 'prototype-0.3',
      balanceFingerprint: fingerprintBalance(placed.run.rules.config),
    })
    const again = parseCityContent(JSON.parse(JSON.stringify(content)))
    expect(again.schemaVersion).toBe(2)
    expect(again.buildings.find((entry) => entry.id === building.id)).toEqual({
      id: building.id,
      kind: building.kind,
      x: building.x,
      y: building.y,
      w: building.w,
      h: building.h,
      rot: building.rot,
      facing: building.facing,
      cells: building.cells,
      scarred: building.scarred,
      locked: building.locked,
    })
    expect(buildingFootprintIssue({ ...building, w: building.w + 1 })).toMatch(/bounding box/)
    expect(fingerprintBalance(balance)).toBe(fingerprintBalance(loadConfig(balance).config))
  })
})
