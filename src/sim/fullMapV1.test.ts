import { describe, expect, it } from 'vitest'
import { captureCityContent, fingerprintBalance } from '../snapshot'
import { fullMapV1DevelopmentConfig, configFingerprint, loadConfig } from '../config'
import { FULL_MAP_VERSION } from '../territory/fullMap'
import { generateFullMap } from '../territory/generate/fullMap'
import { createRunWithRules } from './run'
import { prepareRules } from './rules'
import { createRng, formatSeed } from './rng'
import { isOrthogonallyConnected, ownedTiles } from '../territory'
import { prepareBattle } from './battlePreparation'
import { FULL_MAP_COMBAT_RULES, FULL_MAP_COMBAT_RULES_V2 } from '../config/battlefieldRules'
import { FULL_MAP_BATTLEFIELD_VERSION } from './battlePreparation'
import { createMemoryDatabase, openMemoryLibrary } from '../persistence'
import { BattleRecorder } from '../recording/recorder'
import { buildProceduralFixture } from '../content/proceduralRivals'
import { createCommitController, type CommitInput } from '../recording/commit'
import { replayBattle } from '../recording/replay'
import { RULES_VERSION } from '../snapshot'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain/table'

// Balance includes optional unit attack fields; combat still uses FULL_MAP_COMBAT_RULES (no E06.1 opt-in).
const V1_FINGERPRINT = 'da1768c9c8b84fd71152bec735b826ccacec221d12b06da74ab2d1f10254a7cc'

const config = fullMapV1DevelopmentConfig()
const rules = prepareRules(config)
const full = rules.territory.procedural!.fullMap!
const makeRun = (seed = 1) => createRunWithRules(rules, { seed: formatSeed(seed) })

describe('E02.8 full-map v1 (historical)', () => {
  it('keeps the frozen development fingerprint and v1 combat rules id', () => {
    const doc = loadConfig(config)
    expect(configFingerprint(doc)).toBe(V1_FINGERPRINT)
    expect(rules.territory.procedural?.battlefield.combatRules).toBe(FULL_MAP_COMBAT_RULES)
    expect(full.version).toBe(FULL_MAP_VERSION)
    const clearing = rules.territory.terrain.forest.clearing
    const reference = PROVISIONAL_TERRAIN_TABLE.forest.clearing
    expect(clearing.clearable && clearing.cost).toBe(reference.clearable && reference.cost)
  })

  it('generates 200 compliant v1 maps with 48–64 starting tiles', () => {
    for (let seed = 0; seed < 200; seed++) {
      const generated = generateFullMap(createRng(formatSeed(seed)), full, rules.territory.procedural!.starting)
      const map = generated.territory.map!
      expect(map.version).toBe(FULL_MAP_VERSION)
      const own = ownedTiles(generated.territory)
      expect(own.length >= 48 && own.length <= 64 && isOrthogonallyConnected(own)).toBe(true)
    }
  })

  it('prepares a 36×14 battlefield from independent v1 cities', () => {
    const left = makeRun(2).city
    const right = makeRun(17).city
    const result = prepareBattle(left, right, rules, formatSeed(16))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect([result.context.width, result.context.height]).toEqual([36, 14])
      expect(result.context.mode).toBe('procedural')
      if (result.context.mode === 'procedural') {
        expect(result.context.neutral.version).toBe(FULL_MAP_VERSION)
      }
    }
  })

  it('records and replays a stored v1 full-map battle fixture', async () => {
    const seed = formatSeed(3)
    const built = buildProceduralFixture(makeRun(3), 'mixed', createRng(seed))
    if (!built.ok) throw new Error(built.message)
    const library = openMemoryLibrary(createMemoryDatabase())
    const recorder = new BattleRecorder(library, {
      now: () => '2026-12-11T09:00:00.000Z',
      newId: () => { throw new Error('commitment-derived ids') },
    }, { appVersion: 'test', rulesVersion: RULES_VERSION, balanceConfig: built.run.rules.config })
    const controller = createCommitController()
    const input: CommitInput = {
      run: built.run,
      runId: built.run.runKey,
      origin: { type: 'human' },
      proceduralProfile: 'military',
    }
    const committed = await controller.commit(async () => recorder, input)
    if (committed.status !== 'recorded' && committed.status !== 'recovered') throw new Error(`record failed: ${committed.status}`)
    const record = await library.getBattle(committed.attempt.battleId)
    if (!record) throw new Error('missing battle record')
    expect(record.rulesVersion).toBe(FULL_MAP_COMBAT_RULES)
    expect(record.rulesVersion).not.toBe(FULL_MAP_COMBAT_RULES_V2)
    expect(record.battlefield?.generator).toBe(FULL_MAP_BATTLEFIELD_VERSION)
    expect(record.battlefield?.width).toBe(36)
    expect(captureCityContent({
      city: built.run.city, round: 1, wins: 0, losses: 0,
      rulesVersion: FULL_MAP_COMBAT_RULES,
      balanceFingerprint: fingerprintBalance(config),
    }).schemaVersion).toBe(3)
    const replay = await replayBattle(library, record.battleId)
    if (!replay.ok) throw new Error(replay.message)
    expect(replay.record.battlefield?.neutralGenerator).toBe(FULL_MAP_VERSION)
    expect(replay.fight.outcome).toBeDefined()
    expect(replay.player.territory.map?.version).toBe(FULL_MAP_VERSION)
    expect(replay.enemy.territory.map?.version).toBe(FULL_MAP_VERSION)
  }, 20_000)
})