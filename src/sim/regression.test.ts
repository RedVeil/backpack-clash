import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isMilitaryKind } from '../balance'
import { FLOW_KINDS } from './observe'
import { BENCH_SCENARIOS, scenarioById } from './bench/scenarios'
import { observeSiege, resolveSiege } from './fight'
import {
  balanceFingerprint,
  behaviorRecord,
  renderReference,
  scenarioReference,
  type RegressionReference,
} from './regression/record'
import { regressionReference } from './regression/reference'
import type { FightResult } from './types'

function withoutFrames(result: FightResult): Omit<FightResult, 'frames'> {
  return {
    outcome: result.outcome,
    endReason: result.endReason,
    duration: result.duration,
    playerKeepDestroyedAt: result.playerKeepDestroyedAt,
    enemyKeepDestroyedAt: result.enemyKeepDestroyedAt,
    loot: result.loot,
    playerEndGold: result.playerEndGold,
    playerSpawned: result.playerSpawned,
    enemySpawned: result.enemySpawned,
    playerDestroyedIds: result.playerDestroyedIds,
    enemyDestroyedIds: result.enemyDestroyedIds,
  }
}

const DOUBLE_REPLAY = new Set(['quiet-keeps', 'symmetry-barracks', 'economy-only'])

function captureReference(): RegressionReference {
  return {
    balanceFingerprint: balanceFingerprint(),
    scenarios: BENCH_SCENARIOS.map((scenario) => {
      const { result, observation } = observeSiege(scenario.player, scenario.enemy, { replay: true })
      return scenarioReference(scenario, result, observation)
    }),
  }
}

describe('benchmark scenarios', () => {
  it('covers the required battle shapes', () => {
    const categories = new Set(BENCH_SCENARIOS.map((scenario) => scenario.category))
    expect([...categories].sort()).toEqual([
      'congestion',
      'defense',
      'destruction',
      'early',
      'late',
      'mid',
      'no-military',
      'symmetry',
      'targeting',
    ])
    expect(BENCH_SCENARIOS.map((scenario) => scenario.id)).toEqual([
      'early-small',
      'mid-rival',
      'late-rival',
      'congestion-gate',
      'dense-defense',
      'destruction-line',
      'target-smash',
      'target-hunt',
      'target-rush',
      'target-loot',
      'target-siege',
      'economy-only',
      'quiet-keeps',
      'symmetry-barracks',
    ])
  })

  it('gives each targeting order its own producer', () => {
    expect(scenarioById('target-smash').player.buildings.some((building) => building.kind === 'barracks')).toBe(true)
    expect(scenarioById('target-hunt').player.buildings.some((building) => building.kind === 'archery')).toBe(true)
    expect(scenarioById('target-rush').player.buildings.some((building) => building.kind === 'stables')).toBe(true)
    expect(scenarioById('target-loot').player.buildings.some((building) => building.kind === 'raiderCamp')).toBe(true)
    expect(scenarioById('target-siege').player.buildings.some((building) => building.kind === 'workshop')).toBe(true)
  })

  it('keeps military producers out of the no-military battles', () => {
    for (const id of ['economy-only', 'quiet-keeps']) {
      const scenario = scenarioById(id)
      const kinds = [...scenario.player.buildings, ...scenario.enemy.buildings].map((building) => building.kind)
      expect(kinds.some((kind) => isMilitaryKind(kind))).toBe(false)
    }
  })
})

describe('fight observation', () => {
  it('matches an uninstrumented fight and records every flow type', () => {
    const scenario = scenarioById('early-small')
    const options = { duration: 8, replay: false }
    const observed = observeSiege(scenario.player, scenario.enemy, options)
    const plain = resolveSiege(scenario.player, scenario.enemy, options)
    expect(withoutFrames(observed.result)).toEqual(withoutFrames(plain))
    const meter = observed.observation.meter
    expect(meter.ticks).toBe(160)
    expect(meter.attackSlotsCalls).toBe(meter.ticks)
    const ceiling = 2 * (1 + 2 * meter.ticks)
    for (const kind of FLOW_KINDS) {
      expect(meter.flow[kind].calls, kind).toBeGreaterThan(0)
      expect(meter.flow[kind].calls, kind).toBeLessThanOrEqual(ceiling)
      expect(meter.flow[kind].misses, kind).toBe(meter.flow[kind].calls)
      expect(meter.flow[kind].hits, kind).toBeGreaterThan(0)
    }
    expect(meter.cacheCheckMs).toBeGreaterThan(0)
    expect(meter.flow.rush.calls).toBeLessThan(meter.ticks + 1)
    expect(meter.flow.siege.calls).toBeLessThan(meter.ticks + 1)
    expect(meter.targetingCalls).toBeGreaterThan(0)
    expect(meter.attackSlotsMs).toBeGreaterThan(0)
    expect(observed.observation.samples.map((sample) => sample.tick)).toEqual([0, 80, 160])
    expect(observed.observation.endGold[0]).toBe(observed.result.playerEndGold)
  })

  it('draws a keep-only battle and replays it identically', () => {
    const scenario = scenarioById('quiet-keeps')
    const first = resolveSiege(scenario.player, scenario.enemy, { replay: true })
    const second = resolveSiege(scenario.player, scenario.enemy, { replay: true })
    expect(first.outcome).toBe('draw')
    expect(first.endReason).toBe('armies-gone')
    expect(first.duration).toBe(0)
    expect(first.playerSpawned).toBe(0)
    expect(first.enemySpawned).toBe(0)
    expect(withoutFrames(first)).toEqual(withoutFrames(second))
    expect(first.frames).toEqual(second.frames)
  })
})

describe('simulation regression', () => {
  if (import.meta.env.MODE === 'capture') {
    it('writes the behavior reference', () => {
      const reference = captureReference()
      writeFileSync('src/sim/regression/reference.ts', renderReference(reference))
      expect(reference.scenarios.map((scenario) => scenario.id)).toEqual(BENCH_SCENARIOS.map((scenario) => scenario.id))
    }, 600_000)
    return
  }

  it('matches the captured behavior, including replay', () => {
    expect(regressionReference, 'run npm run regression:capture').not.toBeNull()
    if (!regressionReference) return
    expect(regressionReference.balanceFingerprint).toBe(balanceFingerprint())
    expect(regressionReference.scenarios.map((scenario) => scenario.id)).toEqual(
      BENCH_SCENARIOS.map((scenario) => scenario.id),
    )
    for (const scenario of BENCH_SCENARIOS) {
      const observed = observeSiege(scenario.player, scenario.enemy, { replay: true })
      const plain = resolveSiege(scenario.player, scenario.enemy, { replay: false })
      expect(withoutFrames(observed.result), scenario.id).toEqual(withoutFrames(plain))
      const row = scenarioReference(scenario, observed.result, observed.observation)
      const expected = regressionReference.scenarios.find((entry) => entry.id === scenario.id)
      expect(row, scenario.id).toEqual(expected)
      if (DOUBLE_REPLAY.has(scenario.id)) {
        const again = observeSiege(scenario.player, scenario.enemy, { replay: true })
        expect(behaviorRecord(again.result, again.observation), scenario.id).toEqual(row.behavior)
      }
    }
  }, 600_000)

  it('locks mirrored city results as a known side-asymmetry defect', () => {
    expect(regressionReference).not.toBeNull()
    if (!regressionReference) return
    const expected: Record<string, 'win' | 'loss'> = {
      'congestion-gate': 'win',
      'symmetry-barracks': 'loss',
    }
    const flagged = BENCH_SCENARIOS.filter((scenario) => scenario.knownDefect === 'side-asymmetry').map(
      (scenario) => scenario.id,
    )
    expect(flagged).toEqual(Object.keys(expected))
    for (const [id, outcome] of Object.entries(expected)) {
      const row = regressionReference.scenarios.find((scenario) => scenario.id === id)
      expect(row?.knownDefect).toBe('side-asymmetry')
      expect(row?.behavior.outcome).toBe(outcome)
      expect(row?.behavior.playerSpawned).toBe(row?.behavior.enemySpawned)
      expect(row?.behavior.playerEndGold).toBe(row?.behavior.enemyEndGold)
      expect(row?.behavior.playerSpawned).toBeGreaterThan(0)
    }
  })

  it('records the no-military battles as a draw with no spawns', () => {
    expect(regressionReference).not.toBeNull()
    if (!regressionReference) return
    const economy = regressionReference.scenarios.find((scenario) => scenario.id === 'economy-only')
    expect(economy?.behavior.outcome).toBe('draw')
    expect(economy?.behavior.endReason).toBe('timeout')
    expect(economy?.behavior.ticks).toBe(1500)
    expect(economy?.behavior.playerSpawned).toBe(0)
    expect(economy?.behavior.enemySpawned).toBe(0)
    const quiet = regressionReference.scenarios.find((scenario) => scenario.id === 'quiet-keeps')
    expect(quiet?.behavior.outcome).toBe('draw')
    expect(quiet?.behavior.endReason).toBe('armies-gone')
    expect(quiet?.behavior.ticks).toBe(0)
  })

  it('records destruction times on more than one tick', () => {
    expect(regressionReference).not.toBeNull()
    if (!regressionReference) return
    const row = regressionReference.scenarios.find((scenario) => scenario.id === 'destruction-line')
    const ticks = new Set(row?.behavior.deaths.map((death) => death.tick))
    expect(ticks.size).toBeGreaterThan(1)
    expect(row?.behavior.deaths.some((death) => death.kind === 'keep')).toBe(true)
  })
})
