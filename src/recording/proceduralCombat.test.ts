import { expect, it, vi } from 'vitest'
import { PROCEDURAL_COMBAT_RULES } from '../config/battlefieldRules'
import { proceduralCombatDevelopmentConfig } from '../config'
import { buildProceduralFixture, createProceduralRival } from '../content/proceduralRivals'
import { createMemoryDatabase, openMemoryLibrary, parseLibraryJson, serializeLibraryFile } from '../persistence'
import { battleSeed, createRng, deriveSeed, formatSeed } from '../sim/rng'
import { createRun } from '../sim/run'
import { executeCommand } from '../sim/commands'
import { computePreparedKeepFlowFields, resolveSiege } from '../sim/fight'
import { fixtureCity, placeFixture, terrainConfig } from '../sim/bench/terrainScenarios'
import type { SnapshotLibrary } from '../persistence/types'
import { prepareRules } from '../sim/rules'
import type { RunState } from '../sim/types'
import { RULES_VERSION, type BattleRecord } from '../snapshot'
import { createCommitController, type CommitInput, type CommitResult } from './commit'
import { BattleRecorder } from './recorder'
import { replayBattle } from './replay'
import { recordBattlefield } from './battlefield'

function harness(inputConfig = proceduralCombatDevelopmentConfig()) {
  const seed = formatSeed(1)
  const initial = createRun({ config: inputConfig, seed, runKey: 'procedural-test' })
  const built = buildProceduralFixture(initial, 'mixed', createRng(seed))
  if (!built.ok) throw new Error(built.message)
  const run = built.run
  const database = createMemoryDatabase()
  const library = openMemoryLibrary(database)
  const now = '2026-12-10T00:00:00.000Z'
  const recorder = recorderFor(library, run, now)
  const controller = createCommitController()
  const input: CommitInput = { run, runId: run.runKey, origin: { type: 'human' }, proceduralProfile: 'military' }
  return { run, library, database, recorder, controller, input, now }
}

function recorderFor(library: SnapshotLibrary, run: RunState, now = '2026-12-11T00:00:00.000Z') {
  return new BattleRecorder(library, {
    now: () => now,
    newId: () => { throw new Error('Procedural recordings use commitment-derived IDs.') },
  }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
}

function expectCompleted(result: CommitResult, status: 'recorded' | 'recovered') {
  if (result.status !== status) throw new Error(`Expected ${status}, got ${result.status} ${'error' in result ? String(result.error) : ''}`)
  if (!result.prepared) throw new Error('Expected a prepared field.')
  return result
}

function settleOnce(result: ReturnType<typeof expectCompleted>) {
  expect(result.run.commitment?.procedural).toMatchObject({ prepared: result.prepared, fight: result.fight })
  expect(result.prepared?.rules).toBe(result.run.rules)
  const start = executeCommand(result.run, { type: 'beginBattle', recordId: result.attempt.battleId })
  if (!start.ok) throw new Error(start.message)
  const apply = { type: 'applyBattleResult', fight: result.fight, battleId: start.run.commitment!.id } as const
  const settled = executeCommand(start.run, apply)
  if (!settled.ok) throw new Error(settled.message)
  expect(settled.run.city.gold).toBe(result.fight.playerEndGold + settled.run.rules.stipend + result.fight.loot)
  expect(executeCommand(settled.run, apply)).toMatchObject({ ok: false, code: 'already-settled', run: settled.run })
  return settled.run
}

it('prepares once, saves both cities before combat, and safely retries a failed battle write', async () => {
  const { library, database, recorder, controller, input, now } = harness()
  const write = library.commitBattle.bind(library)
  const writeBattle = vi.spyOn(library, 'commitBattle').mockImplementationOnce(async () => {
    expect(await library.query()).toHaveLength(2)
    throw new Error('transient write failure')
  })
  const opponent = vi.fn(({ round }: { round: number }) => {
    const { rules } = input.run
    const rival = createProceduralRival('military', deriveSeed(battleSeed(input.run.seed, round), 'opponent'), rules)
    if (!rival.ok) throw new Error(rival.message)
    return { city: rival.city, round, wins: 0, losses: 0, origin: { type: 'scripted' as const } }
  })
  const request = { ...input, selectOpponent: opponent }
  const first = await controller.commit(async () => recorder, request)
  if (first.status !== 'failed' || !first.attempt?.prepared) throw new Error('Expected a failed prepared attempt')
  expect(first.run.phase).toBe('committed')
  expect(first.run.commitment?.recordId).toBeNull()
  expect(executeCommand(first.run, { type: 'beginBattle' })).toMatchObject({ ok: false, code: 'stale-battle' })
  const stale = await controller.commit(async () => recorder, { ...request, run: { ...first.run, city: { ...first.run.city } } })
  expect(stale).toMatchObject({ status: 'refused', code: 'stale-battle' })
  writeBattle.mockImplementation(write)
  const saved = await controller.commit(async () => recorder, { ...request, run: first.run })
  if (saved.status !== 'recorded' || !saved.prepared) throw new Error('Expected a procedural recording')
  expect(opponent).toHaveBeenCalledTimes(1)
  expect(saved.prepared).toBe(first.attempt.prepared)
  expect(saved.fight).toBe(first.attempt.fight)
  expect(saved.attempt.battleId).toBe(first.attempt.battleId)
  expect(await controller.commit(async () => recorder, { ...request, run: first.run })).toMatchObject({ status: 'duplicate' })
  const records = await library.queryBattles()
  const record = records[0]!
  expect(records).toHaveLength(1)
  expect(record).toMatchObject({
    seed: battleSeed(input.run.seed, input.run.round), rulesVersion: PROCEDURAL_COMBAT_RULES,
    battlefield: recordBattlefield(saved.prepared),
  })
  expect(record).not.toHaveProperty('frames')
  for (const { content } of await library.query()) {
    expect(content).toMatchObject({ schemaVersion: 2, rulesVersion: PROCEDURAL_COMBAT_RULES })
  }
  const field = computePreparedKeepFlowFields(saved.prepared, saved.fight.frames[0]!.player.hp, saved.fight.frames[0]!.enemy.hp)
  expect(field.nextX[0]).toHaveLength(saved.prepared.width * saved.prepared.height)
  const active = executeCommand(saved.run, { type: 'beginBattle', recordId: record.battleId })
  if (!active.ok) throw new Error(active.message)
  const result = { type: 'applyBattleResult', fight: saved.fight, battleId: active.run.commitment!.id } as const
  expect(executeCommand(active.run, { ...result, battleId: 'older-round' })).toMatchObject({ ok: false, code: 'stale-battle' })
  expect(executeCommand(active.run, { ...result, fight: { ...saved.fight } })).toMatchObject({ ok: false, code: 'stale-battle' })
  const settled = executeCommand(active.run, result)
  if (!settled.ok) throw new Error(settled.message)
  expect(settled.run.city.gold).toBe(saved.fight.playerEndGold + settled.run.rules.stipend + saved.fight.loot)
  expect(settled.run.commitment?.procedural).toBeUndefined()
  expect(executeCommand(settled.run, result)).toMatchObject({ ok: false, code: 'already-settled', run: settled.run })

  const file = await library.exportLibrary({ appVersion: 'test', exportedAt: now })
  const restored = openMemoryLibrary(createMemoryDatabase())
  await restored.importLibrary(parseLibraryJson(serializeLibraryFile(file)), { storedAt: now })
  const replay = await replayBattle(restored, record.battleId)
  if (!replay.ok || !replay.prepared) throw new Error(replay.ok ? 'Missing field' : replay.message)
  expect(recordBattlefield(replay.prepared)).toEqual(recordBattlefield(saved.prepared))
  expect(replay.fight).toEqual(saved.fight)
  expect(resolveSiege(replay.player, replay.enemy, { rules: replay.rules, seed: record.seed!, replay: true }))
    .toEqual(replay.fight)

  const replace = (edit: Partial<BattleRecord>) =>
    replayBattle({ ...restored, getBattle: async () => ({ ...record, ...edit }) }, record.battleId)
  await expect(replace({ rulesVersion: 'unknown-rules' })).resolves.toMatchObject({ ok: false, code: 'unsupported-rules' })
  await expect(replace({ battlefield: { ...record.battlefield!, digest: 'a'.repeat(64) } })).resolves.toMatchObject({
    ok: false, code: 'reconstruction-mismatch',
  })
  await expect(replace({ playerEndGold: -5 })).resolves.toMatchObject({ ok: false, code: 'reconstruction-mismatch' })
  database.balances.delete(record.balanceFingerprint)
  await expect(replayBattle(library, record.battleId)).resolves.toMatchObject({ ok: false, code: 'missing-config' })
})

it('recovers when the durable write succeeds but its acknowledgement fails', async () => {
  const { input, recorder, controller, library, database } = harness()
  const write = library.commitBattle.bind(library)
  const commit = vi.spyOn(library, 'commitBattle').mockImplementationOnce(async record => {
    await write(record)
    throw new Error('Write acknowledgement was lost')
  })
  const result = expectCompleted(await controller.commit(async () => recorder, input), 'recovered')
  expect(result.fight.frames.length).toBeGreaterThan(0)
  settleOnce(result)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(database.writes.filter(row => row.store === 'battles')).toHaveLength(1)
})

it('rechecks a lost acknowledgement on retry if the first readback also fails', async () => {
  const { input, recorder, controller, library } = harness()
  const write = library.commitBattle.bind(library)
  const commit = vi.spyOn(library, 'commitBattle').mockImplementationOnce(async record => {
    await write(record)
    vi.spyOn(library, 'getBattle').mockRejectedValueOnce(new Error('Readback temporarily unavailable'))
    throw new Error('Write acknowledgement was lost')
  })
  const first = await controller.commit(async () => recorder, input)
  if (first.status !== 'failed' || !first.attempt?.fight) throw new Error('Expected an ambiguous write failure')
  const retried = expectCompleted(await controller.commit(async () => recorder, {
    ...input, run: first.run,
    selectOpponent: () => { throw new Error('A retry must keep its opponent') },
  }), 'recovered')
  expect(retried.attempt.battleId).toBe(first.attempt.battleId)
  expect(retried.prepared).toBe(first.attempt.prepared)
  expect(retried.fight).toBe(first.attempt.fight)
  expect(commit).toHaveBeenCalledTimes(1)
  settleOnce(retried)
})

it('reconstructs a completed recording for a recreated controller and a known durable ID', async () => {
  const { controller, input, recorder, library, database } = harness()
  const original = expectCompleted(await controller.commit(async () => recorder, { ...input, replay: false }), 'recorded')
  const recreated = openMemoryLibrary(database)
  const reopenRecorder = recorderFor(recreated, input.run)
  const writes = database.writes.length
  const fromBuild = expectCompleted(await createCommitController().commit(async () => reopenRecorder, input), 'recovered')
  expect(fromBuild.fight.frames.length).toBeGreaterThan(0)
  expect({ ...fromBuild.fight, frames: [] }).toEqual(original.fight)
  expect(fromBuild.prepared && recordBattlefield(fromBuild.prepared)).toEqual(original.prepared && recordBattlefield(original.prepared))
  expect(fromBuild.attempt.playerOccurrence).toEqual(original.attempt.playerOccurrence)
  expect(fromBuild.attempt.enemyOccurrence).toEqual(original.attempt.enemyOccurrence)

  const known = {
    ...original.run,
    commitment: { ...original.run.commitment!, procedural: undefined },
  }
  const fromId = expectCompleted(await createCommitController().commit(async () => reopenRecorder, {
    ...input, run: known, replay: false,
  }), 'recovered')
  expect(fromId.fight).toEqual(original.fight)
  expect(database.writes).toHaveLength(writes)
  expect(await library.queryBattles()).toHaveLength(1)
  const settled = settleOnce(fromId)
  await expect(createCommitController().commit(async () => reopenRecorder, { ...input, run: settled }))
    .resolves.toMatchObject({ status: 'refused' })
})

it('distinguishes an atomic insert from recovery when two controllers miss the same record', async () => {
  const { controller, input, recorder, library, database } = harness()
  const other = openMemoryLibrary(database)
  const otherRecorder = recorderFor(other, input.run)
  let readers = 0
  let release: () => void = () => {}
  const bothRead = new Promise<void>(resolve => { release = resolve })
  for (const connection of [library, other]) {
    const get = connection.getBattle.bind(connection)
    vi.spyOn(connection, 'getBattle').mockImplementationOnce(async id => {
      const found = await get(id)
      expect(found).toBeNull()
      if (++readers === 2) release()
      await bothRead
      return found
    })
  }
  const actions = await Promise.all([
    controller.commit(async () => recorder, { ...input, replay: false }),
    createCommitController().commit(async () => otherRecorder, { ...input, replay: false }),
  ])
  expect(actions.map(action => action.status).sort()).toEqual(['recorded', 'recovered'])
  const saved = expectCompleted(actions.find(action => action.status === 'recorded')!, 'recorded')
  const recovered = expectCompleted(actions.find(action => action.status === 'recovered')!, 'recovered')
  expect(recovered.attempt.battleId).toBe(saved.attempt.battleId)
  expect(recovered.fight).toEqual(saved.fight)
  expect(recovered.attempt.playerOccurrence).toEqual(saved.attempt.playerOccurrence)
  expect(await library.query()).toHaveLength(2)
  expect(database.writes.filter(row => row.store === 'battles')).toHaveLength(1)

  const active = executeCommand(recovered.run, { type: 'beginBattle', recordId: recovered.attempt.battleId })
  if (!active.ok) throw new Error(active.message)
  expect(executeCommand(active.run, {
    type: 'applyBattleResult', fight: saved.fight, battleId: active.run.commitment!.id,
  })).toMatchObject({ ok: false, code: 'stale-battle' })
  settleOnce(recovered)
})

it.each(['player', 'opponent', 'round', 'run ID', 'configuration', 'record ID', 'seed', 'field', 'fight'])(
  'rejects recovery for a conflicting %s without rewriting the saved battle', async mismatch => {
    const { controller, input, run, recorder, library, database } = harness()
    const saved = expectCompleted(await controller.commit(async () => recorder, { ...input, replay: false }), 'recorded')
    const stored = (await library.getBattle(saved.attempt.battleId))!
    let request = { ...input, replay: false }
    let recoveryRecorder = recorder
    if (mismatch === 'player') request = { ...request, run: { ...run, city: { ...run.city, gold: run.city.gold + 1 } } }
    if (mismatch === 'opponent' || mismatch === 'round') {
      request = { ...request, selectOpponent: ({ round }) => ({
        city: mismatch === 'opponent' ? { ...saved.enemy, gold: saved.enemy.gold + 1 } : saved.enemy,
        round: mismatch === 'round' ? round + 1 : round,
        wins: 0, losses: 0,
        origin: { type: 'scripted', agent: 'createProceduralRival', profile: 'military' },
      }) }
    }
    if (mismatch === 'run ID') request = { ...request, runId: 'another-run' }
    if (mismatch === 'configuration') {
      const rules = prepareRules({ ...run.rules.config, stipend: run.rules.stipend + 1 })
      request = { ...request, run: { ...run, rules } }
      recoveryRecorder = recorderFor(library, request.run)
    }
    if (mismatch === 'record ID') {
      request = { ...request, run: {
        ...saved.run, commitment: { ...saved.run.commitment!, recordId: 'another-battle', procedural: undefined },
      } }
    }
    if (mismatch === 'seed') database.battles.set(stored.battleId, { ...stored, seed: formatSeed(2) })
    if (mismatch === 'field') database.battles.set(stored.battleId, {
      ...stored, battlefield: { ...stored.battlefield!, digest: 'a'.repeat(64) },
    })
    if (mismatch === 'fight') database.battles.set(stored.battleId, { ...stored, playerEndGold: stored.playerEndGold + 1 })
    const before = await library.getBattle(stored.battleId)
    const writes = [...database.writes]
    const result = await createCommitController().commit(async () => recoveryRecorder, request)
    expect(result).toMatchObject({ status: 'failed', error: { code: 'conflict' } })
    expect(result.run.commitment?.procedural).toBeUndefined()
    expect(database.writes).toEqual(writes)
    expect(await library.getBattle(stored.battleId)).toEqual(before)
  },
)

it('recovers if the recorder cannot open and keeps the selected field on retry', async () => {
  const { controller, input, recorder, library } = harness()
  const failed = await controller.commit(async () => { throw new Error('storage unavailable') }, {
    ...input, origin: { type: 'ai', profile: undefined },
  })
  expect(failed).toMatchObject({ status: 'failed', attempt: null, run: { phase: 'committed' } })
  expect(controller.pending).toBe(true)
  const retried = await controller.commit(async () => recorder, {
    ...input, run: failed.run, origin: { type: 'ai' },
    selectOpponent: () => { throw new Error('should not select again') },
  })
  expect(retried.status).toBe('recorded')
  expect(await library.queryBattles()).toHaveLength(1)
})

it.each(['invalid-territory', 'invalid-deployment', 'dimensions-exceeded', 'neutral-generation-failed', 'movement-cost-overflow'])(
  'reports %s before locking the run or writing snapshots', async kind => {
    const config = terrainConfig()
    const field = { ...config.territory.battlefield, combatRules: PROCEDURAL_COMBAT_RULES }
    if (kind === 'dimensions-exceeded') field.maxWidth = 20
    if (kind === 'neutral-generation-failed') {
      const { terrain } = field.neutral
      field.neutral = {
        ...field.neutral, maxAttempts: 1, minTraversableFraction: 0,
        terrain: {
          grass: { weight: 1, minFraction: 0, maxFraction: 0.05 },
          rock: { ...terrain.rock, weight: 1, maxFraction: 1 },
          forest: { weight: 0, minFraction: 0, maxFraction: 0 },
          water: { weight: 0, minFraction: 0, maxFraction: 0 },
        },
      }
    }
    if (kind === 'movement-cost-overflow') {
      const { terrain } = config.territory
      config.territory.terrain = { ...terrain, forest: { ...terrain.forest, movement: { blocksMovement: false, speedModifier: 1e-9 } } }
    }
    const { controller, input, run } = harness({ ...config, territory: { ...config.territory, battlefield: field } })
    const enemy = fixtureCity(12, 12, (x, y) => kind === 'movement-cost-overflow' && x === 0 && y === 0 ? 'forest' : 'grass')
    placeFixture(enemy, run.rules, 'keep', 4, 6)
    if (kind === 'invalid-deployment') placeFixture(enemy, run.rules, 'barracks', 10, 1)
    if (kind === 'invalid-territory') {
      const [parcel] = enemy.territory.parcels
      enemy.territory = { ...enemy.territory, parcels: [{ ...parcel, tiles: parcel.tiles.filter(tile => tile.x !== 2 || tile.y !== 2) }] }
    }
    const open = vi.fn()
    const result = await controller.commit(open, {
      ...input,
      selectOpponent: ({ round }) => ({ city: enemy, round, wins: 0, losses: 0, origin: { type: 'scripted' } }),
    })
    const expected = kind === 'invalid-territory' || kind === 'dimensions-exceeded'
      ? { code: 'assembly-failed', failure: { cause: { code: kind } } }
      : { code: kind }
    expect(result).toMatchObject({ status: 'failed', error: expected, attempt: null })
    expect(result.run).toBe(run)
    expect(controller.pending).toBe(false)
    expect(open).not.toHaveBeenCalled()
  },
)

it('replays legacy combat with the original geometry and preserves a historical null seed', async () => {
  const initial = createRun({ runKey: 'legacy-test' })
  const commit = executeCommand(initial, { type: 'commitCity' })
  if (!commit.ok) throw new Error(commit.message)
  const library = openMemoryLibrary(createMemoryDatabase())
  let id = 0
  const recorder = new BattleRecorder(library, {
    now: () => '2026-12-10T00:00:00.000Z', newId: () => `id-${++id}`,
  }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: initial.rules.config })
  const result = await createCommitController().commit(async () => recorder, {
    run: commit.run, runId: 'legacy-test', origin: { type: 'human' },
  })
  if (result.status !== 'recorded') throw new Error('Expected a legacy record')
  const record = (await library.queryBattles())[0]!
  expect(record.battlefield).toBeUndefined()
  const replay = await replayBattle(library, record.battleId)
  if (!replay.ok) throw new Error(replay.message)
  expect(replay.prepared).toBeNull()
  expect(replay.rules.geometry).toEqual(initial.rules.geometry)
  expect(replay.fight).toEqual(result.fight)
  const unseeded = await replayBattle({ ...library, getBattle: async () => ({ ...record, seed: null }) }, record.battleId)
  expect(unseeded).toMatchObject({ ok: true, record: { seed: null } })
  if (!unseeded.ok) throw new Error(unseeded.message)
  expect(unseeded.fight).toEqual(replay.fight)
})
