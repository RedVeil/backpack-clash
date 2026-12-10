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
import { RULES_VERSION, type BattleRecord } from '../snapshot'
import { createCommitController, type CommitInput } from './commit'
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
  let id = 0
  const now = '2026-12-10T00:00:00.000Z'
  const recorder = new BattleRecorder(library, {
    now: () => now,
    newId: () => `id-${++id}`,
  }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: run.rules.config })
  const controller = createCommitController()
  const input: CommitInput = { run, runId: run.runKey, origin: { type: 'human' }, proceduralProfile: 'military' }
  return { run, library, database, recorder, controller, input, now }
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

it('uses durable recording IDs for independent controllers sharing a commitment', async () => {
  const { controller, input, recorder, library } = harness()
  const otherRecorder = new BattleRecorder(library, {
    now: () => '2026-12-11T00:00:00.000Z', newId: () => 'unused',
  }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: input.run.rules.config })
  const actions = await Promise.all([
    controller.commit(async () => recorder, { ...input, replay: false }),
    createCommitController().commit(async () => otherRecorder, { ...input, replay: false }),
  ])
  expect(actions.some(action => action.status === 'recorded')).toBe(true)
  const failed = actions.filter(action => action.status === 'failed')
  expect(failed.map(action => String(action.error))).toEqual([])
  expect(actions.every(action => action.status === 'recorded' || action.status === 'duplicate')).toBe(true)
  expect(await library.query()).toHaveLength(2)
  expect(await library.queryBattles()).toHaveLength(1)
  const repeat = await createCommitController().commit(async () => otherRecorder, input)
  expect(repeat).toMatchObject({ status: 'duplicate', run: input.run })
})

it('recovers if the recorder cannot open and keeps the selected field on retry', async () => {
  const { controller, input, recorder, library } = harness()
  const failed = await controller.commit(async () => { throw new Error('storage unavailable') }, input)
  expect(failed).toMatchObject({ status: 'failed', attempt: null, run: { phase: 'committed' } })
  expect(controller.pending).toBe(true)
  const retried = await controller.commit(async () => recorder, {
    ...input, run: failed.run,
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
