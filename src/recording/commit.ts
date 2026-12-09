import { firstOutputIssue, type OutputIssue } from '../sim/facing'
import { lockAllBuildings } from '../sim/placement'
import { battleSeed } from '../sim/rng'
import type { City, FightResult, RunState } from '../sim/types'
import type { SimRules } from '../sim/rules'
import type { SnapshotOrigin } from '../snapshot/types'
import type { BattleAttempt, BattleRecorder, BattleSimContext, OpponentSpec } from './recorder'

export type { OutputIssue }
export { firstOutputIssue }

export type CommitInput = {
  run: RunState
  runId: string
  origin: SnapshotOrigin
  selectOpponent: (encounter: { round: number; wins: number }, battle: BattleSimContext) => OpponentSpec
  resolve: (player: City, enemy: City, battle: BattleSimContext) => FightResult
}

export type CommitResult =
  | { status: 'ignored'; run: RunState }
  | { status: 'invalid'; run: RunState; issue: OutputIssue }
  | { status: 'failed'; run: RunState; attempt: BattleAttempt | null; error: unknown }
  | { status: 'recorded'; run: RunState; attempt: BattleAttempt; fight: FightResult; enemy: City }
  | { status: 'duplicate'; run: RunState }
  | { status: 'refused'; run: RunState; code: 'run-complete' | 'wrong-phase' | 'stale-battle' | 'unsupported-mode' }

/**
 * One ready action at a time.
 * A second call while a save is in flight is ignored.
 * A failed save keeps the attempt so the next call retries those ids.
 */
type BoundRecording = {
  commitmentId: string
  seed: string
  round: number
  rules: SimRules
  city: City
}

export function createCommitController() {
  let inflight = false
  let attempt: BattleAttempt | null = null
  let bound: BoundRecording | null = null
  const recorded = new Set<string>()

  function sameRecording(run: RunState): boolean {
    return (
      bound !== null &&
      run.commitment?.id === bound.commitmentId &&
      run.seed === bound.seed &&
      run.round === bound.round &&
      run.rules === bound.rules &&
      run.city === bound.city
    )
  }

  function refusal(run: RunState): CommitResult | null {
    if (run.rules.territory.mode !== 'legacy') return { status: 'refused', run, code: 'unsupported-mode' }
    if (run.over) return { status: 'refused', run, code: 'run-complete' }
    if (run.phase !== 'committed' || !run.commitment) return { status: 'refused', run, code: 'wrong-phase' }
    if (attempt) {
      if (!sameRecording(run)) return { status: 'refused', run, code: 'stale-battle' }
      return null
    }
    if (run.commitment.recordId !== null || recorded.has(run.commitment.id)) {
      return { status: 'duplicate', run }
    }
    return null
  }

  function remember(run: RunState): void {
    const commitment = run.commitment
    if (!commitment) return
    bound = {
      commitmentId: commitment.id,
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
      const result = await recorder.record({
        attempt,
        player: {
          city: run.city,
          round: run.round,
          wins: run.wins,
          losses: run.losses,
          origin: input.origin,
          runId: input.runId,
        },
        seed: battleSeed(run.seed, run.round),
        selectOpponent: (battle) => input.selectOpponent({ round: battle.round, wins: battle.wins }, battle),
        resolve: (player, enemy, battle) => input.resolve(player, enemy, battle),
      })
      if (!result.ok) {
        attempt = result.attempt
        if (attempt) remember(run)
        else bound = null
        return { status: 'failed', run, attempt, error: result.error }
      }
      const commitment = run.commitment
      if (commitment) recorded.add(commitment.id)
      attempt = null
      bound = null
      const stamped = commitment
        ? { ...run, commitment: { ...commitment, recordId: result.attempt.battleId } }
        : run
      return { status: 'recorded', run: stamped, attempt: result.attempt, fight: result.fight, enemy: result.enemy }
    } catch (error) {
      if (!attempt) bound = null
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
      return attempt !== null
    },
    reset(): void {
      if (inflight) return
      attempt = null
      bound = null
      recorded.clear()
    },
    commit(openRecorder: () => Promise<BattleRecorder>, input: CommitInput): Promise<CommitResult> {
      if (inflight) return Promise.resolve({ status: 'ignored', run: input.run })
      const refused = refusal(input.run)
      if (refused) return Promise.resolve(refused)
      if (!attempt) {
        const issue = firstOutputIssue(input.run.city, input.run.rules)
        if (issue) return Promise.resolve({ status: 'invalid', run: input.run, issue })
      }
      const locked = !attempt && input.run.city.buildings.every((building) => building.locked)
      const run = attempt || locked ? input.run : { ...input.run, city: lockAllBuildings(input.run.city) }
      inflight = true
      return finish(openRecorder, run, input)
    },
  }
}

export type CommitController = ReturnType<typeof createCommitController>
