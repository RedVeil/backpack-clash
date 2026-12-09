import type { SnapshotLibrary } from '../persistence/types'
import {
  battleRecordFromFight,
  captureCityContent,
  contentFingerprint,
  createOccurrence,
  fingerprintBalance,
} from '../snapshot/index'
import type { CitySnapshotContent, SnapshotOccurrence, SnapshotOrigin } from '../snapshot/types'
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
  selectOpponent: (battle: BattleSimContext) => OpponentSpec
  resolve: (player: City, enemy: City, battle: BattleSimContext) => FightResult
}

export type RecordResult =
  | { ok: true; attempt: BattleAttempt; fight: FightResult; enemy: City }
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
      if (!attempt) attempt = this.begin(input.player, input.seed)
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

  private captureCity(player: PlayerCommit) {
    const balanceConfig = frozenCopy(this.options.balanceConfig)
    const balanceFingerprint = fingerprintBalance(balanceConfig)
    const city = structuredClone(player.city)
    const content = captureCityContent({
      city,
      round: player.round,
      wins: player.wins,
      losses: player.losses,
      rulesVersion: this.options.rulesVersion,
      balanceFingerprint,
    })
    const occurrence = createOccurrence({
      occurrenceId: this.clock.newId(),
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
      rulesVersion: this.options.rulesVersion,
      appVersion: this.options.appVersion,
      city,
      content,
      occurrence,
    }
  }

  private begin(player: PlayerCommit, seed: string): BattleAttempt {
    const canonicalSeed = formatSeed(parseSeedState(seed))
    const captured = this.captureCity(player)
    return {
      runId: captured.runId,
      balanceFingerprint: captured.balanceFingerprint,
      balanceConfig: captured.balanceConfig,
      rulesVersion: captured.rulesVersion,
      appVersion: captured.appVersion,
      playerCity: captured.city,
      playerContent: captured.content,
      playerOccurrence: captured.occurrence,
      enemyOccurrenceId: this.clock.newId(),
      battleId: this.clock.newId(),
      enemyCity: null,
      enemyContent: null,
      enemyOccurrence: null,
      enemyCapturedAt: null,
      fight: null,
      seed: canonicalSeed,
      phase: 'player',
    }
  }

  private async advance(attempt: BattleAttempt, input: RecordRequest): Promise<RecordResult> {
    if (attempt.phase === 'done') {
      return doneResult(attempt)
    }
    if (attempt.phase === 'player') {
      await this.library.commitSnapshot(attempt.playerContent, attempt.playerOccurrence, attempt.balanceConfig)
      attempt.phase = 'opponent'
    }
    if (attempt.phase === 'opponent') {
      if (!attempt.enemyCity || !attempt.enemyContent || !attempt.enemyOccurrence) {
        this.attachEnemy(attempt, input.selectOpponent(battleContext(attempt)))
      }
      if (!attempt.enemyContent || !attempt.enemyOccurrence) {
        throw new Error('The opponent snapshot was not prepared.')
      }
      await this.library.commitSnapshot(attempt.enemyContent, attempt.enemyOccurrence, attempt.balanceConfig)
      attempt.phase = 'battle'
    }
    if (attempt.phase === 'battle') {
      if (!attempt.enemyCity || !attempt.enemyOccurrence) {
        throw new Error('The opponent snapshot was not prepared.')
      }
      if (!attempt.fight) {
        attempt.fight = input.resolve(attempt.playerCity, attempt.enemyCity, battleContext(attempt))
      }
      await this.library.commitBattle(
        battleRecordFromFight({
          battleId: attempt.battleId,
          playerOccurrenceId: attempt.playerOccurrence.occurrenceId,
          enemyOccurrenceId: attempt.enemyOccurrence.occurrenceId,
          rulesVersion: attempt.rulesVersion,
          balanceFingerprint: attempt.balanceFingerprint,
          seed: attempt.seed,
          fight: attempt.fight,
        }),
      )
      attempt.phase = 'done'
    }
    return doneResult(attempt)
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

function doneResult(attempt: BattleAttempt): RecordResult {
  if (!attempt.fight || !attempt.enemyCity) {
    return { ok: false, attempt, error: new Error('The battle record is missing its fight.') }
  }
  return { ok: true, attempt, fight: attempt.fight, enemy: attempt.enemyCity }
}
