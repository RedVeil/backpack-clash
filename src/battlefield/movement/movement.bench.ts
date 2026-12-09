import { cpus } from 'node:os'
import { describe, expect, it } from 'vitest'
import { scenarioById } from '../../sim/bench/scenarios'
import { observeSiege } from '../../sim/fight'
import { shippedRules } from '../../sim/rules'
import { PROVISIONAL_TERRAIN_TABLE } from '../../terrain'
import type { Battlefield, NeutralTerrainAssignment } from '..'
import { createTerrainMovement, type MovementBuilding } from '.'
import { assemble, legacyBuildings, rectangle, withTerrain } from './testFixtures'

const rules = shippedRules()
const sides = [0, 1] as const
const kinds = ['smash', 'rush', 'loot', 'siege'] as const
const samples = 60
const warmups = 20
const hitBatch = 100
const runtime = process as typeof process & { memoryUsage(): { arrayBuffers: number } }
const gc = (globalThis as { gc?: () => void }).gc

function time(run: () => void): number {
  const start = performance.now()
  run()
  return performance.now() - start
}

function stats(values: number[], scale = 1): string {
  const sorted = values.slice(warmups).sort((a, b) => a - b)
  const percentile = (p: number) => (scale * sorted[Math.ceil(sorted.length * p) - 1]).toFixed(3)
  return `${percentile(0.5)} / ${percentile(0.95)}`
}

function context(map: Battlefield) {
  return createTerrainMovement(map, PROVISIONAL_TERRAIN_TABLE, rules)
}

function readAll(movement: ReturnType<typeof context>, mask?: Uint8Array): void {
  for (const kind of kinds) for (const side of sides) movement.flow(kind, side, mask)
}

function synthetic(width: number, height: number, terrain: boolean) {
  const left = 5
  const right = 8
  const grass = assemble(rectangle(left, height), rectangle(right, height - 2), width - left - right, height)
  const cells = width * height
  const walls: MovementBuilding[] = []
  const assignments: NeutralTerrainAssignment[] = []
  const masks = [new Uint8Array(cells), new Uint8Array(cells)]
  const patterns = ['rock', 'water', 'forest', 'forest', 'forest'] as const
  for (let y = 0; y < height; y++) {
    for (let x = left; x < width - right; x++) {
      const index = y * width + x
      const sample = (Math.imul(index + 137, 1597334677) >>> 24) % 17
      if (sample < patterns.length) assignments.push({ index, terrain: patterns[sample] })
      else if (sample === 5 || sample === 6) masks[0][index] = 1
      else if (sample === 7 || sample === 8) masks[1][index] = 1
    }
    // Give both armies a destructible frontage with regular gaps.
    if (y % 4 !== 2) {
      walls.push({ side: 0, kind: 'wall', alive: true, lootTarget: false, cells: [y * width + left - 1] })
      if (y > 0 && y < height - 1) {
        walls.push({ side: 1, kind: 'wall', alive: true, lootTarget: false, cells: [y * width + width - right] })
      }
    }
  }
  const y = Math.floor(height / 2)
  const buildings: MovementBuilding[] = [
    ...walls,
    { side: 0, kind: 'keep', alive: true, lootTarget: false, cells: [y * width + 1] },
    { side: 1, kind: 'keep', alive: true, lootTarget: false, cells: [y * width + width - 2] },
    { side: 0, kind: 'farm', alive: true, lootTarget: true, cells: [(y - 1) * width + 1] },
    { side: 1, kind: 'farm', alive: true, lootTarget: true, cells: [(y - 1) * width + width - 2] },
  ]
  return { map: terrain ? withTerrain(grass, assignments) : grass, buildings, masks }
}

function benchmarkSynthetic(width: number, height: number, terrain: boolean) {
  const { map, buildings, masks } = synthetic(width, height, terrain)
  const setup: number[] = []
  const cold: number[] = []
  const cleanHit: number[] = []
  const maskHit: number[] = []
  const maskChange: number[] = []
  const topologyChange: number[] = []
  const afterDestruction = buildings.slice(1)
  for (let run = 0; run < warmups + samples; run++) {
    const start = performance.now()
    const movement = context(map)
    movement.updateTopology(1, buildings)
    setup.push(performance.now() - start)
    cold.push(time(() => readAll(movement)))

    readAll(movement, masks[0])
    cleanHit.push(time(() => {
      for (let repeat = 0; repeat < hitBatch; repeat++) readAll(movement)
    }))
    maskHit.push(time(() => {
      for (let repeat = 0; repeat < hitBatch; repeat++) readAll(movement, masks[0])
    }))
    maskChange.push(time(() => readAll(movement, masks[1])))
    topologyChange.push(time(() => {
      movement.updateTopology(2, afterDestruction)
      readAll(movement)
    }))
  }

  gc?.()
  const before = runtime.memoryUsage().arrayBuffers
  const movement = context(map)
  movement.updateTopology(1, buildings)
  gc?.()
  const prepared = runtime.memoryUsage().arrayBuffers - before
  readAll(movement)
  readAll(movement, masks[0])
  gc?.()
  const retained = runtime.memoryUsage().arrayBuffers - before
  readAll(movement, masks[1])
  movement.updateTopology(2, afterDestruction)
  readAll(movement)
  const rebuildBytes = runtime.memoryUsage().arrayBuffers - before - retained
  expect(movement.flow('loot', 0).dist.length).toBe(width * height)
  return {
    fixture: `${width}×${height} ${terrain ? 'obstacles' : 'grass'}`,
    'setup ms': stats(setup),
    '8 cold fields ms': stats(cold),
    '8 clean hits µs': stats(cleanHit, 1000 / hitBatch),
    '8 mixed hits µs': stats(maskHit, 1000 / hitBatch),
    '2 mask misses + 6 hits ms': stats(maskChange),
    'topology + 8 misses ms': stats(topologyChange),
    'prepared bytes': prepared,
    'retained bytes': retained,
    'rebuild buffer bytes': rebuildBytes,
  }
}

function benchmarkLegacy(id: string) {
  const { player, enemy } = scenarioById(id)
  const map = assemble(player.territory, enemy.territory, rules.geometry.neutral, 1)
  const buildings = legacyBuildings(map, [player, enemy], rules)
  const legacy: number[] = []
  const movement: number[] = []
  for (let run = 0; run < warmups + samples; run++) {
    const measureLegacy = () => {
      const { observation } = observeSiege(player, enemy, { duration: 0, rules })
      legacy.push(kinds.reduce((total, kind) => total + observation.meter.flow[kind].ms, 0))
    }
    const measureMovement = () => {
      const routing = context(map)
      routing.updateTopology(1, buildings)
      movement.push(time(() => readAll(routing)))
    }
    if (run % 2 === 0) {
      measureLegacy()
      measureMovement()
    } else {
      measureMovement()
      measureLegacy()
    }
  }
  return { fixture: id, 'legacy opening fields ms': stats(legacy), 'terrain module opening fields ms': stats(movement) }
}

describe.skipIf(import.meta.env.MODE !== 'movement-bench')('terrain movement benchmark', () => {
  it('reports construction, mask and topology cache behavior and backing-store allocations', () => {
    console.log(`${process.version} on ${cpus()[0].model}, ${warmups} warmups and ${samples} samples (p50 / p95).`)
    console.table(['quiet-keeps', 'dense-defense', 'destruction-line'].map(benchmarkLegacy))
    console.table(([[23, 12], [68, 30], [128, 64]] as const)
      .flatMap(([width, height]) => [false, true].map((terrain) => benchmarkSynthetic(width, height, terrain))))
  }, 60_000)
})
