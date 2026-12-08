import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { buildCity, scenarioById } from './bench/scenarios'
import { observeSiege, resolveSiege } from './fight'
import type { FlowDigest, FlowKind } from './observe'
import type { FightResult } from './types'

function withoutFrames(result: FightResult): Omit<FightResult, 'frames'> {
  const { frames: _frames, ...rest } = result
  return rest
}

function digest(rows: readonly FlowDigest[], kind: FlowKind, side: 0 | 1): FlowDigest {
  const found = rows.find((row) => row.kind === kind && row.side === side)
  if (!found) throw new Error(`missing ${kind} side ${side}`)
  return found
}

function keep(): { kind: 'keep'; id: string; x: number; y: number } {
  return { kind: 'keep', id: 'keep', x: balance.keepOrigin.x, y: balance.keepOrigin.y }
}

describe('flow-field cache', () => {
  it('reuses every field while the battlefield is unchanged', () => {
    const scenario = scenarioById('economy-only')
    const observed = observeSiege(scenario.player, scenario.enemy, { duration: 2, replay: false })
    const meter = observed.observation.meter
    expect(meter.ticks).toBe(40)
    expect(meter.topologyRevision).toBe(1)
    expect(observed.observation.deaths).toEqual([])
    for (const kind of ['smash', 'rush', 'loot', 'siege'] as const) {
      const row = meter.flow[kind]
      expect(row.calls, kind).toBe(2)
      expect(row.hits, kind).toBe(80)
      expect(row.invalidations.cold, kind).toBe(2)
      expect(row.invalidations.topology, kind).toBe(0)
      expect(row.invalidations['contact-mask'], kind).toBe(0)
      expect(row.sides[0].calls, kind).toBe(1)
      expect(row.sides[1].calls, kind).toBe(1)
    }
    expect(meter.lootFallbackSyncs).toBe(0)
    expect(meter.invalidations['contact-mask']).toBe(0)
    expect(meter.cacheCheckMs).toBeGreaterThan(0)
  })

  it('builds the opening fields once when nothing can fight', () => {
    const scenario = scenarioById('quiet-keeps')
    const observed = observeSiege(scenario.player, scenario.enemy, { replay: false })
    const meter = observed.observation.meter
    expect(meter.ticks).toBe(0)
    expect(observed.result.endReason).toBe('armies-gone')
    for (const kind of ['smash', 'rush', 'siege'] as const) {
      expect(meter.flow[kind].calls).toBe(2)
      expect(meter.flow[kind].hits).toBe(0)
      expect(meter.flow[kind].invalidations.cold).toBe(2)
    }
    expect(meter.flow.loot.calls).toBe(0)
    expect(meter.flow.loot.invalidations.cold).toBe(2)
    expect(meter.lootFallbackSyncs).toBe(2)
    expect(meter.lootFallbackSides).toEqual([1, 1])
    const opening = observed.observation.samples[0]!
    expect(digest(opening.directed, 'loot', 0).checksum).toBe(digest(opening.directed, 'smash', 0).checksum)
    expect(digest(opening.directed, 'loot', 1).checksum).toBe(digest(opening.directed, 'smash', 1).checksum)
  })

  it('invalidates cached fields once when buildings are destroyed', () => {
    const scenario = scenarioById('destruction-line')
    const observed = observeSiege(scenario.player, scenario.enemy, { replay: false })
    const meter = observed.observation.meter
    const deathTicks = new Set(observed.observation.deaths.map((death) => death.tick))
    expect(deathTicks.size).toBeGreaterThan(1)
    expect(meter.topologyRevision).toBe(1 + deathTicks.size)
    expect(meter.flow.rush.calls).toBe(2 * meter.topologyRevision)
    expect(meter.flow.siege.calls).toBe(2 * meter.topologyRevision)
    expect(meter.flow.rush.invalidations.cold).toBe(2)
    expect(meter.flow.rush.invalidations.topology).toBe(2 * (meter.topologyRevision - 1))
    expect(meter.flow.rush.invalidations['contact-mask']).toBe(0)
    expect(meter.flow.siege.invalidations['contact-mask']).toBe(0)
    expect(meter.flow.loot.invalidations['contact-mask']).toBe(0)
    expect(meter.flow.rush.calls).toBeLessThan(meter.ticks)
    const rebuilt = observed.observation.samples.filter((sample) => sample.rebuiltAfterDeaths)
    expect(rebuilt.length).toBeGreaterThan(0)
  })

  it('rebuilds smash when the contact mask changes and not when it is unchanged', () => {
    // target-smash is still marching at 8s and is in building contact by 12s,
    // with no deaths yet, so rush stays on the cold field. symmetry-barracks
    // no longer reaches a building inside this window.
    const scenario = scenarioById('target-smash')
    const marching = observeSiege(scenario.player, scenario.enemy, { duration: 8, replay: false })
    expect(marching.observation.meter.invalidations['contact-mask']).toBe(0)
    expect(marching.observation.meter.flow.smash.calls).toBe(2)
    expect(marching.observation.meter.flow.smash.hits).toBe(marching.observation.meter.ticks * 2)
    const observed = observeSiege(scenario.player, scenario.enemy, { duration: 12, replay: false })
    const meter = observed.observation.meter
    expect(meter.invalidations['contact-mask']).toBeGreaterThan(0)
    expect(meter.flow.smash.invalidations['contact-mask']).toBe(meter.invalidations['contact-mask'])
    expect(meter.flow.smash.calls).toBeGreaterThan(marching.observation.meter.flow.smash.calls)
    expect(meter.flow.rush.invalidations['contact-mask']).toBe(0)
    expect(meter.flow.siege.invalidations['contact-mask']).toBe(0)
    expect(meter.flow.loot.invalidations['contact-mask']).toBe(0)
    expect(meter.flow.smash.hits).toBeGreaterThan(0)
    expect(meter.flow.rush.calls).toBe(2)
    const plain = resolveSiege(scenario.player, scenario.enemy, { duration: 12, replay: false })
    expect(withoutFrames(observed.result)).toEqual(withoutFrames(plain))
  })

  it('restores the unblocked smash field when a contact mask becomes empty', () => {
    const player = buildCity(80, [keep(), { kind: 'barracks', id: 'barracks', x: 24, y: 12, facing: 0 }])
    const enemy = buildCity(0, [
      { kind: 'keep', id: 'e-keep', x: balance.keepOrigin.x, y: balance.keepOrigin.y },
      { kind: 'wall', id: 'e-wall', x: 26, y: 12 },
      { kind: 'tower', id: 'e-tower', x: 20, y: 12 },
    ])
    const observed = observeSiege(player, enemy, { duration: 30, replay: false })
    const meter = observed.observation.meter
    expect(meter.flow.smash.invalidations['contact-mask']).toBeGreaterThan(0)
    expect(meter.emptyMaskRestores).toBeGreaterThan(0)
    expect(observed.observation.deaths.some((death) => death.id === 'e-wall')).toBe(false)
    const repeat = observeSiege(player, enemy, { duration: 30, replay: false })
    expect(repeat.observation.meter.emptyMaskRestores).toBe(meter.emptyMaskRestores)
    expect(repeat.observation.meter.flow.smash.calls).toBe(meter.flow.smash.calls)
    expect(withoutFrames(repeat.result)).toEqual(withoutFrames(observed.result))
  })

  it('keeps loot on the current smash revision after the last loot target is destroyed', () => {
    const player = buildCity(200, [keep(), { kind: 'raiderCamp', id: 'camp', x: 0, y: 12, facing: 0 }])
    const enemy = buildCity(0, [
      { kind: 'keep', id: 'e-keep', x: balance.keepOrigin.x, y: balance.keepOrigin.y },
      { kind: 'farm', id: 'e-farm', x: 16, y: 12 },
    ])
    const observed = observeSiege(player, enemy, { duration: 40, replay: false })
    const farm = observed.observation.deaths.find((death) => death.id === 'e-farm')
    expect(farm).toBeDefined()
    expect(observed.observation.meter.lootFallbackSides[0]).toBeGreaterThan(0)
    expect(observed.observation.meter.invalidations['loot-targets']).toBeGreaterThan(0)
    const opening = observed.observation.samples[0]!
    expect(digest(opening.directed, 'loot', 0).checksum).not.toBe(digest(opening.directed, 'smash', 0).checksum)
    const after = observed.observation.samples.filter((sample) => sample.tick >= farm!.tick)
    expect(after.length).toBeGreaterThan(0)
    for (const sample of after) {
      expect(sameField(sample.directed, 0), `directed tick ${sample.tick}`).toBe(true)
      expect(sameField(sample.settled, 0), `settled tick ${sample.tick}`).toBe(true)
    }
    const later = after.filter((sample) => sample.tick > farm!.tick)
    if (later.length >= 2) {
      const first = digest(later[0]!.directed, 'smash', 0).checksum
      const second = digest(later[1]!.directed, 'smash', 0).checksum
      if (first !== second) {
        expect(digest(later[0]!.directed, 'loot', 0).checksum).toBe(first)
        expect(digest(later[1]!.directed, 'loot', 0).checksum).toBe(second)
      }
    }
  })

  it('counts one topology revision when several buildings die on the same tick', () => {
    const player = buildCity(6, [
      keep(),
      { kind: 'workshop', id: 'w1', x: 0, y: 0, facing: 0 },
      { kind: 'workshop', id: 'w2', x: 0, y: 22, facing: 0 },
    ])
    const enemy = buildCity(0, [
      { kind: 'keep', id: 'e-keep', x: balance.keepOrigin.x, y: balance.keepOrigin.y },
      { kind: 'farm', id: 'f1', x: 26, y: 0 },
      { kind: 'farm', id: 'f2', x: 26, y: 22 },
    ])
    const observed = observeSiege(player, enemy, { duration: 30, replay: false })
    const byTick = new Map<number, string[]>()
    for (const death of observed.observation.deaths) {
      const ids = byTick.get(death.tick) ?? []
      ids.push(death.id)
      byTick.set(death.tick, ids)
    }
    const multi = [...byTick.values()].filter((ids) => ids.length >= 2)
    expect(multi).toEqual([['f1', 'f2']])
    expect(byTick.size).toBe(1)
    expect(observed.observation.deaths).toHaveLength(2)
    expect(observed.observation.meter.topologyRevision).toBe(2)
    expect(observed.observation.meter.flow.siege.calls).toBe(4)
    expect(observed.observation.meter.flow.rush.calls).toBe(4)
    expect(observed.observation.meter.flow.siege.invalidations.topology).toBe(2)
  })

  it('does not reuse fields across separate battles', () => {
    const economy = scenarioById('economy-only')
    const early = scenarioById('early-small')
    const first = observeSiege(economy.player, economy.enemy, { duration: 1, replay: false })
    const other = observeSiege(early.player, early.enemy, { duration: 8, replay: false })
    const second = observeSiege(economy.player, economy.enemy, { duration: 1, replay: false })
    expect(withoutFrames(first.result)).toEqual(withoutFrames(second.result))
    expect(first.observation.meter.flow.smash.calls).toBe(second.observation.meter.flow.smash.calls)
    expect(first.observation.meter.flow.loot.hits).toBe(second.observation.meter.flow.loot.hits)
    expect(first.observation.samples).toEqual(second.observation.samples)
    expect(other.observation.meter.flow.smash.calls).toBeGreaterThan(first.observation.meter.flow.smash.calls)
    const plain = resolveSiege(economy.player, economy.enemy, { duration: 1, replay: false })
    expect(withoutFrames(second.result)).toEqual(withoutFrames(plain))
  })

  it('matches replay and headless results, including cached fields', () => {
    const scenario = scenarioById('early-small')
    const replay = observeSiege(scenario.player, scenario.enemy, { duration: 8, replay: true })
    const headless = observeSiege(scenario.player, scenario.enemy, { duration: 8, replay: false })
    expect(withoutFrames(replay.result)).toEqual(withoutFrames(headless.result))
    expect(replay.result.frames.length).toBeGreaterThan(0)
    expect(headless.result.frames).toEqual([])
    expect(replay.observation.samples).toEqual(headless.observation.samples)
    expect(replay.observation.deaths).toEqual(headless.observation.deaths)
    expect(replay.observation.meter.flow.smash.calls).toBe(headless.observation.meter.flow.smash.calls)
    expect(replay.observation.meter.flow.loot.hits).toBe(headless.observation.meter.flow.loot.hits)
    expect(replay.observation.meter.emptyMaskRestores).toBe(headless.observation.meter.emptyMaskRestores)
    expect(replay.observation.meter.lootFallbackSyncs).toBe(headless.observation.meter.lootFallbackSyncs)
  })
})

function sameField(rows: readonly FlowDigest[], side: 0 | 1): boolean {
  const loot = digest(rows, 'loot', side)
  const smash = digest(rows, 'smash', side)
  return loot.checksum === smash.checksum && loot.reachable === smash.reachable
}
