import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { fingerprintBalance } from '../snapshot'
import { compactDevelopmentConfig, loadConfig, validateConfig } from './index'
import type { GameConfig } from './types'

function issues(body: unknown) {
  return validateConfig(body)
}

describe('explicit footprints in configuration', () => {
  it('leaves the shipped catalogue and its fingerprint on schema 1', () => {
    const doc = loadConfig(balance)
    expect(doc.schemaVersion).toBe(1)
    expect(fingerprintBalance(balance)).toBe(fingerprintBalance(doc.config))
    expect(Object.values(balance.buildings).every((building) => building.shape === 'rect')).toBe(true)
  })

  it('rejects explicit cells and an authored output on a schema 1 document', () => {
    const cells = structuredClone(balance) as GameConfig
    const wall = { ...cells.buildings.wall } as Record<string, unknown>
    delete wall.w
    delete wall.h
    wall.shape = 'cells'
    wall.cells = [{ x: 0, y: 0 }]
    const withCells = { ...cells, buildings: { ...cells.buildings, wall } }
    expect(issues(withCells).some((issue) => issue.path === 'buildings.wall.shape' && issue.code === 'type')).toBe(true)

    const barracks = { ...balance.buildings.barracks, output: { x: 4, y: 3, facing: 0 } }
    const withOutput = { ...structuredClone(balance), buildings: { ...balance.buildings, barracks } }
    expect(issues(withOutput).some((issue) => issue.path === 'buildings.barracks.output' && issue.code === 'unknown-field')).toBe(true)
  })

  it('loads the compact catalogue, including L, T, S and cross footprints', () => {
    const doc = loadConfig(compactDevelopmentConfig())
    expect(doc.schemaVersion).toBe(2)
    expect(doc.config.territory).toEqual({ mode: 'legacy' })
    expect(doc.config.buildings.barracks).toMatchObject({ shape: 'cells', output: { x: 2, y: 2, facing: 0 } })
    expect(doc.config.buildings.workshop).toMatchObject({ shape: 'cells', output: { x: 1, y: 2, facing: 1 } })
    expect(doc.config.buildings.tower.shape).toBe('cells')
    expect(doc.config.buildings.academy.shape).toBe('cells')
    expect(doc.config.buildings.keep).toMatchObject({ shape: 'rect', w: 4, h: 4 })
    expect(doc.config.buildings.wall).toMatchObject({ shape: 'rect', w: 1, h: 1 })
    const irregular = Object.values(doc.config.buildings).filter((building) => building.shape === 'cells').length
    expect(irregular).toBe(13)
  })

  it('rejects a specialization that changes the footprint, an output without spawns, and an illegal shape', () => {
    const base = structuredClone(compactDevelopmentConfig()) as GameConfig
    const mismatched = {
      ...base,
      buildings: { ...base.buildings, plantation: { ...base.buildings.plantation, h: 3 } },
    }
    expect(issues(mismatched).some((issue) => issue.message.includes('Specializations keep the base footprint.'))).toBe(true)

    const pulsed = {
      ...base,
      buildings: { ...base.buildings, farm: { ...base.buildings.farm, output: { x: 2, y: 0, facing: 0 } } },
    }
    expect(issues(pulsed).some((issue) => issue.path === 'buildings.farm.output' && issue.message.includes('needs spawns'))).toBe(true)

    const stated = {
      ...base,
      buildings: { ...base.buildings, barracks: { ...base.buildings.barracks, w: 2 } },
    }
    expect(issues(stated).some((issue) => issue.path === 'buildings.barracks.w' && issue.code === 'contradiction')).toBe(true)

    const wall = { ...(base.buildings.wall as Record<string, unknown>) }
    delete wall.w
    delete wall.h
    const hole = [0, 1, 2].flatMap((y) => [0, 1, 2].filter((x) => x !== 1 || y !== 1).map((x) => ({ x, y })))
    const holed = { ...base, buildings: { ...base.buildings, wall: { ...wall, shape: 'cells', cells: hole } } }
    expect(issues(holed).some((issue) => issue.message.includes('enclose'))).toBe(true)

    const disconnected = { ...base, buildings: { ...base.buildings, wall: { ...wall, shape: 'cells', cells: [{ x: 0, y: 0 }, { x: 2, y: 0 }] } } }
    expect(issues(disconnected).some((issue) => issue.message.includes('connected'))).toBe(true)
  })

  it('requires an authored output on an irregular military footprint and keeps the midpoint for a filled rectangle', () => {
    const base = structuredClone(compactDevelopmentConfig()) as GameConfig
    const barracks = { ...(base.buildings.barracks as Record<string, unknown>) }
    delete barracks.output
    const missing = { ...base, buildings: { ...base.buildings, barracks } }
    expect(
      issues(missing).some(
        (issue) => issue.path === 'buildings.barracks.output' && issue.code === 'required' && issue.message.includes('irregular'),
      ),
    ).toBe(true)

    const cells = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ]
    const filled: Record<string, unknown> = {}
    for (const kind of ['barracks', 'guardhouse', 'raiderCamp', 'pikemenCamp']) {
      const spec = { ...(base.buildings[kind as keyof typeof base.buildings] as Record<string, unknown>) }
      delete spec.output
      filled[kind] = { ...spec, cells }
    }
    expect(issues({ ...base, buildings: { ...base.buildings, ...filled } })).toEqual([])
    expect(loadConfig(compactDevelopmentConfig()).config.buildings.barracks).toMatchObject({
      output: { x: 2, y: 2, facing: 0 },
    })
    expect(fingerprintBalance(balance)).toBe(fingerprintBalance(loadConfig(balance).config))
  })
})
