import { configFingerprint, loadConfig, smallStartDevelopmentConfig } from '../config'
import { cellsFor, nextRot } from '../sim/placement'
import { executeCommand, type GameplayCommand } from '../sim/commands'
import { buildingOutput } from '../sim/facing'
import { createRun } from '../sim/run'
import { formatSeed } from '../sim/rng'
import type { Cell, RunState } from '../sim/types'
import { ownedTiles } from '../territory'
import { buildingFootprintIssue, captureCityContent, contentFingerprint, legacyGridOf, parseCityContent, readAvailableTerritory } from '../snapshot'
import { createMemoryDatabase, openMemoryLibrary, parseLibraryJson, serializeLibraryFile } from '../persistence'
import { BattleRecorder } from './recorder'
import type { Clock } from './clock'

export type IrregularFootprintReport = {
  seed: string
  configFingerprint: string
  contentId: string
  barracksCells: number
  emptyCornerUsed: boolean
  rotated: boolean
}

/**
 * Headless irregular-footprint scenario on the small-start configuration.
 * Places an L barracks, uses an empty bounding-box corner when the land allows,
 * rejects a separate facing change, upgrades without changing the footprint,
 * rotates when a turn fits, and round-trips the city through export and import.
 * Procedural combat stays off.
 */
export async function playIrregularFootprintScenario(): Promise<IrregularFootprintReport> {
  const doc = loadConfig(smallStartDevelopmentConfig({ startGold: 400, offerCount: 3 }))
  let run: RunState | null = null
  let spot: Cell | null = null
  let seed = ''
  for (let n = 1; n <= 40 && !spot; n++) {
    seed = formatSeed(n)
    const candidate = createRun({ config: doc.config, seed, runKey: 'irregular' })
    spot = findLegal(candidate, 'barracks', 0)
    if (spot) run = candidate
  }
  if (!run || !spot) throw new Error('No seed in 1..40 has a legal barracks placement.')

  const placed = take(run, { type: 'placeBuilding', kind: 'barracks', x: spot.x, y: spot.y, rot: 0 })
  const barracks = placed.city.buildings.find((building) => building.kind === 'barracks')!
  if (barracks.cells.length !== 4 || barracks.cells.length === barracks.w * barracks.h) {
    throw new Error('The barracks footprint is not the compact L.')
  }
  const output = buildingOutput(barracks, placed.rules)
  if (!output || output.x !== spot.x + 2 || output.y !== spot.y + 2) throw new Error('The authored output did not rotate into place.')
  const refused = executeCommand(placed, { type: 'setOutputDirection', buildingId: barracks.id, facing: 2 })
  if (refused.ok || refused.code !== 'output-direction-fixed' || refused.run !== placed) {
    throw new Error('An authored output accepted a separate facing change.')
  }

  const corner = emptyCorner(barracks.cells)
  if (!corner) throw new Error('The L has no empty bounding-box cell.')
  const cornerResult = executeCommand(placed, { type: 'placeBuilding', kind: 'wall', x: corner.x, y: corner.y })
  const emptyCornerUsed = cornerResult.ok
  let current = cornerResult.ok ? cornerResult.run : placed
  if (!cornerResult.ok && cornerResult.run !== placed) throw new Error('A rejected corner placement changed the run.')

  const rock = ownedTiles(current.city.territory).find((tile) => tile.terrain === 'rock')
  if (!rock) throw new Error('The territory has no rock.')
  const onRock = executeCommand(current, { type: 'placeBuilding', kind: 'wall', x: rock.x, y: rock.y })
  if (onRock.ok || onRock.code !== 'terrain-blocked' || onRock.run !== current) throw new Error('Rock accepted a building.')

  const upgraded = take(current, { type: 'upgradeBuilding', buildingId: barracks.id, into: 'guardhouse' })
  const guardhouse = upgraded.city.buildings.find((building) => building.id === barracks.id)!
  if (guardhouse.kind !== 'guardhouse' || guardhouse.cells.some((cell, index) => cell.x !== barracks.cells[index]!.x || cell.y !== barracks.cells[index]!.y)) {
    throw new Error('The upgrade changed the footprint.')
  }

  const rot = nextRot('barracks', guardhouse.rot, upgraded.rules)
  const turned = executeCommand(upgraded, { type: 'moveBuilding', buildingId: guardhouse.id, x: guardhouse.x, y: guardhouse.y, rot })
  const rotated = turned.ok
  if (turned.ok) {
    const next = cellsFor('barracks', guardhouse.x, guardhouse.y, rot, upgraded.rules)
    const got = turned.run.city.buildings.find((building) => building.id === guardhouse.id)!.cells
    if (got.length !== next.length || got.some((cell, index) => cell.x !== next[index]!.x || cell.y !== next[index]!.y)) {
      throw new Error('The rotated cells are not the footprint at that origin.')
    }
    current = turned.run
  } else if (turned.run !== upgraded) {
    throw new Error('A rejected rotation changed the run.')
  } else {
    current = upgraded
  }

  const captured = captureCityContent({
    city: current.city,
    round: current.round,
    wins: current.wins,
    losses: current.losses,
    rulesVersion: 'prototype-0.3',
    balanceFingerprint: configFingerprint(doc),
  })
  const reread = parseCityContent(JSON.parse(JSON.stringify(captured)))
  const stored = reread.buildings.find((building) => building.id === guardhouse.id)!
  if (buildingFootprintIssue(stored) !== null) throw new Error(buildingFootprintIssue(stored)!)

  const database = createMemoryDatabase()
  const library = openMemoryLibrary(database)
  const copy = openMemoryLibrary(createMemoryDatabase())
  try {
    const recorder = new BattleRecorder(library, clock(), { appVersion: '0.0.1', rulesVersion: 'prototype-0.3', balanceConfig: current.rules.config })
    const recorded = await recorder.recordCity({
      capture: null,
      player: { city: current.city, round: current.round, wins: current.wins, losses: current.losses, origin: { type: 'human' }, runId: current.runKey },
    })
    if (!recorded.ok) throw recorded.error
    const text = serializeLibraryFile(await library.exportLibrary({ appVersion: '0.0.1', exportedAt: '2026-12-09T00:00:00Z' }))
    await copy.importLibrary(parseLibraryJson(text), { storedAt: '2026-12-09T00:00:00Z' })
    const restored = await copy.getContent(recorded.capture.occurrence.contentId)
    if (!restored || contentFingerprint(restored) !== recorded.capture.occurrence.contentId) throw new Error('The import did not restore the city.')
    const again = restored.buildings.find((building) => building.id === guardhouse.id)
    if (!again || again.cells.some((cell, index) => cell.x !== stored.cells[index]!.x || cell.y !== stored.cells[index]!.y)) {
      throw new Error('The imported cells differ from the capture.')
    }
    const read = readAvailableTerritory(restored, legacyGridOf(current.rules.config))
    if (read.approximate || read.source !== 'stored') throw new Error('The territory was not read from the record.')
    return {
      seed,
      configFingerprint: configFingerprint(doc),
      contentId: recorded.capture.occurrence.contentId,
      barracksCells: stored.cells.length,
      emptyCornerUsed,
      rotated,
    }
  } finally {
    await library.close()
    await copy.close()
  }
}

function findLegal(run: RunState, kind: 'barracks', rot: 0 | 1 | 2 | 3): Cell | null {
  const tiles = ownedTiles(run.city.territory)
  const minX = Math.min(...tiles.map((tile) => tile.x)) - 3
  const minY = Math.min(...tiles.map((tile) => tile.y)) - 3
  const maxX = Math.max(...tiles.map((tile) => tile.x))
  const maxY = Math.max(...tiles.map((tile) => tile.y))
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const preview = executeCommand(run, { type: 'placeBuilding', kind, x, y, rot })
      if (!preview.ok && preview.run === run) continue
      if (preview.ok) return { x, y }
    }
  }
  return null
}

function emptyCorner(cells: readonly Cell[]): Cell | null {
  const xs = cells.map((cell) => cell.x)
  const ys = cells.map((cell) => cell.y)
  const occupied = new Set(cells.map((cell) => `${cell.x},${cell.y}`))
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      if (!occupied.has(`${x},${y}`)) return { x, y }
    }
  }
  return null
}

function take(run: RunState, command: GameplayCommand): RunState {
  const result = executeCommand(run, command)
  if (!result.ok) throw new Error(`${command.type} was rejected with ${result.code}: ${result.message}`)
  return result.run
}

function clock(): Clock {
  let next = 0
  return { newId: () => `irregular-${++next}`, now: () => '2026-12-09T00:00:00Z' }
}
