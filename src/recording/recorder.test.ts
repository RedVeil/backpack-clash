import { describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { balance } from '../balance'
import { rivalForWins } from '../content/rivals'
import { createMemoryDatabase, openIndexedDbLibrary, openMemoryLibrary, serializeLibraryFile } from '../persistence/index'
import type { PersistFault, SnapshotLibrary } from '../persistence/types'
import { resolveSiege } from '../sim/fight'
import { lockAllBuildings, makeBuilding } from '../sim/placement'
import { executeCommand } from '../sim/commands'
import { battleCommitmentId } from '../sim/commands'
import { createRun } from '../sim/run'
import type { City, FightOutcome, FightResult, RunState } from '../sim/types'
import { SnapshotStorageError } from '../snapshot/errors'
import { fingerprintBalance, RULES_VERSION } from '../snapshot/index'
import type { Clock } from './clock'
import { createCommitController, type CommitController, type CommitResult } from './commit'
import { recordingFailureMessage } from './messages'
import { DEFAULT_RUN_SEED, battleSeed } from '../sim/rng'
import { BattleRecorder, type BattleAttempt } from './recorder'
import { scriptedRivalForWins } from './scriptedRival'
import { APP_VERSION } from './version'
import { legacySquareTerritory } from '../territory/legacy'

function testClock(): Clock {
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

function fight(outcome: FightOutcome): FightResult {
  return {
    outcome,
    endReason: outcome === 'draw' ? 'timeout' : 'keeps',
    duration: outcome === 'draw' ? 10 : 4,
    playerKeepDestroyedAt: outcome === 'loss' ? 4 : null,
    enemyKeepDestroyedAt: outcome === 'win' ? 4 : null,
    loot: outcome === 'win' ? 5 : 0,
    playerEndGold: 11,
    playerSpawned: 3,
    enemySpawned: 2,
    playerDestroyedIds: outcome === 'loss' ? ['keep-1'] : [],
    enemyDestroyedIds: outcome === 'win' ? ['rival-keep-1'] : [],
    frames: [],
  }
}

function orderedCity(): City {
  const base = createRun().city
  const keep = base.buildings[0]!
  return {
    territory: legacySquareTerritory(30),
    gold: base.gold,
    nextId: 6,
    buildings: [
      keep,
      makeBuilding('farm', 'z-farm', 1, 22),
      makeBuilding('wall', 'a-wall', 16, 22),
      makeBuilding('farm', 'm-farm', 20, 22),
    ],
  }
}

function blockedRun(): RunState {
  const run = createRun()
  const barracks = makeBuilding('barracks', 'barracks-1', 0, 0, 0, { facing: 2 })
  return {
    ...run,
    phase: 'committed',
    commitment: {
      id: battleCommitmentId(run.runKey, run.seed, run.round),
      round: run.round,
      seed: run.seed,
      recordId: null,
    },
    city: {
      ...run.city,
      nextId: 3,
      buildings: [...run.city.buildings, barracks],
    },
  }
}

let recordingTicket = 0

function ensureCommitted(run: RunState): RunState {
  if (run.phase === 'committed' && run.commitment) return run
  recordingTicket += 1
  const keyed = { ...run, runKey: `${run.runKey}#${recordingTicket}` }
  const result = executeCommand(keyed, { type: 'commitCity' })
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`)
  return result.run
}

function harness(library: SnapshotLibrary, fault?: PersistFault) {
  const recorder = new BattleRecorder(library, testClock(), {
    appVersion: APP_VERSION,
    rulesVersion: RULES_VERSION,
    balanceConfig: balance,
  })
  const controller = createCommitController()
  return { library, fault, recorder, controller }
}

function memoryHarness() {
  const database = createMemoryDatabase()
  const fault: PersistFault = { failNext: false }
  const library = openMemoryLibrary(database, { persistFault: fault })
  return { database, ...harness(library, fault) }
}

async function commit(
  controller: CommitController,
  recorder: BattleRecorder,
  run: RunState,
  input: {
    runId?: string
    resolve?: (player: City, enemy: City) => FightResult
    selectOpponent?: (encounter: { round: number; wins: number }) => ReturnType<typeof scriptedRivalForWins>
    origin?: { type: 'human' } | { type: 'ai'; agent?: string; profile?: string }
  } = {},
): Promise<CommitResult> {
  return controller.commit(async () => recorder, {
    run: ensureCommitted(run),
    runId: input.runId ?? 'run-1',
    origin: input.origin ?? { type: 'human' },
    selectOpponent: input.selectOpponent ?? ((encounter) => scriptedRivalForWins(encounter)),
    resolve: input.resolve ?? (() => fight('win')),
  })
}

describe('battle recording', () => {
  it('writes the player city before the opponent is selected', async () => {
    const { database, controller, recorder } = memoryHarness()
    const run = { ...createRun(), city: orderedCity() }
    let playerWasStored = false
    const result = await commit(controller, recorder, run, {
      selectOpponent: (encounter) => {
        const stored = [...database.occurrences.values()]
        playerWasStored = stored.length === 1 && stored[0]?.origin.type === 'human'
        expect(database.battles.size).toBe(0)
        return scriptedRivalForWins(encounter)
      },
    })
    expect(playerWasStored).toBe(true)
    expect(result.status).toBe('recorded')
    if (result.status !== 'recorded') return
    expect(result.attempt.playerContent.buildings.map((building) => building.id)).toEqual([
      'keep-1',
      'z-farm',
      'a-wall',
      'm-farm',
    ])
    expect(result.attempt.playerContent.buildings.every((building) => building.locked)).toBe(true)
    expect(result.attempt.phase).toBe('done')
  })

  it('records both participants, the balance document, and the building order', async () => {
    const { database, library, controller, recorder } = memoryHarness()
    const run = { ...createRun(), city: orderedCity() }
    const result = await commit(controller, recorder, run)
    expect(result.status).toBe('recorded')
    if (result.status !== 'recorded') return
    const entries = await library.query({ runId: 'run-1' })
    const human = entries.find((entry) => entry.occurrence.origin.type === 'human')
    const scripted = entries.find((entry) => entry.occurrence.origin.type === 'scripted')
    expect(human?.content.buildings.map((building) => building.id)).toEqual(['keep-1', 'z-farm', 'a-wall', 'm-farm'])
    expect(human?.content.buildings.map((building) => building.cells.map((cell) => `${cell.x},${cell.y}`))).toEqual(
      run.city.buildings.map((building) => building.cells.map((cell) => `${cell.x},${cell.y}`)),
    )
    expect(scripted?.occurrence.origin).toEqual({ type: 'scripted', agent: 'rivalForWins', profile: '0' })
    expect(scripted?.content.round).toBe(1)
    expect(scripted?.content.wins).toBe(0)
    expect(scripted?.content.losses).toBe(0)
    const battle = await library.getBattle(result.attempt.battleId)
    expect(battle?.playerOccurrenceId).toBe(human?.occurrence.occurrenceId)
    expect(battle?.enemyOccurrenceId).toBe(scripted?.occurrence.occurrenceId)
    expect(battle?.seed).toBe(battleSeed(run.seed, run.round))
    expect(battle?.seed).toBe(battleSeed(DEFAULT_RUN_SEED, 1))
    expect(battle?.rulesVersion).toBe(RULES_VERSION)
    const fingerprint = fingerprintBalance(balance)
    expect(human?.content.balanceFingerprint).toBe(fingerprint)
    const document = await library.getBalance(fingerprint)
    expect(document?.fingerprint).toBe(fingerprint)
    expect(fingerprintBalance(document?.config)).toBe(fingerprint)
    expect(database.balances.size).toBe(1)
  })

  it('stores wins, losses, and draws', async () => {
    const { library, recorder } = memoryHarness()
    const outcomes: FightOutcome[] = ['win', 'loss', 'draw']
    for (const outcome of outcomes) {
      const controller = createCommitController()
      const result = await commit(controller, recorder, createRun(), {
        runId: `run-${outcome}`,
        resolve: () => fight(outcome),
      })
      expect(result.status).toBe('recorded')
      if (result.status !== 'recorded') return
      const battle = await library.getBattle(result.attempt.battleId)
      expect(battle?.outcome).toBe(outcome)
      expect(battle?.endReason).toBe(fight(outcome).endReason)
      expect(battle?.loot).toBe(fight(outcome).loot)
      expect(battle?.playerDestroyedIds).toEqual(fight(outcome).playerDestroyedIds)
      expect(battle?.enemyDestroyedIds).toEqual(fight(outcome).enemyDestroyedIds)
      expect(battle?.playerEndGold).toBe(11)
    }
    const battles = await library.queryBattles()
    expect(battles.map((battle) => battle.outcome).sort()).toEqual(['draw', 'loss', 'win'])
  })

  it('keeps one run id across rounds and separates two runs', async () => {
    const { library, controller, recorder } = memoryHarness()
    const first = await commit(controller, recorder, createRun(), { runId: 'run-a' })
    expect(first.status).toBe('recorded')
    const secondRun = { ...createRun(), round: 2, wins: 1 }
    const second = await commit(controller, recorder, secondRun, { runId: 'run-a' })
    expect(second.status).toBe('recorded')
    const other = createCommitController()
    const third = await commit(other, recorder, createRun(), { runId: 'run-b' })
    expect(third.status).toBe('recorded')
    const runA = await library.query({ runId: 'run-a' })
    const runB = await library.query({ runId: 'run-b' })
    expect(new Set(runA.map((entry) => entry.occurrence.runId))).toEqual(new Set(['run-a']))
    expect(runA.filter((entry) => entry.occurrence.origin.type === 'human').map((entry) => entry.content.round).sort()).toEqual([
      1, 2,
    ])
    expect(runB).toHaveLength(2)
    expect(await library.queryBattles()).toHaveLength(3)
  })

  it('ignores a second ready while the first save is in flight', async () => {
    const real = memoryHarness()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let held = false
    const library: SnapshotLibrary = {
      ...real.library,
      commitSnapshot: async (content, occurrence, config) => {
        if (!held) {
          held = true
          await gate
        }
        return real.library.commitSnapshot(content, occurrence, config)
      },
    }
    const recorder = new BattleRecorder(library, testClock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: balance,
    })
    const controller = createCommitController()
    let selections = 0
    const run = createRun()
    const first = commit(controller, recorder, run, {
      selectOpponent: (encounter) => {
        selections += 1
        return scriptedRivalForWins(encounter)
      },
    })
    const second = await commit(controller, recorder, run)
    expect(second.status).toBe('ignored')
    release()
    const recorded = await first
    expect(recorded.status).toBe('recorded')
    expect(selections).toBe(1)
    expect(real.database.occurrences.size).toBe(2)
    expect(real.database.battles.size).toBe(1)
  })

  it('retries a failed player write with the same ids and keeps earlier cities', async () => {
    const { database, fault, library, controller, recorder } = memoryHarness()
    const earlier = await commit(controller, recorder, createRun(), { runId: 'run-1' })
    expect(earlier.status).toBe('recorded')
    if (earlier.status !== 'recorded') return
    const earlierId = earlier.attempt.playerOccurrence.occurrenceId
    fault!.failNext = true
    const failed = await commit(controller, recorder, { ...createRun(), round: 2 }, { runId: 'run-1' })
    expect(failed.status).toBe('failed')
    if (failed.status !== 'failed') return
    expect(failed.attempt?.phase).toBe('player')
    expect(database.occurrences.has(earlierId)).toBe(true)
    expect(database.occurrences.size).toBe(2)
    const retryId = failed.attempt?.playerOccurrence.occurrenceId
    const retry = await commit(controller, recorder, failed.run, { runId: 'run-1' })
    expect(retry.status).toBe('recorded')
    if (retry.status !== 'recorded') return
    expect(retry.attempt.playerOccurrence.occurrenceId).toBe(retryId)
    expect(database.occurrences.size).toBe(4)
    expect(await library.getOccurrence(earlierId)).not.toBeNull()
    expect(recordingFailureMessage(failed.error)).toContain('Cities already in the library were kept')
  })

  it('finishes a battle write without duplicating cities that were already saved', async () => {
    const { database, fault, library, controller, recorder } = memoryHarness()
    const failed = await commit(controller, recorder, createRun(), {
      resolve: () => {
        fault!.failNext = true
        return fight('draw')
      },
    })
    expect(failed.status).toBe('failed')
    if (failed.status !== 'failed' || !failed.attempt) return
    expect(failed.attempt.phase).toBe('battle')
    expect(database.occurrences.size).toBe(2)
    expect(database.battles.size).toBe(0)
    const playerId = failed.attempt.playerOccurrence.occurrenceId
    const enemyId = failed.attempt.enemyOccurrenceId
    let resolvedAgain = false
    const retry = await commit(controller, recorder, failed.run, {
      resolve: () => {
        resolvedAgain = true
        return fight('win')
      },
    })
    expect(resolvedAgain).toBe(false)
    expect(retry.status).toBe('recorded')
    expect(database.occurrences.size).toBe(2)
    expect(database.battles.size).toBe(1)
    const battle = await library.getBattle(failed.attempt.battleId)
    expect(battle?.outcome).toBe('draw')
    expect(battle?.playerOccurrenceId).toBe(playerId)
    expect(battle?.enemyOccurrenceId).toBe(enemyId)
  })

  it('keeps saved cities when the battle write is interrupted and the library is reopened', async () => {
    const factory = new IDBFactory()
    const name = 'backpack-clash.snapshots.reload'
    const fault: PersistFault = { failNext: false }
    const library = await openIndexedDbLibrary({ factory, name, persistFault: fault })
    const { recorder, controller } = harness(library, fault)
    const failed = await commit(controller, recorder, { ...createRun(), city: orderedCity() }, {
      resolve: () => {
        fault.failNext = true
        return fight('loss')
      },
    })
    expect(failed.status).toBe('failed')
    if (failed.status !== 'failed' || !failed.attempt) return
    const attempt: BattleAttempt = failed.attempt
    await library.close()

    const reopened = await openIndexedDbLibrary({ factory, name })
    const before = await reopened.exportLibrary({ appVersion: APP_VERSION, exportedAt: '2026-12-08T05:00:00.000Z' })
    expect(before.battles).toHaveLength(0)
    expect(before.occurrences).toHaveLength(2)
    expect(before.contents.find((entry) => entry.contentId === attempt.playerOccurrence.contentId)?.content.buildings.map((building) => building.id)).toEqual([
      'keep-1',
      'z-farm',
      'a-wall',
      'm-farm',
    ])

    const resumed = new BattleRecorder(reopened, testClock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: balance,
    })
    const done = await resumed.record({
      attempt,
      player: {
        city: attempt.playerCity,
        round: 1,
        wins: 0,
        losses: 0,
        origin: { type: 'human' },
        runId: attempt.runId,
      },
      seed: attempt.seed,
      selectOpponent: () => {
        throw new Error('The opponent was already selected.')
      },
      resolve: () => {
        throw new Error('The fight was already resolved.')
      },
    })
    expect(done.ok).toBe(true)
    const file = await reopened.exportLibrary({ appVersion: APP_VERSION, exportedAt: '2026-12-08T05:01:00.000Z' })
    const text = serializeLibraryFile(file)
    const parsed = JSON.parse(text) as {
      contents: { content: { buildings: { id: string }[] } }[]
      battles: { outcome: string; battleId: string }[]
      occurrences: { origin: { type: string } }[]
    }
    expect(parsed.occurrences.map((occurrence) => occurrence.origin.type).sort()).toEqual(['human', 'scripted'])
    expect(parsed.battles).toHaveLength(1)
    expect(parsed.battles[0]).toMatchObject({ outcome: 'loss', battleId: attempt.battleId })
    expect(
      parsed.contents.some((entry) => entry.content.buildings.map((building) => building.id).join() === 'keep-1,z-farm,a-wall,m-farm'),
    ).toBe(true)
    await reopened.close()
  })

  it('exports the recorded cities and the battle summary', async () => {
    const { library, controller, recorder } = memoryHarness()
    const result = await commit(controller, recorder, { ...createRun(), city: orderedCity() }, {
      resolve: () => fight('win'),
    })
    expect(result.status).toBe('recorded')
    if (result.status !== 'recorded') return
    const file = await library.exportLibrary({ appVersion: APP_VERSION, exportedAt: '2026-12-08T05:02:00.000Z' })
    const parsed = JSON.parse(serializeLibraryFile(file)) as {
      contents: { content: { buildings: { id: string; locked: boolean }[]; gold: number } }[]
      battles: { outcome: FightOutcome; playerEndGold: number; seed: string }[]
      balances: { fingerprint: string }[]
    }
    const player = parsed.contents.find((entry) => entry.content.buildings[0]?.id === 'keep-1')
    expect(player?.content.buildings.map((building) => building.id)).toEqual(['keep-1', 'z-farm', 'a-wall', 'm-farm'])
    expect(player?.content.gold).toBe(orderedCity().gold)
    expect(parsed.battles[0]).toMatchObject({
      outcome: 'win',
      playerEndGold: 11,
      seed: battleSeed(DEFAULT_RUN_SEED, 1),
    })
    expect(parsed.balances[0]?.fingerprint).toBe(fingerprintBalance(balance))
  })

  it('does not select an opponent when the city output is invalid', async () => {
    const { database, controller, recorder } = memoryHarness()
    let selected = false
    const result = await commit(controller, recorder, blockedRun(), {
      selectOpponent: (encounter) => {
        selected = true
        return scriptedRivalForWins(encounter)
      },
    })
    expect(result.status).toBe('invalid')
    if (result.status === 'invalid') expect(result.issue.issue).toBe('bounds')
    expect(selected).toBe(false)
    expect(database.occurrences.size).toBe(0)
    expect(database.battles.size).toBe(0)
  })

  it('stores an ai origin with the same recorder', async () => {
    const { library, controller, recorder } = memoryHarness()
    const result = await commit(controller, recorder, createRun(), {
      runId: 'ai-run',
      origin: { type: 'ai', agent: 'heuristic', profile: 'generalist' },
    })
    expect(result.status).toBe('recorded')
    const entries = await library.query({ runId: 'ai-run', origin: 'ai' })
    expect(entries).toHaveLength(1)
    expect(entries[0]?.occurrence.origin).toEqual({ type: 'ai', agent: 'heuristic', profile: 'generalist' })
  })

  it('leaves resolveSiege results unchanged', async () => {
    const { library, controller, recorder } = memoryHarness()
    const run = createRun()
    const direct = resolveSiege(lockAllBuildings(run.city), rivalForWins(run.wins), { duration: 3, replay: false })
    const result = await commit(controller, recorder, run, {
      resolve: (player, enemy) => resolveSiege(player, enemy, { duration: 3, replay: false }),
    })
    expect(result.status).toBe('recorded')
    if (result.status !== 'recorded') return
    expect(result.fight.outcome).toBe(direct.outcome)
    expect(result.fight.endReason).toBe(direct.endReason)
    expect(result.fight.duration).toBe(direct.duration)
    expect(result.fight.playerSpawned).toBe(direct.playerSpawned)
    expect(result.fight.enemySpawned).toBe(direct.enemySpawned)
    expect(result.fight.playerDestroyedIds).toEqual(direct.playerDestroyedIds)
    expect(result.fight.enemyDestroyedIds).toEqual(direct.enemyDestroyedIds)
    expect(result.fight.loot).toBe(direct.loot)
    expect(result.fight.playerEndGold).toBe(direct.playerEndGold)
    const stored = await library.getBattle(result.attempt.battleId)
    expect(stored?.outcome).toBe(direct.outcome)
    expect(stored?.duration).toBe(direct.duration)
    expect(stored?.playerDestroyedIds).toEqual([...direct.playerDestroyedIds])
    expect(stored?.enemyDestroyedIds).toEqual([...direct.enemyDestroyedIds])
  })

  it('keeps the encounter round on a scripted rival without copying the player record', async () => {
    const { library, controller, recorder } = memoryHarness()
    const early = await commit(controller, recorder, { ...createRun(), round: 4, wins: 2, losses: 1 }, { runId: 'career' })
    const later = await commit(
      controller,
      recorder,
      { ...createRun(), round: 6, wins: 2, losses: 1 },
      { runId: 'career' },
    )
    const repeat = await commit(controller, recorder, { ...createRun(), round: 4, wins: 2, losses: 1 }, { runId: 'career' })
    expect(early.status).toBe('recorded')
    expect(later.status).toBe('recorded')
    expect(repeat.status).toBe('recorded')
    const scripted = (await library.query({ runId: 'career', origin: 'scripted' })).sort(
      (left, right) => left.content.round - right.content.round || left.occurrence.occurrenceId.localeCompare(right.occurrence.occurrenceId),
    )
    expect(scripted.map((entry) => entry.content.round)).toEqual([4, 4, 6])
    expect(scripted.every((entry) => entry.content.wins === 0 && entry.content.losses === 0)).toBe(true)
    const round4 = scripted.filter((entry) => entry.content.round === 4)
    expect(round4[0]?.contentId).toBe(round4[1]?.contentId)
    expect(round4[0]?.occurrence.occurrenceId).not.toBe(round4[1]?.occurrence.occurrenceId)
    expect(scripted.find((entry) => entry.content.round === 6)?.contentId).not.toBe(round4[0]?.contentId)
    expect(scripted[0]?.occurrence.origin).toEqual({ type: 'scripted', agent: 'rivalForWins', profile: '2' })
    const human = await library.query({ runId: 'career', origin: 'human' })
    expect(human.map((entry) => [entry.content.round, entry.content.wins, entry.content.losses]).sort()).toEqual([
      [4, 2, 1],
      [4, 2, 1],
      [6, 2, 1],
    ])
  })

  it('retries with the balance copy taken when the attempt was created', async () => {
    const config = { id: 'balance-live', stipend: 12, nested: { fee: 1 } }
    const originalFingerprint = fingerprintBalance(structuredClone(config))
    const database = createMemoryDatabase()
    const fault: PersistFault = { failNext: true }
    const library = openMemoryLibrary(database, { persistFault: fault })
    const recorder = new BattleRecorder(library, testClock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: config,
    })
    const controller = createCommitController()
    const failed = await commit(controller, recorder, createRun())
    expect(failed.status).toBe('failed')
    if (failed.status !== 'failed' || !failed.attempt) return
    config.stipend = 99
    config.nested.fee = 5
    expect(failed.attempt.balanceFingerprint).toBe(originalFingerprint)
    expect(() => {
      ;(failed.attempt as { balanceConfig: { stipend: number } }).balanceConfig.stipend = 1
    }).toThrow(TypeError)
    const retry = await commit(controller, recorder, failed.run)
    expect(retry.status).toBe('recorded')
    if (retry.status !== 'recorded') return
    expect(retry.attempt.balanceFingerprint).toBe(originalFingerprint)
    expect(retry.attempt.playerContent.balanceFingerprint).toBe(originalFingerprint)
    const stored = await library.getBalance(originalFingerprint)
    expect(stored?.config).toEqual({ id: 'balance-live', stipend: 12, nested: { fee: 1 } })
    expect(fingerprintBalance(stored?.config)).toBe(originalFingerprint)
    expect(database.balances.size).toBe(1)
  })

  it('records on the next ready when IndexedDB fails before an attempt exists', async () => {
    const real = new IDBFactory()
    const name = 'backpack-clash.snapshots.open-retry'
    let opens = 0
    const factory = {
      open(databaseName: string, version?: number) {
        opens += 1
        if (opens === 1) return rejectedOpen()
        return real.open(databaseName, version)
      },
    } as IDBFactory
    const controller = createCommitController()
    const clock = testClock()
    const opened = executeCommand(createRun(), { type: 'commitCity' })
    if (!opened.ok) throw new Error(opened.message)
    const failed = await controller.commit(
      () =>
        openIndexedDbLibrary({ factory, name }).then(
          (library) =>
            new BattleRecorder(library, clock, {
              appVersion: APP_VERSION,
              rulesVersion: RULES_VERSION,
              balanceConfig: balance,
            }),
        ),
      {
        run: opened.run,
        runId: 'run-open',
        origin: { type: 'human' },
        selectOpponent: (encounter) => scriptedRivalForWins(encounter),
        resolve: () => fight('win'),
      },
    )
    expect(failed.status).toBe('failed')
    if (failed.status !== 'failed') return
    expect(failed.attempt).toBeNull()
    expect(failed.error).toBeInstanceOf(SnapshotStorageError)
    expect(controller.pending).toBe(false)
    const retry = await controller.commit(
      () =>
        openIndexedDbLibrary({ factory, name }).then(
          (library) =>
            new BattleRecorder(library, clock, {
              appVersion: APP_VERSION,
              rulesVersion: RULES_VERSION,
              balanceConfig: balance,
            }),
        ),
      {
        run: failed.run,
        runId: 'run-open',
        origin: { type: 'human' },
        selectOpponent: (encounter) => scriptedRivalForWins(encounter),
        resolve: () => fight('win'),
      },
    )
    expect(retry.status).toBe('recorded')
    if (retry.status !== 'recorded') return
    const library = await openIndexedDbLibrary({ factory: real, name })
    const entries = await library.query({ runId: 'run-open' })
    expect(entries).toHaveLength(2)
    expect(await library.queryBattles()).toHaveLength(1)
    expect(entries.find((entry) => entry.occurrence.origin.type === 'scripted')?.content.round).toBe(1)
    await library.close()
  })
})

function rejectedOpen(): IDBOpenDBRequest {
  const request = {
    error: new DOMException('The database failed to open.'),
    onerror: null as ((this: IDBRequest, event: Event) => void) | null,
  } as IDBOpenDBRequest
  queueMicrotask(() => {
    request.onerror?.call(request, new Event('error'))
  })
  return request
}
