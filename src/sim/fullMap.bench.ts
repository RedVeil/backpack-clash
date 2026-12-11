import { cpus } from 'node:os'
import { it } from 'vitest'
import { createTerrainMovement, type MovementBuilding } from '../battlefield/movement'
import {
  fullMapV1DevelopmentConfig,
  fullMapV2CombatDevelopmentConfig,
  proceduralCombatDevelopmentConfig,
} from '../config'
import { FULL_MAP_VERSION_V2 } from '../territory/fullMap'
import { buildProceduralFixture } from '../content/proceduralRivals'
import { evaluateOffers } from '../market'
import { canonicalJson, captureCityContent, fingerprintBalance } from '../snapshot'
import { additionalTileCount, ownedTiles } from '../territory'
import { isPurchaseFrontier, mapTiles } from '../territory/fullMap'
import { prepareBattle, type ProceduralBattle } from './battlePreparation'
import { executeCommand } from './commands'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { createRng, formatSeed } from './rng'
import { beginBuildPhase, createRunWithRules } from './run'
import { prepareRules, type SimRules } from './rules'
import { landPrice } from './tileLand'
import type { RunState } from './types'
import { isEcoKind } from './catalog'
import { firstOutputIssue } from './facing'

function ms<T>(call: () => T) {
  const start = performance.now()
  const result = call()
  return { ms: performance.now() - start, result }
}

function fixture(rules: SimRules, seed: number, stage: number) {
  let run = createRunWithRules(rules, { seed: formatSeed(seed) })
  // Measurement budget lets both systems field the same building recipes.
  run = { ...run, city: { ...run.city, gold: 600 } }
  const targets = rules.territory.procedural?.fullMap?.version === FULL_MAP_VERSION_V2
    ? [0, 24, 57]
    : [0, 16, 38]
  while (additionalTileCount(run.city.territory) < targets[stage]) {
    const map = run.city.territory.map
    if (map) {
      const tile = mapTiles(map).filter(tile => isPurchaseFrontier(map, tile))
        .sort((a, b) => Number(b.terrain === 'grass') - Number(a.terrain === 'grass') || b.x - a.x)[0]
      const result = executeCommand(run, { type: 'buyTile', x: tile.x, y: tile.y, expectedPrice: landPrice(run).price })
      if (!result.ok) throw new Error(result.message)
      run = result.run
    } else {
      const procedural = rules.territory.procedural!
      const offer = evaluateOffers(run.market.state, run.city.territory, rules.territory.limits, procedural.pricing)
        .find(row => row.state === 'placeable')
      if (offer && offer.price !== null) {
        const result = executeCommand(run, { type: 'buyParcel', offerId: offer.offerId, ...offer.placements[0], expectedPrice: offer.price })
        if (!result.ok) throw new Error(result.message)
        run = result.run
      } else {
        if (run.round > 10) throw new Error('Could not expand parcel fixture')
        run = beginBuildPhase({ ...run, round: run.round + 1 })
      }
    }
  }
  const built = buildProceduralFixture(run, 'mixed', createRng(formatSeed(seed + 20)))
  if (!built.ok) throw new Error(built.message)
  run = built.run
  for (const kind of [[], ['wall', 'farm'], ['tower', 'barracks', 'farm', 'wall', 'wall']][stage]) {
    run = addBuilding(run, kind)
  }
  return { ...run.city, gold: stage ? 100 : 40 }
}

function addBuilding(run: RunState, kind: string): RunState {
  const land = ownedTiles(run.city.territory)
  for (const clear of [false, true]) {
    if (clear) {
      for (const { x, y, terrain } of land) {
        if (terrain === 'forest') run = executeCommand(run, { type: 'clearTerrain', x, y }).run
      }
    }
    for (const { x, y } of land) {
      for (const facing of [0, 1, 2, 3] as const) {
        const result = executeCommand(run, { type: 'placeBuilding', kind, x, y, facing })
        if (result.ok && !firstOutputIssue(result.run.city, run.rules)) return result.run
      }
    }
  }
  throw new Error(`Could not place ${kind} at ${run.seed} after ${additionalTileCount(run.city.territory)} acquisitions`)
}

function findMatchup(rules: SimRules, stage: number) {
  for (let seed = 1; seed < 40; seed += 2) {
    try {
      const cities = [fixture(rules, seed, stage), fixture(rules, seed + 1, stage)] as const
      if (prepareBattle(...cities, rules, formatSeed(1000)).ok) return { cities, seeds: [seed, seed + 1] }
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Could not place')) throw error
    }
  }
  throw new Error(`No preparable benchmark matchup for stage ${stage}`)
}

function buildMovement(field: ProceduralBattle) {
  const { battlefield, rules } = field
  const movement = createTerrainMovement(battlefield, rules.territory.terrain, rules)
  const entities: MovementBuilding[] = []
  for (const side of [0, 1] as const) {
    field.cities[side].buildings.forEach((building, i) => {
      entities.push({
        side, kind: building.kind, alive: true, lootTarget: isEcoKind(rules, building.kind),
        cells: field.buildings[side][i].cells.map(cell => battlefield.indexOf(cell)!),
      })
    })
  }
  movement.updateTopology(1, entities)
  return movement
}

it.skipIf(import.meta.env.MODE !== 'full-map-bench')('compares parcel, E02.8 and E02.9 full-map benchmarks', () => {
  console.info(JSON.stringify({ cpu: cpus()[0]?.model, node: process.version }))
  for (const [model, config] of [
    ['parcel', proceduralCombatDevelopmentConfig()],
    ['full map v1', fullMapV1DevelopmentConfig()],
    ['full map v2', fullMapV2CombatDevelopmentConfig()],
  ] as const) {
    const rules = prepareRules(config)
    const fingerprint = fingerprintBalance(config)
    for (const [stage, name] of ['early', 'mid', 'late'].entries()) {
      const match = findMatchup(rules, stage)
      const { cities, seeds } = match
      const snapshotBytes = cities.map(city => new TextEncoder().encode(canonicalJson(captureCityContent({
        city, round: [1, 4, 8][stage], wins: 0, losses: 0, rulesVersion: rules.territory.procedural!.battlefield.combatRules!,
        balanceFingerprint: fingerprint,
      }))).byteLength)
      const dimensions = new Set<string>()
      const samples: Record<string, number>[] = []
      for (let i = 0; i < 100 && samples.length < 15; i++) {
        const prep = ms(() => prepareBattle(...cities, rules, formatSeed(i + 1000)))
        const prepared = prep.result
        if (!prepared.ok || prepared.context.mode !== 'procedural') continue
        const field = prepared.context
        const topology = ms(() => buildMovement(field))
        const headless = ms(() => resolvePreparedSiege(field))
        const replay = ms(() => resolvePreparedSiege(field, { replay: true }))
        if (headless.result.outcome !== replay.result.outcome) throw new Error('Replay result diverged')
        const { meter } = observePreparedSiege(field).observation
        const flow = Object.values(meter.flow).reduce((total, item) => total + item.ms, 0)
        const fields = Object.values(meter.flow).reduce((total, item) => total + item.calls, 0)
        if (i < 3) continue
        samples.push({
          prep: prep.ms, topology: topology.ms, headless: headless.ms, replay: replay.ms,
          flow, fields, movement: meter.movementMs, frames: replay.result.frames.length,
        })
        dimensions.add(`${field.width}×${field.height}`)
      }
      if (samples.length !== 15) throw new Error(`Insufficient samples for ${model}/${name}`)
      const statistics = Object.fromEntries(Object.keys(samples[0]).map(key => {
        const values = samples.map(sample => sample[key]).sort((a, b) => a - b)
        return [key, [values[7], values[14]].map(value => Number(value.toFixed(3)))]
      }))
      console.info(JSON.stringify({
        model, stage: name, seeds, dimensions: [...dimensions], buildings: cities.map(city => city.buildings.length),
        acquired: cities.map(city => additionalTileCount(city.territory)), snapshotBytes,
        msP50P95: statistics,
      }))
    }
  }
}, 120_000)
