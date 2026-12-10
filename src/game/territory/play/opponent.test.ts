import { describe, expect, it } from 'vitest'
import { proceduralCombatDevelopmentConfig } from '../../../config'
import { prepareBattle } from '../../../sim/battlePreparation'
import { executeCommand } from '../../../sim/commands'
import { createRng, deriveSeed, formatSeed } from '../../../sim/rng'
import { createRunWithRules } from '../../../sim/run'
import { prepareRules } from '../../../sim/rules'
import { pickOpponent } from './opponent'
import { createProceduralPlayRun } from './run'

describe('procedural opponent fallback', () => {
  const rules = prepareRules(proceduralCombatDevelopmentConfig())

  it('prepares a matchup for many generated seeds without changing the player city', () => {
    for (let n = 0; n < 24; n++) {
      const seed = formatSeed(n + 100)
      const run = createProceduralPlayRun({ seed, runKey: `opp-${seed}` })
      const playerBefore = structuredClone(run.city)
      const wall = findWall(run)
      const expanded = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: wall.x, y: wall.y, rot: 0, facing: 0 })
      expect(expanded.ok).toBe(true)
      const player = expanded.run.city
      expect(player).not.toEqual(playerBefore)
      const battleSeed = deriveSeed(seed, `round:${run.round}`)
      const spec = pickOpponent(player, rules, battleSeed, { round: run.round, wins: run.wins })
      expect(spec.city.buildings.length).toBeGreaterThan(0)
      const field = prepareBattle(player, spec.city, rules, battleSeed)
      expect(field.ok).toBe(true)
    }
  })

  it('reports matchup failure without suggesting city expansion fixes generation', () => {
    const seed = formatSeed(9999)
    const tiny = createRunWithRules(rules, { seed: deriveSeed(seed, 'tiny'), runKey: 'tiny' })
    const committed = executeCommand(tiny, { type: 'commitCity' })
    expect(committed.ok).toBe(true)
    try {
      pickOpponent(committed.run.city, rules, seed, { round: 1, wins: 0 })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      expect(message).toMatch(/provisional opponent matchup/i)
      expect(message.toLowerCase()).not.toMatch(/expand/)
    }
  })

  it('uses deterministic profile ordering from the battle seed', () => {
    const seed = formatSeed(77)
    const run = createProceduralPlayRun({ seed, runKey: 'order' })
    const player = run.city
    const a = pickOpponent(player, rules, seed, { round: 1, wins: 0 })
    const b = pickOpponent(player, rules, seed, { round: 1, wins: 0 })
    expect(a.city).toEqual(b.city)
    expect(a.origin).toEqual(b.origin)
  })
})

function findWall(run: ReturnType<typeof createProceduralPlayRun>) {
  const rng = createRng(run.seed)
  for (let attempt = 0; attempt < 80; attempt++) {
    const x = Math.floor(rng.nextFloat() * 12) - 4
    const y = Math.floor(rng.nextFloat() * 12) - 4
    const quote = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x, y, rot: 0, facing: 0 })
    if (quote.ok) return { x, y }
  }
  return { x: 2, y: 0 }
}