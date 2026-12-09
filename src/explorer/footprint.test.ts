import { describe, expect, it } from 'vitest'
import { compactDevelopmentConfig } from '../config'
import { executeCommand } from '../sim/commands'
import { buildingOutput } from '../sim/facing'
import { formatSeed } from '../sim/rng'
import { createRun } from '../sim/run'
import { captureCityContent, fingerprintBalance } from '../snapshot'
import { inspectCity } from './city'
import { readHistoricalDefinitions } from './definitions'
import { renderCitySvg } from './render'

describe('explorer footprints', () => {
  it('draws occupied cells of a rotated L and puts the arrow on the authored output', () => {
    const config = compactDevelopmentConfig()
    const definitions = readHistoricalDefinitions(config)
    expect(definitions).not.toBeNull()
    const run = createRun({ config, seed: formatSeed(5) })
    const placed = executeCommand(run, { type: 'placeBuilding', kind: 'barracks', x: 1, y: 1, rot: 1 })
    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    const barracks = placed.run.city.buildings.find((entry) => entry.kind === 'barracks')!
    const output = buildingOutput(barracks, placed.run.rules)!
    const content = captureCityContent({
      city: placed.run.city,
      round: 1,
      wins: 0,
      losses: 0,
      rulesVersion: 'prototype-0.3',
      balanceFingerprint: fingerprintBalance(config),
    })
    const inspection = inspectCity(content, definitions, 'ready')
    const drawn = inspection.buildings.find((entry) => entry.id === barracks.id)!
    expect(drawn.cells).toEqual(barracks.cells)
    expect(drawn.military).toEqual({ status: 'direction', facing: 'south', x: output.x, y: output.y })
    const svg = renderCitySvg(inspection)
    for (const cell of barracks.cells) expect(svg).toContain(`data-cell="${cell.x},${cell.y}"`)
    expect(svg).toContain(`data-output="${output.x},${output.y}"`)
    const box = { x: barracks.x, y: barracks.y, w: barracks.w, h: barracks.h }
    const occupied = new Set(barracks.cells.map((cell) => `${cell.x},${cell.y}`))
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        if (!occupied.has(`${x},${y}`)) expect(svg).not.toContain(`data-cell="${x},${y}"`)
      }
    }
  })
})
