import { isMilitaryKind, type BuildingKind } from '../balance'
import { facingIssue, type FacingIssue } from '../sim/facing'
import { lockAllBuildings } from '../sim/placement'
import type { City, FightResult, RunState } from '../sim/types'
import type { SnapshotOrigin } from '../snapshot/types'
import type { BattleAttempt, BattleRecorder, OpponentSpec } from './recorder'

export type OutputIssue = {
  buildingId: string
  kind: BuildingKind
  issue: FacingIssue
}

/** First military building whose output tile is blocked or out of bounds. */
export function firstOutputIssue(city: City): OutputIssue | null {
  for (const building of city.buildings) {
    if (!isMilitaryKind(building.kind)) continue
    const issue = facingIssue(city, building, building.facing)
    if (issue) return { buildingId: building.id, kind: building.kind, issue }
  }
  return null
}

export type CommitInput = {
  run: RunState
  runId: string
  origin: SnapshotOrigin
  selectOpponent: (encounter: { round: number; wins: number }) => OpponentSpec
  resolve: (player: City, enemy: City) => FightResult
}

export type CommitResult =
  | { status: 'ignored'; run: RunState }
  | { status: 'invalid'; run: RunState; issue: OutputIssue }
  | { status: 'failed'; run: RunState; attempt: BattleAttempt | null; error: unknown }
  | { status: 'recorded'; run: RunState; attempt: BattleAttempt; fight: FightResult; enemy: City }

/**
 * One ready action at a time.
 * A second call while a save is in flight is ignored.
 * A failed save keeps the attempt so the next call retries those ids.
 */
export function createCommitController() {
  let inflight = false
  let attempt: BattleAttempt | null = null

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
        selectOpponent: () => input.selectOpponent({ round: run.round, wins: run.wins }),
        resolve: input.resolve,
      })
      attempt = result.attempt
      if (!result.ok) return { status: 'failed', run, attempt, error: result.error }
      attempt = null
      return { status: 'recorded', run, attempt: result.attempt, fight: result.fight, enemy: result.enemy }
    } catch (error) {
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
      if (!inflight) attempt = null
    },
    commit(openRecorder: () => Promise<BattleRecorder>, input: CommitInput): Promise<CommitResult> {
      if (inflight) return Promise.resolve({ status: 'ignored', run: input.run })
      if (!attempt) {
        const issue = firstOutputIssue(input.run.city)
        if (issue) return Promise.resolve({ status: 'invalid', run: input.run, issue })
      }
      const run = attempt ? input.run : { ...input.run, city: lockAllBuildings(input.run.city) }
      inflight = true
      return finish(openRecorder, run, input)
    },
  }
}

export type CommitController = ReturnType<typeof createCommitController>
