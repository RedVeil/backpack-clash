import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { cloneConfig, loadConfig } from '../config'
import { createMemoryDatabase, openMemoryLibrary } from '../persistence/index'
import type { PersistFault } from '../persistence/types'
import { createCommitController } from '../recording/commit'
import { BattleRecorder } from '../recording/recorder'
import { scriptedRivalForWins } from '../recording/scriptedRival'
import { APP_VERSION } from '../recording/version'
import { RULES_VERSION } from '../snapshot/version'
import {
  canAffordShopPrice,
  evaluateCommand,
  executeCommand,
  type CommandResult,
  type GameplayCommand,
  type RejectionCode,
} from './commands'
import { playHeadlessSample } from './headlessRun'
import { moveBuilding, moveFee, placeBuilding, setFacing } from './placement'
import { formatSeed } from './rng'
import { applyFightResult, beginBuildPhase, createRun, settleFight } from './run'
import type { FightResult, RunState } from './types'

function must(result: CommandResult): RunState {
  expect(result.ok, result.ok ? '' : `${result.code}: ${result.message}`).toBe(true)
  if (!result.ok) throw new Error(result.code)
  return result.run
}

function fight(outcome: FightResult['outcome'], gold: number): FightResult {
  return {
    outcome,
    endReason: outcome === 'draw' ? 'timeout' : 'keeps',
    duration: 1,
    playerKeepDestroyedAt: outcome === 'loss' ? 1 : null,
    enemyKeepDestroyedAt: outcome === 'win' ? 1 : null,
    loot: outcome === 'win' ? 5 : 0,
    playerEndGold: gold,
    playerSpawned: 0,
    enemySpawned: 0,
    playerDestroyedIds: [],
    enemyDestroyedIds: [],
    frames: [],
  }
}

function place(kind: string, x: number, y: number, rot: 0 | 1 = 0, facing: 0 | 1 | 2 | 3 = 0): GameplayCommand {
  return { type: 'placeBuilding', kind, x, y, rot, facing }
}

describe('shared gameplay commands', () => {
  it('buys, moves, turns, and upgrades with the same quotes as execution', () => {
    const run = createRun({ seed: formatSeed(4) })
    const wallQuote = evaluateCommand(run, place('wall', 0, 0))
    expect(wallQuote.legal).toBe(true)
    expect(wallQuote.goldDelta).toBe(-4)
    expect(wallQuote.buildingId).toBe('wall-2')
    expect(wallQuote.footprint).toHaveLength(4)
    expect(wallQuote.output).toBeNull()
    expect(run.city.nextId).toBe(2)
    expect(run.city.gold).toBe(80)

    const bought = must(executeCommand(run, place('wall', 0, 0)))
    const wall = bought.city.buildings.find((building) => building.kind === 'wall')
    expect(wall?.id).toBe('wall-2')
    expect(wall?.locked).toBe(false)
    expect(bought.city.gold).toBe(76)
    expect(bought.city.nextId).toBe(3)
    expect(bought.rules).toBe(run.rules)
    expect(run.city.gold).toBe(80)
    expect(run.city.buildings).toHaveLength(1)

    const direct = placeBuilding(run.city, 'wall', 0, 0, 0, 0, run.rules)
    expect(direct.ok).toBe(true)
    if (!direct.ok) return
    expect(bought.city.gold).toBe(direct.city.gold)
    expect(bought.city.buildings.at(-1)).toEqual(direct.city.buildings.at(-1))

    const moved = must(executeCommand(bought, { type: 'moveBuilding', buildingId: 'wall-2', x: 2, y: 0, rot: 0 }))
    expect(moved.city.gold).toBe(76)
    expect(moved.city.buildings.find((building) => building.id === 'wall-2')).toMatchObject({ x: 2, y: 0, locked: false })

    const barracks = must(executeCommand(moved, place('barracks', 0, 16, 1, 0)))
    const turned = barracks.city.buildings.find((building) => building.kind === 'barracks')
    expect(turned).toMatchObject({ id: 'barracks-3', rot: 1, w: 6, h: 4, facing: 0 })
    const upright = must(
      executeCommand(barracks, { type: 'moveBuilding', buildingId: 'barracks-3', x: 0, y: 16, rot: 0 }),
    )
    expect(upright.city.buildings.find((building) => building.id === 'barracks-3')).toMatchObject({
      rot: 0,
      w: 4,
      h: 6,
    })

    const faced = must(executeCommand(upright, { type: 'setOutputDirection', buildingId: 'barracks-3', facing: 1 }))
    expect(faced.city.gold).toBe(upright.city.gold)
    expect(faced.city.buildings.find((building) => building.id === 'barracks-3')?.facing).toBe(1)

    const farm = must(executeCommand(faced, place('farm', 16, 16, 1)))
    expect(farm.city.buildings.find((building) => building.kind === 'farm')).toMatchObject({ rot: 1, w: 4, h: 4 })
    const upgradeQuote = evaluateCommand(farm, { type: 'upgradeBuilding', buildingId: 'farm-4', into: 'plantation' })
    expect(upgradeQuote).toMatchObject({ legal: true, goldDelta: -22, buildingId: 'farm-4' })
    const upgraded = must(executeCommand(farm, { type: 'upgradeBuilding', buildingId: 'farm-4', into: 'plantation' }))
    const plantation = upgraded.city.buildings.find((building) => building.id === 'farm-4')
    expect(plantation?.kind).toBe('plantation')
    expect(plantation?.w).toBe(4)
    expect(upgraded.city.gold).toBe(farm.city.gold - 22)
    expect(upgraded.city.gold).toBeLessThan(farm.city.gold)
  })

  it('rejects illegal commands without spending gold or ids', () => {
    let run = must(executeCommand(createRun(), place('wall', 4, 2)))
    const before = run
    const blocked = executeCommand(run, place('barracks', 0, 0, 0, 0))
    expect(blocked.ok).toBe(false)
    if (blocked.ok) return
    expect(blocked.code).toBe('output-blocked')
    expect(blocked.preview.output).toEqual({ x: 4, y: 3 })
    expect(blocked.run).toBe(before)
    expect(before.city.gold).toBe(76)
    expect(before.city.nextId).toBe(3)
    const direct = placeBuilding(before.city, 'barracks', 0, 0, 0, 0, before.rules)
    expect(direct.ok).toBe(true)

    const keep = executeCommand(run, { type: 'moveBuilding', buildingId: 'keep-1', x: 0, y: 0, rot: 0 })
    expect(keep.ok).toBe(false)
    if (keep.ok) return
    expect(keep.code).toBe('immovable')
    expect(keep.run).toBe(before)
    const fresh = createRun()
    const freshKeep = executeCommand(fresh, { type: 'moveBuilding', buildingId: 'keep-1', x: 0, y: 0, rot: 0 })
    expect(freshKeep.preview.code).toBe('immovable')
    expect(freshKeep.run).toBe(fresh)
    expect(moveBuilding(fresh.city, 'keep-1', 0, 0, 0, fresh.rules).ok).toBe(true)

    const overlap = executeCommand(run, place('wall', 4, 2))
    expect(overlap.ok).toBe(false)
    if (overlap.ok) return
    expect(overlap.code).toBe('overlap')
    expect(overlap.run.city.buildings).toBe(before.city.buildings)

    expect(executeCommand(run, place('wall', -1, 0)).preview.code).toBe('out-of-bounds')
    expect(executeCommand(run, place('wall', 29, 0)).preview.code).toBe('out-of-bounds')
    expect(executeCommand(run, place('plantation', 0, 0)).preview.code).toBe('not-shop-kind')
    expect(executeCommand(run, place('keep', 0, 20)).preview.code).toBe('not-shop-kind')
    expect(executeCommand(run, { type: 'moveBuilding', buildingId: 'missing', x: 0, y: 0, rot: 0 }).preview.code).toBe(
      'unknown-building',
    )

    run = must(executeCommand(run, place('barracks', 0, 16)))
    const west = executeCommand(run, { type: 'setOutputDirection', buildingId: 'barracks-3', facing: 2 })
    expect(west.ok).toBe(false)
    if (west.ok) return
    expect(west.code).toBe('output-out-of-bounds')
    expect(west.run).toBe(run)
    expect(setFacing(run.city, 'barracks-3', 2)?.buildings.find((building) => building.id === 'barracks-3')?.facing).toBe(
      2,
    )
    expect(run.city.buildings.find((building) => building.id === 'barracks-3')?.facing).toBe(0)

    run = must(executeCommand(run, place('tower', 16, 16)))
    expect(executeCommand(run, { type: 'setOutputDirection', buildingId: 'tower-4', facing: 1 }).preview.code).toBe(
      'not-military',
    )
    run = must(executeCommand(run, place('farm', 16, 22)))
    expect(executeCommand(run, { type: 'upgradeBuilding', buildingId: 'farm-5', into: 'guardhouse' }).preview.code).toBe(
      'unknown-upgrade',
    )
    expect(executeCommand(run, { type: 'upgradeBuilding', buildingId: 'nope', into: 'plantation' }).preview.code).toBe(
      'unknown-building',
    )
    expect(run.city.nextId).toBe(6)
  })

  it('charges a locked move and lets a newly placed building move for free', () => {
    const poor = cloneConfig(loadConfig(balance))
    poor.startGold = 5
    let run = createRun({ config: poor, seed: formatSeed(6) })
    run = must(executeCommand(run, place('wall', 0, 0)))
    const free = must(executeCommand(run, { type: 'moveBuilding', buildingId: 'wall-2', x: 2, y: 0, rot: 0 }))
    expect(free.city.gold).toBe(1)
    run = must(executeCommand(free, { type: 'beginBuildPhase' }))
    expect(run.city.buildings.every((building) => building.locked)).toBe(true)
    const quote = evaluateCommand(run, { type: 'moveBuilding', buildingId: 'wall-2', x: 4, y: 0, rot: 0 })
    expect(quote.goldDelta).toBe(-moveFee('wall', run.rules))
    expect(quote.goldDelta).toBe(-1)
    const paid = must(executeCommand(run, { type: 'moveBuilding', buildingId: 'wall-2', x: 4, y: 0, rot: 0 }))
    expect(paid.city.gold).toBe(0)

    const broke = executeCommand(paid, { type: 'moveBuilding', buildingId: 'wall-2', x: 8, y: 0, rot: 0 })
    expect(broke.preview.code).toBe('insufficient-gold')
    expect(broke.run).toBe(paid)
    expect(paid.city.gold).toBe(0)
    expect(paid.city.nextId).toBe(3)

    const short = cloneConfig(loadConfig(balance))
    short.startGold = 3
    const cannot = executeCommand(createRun({ config: short }), place('wall', 0, 0))
    expect(cannot.preview.code).toBe('insufficient-gold')
    expect(cannot.preview.goldDelta).toBe(-4)
    expect(canAffordShopPrice(createRun({ config: short }), 'wall')).toBe(false)
    expect(canAffordShopPrice(createRun(), 'wall')).toBe(true)
  })

  it('uses the same code for a preview and a later execution, which rechecks gold', () => {
    const run = createRun()
    const command = place('barracks', 0, 16)
    const preview = evaluateCommand(run, command)
    expect(preview.legal).toBe(true)
    run.city.gold = 0
    const executed = executeCommand(run, command)
    expect(executed.ok).toBe(false)
    if (executed.ok) return
    expect(executed.code).toBe('insufficient-gold')
    expect(executed.preview.code).toBe(evaluateCommand(run, command).code)
    expect(executed.run).toBe(run)
    expect(run.city.nextId).toBe(2)
  })

  it('rejects build actions outside the build phase and a second settlement', () => {
    let run = must(executeCommand(createRun({ seed: formatSeed(8) }), { type: 'commitCity' }))
    expect(run.phase).toBe('committed')
    expect(run.city.buildings.every((building) => building.locked)).toBe(true)
    const duringSave = executeCommand(run, place('wall', 0, 0))
    expect(duringSave.preview.code).toBe('wrong-phase')
    expect(duringSave.run).toBe(run)
    expect(executeCommand(run, { type: 'commitCity' }).run).toBe(run)
    expect(executeCommand(run, { type: 'moveBuilding', buildingId: 'keep-1', x: 0, y: 0, rot: 0 }).preview.code).toBe(
      'wrong-phase',
    )

    const battleId = run.commitment?.id ?? ''
    run = must(executeCommand(run, { type: 'beginBattle' }))
    expect(executeCommand(run, { type: 'beginBattle' }).run).toBe(run)
    expect(executeCommand(run, { type: 'beginBuildPhase' }).preview.code).toBe('wrong-phase')
    const result = fight('win', 20)
    const settled = must(executeCommand(run, { type: 'applyBattleResult', fight: result, battleId }))
    expect(settled.phase).toBe('settled')
    expect(settled.round).toBe(2)
    expect(settled.wins).toBe(1)
    expect(settled.city.gold).toBe(20 + run.rules.stipend + 5)
    const again = executeCommand(settled, { type: 'applyBattleResult', fight: result, battleId })
    expect(again.preview.code).toBe('already-settled')
    expect(again.run).toBe(settled)
    expect(settled.wins).toBe(1)
    expect(settled.city.gold).toBe(20 + run.rules.stipend + 5)

    const opened = must(executeCommand(settled, { type: 'beginBuildPhase' }))
    expect(opened.phase).toBe('build')
    expect(opened.city.buildings.every((building) => building.locked)).toBe(true)
    expect(settleFight(createRun(), result)).toEqual(beginBuildPhase(applyFightResult(createRun(), result)))
  })

  it('ends the run after the loss cap and refuses further building', () => {
    let run = createRun({ seed: formatSeed(9) })
    for (let loss = 0; loss < 3; loss += 1) {
      run = must(executeCommand(run, { type: 'commitCity' }))
      const battleId = run.commitment?.id ?? ''
      run = must(executeCommand(run, { type: 'beginBattle' }))
      run = must(executeCommand(run, { type: 'applyBattleResult', fight: fight('loss', 0), battleId }))
      run = must(executeCommand(run, { type: 'beginBuildPhase' }))
    }
    expect(run.over).toBe(true)
    expect(run.endReason).toBe('loss-cap')
    expect(run.phase).toBe('build')
    const denied = executeCommand(run, place('wall', 0, 0))
    expect(denied.preview.code).toBe('run-complete')
    expect(denied.run).toBe(run)
    expect(executeCommand(run, { type: 'commitCity' }).preview.code).toBe('run-complete')
    const restarted = must(executeCommand(run, { type: 'startRun', seed: formatSeed(10) }))
    expect(restarted.over).toBe(false)
    expect(restarted.phase).toBe('build')
    expect(restarted.round).toBe(1)
    expect(restarted.seed).toBe(formatSeed(10))
    expect(run.over).toBe(true)
  })

  it('keeps two runs on their own sealed rules', () => {
    const cheap = cloneConfig(loadConfig(balance))
    cheap.startGold = 10
    cheap.buildings.wall.cost = 3
    const costly = cloneConfig(loadConfig(balance))
    costly.startGold = 10
    costly.buildings.wall.cost = 9
    const left = must(executeCommand(createRun(), { type: 'startRun', config: cheap, seed: formatSeed(12) }))
    const right = must(executeCommand(createRun(), { type: 'startRun', config: costly, seed: formatSeed(12) }))
    expect(left.rules).not.toBe(right.rules)
    const placedLeft = must(executeCommand(left, place('wall', 0, 0)))
    expect(placedLeft.city.gold).toBe(7)
    expect(right.city.gold).toBe(10)
    cheap.buildings.wall.cost = 100
    const again = must(executeCommand(left, place('wall', 4, 0)))
    expect(again.city.gold).toBe(7)
    expect(again.rules.config.buildings.wall?.cost).toBe(3)
  })

  it('plays the same headless sequence twice and records a failed snapshot once', async () => {
    const source = readFileSync(new URL('./headlessRun.ts', import.meta.url).pathname, 'utf8')
    expect(source.includes('phaser')).toBe(false)
    expect(source.includes('document')).toBe(false)
    const config = cloneConfig(loadConfig(balance))
    const first = playHeadlessSample({ config, seed: formatSeed(11) })
    const second = playHeadlessSample({ config, seed: formatSeed(11) })
    expect(first.rejected).toEqual(['overlap', 'immovable', 'output-out-of-bounds'] satisfies RejectionCode[])
    expect(second.run.city).toEqual(first.run.city)
    expect(second.fight).toEqual(first.fight)
    expect(second.run.seed).toBe(first.run.seed)
    expect(first.run.phase).toBe('build')
    expect(first.run.round).toBe(2)
    expect(first.run.city.buildings.find((building) => building.id === first.farmId)?.kind).toBe('plantation')
    expect(first.run.city.buildings.find((building) => building.id === first.wallId)).toMatchObject({ x: 2, locked: true })
    expect(first.run.city.buildings.find((building) => building.id === first.barracksId)?.facing).toBe(1)
    expect(first.fight.duration).toBeLessThanOrEqual(1)

    const database = createMemoryDatabase()
    const fault: PersistFault = { failNext: true }
    const library = openMemoryLibrary(database, { persistFault: fault })
    const recorder = new BattleRecorder(library, clock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: balance,
    })
    const controller = createCommitController()
    let sawPlayerBeforeOpponent = false
    const committed = must(executeCommand(createRun({ seed: formatSeed(13) }), { type: 'commitCity' }))
    const failed = await controller.commit(async () => recorder, {
      run: committed,
      runId: 'headless-run',
      origin: { type: 'human' },
      selectOpponent: (encounter) => {
        sawPlayerBeforeOpponent = database.occurrences.size === 1 && database.battles.size === 0
        return scriptedRivalForWins(encounter, committed.rules)
      },
      resolve: () => fight('draw', 4),
    })
    expect(failed.status).toBe('failed')
    expect(sawPlayerBeforeOpponent).toBe(false)
    const repeated = executeCommand(committed, { type: 'commitCity' })
    expect(repeated.preview.code).toBe('wrong-phase')
    expect(repeated.run).toBe(committed)
    const swapped = { ...committed, round: committed.round + 9 }
    const offRound = await controller.commit(async () => recorder, {
      run: swapped,
      runId: 'headless-run',
      origin: { type: 'human' },
      selectOpponent: (encounter) => scriptedRivalForWins(encounter, committed.rules),
      resolve: () => fight('draw', 4),
    })
    expect(offRound.status).toBe('refused')
    const retry = await controller.commit(async () => recorder, {
      run: committed,
      runId: 'headless-run',
      origin: { type: 'human' },
      selectOpponent: (encounter) => {
        sawPlayerBeforeOpponent = database.occurrences.size === 1 && database.battles.size === 0
        return scriptedRivalForWins(encounter, committed.rules)
      },
      resolve: () => fight('draw', 4),
    })
    expect(retry.status).toBe('recorded')
    expect(sawPlayerBeforeOpponent).toBe(true)
    expect(database.battles.size).toBe(1)
    expect(database.occurrences.size).toBe(2)
    if (retry.status !== 'recorded') return
    expect(retry.attempt.playerCity.buildings.every((building) => building.locked)).toBe(true)
    expect(retry.fight.outcome).toBe('draw')
    expect(failed.status === 'failed' && failed.run).toBe(committed)
    if (failed.status !== 'failed' || !failed.attempt || retry.status !== 'recorded') return
    expect(failed.run.seed).toBe(committed.seed)
    expect(failed.run.round).toBe(committed.round)
    expect(failed.run.rules).toBe(committed.rules)
    expect(failed.run.city).toBe(committed.city)
    expect(retry.attempt.battleId).toBe(failed.attempt.battleId)
    expect(retry.attempt.seed).toBe(failed.attempt.seed)
    const duplicate = await controller.commit(async () => recorder, {
      run: retry.run,
      runId: 'headless-run',
      origin: { type: 'human' },
      selectOpponent: (encounter) => scriptedRivalForWins(encounter, committed.rules),
      resolve: () => fight('draw', 4),
    })
    expect(duplicate.status).toBe('duplicate')
    expect(database.battles.size).toBe(1)
  })

  it('rejects malformed parameters from untyped callers and keeps the run', () => {
    const run = createRun({ seed: formatSeed(14) })
    const gold = run.city.gold
    const nextId = run.city.nextId
    const cases: Array<{ command: GameplayCommand; code: RejectionCode }> = [
      { command: { type: 'placeBuilding', kind: 'wall', x: 1.5, y: 0, rot: 0, facing: 0 }, code: 'invalid-coordinate' },
      { command: { type: 'placeBuilding', kind: 'wall', x: Number.NaN, y: 0 }, code: 'invalid-coordinate' },
      { command: { type: 'moveBuilding', buildingId: 'keep-1', x: 0, y: Number.POSITIVE_INFINITY, rot: 0 }, code: 'invalid-coordinate' },
      { command: { type: 'placeBuilding', kind: 'wall', x: 0, y: 0, rot: 4 as 0 }, code: 'invalid-rotation' },
      { command: { type: 'moveBuilding', buildingId: 'keep-1', x: 0, y: 0, rot: 1.5 as 0 }, code: 'invalid-rotation' },
      { command: { type: 'placeBuilding', kind: 'barracks', x: 0, y: 0, facing: 9 as 0 }, code: 'invalid-facing' },
      { command: { type: 'setOutputDirection', buildingId: 'keep-1', facing: -1 as 0 }, code: 'invalid-facing' },
      { command: { type: 'startRun', config: { grid: 'wide' } as never, seed: formatSeed(1) }, code: 'invalid-config' },
      { command: { type: 'startRun', seed: 'not-a-seed' }, code: 'invalid-seed' },
      { command: { type: 'startRun', seed: formatSeed(1), runKey: '' }, code: 'invalid-run-key' },
    ]
    for (const entry of cases) {
      const untyped = entry.command as GameplayCommand
      const preview = evaluateCommand(run, untyped)
      const executed = executeCommand(run, untyped)
      expect(preview.code).toBe(entry.code)
      expect(preview.legal).toBe(false)
      expect(executed.ok).toBe(false)
      if (executed.ok) continue
      expect(executed.code).toBe(preview.code)
      expect(executed.preview).toEqual(preview)
      expect(executed.run).toBe(run)
    }
    expect(run.city.gold).toBe(gold)
    expect(run.city.nextId).toBe(nextId)
    const numeric = { type: 'placeBuilding', kind: 'wall', x: '0', y: 0, rot: 0, facing: 0 } as unknown as GameplayCommand
    expect(executeCommand(run, numeric).ok).toBe(false)
    expect(evaluateCommand(run, numeric).code).toBe('invalid-coordinate')
    expect(run.city.nextId).toBe(nextId)
  })

  it('rejects an invalid start document in the preview and does not throw', () => {
    const run = createRun()
    const command: GameplayCommand = { type: 'startRun', config: { buildings: {} } as never, seed: 'mulberry32-1:3' }
    const preview = evaluateCommand(run, command)
    expect(preview.legal).toBe(false)
    expect(preview.code).toBe('invalid-config')
    expect(() => executeCommand(run, command)).not.toThrow()
    const executed = executeCommand(run, command)
    expect(executed.ok).toBe(false)
    if (executed.ok) return
    expect(executed.code).toBe(preview.code)
    expect(executed.run).toBe(run)
    const accepted = evaluateCommand(run, { type: 'startRun', seed: 'mulberry32-1:01' })
    expect(accepted.legal).toBe(true)
    const started = must(executeCommand(run, { type: 'startRun', seed: 'mulberry32-1:01', runKey: 'alpha' }))
    expect(started.seed).toBe('mulberry32-1:1')
    expect(started.runKey).toBe('alpha')
  })

  it('refuses recording outside a committed battle and ignores a second success', async () => {
    const database = createMemoryDatabase()
    const library = openMemoryLibrary(database)
    const recorder = new BattleRecorder(library, clock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: balance,
    })
    const controller = createCommitController()
    const open = async () => recorder
    const input = {
      runId: 'phase-run',
      origin: { type: 'human' as const },
      selectOpponent: (encounter: { round: number; wins: number }) => scriptedRivalForWins(encounter, createRun().rules),
      resolve: () => fight('draw', 1),
    }
    const building = createRun({ seed: formatSeed(15) })
    expect((await controller.commit(open, { ...input, run: building })).status).toBe('refused')
    const committed = must(executeCommand(building, { type: 'commitCity' }))
    const firstId = committed.commitment?.id ?? ''
    const recorded = await controller.commit(open, { ...input, run: committed })
    expect(recorded.status).toBe('recorded')
    if (recorded.status !== 'recorded') return
    expect(recorded.run.commitment?.recordId).toBe(recorded.attempt.battleId)
    expect(recorded.run.phase).toBe('committed')
    const again = await controller.commit(open, { ...input, run: recorded.run })
    expect(again.status).toBe('duplicate')
    expect(database.battles.size).toBe(1)
    const fighting = must(executeCommand(recorded.run, { type: 'beginBattle', recordId: recorded.attempt.battleId }))
    expect((await controller.commit(open, { ...input, run: fighting })).status).toBe('refused')
    const settled = must(executeCommand(fighting, { type: 'applyBattleResult', fight: fight('loss', 0), battleId: firstId }))
    expect((await controller.commit(open, { ...input, run: settled })).status).toBe('refused')
    const finished = { ...building, over: true }
    expect((await controller.commit(open, { ...input, run: finished })).status).toBe('refused')
    const bare = executeCommand(recorded.run, { type: 'beginBattle' })
    expect(bare.ok).toBe(false)
    if (bare.ok) return
    expect(bare.code).toBe('stale-battle')
    expect(bare.run).toBe(recorded.run)
  })

  it('rejects a stale battle result and a second continue', async () => {
    let run = createRun({ seed: formatSeed(16), runKey: 'left' })
    run = must(executeCommand(run, { type: 'commitCity' }))
    const firstId = run.commitment?.id ?? ''
    run = must(executeCommand(run, { type: 'beginBattle' }))
    const firstFight = fight('win', 10)
    run = must(executeCommand(run, { type: 'applyBattleResult', fight: firstFight, battleId: firstId }))
    run = must(executeCommand(run, { type: 'beginBuildPhase' }))
    run = must(executeCommand(run, { type: 'commitCity' }))
    const secondId = run.commitment?.id ?? ''
    expect(secondId).not.toBe(firstId)
    run = must(executeCommand(run, { type: 'beginBattle' }))
    const stale = executeCommand(run, { type: 'applyBattleResult', fight: firstFight, battleId: firstId })
    expect(stale.ok).toBe(false)
    if (stale.ok) return
    expect(stale.code).toBe('stale-battle')
    expect(stale.run).toBe(run)
    expect(run.wins).toBe(1)
    expect(run.round).toBe(2)
    const other = must(executeCommand(createRun({ seed: formatSeed(16), runKey: 'right' }), { type: 'commitCity' }))
    const foreign = executeCommand(run, { type: 'applyBattleResult', fight: fight('win', 99), battleId: other.commitment?.id ?? '' })
    expect(foreign.ok).toBe(false)
    if (!foreign.ok) expect(foreign.run).toBe(run)
    expect(run.city.gold).toBe(stale.run.city.gold)
    const settled = must(executeCommand(run, { type: 'applyBattleResult', fight: fight('loss', 3), battleId: secondId }))
    const repeated = executeCommand(settled, { type: 'applyBattleResult', fight: fight('loss', 3), battleId: secondId })
    expect(repeated.ok).toBe(false)
    if (repeated.ok) return
    expect(repeated.code).toBe('already-settled')
    expect(repeated.run).toBe(settled)
    expect(settled.losses).toBe(1)
    expect(settled.wins).toBe(1)
  })
})

function clock() {
  let next = 0
  let time = Date.parse('2026-12-08T04:00:00.000Z')
  return {
    newId: () => {
      next += 1
      return `id-${next}`
    },
    now: () => {
      const stamp = new Date(time).toISOString()
      time += 1000
      return stamp
    },
  }
}
