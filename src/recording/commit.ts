import { createProceduralRival, type ProceduralRivalProfile } from '../content/proceduralRivals'
import { prepareBattle, type ProceduralBattle } from '../sim/battlePreparation'
import { battleModeSupported, proceduralCombatEnabled } from '../sim/battleMode'
import { battleCommitmentId, executeCommand, type RejectionCode } from '../sim/commands'
import { BattlePreparationError, resolveSiege } from '../sim/fight'
import { firstOutputIssue, type OutputIssue } from '../sim/facing'
import { lockAllBuildings } from '../sim/placement'
import { battleSeed, deriveSeed } from '../sim/rng'
import type { City, FightResult, RunState } from '../sim/types'
import type { SimRules } from '../sim/rules'
import { scriptedRivalForWins } from './scriptedRival'
import type { SnapshotOrigin } from '../snapshot/types'
import type {
  BattleAttempt, BattleRecorder, BattleSimContext, OpponentSpec, RecordRequest,
} from './recorder'

export type { OutputIssue }
export { firstOutputIssue }

export type CommitInput = {
  run: RunState
  runId: string
  origin: SnapshotOrigin
  selectOpponent?: (encounter: { round: number; wins: number }, battle: BattleSimContext) => OpponentSpec
  resolve?: (player: City, enemy: City, battle: BattleSimContext) => FightResult
  /** The default procedural opponent recipe. Its seed derives from the battle seed. */
  proceduralProfile?: ProceduralRivalProfile
  replay?: boolean
}

export type CommitResult =
  | { status: 'ignored'; run: RunState }
  | { status: 'invalid'; run: RunState; issue: OutputIssue }
  | { status: 'rejected'; run: RunState; code: RejectionCode; message: string }
  | { status: 'failed'; run: RunState; attempt: BattleAttempt | null; error: unknown }
  | { status: 'recorded' | 'recovered'; run: RunState; attempt: BattleAttempt; fight: FightResult; enemy: City; prepared?: ProceduralBattle }
  | { status: 'duplicate'; run: RunState }
  | { status: 'refused'; run: RunState; code: 'run-complete' | 'wrong-phase' | 'stale-battle' | 'unsupported-mode' }

/**
 * One ready action at a time.
 * A second call while a save is in flight is ignored.
 * A failed save keeps the attempt so the next call retries those ids.
 */
type BoundRecording = {
  commitmentId: string
  recordId: string | null
  runId: string
  origin: SnapshotOrigin
  seed: string
  round: number
  rules: SimRules
  city: City
}

export function createCommitController() {
  let inflight = false
  let attempt: BattleAttempt | null = null
  let bound: BoundRecording | null = null
  let prepared: RecordRequest['prepared']
  const recorded = new Set<string>()

  function sameRecording(run: RunState, input: CommitInput): boolean {
    return (
      bound !== null &&
      run.commitment?.id === bound.commitmentId &&
      run.commitment.recordId === bound.recordId &&
      run.seed === bound.seed &&
      run.round === bound.round &&
      run.rules === bound.rules &&
      run.city === bound.city &&
      (!prepared || (input.runId === bound.runId && sameOrigin(input.origin, bound.origin)))
    )
  }

  function refusal(run: RunState, input: CommitInput): CommitResult | null {
    if (!battleModeSupported(run.rules, run.city)) return { status: 'refused', run, code: 'unsupported-mode' }
    if (run.over) return { status: 'refused', run, code: 'run-complete' }
    if (run.phase !== 'committed' || !run.commitment) return { status: 'refused', run, code: 'wrong-phase' }
    if (run.commitment.id !== battleCommitmentId(run.runKey, run.seed, run.round) ||
        run.commitment.seed !== run.seed || run.commitment.round !== run.round) {
      return { status: 'refused', run, code: 'stale-battle' }
    }
    if (attempt || prepared) {
      if (!sameRecording(run, input)) return { status: 'refused', run, code: 'stale-battle' }
      return null
    }
    const handedOff = run.commitment.recordId !== null &&
      (!proceduralCombatEnabled(run.rules) || run.commitment.procedural !== undefined)
    if (handedOff || recorded.has(run.commitment.id)) {
      return { status: 'duplicate', run }
    }
    return null
  }

  function remember(run: RunState, input: CommitInput): void {
    const commitment = run.commitment
    if (!commitment) return
    bound = {
      commitmentId: commitment.id,
      recordId: commitment.recordId,
      runId: input.runId,
      origin: structuredClone(input.origin),
      seed: run.seed,
      round: run.round,
      rules: run.rules,
      city: run.city,
    }
  }

  async function finish(
    openRecorder: () => Promise<BattleRecorder>,
    run: RunState,
    input: CommitInput,
  ): Promise<CommitResult> {
    try {
      const recorder = await openRecorder()
      const select = input.selectOpponent ?? ((encounter) => scriptedRivalForWins(encounter, run.rules))
      const resolve = input.resolve ?? ((player, enemy, battle) =>
        resolveSiege(player, enemy, { rules: run.rules, seed: battle.seed, replay: input.replay ?? true }))
      const result = await recorder.record({
        attempt,
        prepared,
        player: {
          city: run.city,
          round: run.round,
          wins: run.wins,
          losses: run.losses,
          origin: input.origin,
          runId: input.runId,
        },
        seed: battleSeed(run.seed, run.round),
        selectOpponent: (battle) => select({ round: battle.round, wins: battle.wins }, battle),
        resolve,
      })
      if (!result.ok) {
        attempt = result.attempt
        if (attempt || prepared) remember(run, input)
        else bound = null
        return { status: 'failed', run, attempt, error: result.error }
      }
      const commitment = run.commitment
      if (commitment) recorded.add(commitment.id)
      attempt = null
      bound = null
      const field = result.attempt.prepared
      prepared = undefined
      const stamped = commitment
        ? {
            ...run,
            commitment: {
              ...commitment, recordId: result.attempt.battleId,
              ...(field ? { procedural: { prepared: field, recordId: result.attempt.battleId, fight: result.fight } } : {}),
            },
          }
        : run
      return { status: result.status, run: stamped, attempt: result.attempt, fight: result.fight, enemy: result.enemy, prepared: field }
    } catch (error) {
      if (!attempt && !prepared) bound = null
      return { status: 'failed', run, attempt, error }
    } finally {
      inflight = false
    }
  }

  return {
    get busy(): boolean {
      return inflight
    },
    get pending(): boolean {
      return attempt !== null || prepared !== undefined
    },
    reset(): void {
      if (inflight) return
      attempt = null
      bound = null
      prepared = undefined
      recorded.clear()
    },
    commit(openRecorder: () => Promise<BattleRecorder>, input: CommitInput): Promise<CommitResult> {
      if (inflight) return Promise.resolve({ status: 'ignored', run: input.run })
      let run = input.run
      const procedural = proceduralCombatEnabled(run.rules)
      if (procedural && run.phase === 'build' && !prepared && !attempt) {
        const committed = executeCommand(run, { type: 'commitCity' })
        if (!committed.ok) {
          return Promise.resolve({ status: 'rejected', run, code: committed.code, message: committed.message })
        }
        run = committed.run
      }
      const refused = refusal(run, input)
      if (refused) return Promise.resolve(refused)
      if (!attempt && !prepared) {
        const issue = firstOutputIssue(run.city, run.rules)
        if (issue) return Promise.resolve({ status: 'invalid', run: input.run, issue })
        if (procedural) {
          try {
            prepared = prepareRecording(input, run)
            remember(run, input)
          } catch (error) {
            return Promise.resolve({ status: 'failed', run: input.run, attempt: null, error })
          }
        } else if (!run.city.buildings.every(building => building.locked)) {
          run = { ...run, city: lockAllBuildings(run.city) }
        }
      }
      inflight = true
      return finish(openRecorder, run, input)
    },
  }
}

function sameOrigin(left: SnapshotOrigin, right: SnapshotOrigin): boolean {
  if (left.type !== right.type) return false
  if (left.type === 'human' || right.type === 'human') return true
  return left.agent === right.agent && left.profile === right.profile
}

function prepareRecording(input: CommitInput, run: RunState): NonNullable<RecordRequest['prepared']> {
  const { rules, round, wins } = run
  const seed = battleSeed(run.seed, round)
  const opponent = input.selectOpponent
    ? input.selectOpponent({ round, wins }, { config: rules.config, round, wins, seed })
    : proceduralFixture(input.proceduralProfile ?? 'mixed', seed, run)
  const result = prepareBattle(run.city, opponent.city, rules, seed)
  if (!result.ok) throw new BattlePreparationError(result)
  if (result.context.mode !== 'procedural') throw new Error('Expected a procedural battlefield.')
  // Retain the opponent snapshot inputs even if storage is temporarily unavailable.
  return {
    commitmentId: run.commitment!.id,
    recordId: run.commitment!.recordId ?? undefined,
    battle: result.context, opponent: structuredClone(opponent), replay: input.replay ?? true,
  }
}

function proceduralFixture(profile: ProceduralRivalProfile, seed: string, run: RunState): OpponentSpec {
  const fixture = createProceduralRival(profile, deriveSeed(seed, 'opponent'), run.rules)
  if (!fixture.ok) throw Object.assign(new Error(fixture.message), { code: fixture.code })
  return {
    city: fixture.city,
    round: run.round, wins: 0, losses: 0,
    origin: { type: 'scripted', agent: 'createProceduralRival', profile },
  }
}

export type CommitController = ReturnType<typeof createCommitController>
