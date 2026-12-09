import { describe, expect, it } from 'vitest'
import { compactDevelopmentConfig, loadConfig, smallStartDevelopmentConfig } from '../config'
import { cellsOf, SHAPES } from '../geometry/testShapes'
import { evaluateOffers } from '../market'
import { ownedTiles } from '../territory'
import { executeCommand, evaluateCommand } from './commands'
import { buildingOutput } from './facing'
import { cellsFor, nextRot } from './placement'
import { formatSeed } from './rng'
import { prepareRules } from './rules'
import { createRun } from './run'
import type { RunState } from './types'

const legacyRules = () => prepareRules(loadConfig(compactDevelopmentConfig()).config)
const legacyRun = (): RunState =>
  createRun({ config: { ...loadConfig(compactDevelopmentConfig()).config, startGold: 400 }, seed: formatSeed(1) })

function placed(run: RunState, id: string) {
  const building = run.city.buildings.find((entry) => entry.id === id)
  if (!building) throw new Error(`missing ${id}`)
  return building
}

describe('footprint commands on the compact catalogue', () => {
  it('places an L, lets another building use the empty corner, and keeps the upgrade footprint', () => {
    let run = legacyRun()
    const preview = evaluateCommand(run, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, rot: 0 })
    expect(preview.legal).toBe(true)
    expect(preview.footprint).toEqual(cellsOf(SHAPES.L))
    expect(preview.output).toEqual({ x: 2, y: 2 })
    const before = run
    const rejected = executeCommand(run, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, rot: 0, facing: 1 })
    expect(rejected.ok).toBe(true)
    if (!rejected.ok) return
    run = rejected.run
    expect(before).not.toBe(run)
    const barracks = placed(run, 'barracks-2')
    expect(barracks.cells).toEqual(preview.footprint)
    expect(barracks.facing).toBe(0)
    expect(buildingOutput(barracks, run.rules)).toEqual({ x: 2, y: 2 })

    const corner = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: 1, y: 0 })
    expect(corner.ok, corner.ok ? '' : corner.message).toBe(true)
    if (!corner.ok) return
    run = corner.run
    const wall = placed(run, 'wall-3')
    expect(wall.cells).toEqual([{ x: 1, y: 0 }])
    expect(wall.x < barracks.x + barracks.w && barracks.x < wall.x + wall.w).toBe(true)
    expect(wall.y < barracks.y + barracks.h && barracks.y < wall.y + wall.h).toBe(true)

    const farm = executeCommand(run, { type: 'placeBuilding', kind: 'farm', x: 1, y: 1 })
    expect(farm.ok).toBe(false)
    if (!farm.ok) expect(farm.run).toBe(run)

    const beside = executeCommand(run, { type: 'placeBuilding', kind: 'farm', x: 2, y: 0 })
    expect(beside.ok, beside.ok ? '' : beside.message).toBe(true)
    if (!beside.ok) return
    run = beside.run
    const farmCells = placed(run, 'farm-4').cells
    expect(farmCells.some((cell) => barracks.cells.some((owned) => owned.x === cell.x && owned.y === cell.y))).toBe(false)

    const blocked = executeCommand(run, { type: 'setOutputDirection', buildingId: barracks.id, facing: 1 })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.code).toBe('output-direction-fixed')
      expect(blocked.run).toBe(run)
    }

    const upgraded = executeCommand(run, { type: 'upgradeBuilding', buildingId: barracks.id, into: 'guardhouse' })
    expect(upgraded.ok, upgraded.ok ? '' : upgraded.message).toBe(true)
    if (!upgraded.ok) return
    const guardhouse = placed(upgraded.run, barracks.id)
    expect(guardhouse.kind).toBe('guardhouse')
    expect(guardhouse.cells).toEqual(barracks.cells)
    expect(guardhouse.rot).toBe(barracks.rot)
    expect(buildingOutput(guardhouse, upgraded.run.rules)).toEqual({ x: 2, y: 2 })
  })

  it('rejects a rotation that leaves the grid and leaves the run unchanged', () => {
    const run = legacyRun()
    let sample: { x: number; y: number; code: string } | null = null
    for (let y = 0; y < 30 && !sample; y++) {
      for (let x = 0; x < 30; x++) {
        const upright = evaluateCommand(run, { type: 'placeBuilding', kind: 'barracks', x, y, rot: 0 })
        const turned = evaluateCommand(run, { type: 'placeBuilding', kind: 'barracks', x, y, rot: 1 })
        if (upright.legal && !turned.legal) {
          sample = { x, y, code: turned.code ?? '' }
          break
        }
      }
    }
    expect(sample).not.toBeNull()
    const result = executeCommand(run, { type: 'placeBuilding', kind: 'barracks', x: sample!.x, y: sample!.y, rot: 1 })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.run).toBe(run)
  })

  it('turns an unlocked L for free and charges the move fee once it is locked', () => {
    let run = legacyRun()
    const placedRun = executeCommand(run, { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, rot: 0 })
    expect(placedRun.ok).toBe(true)
    if (!placedRun.ok) return
    run = placedRun.run
    const id = 'barracks-2'
    const rot = nextRot('barracks', 0, run.rules)
    expect(rot).toBe(1)
    const turned = executeCommand(run, { type: 'moveBuilding', buildingId: id, x: 0, y: 0, rot })
    expect(turned.ok).toBe(true)
    if (!turned.ok) return
    expect(turned.run.city.gold).toBe(run.city.gold)
    expect(placed(turned.run, id).cells).toEqual(cellsFor('barracks', 0, 0, rot, run.rules))
    expect(buildingOutput(placed(turned.run, id), run.rules)).toEqual(turned.preview.output)

    const locked = { ...turned.run, city: { ...turned.run.city, buildings: turned.run.city.buildings.map((building) => ({ ...building, locked: true })) } }
    const again = evaluateCommand(locked, { type: 'moveBuilding', buildingId: id, x: 0, y: 0, rot: 2 })
    expect(again.legal).toBe(true)
    expect(again.goldDelta).toBeLessThan(0)
  })

  it('refuses rock, and can stand on two parcels, on a small-start territory', () => {
    const rules = prepareRules(loadConfig(smallStartDevelopmentConfig({ startGold: 400, offerCount: 4 })).config)
    const run = createRun({ config: rules.config, seed: formatSeed(3) })
    const rock = ownedTiles(run.city.territory).find((tile) => tile.terrain === 'rock')
    expect(rock).toBeDefined()
    const refused = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: rock!.x, y: rock!.y })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.code).toBe('terrain-blocked')
      expect(refused.run).toBe(run)
    }

    let straddled = false
    for (let n = 1; n <= 12 && !straddled; n++) {
      let trial = createRun({ config: smallStartDevelopmentConfig({ startGold: 400, offerCount: 4 }), seed: formatSeed(n) })
      const quote = evaluateOffers(trial.market.state, trial.city.territory, trial.rules.territory.limits, trial.rules.territory.procedural!.pricing).find(
        (offer) => offer.state === 'placeable' && offer.price !== null,
      )
      if (!quote) continue
      const bought = executeCommand(trial, { type: 'buyParcel', offerId: quote.offerId, ...quote.placements[0]!, expectedPrice: quote.price! })
      if (!bought.ok) continue
      trial = bought.run
      const tiles = ownedTiles(trial.city.territory)
      const minX = Math.min(...tiles.map((tile) => tile.x)) - 3
      const minY = Math.min(...tiles.map((tile) => tile.y)) - 3
      const maxX = Math.max(...tiles.map((tile) => tile.x))
      const maxY = Math.max(...tiles.map((tile) => tile.y))
      for (let y = minY; y <= maxY && !straddled; y++) {
        for (let x = minX; x <= maxX; x++) {
          const preview = evaluateCommand(trial, { type: 'placeBuilding', kind: 'farm', x, y, rot: 0 })
          if (!preview.legal || !preview.footprint) continue
          const parcels = new Set(
            preview.footprint.map((cell) => tiles.find((tile) => tile.x === cell.x && tile.y === cell.y)?.parcelId).filter((id) => id !== undefined),
          )
          if (parcels.size < 2) continue
          const built = executeCommand(trial, { type: 'placeBuilding', kind: 'farm', x, y, rot: 0 })
          expect(built.ok).toBe(true)
          straddled = true
        }
      }
    }
    expect(straddled).toBe(true)
  })
})

describe('compact rules agree with the geometry helpers', () => {
  it('rotates the authored barracks output with the footprint', () => {
    const rules = legacyRules()
    const cells = cellsFor('barracks', 4, 5, 1, rules)
    const building = {
      id: 'b',
      kind: 'barracks' as const,
      x: Math.min(...cells.map((cell) => cell.x)),
      y: Math.min(...cells.map((cell) => cell.y)),
      w: 0,
      h: 0,
      rot: 1 as const,
      facing: 1 as const,
      cells,
      scarred: false,
      locked: false,
    }
    expect(buildingOutput(building, rules)).toEqual({ x: 4, y: 7 })
  })
})
