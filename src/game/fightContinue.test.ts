import { describe, expect, it } from 'vitest'
import { executeCommand } from '../sim/commands'
import { formatSeed } from '../sim/rng'
import { createRun } from '../sim/run'
import type { FightResult } from '../sim/types'
import { pressContinue } from './fightContinue'

function fight(outcome: FightResult['outcome'], gold: number): FightResult {
  return {
    outcome,
    endReason: outcome === 'draw' ? 'timeout' : 'keeps',
    duration: 1,
    playerKeepDestroyedAt: outcome === 'loss' ? 1 : null,
    enemyKeepDestroyedAt: outcome === 'win' ? 1 : null,
    loot: 0,
    playerEndGold: gold,
    playerSpawned: 0,
    enemySpawned: 0,
    playerDestroyedIds: [],
    enemyDestroyedIds: [],
    frames: [],
  }
}

describe('fight continue', () => {
  it('applies one battle when Continue is pressed twice', () => {
    let run = createRun({ seed: formatSeed(21), runKey: 'continue' })
    const committed = executeCommand(run, { type: 'commitCity' })
    expect(committed.ok).toBe(true)
    if (!committed.ok || !committed.run.commitment) return
    const battleId = committed.run.commitment.id
    const fighting = executeCommand(committed.run, { type: 'beginBattle' })
    expect(fighting.ok).toBe(true)
    if (!fighting.ok) return
    const session = { run: fighting.run, settling: false }
    const current = fight('loss', 4)
    const first = pressContinue(session, current)
    const second = pressContinue(session, current)
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(false)
    if (!first.ok || second.ok) return
    expect(second.run).toBe(session.run)
    expect(session.run.losses).toBe(1)
    expect(session.run.city.gold).toBe(first.run.city.gold)
    expect(session.run.phase).toBe('build')
    expect(session.run.commitment).toBeNull()
    expect(fighting.run.commitment?.id).toBe(battleId)
  })
})
