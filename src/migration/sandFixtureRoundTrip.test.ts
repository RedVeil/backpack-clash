import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { SandScenarioPortableInput } from './sandFixtureKit'
import {
  replayMovementInput,
  replaySandScenarioInput,
  summarizeMovementReplay,
  type PortableMovementScenarioInput,
} from './sandFixtureReplay'

function readFixture(path: string) {
  return JSON.parse(readFileSync(path, 'utf8')) as {
    id: string
    category: string
    input: unknown
    expected: unknown
  }
}

function expectSandReplay(input: SandScenarioPortableInput, expected: Record<string, unknown>) {
  const replay = replaySandScenarioInput(input)
  if (expected.trace != null) expect(replay.trace).toEqual(expected.trace)
  if (expected.final != null) {
    const final = expected.final as { x: number; y: number }
    const moverId = (expected.moverId as number | undefined) ?? 3
    expect(replay.finals[moverId]).toEqual(final)
  }
  if (expected.player != null) expect(replay.finals[1]).toEqual(expected.player)
  if (expected.enemy != null) expect(replay.finals[2]).toEqual(expected.enemy)
  if (expected.behavior != null) expect(replay.behaviors[3]).toBe(expected.behavior)
  if (expected.debug != null) expect(replay.debugByUnitId[3]).toEqual(expected.debug)
  if (expected.moverDebug != null) expect(replay.debugByUnitId[3]).toEqual(expected.moverDebug)
  if (expected.finalMemory != null) expect(replay.finalMemory).toEqual(expected.finalMemory)
  if (expected.maxX != null) {
    const maxX = Math.max(...(replay.trace ?? []).flat().map((cell) => cell.x))
    expect(maxX).toBeLessThanOrEqual(expected.maxX as number)
  }
  if (expected.yIncreased != null) {
    const last = replay.trace?.[replay.trace.length - 1]?.[0]
    expect((last?.y ?? 0) > 1).toBe(expected.yIncreased)
  }
}

function isSandScenarioInput(value: unknown): value is SandScenarioPortableInput {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return row.simulation != null && row.battlefield != null && Array.isArray(row.units)
}

describe('Godot fixture round-trip replay', () => {
  it('replays movement resolver inputs', () => {
    for (const name of ['contested-tile.json', 'forward-chain.json']) {
      const body = readFixture(`fixtures/godot/movement/${name}`)
      const replay = summarizeMovementReplay(replayMovementInput(body.input as PortableMovementScenarioInput))
      expect(replay).toEqual(body.expected)
    }
  })

  it('replays targeting sand strike from exported input', () => {
    const body = readFixture('fixtures/godot/targeting/los-and-building-fallback.json')
    const input = body.input as Record<string, unknown>
    const scenario: SandScenarioPortableInput = {
      paintedLayout: input.paintedLayout as SandScenarioPortableInput['paintedLayout'],
      simulation: input.simulation as SandScenarioPortableInput['simulation'],
      battlefield: input.battlefield as SandScenarioPortableInput['battlefield'],
      navigation: input.navigation as SandScenarioPortableInput['navigation'],
      hqBands: input.hqBands as SandScenarioPortableInput['hqBands'],
      units: input.units as SandScenarioPortableInput['units'],
      buildings: input.buildings as SandScenarioPortableInput['buildings'],
      memory: input.memory as SandScenarioPortableInput['memory'],
      movementPlanning: input.movementPlanning as SandScenarioPortableInput['movementPlanning'],
    }
    const replay = replaySandScenarioInput(scenario)
    const expected = body.expected as { strike: Record<string, unknown> }
    expect([...Object.entries(replay.finals)]).toEqual(expected.strike.positions)
    expect(replay.finalMemory).toEqual(expected.strike.finalMemory)
  })

  it('replays lane sand scenarios from serialized inputs', () => {
    const lanes = readdirSync('fixtures/godot/lanes').filter((name) => name.endsWith('.json')).sort()
    for (const name of lanes) {
      const body = readFixture(`fixtures/godot/lanes/${name}`)
      if (body.id === 'hq-bands-from-keep-footprints') continue

      if (body.id === 'deployment-lanes-preserve-rows') {
        const scenarios = body.input as { scenarios: SandScenarioPortableInput[] }
        const expectedRows = (body.expected as { scenarios: Record<string, unknown>[] }).scenarios
        scenarios.scenarios.forEach((scenario, index) => {
          expectSandReplay(scenario, expectedRows[index]!)
        })
        continue
      }

      if (body.id === 'hq-attraction-blocked-own-neutral') {
        const input = body.input as { ownCity: SandScenarioPortableInput; neutralStep: SandScenarioPortableInput }
        const expected = body.expected as { ownCity: Record<string, unknown>; neutralStep: Record<string, unknown> }
        expectSandReplay(input.ownCity, { ...expected.ownCity, moverId: 3 })
        expectSandReplay(input.neutralStep, expected.neutralStep)
        continue
      }

      if (isSandScenarioInput(body.input)) {
        expectSandReplay(body.input, body.expected as Record<string, unknown>)
      }
    }
  })
})