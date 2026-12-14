import type { SnapshotLibrary } from '../persistence/types'
import {
  battleRecordFromFight,
  captureCityContent,
  canonicalEqual,
  contentFingerprint,
  createOccurrence,
  fingerprintBalance,
  SnapshotConflictError,
} from '../snapshot/index'
import type { BattleRecord, CitySnapshotContent, SnapshotOccurrence, SnapshotOrigin } from '../snapshot/types'
import {
  isFullMapCombatRules,
  isSandMovementCombatRules,
  isUnitAttackRangesCombatRules,
  PROCEDURAL_COMBAT_RULES,
} from '../config/battlefieldRules'
import type { GameConfig } from '../config/types'
import type { ProceduralBattle } from '../sim/battlePreparation'
import { proceduralCombatEnabled } from '../sim/battleMode'
import { resolvePreparedSiege } from '../sim/fight'
import { sandMovementDebugRequested } from '../sim/sandCombat'
import { recordBattlefield } from './battlefield'
import { verifyPreparedReplay } from './replay'
import { formatSeed, parseSeedState } from '../sim/rng'
import type { City, FightResult } from '../sim/types'
import type { Clock } from './clock'

export type PlayerCommit = {
  city: City
  round: number
  wins: number
  losses: number
  origin: SnapshotOrigin
  runId: string
}

/** The opponent city and the origin to store for it. */
export type OpponentSpec = {
  city: City
  origin: SnapshotOrigin
  round: number
  wins: number
  losses: number
}

/**
 * One city snapshot written without a battle, for build-phase records. A retry
 * passes this object back so the ids, timestamp and captured body stay as they were.
 */
export type CityCapture = {
  runId: string
  balanceFingerprint: string
  balanceConfig: unknown
  rulesVersion: string
  appVersion: string
  city: City
  content: CitySnapshotContent
  occurrence: SnapshotOccurrence
  saved: boolean
}

export type CityRecordResult =
  | { ok: true; capture: CityCapture }
  | { ok: false; capture: CityCapture | null; error: unknown }

export type AttemptPhase = 'player' | 'opponent' | 'battle' | 'done'

/**
 * One battle's ids and bodies. A retry passes this object back.
 * The ids and the captured bodies stay as they were on the first attempt.
 */
export type BattleAttempt = {
  runId: string
  balanceFingerprint: string
  balanceConfig: unknown
  rulesVersion: string
  appVersion: string
  playerCity: City
  playerContent: CitySnapshotContent
  playerOccurrence: SnapshotOccurrence
  enemyOccurrenceId: string
  battleId: string
  enemyCity: City | null
  enemyContent: CitySnapshotContent | null
  enemyOccurrence: SnapshotOccurrence | null
  enemyCapturedAt: string | null
  fight: FightResult | null
  prepared?: ProceduralBattle
  battlefield?: ReturnType<typeof recordBattlefield>
  replay?: boolean
  /** Seed captured when the attempt began. A retry does not replace it. */
  seed: string
  phase: AttemptPhase
}

/** The frozen configuration and seed the simulation must use for this attempt. */
export type BattleSimContext = {
  config: unknown
  seed: string
  round: number
  wins: number
}

export type RecordRequest = {
  attempt: BattleAttempt | null
  player: PlayerCommit
  /** Used only when `attempt` is null. A retry keeps the attempt's seed. */
  seed: string
  prepared?: { commitmentId: string; recordId?: string; battle: ProceduralBattle; opponent: OpponentSpec; replay: boolean }
  selectOpponent: (battle: BattleSimContext) => OpponentSpec
  resolve: (player: City, enemy: City, battle: BattleSimContext) => FightResult
}

export type RecordResult =
  | { ok: true; status: 'recorded' | 'recovered'; attempt: BattleAttempt; fight: FightResult; enemy: City }
  | { ok: false; attempt: BattleAttempt | null; error: unknown }

export type RecorderOptions = {
  appVersion: string
  rulesVersion: string
  balanceConfig: unknown
}

/**
 * Records a committed battle through the snapshot library.
 * The player city is written before `selectOpponent`. The opponent is written before `resolve`.
 * Storage stays in the library calls. `resolve` is only the simulation the caller supplies.
 * A failed write leaves earlier rows in place. Passing the same attempt retries the unfinished step.
 */
export class BattleRecorder {
  constructor(
    private readonly library: SnapshotLibrary,
    private readonly clock: Clock,
    private readonly options: RecorderOptions,
  ) {}

  async record(input: RecordRequest): Promise<RecordResult> {
    let attempt = input.attempt
    try {
      if (!attempt) attempt = this.begin(input)
      if (attempt.prepared) {
        if (input.prepared?.recordId !== undefined && input.prepared.recordId !== attempt.battleId) {
          throw new SnapshotConflictError('The saved battle ID does not match this commitment.')
        }
        const stored = await this.library.getBattle(attempt.battleId)
        if (stored) return await this.recover(attempt, stored)
        if (attempt.phase === 'done' || input.prepared?.recordId !== undefined) {
          throw new SnapshotConflictError('The committed battle recording is missing.')
        }
      }
      return await this.advance(attempt, input)
    } catch (error) {
      return { ok: false, attempt, error }
    }
  }

  /**
   * Record a city on its own, with no opponent and no fight. Used for build-phase
   * cities, such as procedural territory runs, where no battle exists to record.
   * A failed write returns the capture; passing it back retries the same snapshot.
   */
  async recordCity(input: { capture: CityCapture | null; player: PlayerCommit }): Promise<CityRecordResult> {
    let capture = input.capture
    try {
      if (!capture) {
        const made = this.captureCity(input.player)
        capture = { ...made, saved: false }
      }
      if (!capture.saved) {
        await this.library.commitSnapshot(capture.content, capture.occurrence, capture.balanceConfig)
        capture.saved = true
      }
      return { ok: true, capture }
    } catch (error) {
      return { ok: false, capture, error }
    }
  }

  private proceduralRulesVersion(): string {
    const config = this.options.balanceConfig as GameConfig
    const combat = config.territory?.mode === 'procedural' ? config.territory.battlefield?.combatRules : undefined
    if (
      combat === PROCEDURAL_COMBAT_RULES
      || isFullMapCombatRules(combat)
      || isUnitAttackRangesCombatRules(combat)
      || isSandMovementCombatRules(combat)
    ) return combat
    return this.options.rulesVersion
  }

  private captureCity(
    player: PlayerCommit,
    rulesVersion = player.city.territory.map ? this.proceduralRulesVersion() : this.options.rulesVersion,
    occurrenceId?: string,
  ) {
    const balanceConfig = frozenCopy(this.options.balanceConfig)
    const balanceFingerprint = fingerprintBalance(balanceConfig)
    const city = structuredClone(player.city)
    const content = captureCityContent({
      city,
      round: player.round,
      wins: player.wins,
      losses: player.losses,
      rulesVersion,
      balanceFingerprint,
    })
    const occurrence = createOccurrence({
      occurrenceId: occurrenceId ?? this.clock.newId(),
      contentId: contentFingerprint(content),
      runId: player.runId,
      capturedAt: this.clock.now(),
      origin: player.origin,
      appVersion: this.options.appVersion,
    })
    return {
      runId: player.runId,
      balanceFingerprint,
      balanceConfig,
      rulesVersion,
      appVersion: this.options.appVersion,
      city,
      content,
      occurrence,
    }
  }

  private begin(input: RecordRequest): BattleAttempt {
    const canonicalSeed = formatSeed(parseSeedState(input.seed))
    const { prepared } = input
    const config = this.options.balanceConfig as GameConfig | null
    const section = config?.territory
    if (prepared) {
      const battle = prepared.battle
      if (!proceduralCombatEnabled(battle.rules) || battle.seed !== canonicalSeed ||
          !canonicalEqual(battle.rules.config, config) ||
          !canonicalEqual(battle.cities[0], input.player.city) ||
          !canonicalEqual(battle.cities[1], prepared.opponent.city)) {
        throw new Error('The prepared battlefield does not match the recording inputs.')
      }
    } else if (section?.mode === 'procedural') {
      throw new Error('Procedural combat recording requires a prepared battlefield.')
    }
    const key = prepared ? contentFingerprint(prepared.commitmentId) : undefined
    const captured = this.captureCity(
      input.player,
      prepared
        ? (prepared.battle.cities[0].territory.map ? this.proceduralRulesVersion() : PROCEDURAL_COMBAT_RULES)
        : undefined,
      key ? `player-${key}` : undefined,
    )
    const attempt: BattleAttempt = {
      runId: captured.runId,
      balanceFingerprint: captured.balanceFingerprint,
      balanceConfig: captured.balanceConfig,
      rulesVersion: captured.rulesVersion,
      appVersion: captured.appVersion,
      playerCity: captured.city,
      playerContent: captured.content,
      playerOccurrence: captured.occurrence,
      enemyOccurrenceId: key ? `opponent-${key}` : this.clock.newId(),
      battleId: key ? `battle-${key}` : this.clock.newId(),
      enemyCity: null,
      enemyContent: null,
      enemyOccurrence: null,
      enemyCapturedAt: null,
      fight: null,
      seed: canonicalSeed,
      phase: 'player',
    }
    if (prepared) {
      this.attachEnemy(attempt, prepared.opponent)
      attempt.prepared = prepared.battle
      attempt.battlefield = recordBattlefield(prepared.battle)
      attempt.replay = prepared.replay
    }
    return attempt
  }

  private async advance(attempt: BattleAttempt, input: RecordRequest): Promise<RecordResult> {
    if (attempt.phase === 'done') {
      return doneResult(attempt)
    }
    if (attempt.phase === 'player') {
      attempt.playerOccurrence = await this.commitParticipant(attempt, attempt.playerContent, attempt.playerOccurrence)
      attempt.phase = 'opponent'
    }
    if (attempt.phase === 'opponent') {
      if (!attempt.enemyCity || !attempt.enemyContent || !attempt.enemyOccurrence) {
        this.attachEnemy(attempt, input.selectOpponent(battleContext(attempt)))
      }
      if (!attempt.enemyContent || !attempt.enemyOccurrence) {
        throw new Error('The opponent snapshot was not prepared.')
      }
      attempt.enemyOccurrence = await this.commitParticipant(attempt, attempt.enemyContent, attempt.enemyOccurrence)
      attempt.phase = 'battle'
    }
    if (attempt.phase === 'battle') {
      if (!attempt.enemyCity || !attempt.enemyOccurrence) {
        throw new Error('The opponent snapshot was not prepared.')
      }
      if (!attempt.fight) {
        attempt.fight = attempt.prepared
          ? resolvePreparedSiege(attempt.prepared, {
            replay: attempt.replay,
            sandDebug: sandMovementDebugRequested(),
          })
          : input.resolve(attempt.playerCity, attempt.enemyCity, battleContext(attempt))
        if (attempt.prepared) freezeFightSummary(attempt.fight)
      }
      const record = battleRecordFromFight({
        battleId: attempt.battleId,
        playerOccurrenceId: attempt.playerOccurrence.occurrenceId,
        enemyOccurrenceId: attempt.enemyOccurrence.occurrenceId,
        rulesVersion: attempt.rulesVersion,
        balanceFingerprint: attempt.balanceFingerprint,
        seed: attempt.seed,
        battlefield: attempt.battlefield,
        fight: attempt.fight,
      })
      let decision
      try {
        decision = await this.library.commitBattle(record)
      } catch (error) {
        // A committed write can still lose its acknowledgement. If this read
        // also fails, preserve the write error and look up the ID on retry.
        const stored = attempt.prepared ? await this.library.getBattle(attempt.battleId).catch(() => null) : null
        if (stored) return await this.recover(attempt, stored)
        throw error
      }
      if (attempt.prepared && decision === 'reuse') return await this.recover(attempt, record)
      attempt.phase = 'done'
    }
    return doneResult(attempt)
  }

  private async recover(attempt: BattleAttempt, stored: BattleRecord): Promise<RecordResult> {
    const { prepared, enemyOccurrence, enemyContent } = attempt
    if (!prepared || !enemyOccurrence || !enemyContent ||
        stored.battleId !== attempt.battleId ||
        stored.playerOccurrenceId !== attempt.playerOccurrence.occurrenceId ||
        stored.enemyOccurrenceId !== enemyOccurrence.occurrenceId ||
        stored.rulesVersion !== attempt.rulesVersion ||
        stored.balanceFingerprint !== attempt.balanceFingerprint ||
        stored.seed !== attempt.seed) {
      throw new SnapshotConflictError('The recorded battle does not match this commitment, rules, or seed.')
    }

    const [player, enemy, balance] = await Promise.all([
      this.matchParticipant(attempt.playerOccurrence, attempt.playerContent),
      this.matchParticipant(enemyOccurrence, enemyContent),
      this.library.getBalance(attempt.balanceFingerprint),
    ])
    if (!balance || !canonicalEqual(balance.config, attempt.balanceConfig)) {
      throw new SnapshotConflictError('The recorded battle uses a different configuration.')
    }
    try {
      attempt.fight = verifyPreparedReplay(stored, prepared, { replay: attempt.replay, resolved: attempt.fight ?? undefined })
    } catch (error) {
      if (!(error instanceof Error)) throw error
      throw new SnapshotConflictError(error.message)
    }
    freezeFightSummary(attempt.fight)
    attempt.playerOccurrence = player
    attempt.enemyOccurrence = enemy
    attempt.enemyCapturedAt = enemy.capturedAt
    attempt.phase = 'done'
    return doneResult(attempt, 'recovered')
  }

  private async matchParticipant(expected: SnapshotOccurrence, expectedContent: CitySnapshotContent): Promise<SnapshotOccurrence> {
    const stored = await this.library.getOccurrence(expected.occurrenceId)
    if (!stored || stored.occurrenceId !== expected.occurrenceId || stored.contentId !== expected.contentId ||
        stored.runId !== expected.runId || !canonicalEqual(stored.origin, expected.origin)) {
      throw new SnapshotConflictError('A recorded participant does not match this run and encounter.')
    }
    const content = await this.library.getContent(stored.contentId)
    if (!content || !canonicalEqual(content, expectedContent)) {
      throw new SnapshotConflictError('A recorded city does not match this encounter.')
    }
    return stored
  }

  private async commitParticipant(
    attempt: BattleAttempt, content: CitySnapshotContent, occurrence: SnapshotOccurrence,
  ): Promise<SnapshotOccurrence> {
    try {
      await this.library.commitSnapshot(content, occurrence, attempt.balanceConfig)
      return occurrence
    } catch (error) {
      if (!attempt.prepared || !(error instanceof SnapshotConflictError)) throw error
      // Another controller can have written the same participant for this commitment.
      // Reuse its timestamp only when the rest of the occurrence agrees.
      const stored = await this.library.getOccurrence(occurrence.occurrenceId)
      if (!stored || !canonicalEqual({ ...occurrence, capturedAt: stored.capturedAt }, stored)) throw error
      await this.library.commitSnapshot(content, stored, attempt.balanceConfig)
      return stored
    }
  }

  private attachEnemy(attempt: BattleAttempt, spec: OpponentSpec): void {
    const capturedAt = attempt.enemyCapturedAt ?? this.clock.now()
    const city = structuredClone(spec.city)
    const content = captureCityContent({
      city,
      round: spec.round,
      wins: spec.wins,
      losses: spec.losses,
      rulesVersion: attempt.rulesVersion,
      balanceFingerprint: attempt.balanceFingerprint,
    })
    const occurrence = createOccurrence({
      occurrenceId: attempt.enemyOccurrenceId,
      contentId: contentFingerprint(content),
      runId: attempt.runId,
      capturedAt,
      origin: spec.origin,
      appVersion: attempt.appVersion,
    })
    attempt.enemyCapturedAt = capturedAt
    attempt.enemyCity = city
    attempt.enemyContent = content
    attempt.enemyOccurrence = occurrence
  }
}

/** Deep copy that later edits to the caller's object cannot reach. */
function frozenCopy(value: unknown): unknown {
  return deepFreeze(structuredClone(value))
}

function deepFreeze(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  if (Array.isArray(value)) {
    for (const entry of value) deepFreeze(entry)
  } else {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key])
  }
  return Object.freeze(value)
}

function battleContext(attempt: BattleAttempt): BattleSimContext {
  return {
    config: attempt.balanceConfig,
    seed: attempt.seed,
    round: attempt.playerContent.round,
    wins: attempt.playerContent.wins,
  }
}

function freezeFightSummary(fight: FightResult): void {
  Object.freeze(fight.playerDestroyedIds)
  Object.freeze(fight.enemyDestroyedIds)
  Object.freeze(fight)
}

function doneResult(attempt: BattleAttempt, status: 'recorded' | 'recovered' = 'recorded'): RecordResult {
  if (!attempt.fight || !attempt.enemyCity) {
    return { ok: false, attempt, error: new Error('The battle record is missing its fight.') }
  }
  return { ok: true, status, attempt, fight: attempt.fight, enemy: attempt.enemyCity }
}
