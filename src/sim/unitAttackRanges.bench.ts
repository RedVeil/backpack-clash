import { describe, expect, it } from 'vitest'
import { unitAttackRangesDevelopmentConfig } from '../config'
import { createProceduralRival } from '../content/proceduralRivals'
import { createRun } from './run'
import { observePreparedSiege, resolvePreparedSiege } from './fight'
import { prepareBattle } from './battlePreparation'
import { formatSeed } from './rng'

describe('unit attack ranges benchmark', { timeout: 120_000 }, () => {
  it('reports headless timing on mixed armies', () => {
    const config = unitAttackRangesDevelopmentConfig()
    const run = createRun({ config, seed: formatSeed(1606) })
    const rival = createProceduralRival(run, formatSeed(1607))
    const prepared = prepareBattle(run.city, rival.city, run.rules, formatSeed(1608))
    expect(prepared.ok).toBe(true)
    if (!prepared.ok || prepared.context.mode !== 'procedural') throw new Error('Expected a prepared battle.')
    const field = prepared.context
    const headless = performance.now()
    resolvePreparedSiege(field)
    const headlessMs = performance.now() - headless
    const replayStarted = performance.now()
    resolvePreparedSiege(field, { replay: true })
    const replayMs = performance.now() - replayStarted
    const { observation } = observePreparedSiege(field, { duration: 20, audit: true })
    const ticks = Math.round(20 / field.rules.tick)
    const perTick = headlessMs / ticks
    console.log(
      JSON.stringify({
        scenario: 'unit-attack-ranges-mixed',
        headlessMs,
        perTickMs: perTick,
        targetingMs: observation.meter.targetingMs,
        targetingCalls: observation.meter.targetingCalls,
        rangedLosMs: observation.meter.ranged?.losMs ?? 0,
        rangedLosCalls: observation.meter.ranged?.losCalls ?? 0,
        replayMs,
      }),
    )
    expect(headlessMs).toBeGreaterThan(0)
  })
})