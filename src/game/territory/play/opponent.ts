import {
  createProceduralRival,
  type ProceduralRivalProfile,
} from '../../../content/proceduralRivals'
import type { CommitInput } from '../../../recording/commit'
import type { BattleSimContext, OpponentSpec } from '../../../recording/recorder'
import { prepareBattle } from '../../../sim/battlePreparation'
import { executeCommand } from '../../../sim/commands'
import { createRng, deriveSeed } from '../../../sim/rng'
import { RunCreationError } from '../../../sim/land'
import { createRunWithRules } from '../../../sim/run'
import type { SimRules } from '../../../sim/rules'
import type { City } from '../../../sim/types'

const FALLBACK_PROFILES: readonly ProceduralRivalProfile[] = ['mixed', 'economy', 'military', 'defensive']

const MATCHUP_FAILURE =
  'No provisional opponent matchup could be prepared for this battle. '
  + 'Verify military building outputs and city layout, then try Ready again.'

/**
 * Deterministic opponent selection with bounded fallback across fixture profiles,
 * battlefield preparation failures, and a headquarters-only provisional opponent.
 */
export function proceduralOpponentSelector(
  player: City,
  rules: SimRules,
): NonNullable<CommitInput['selectOpponent']> {
  return (encounter, battle: BattleSimContext) =>
    pickOpponent(player, rules, battle.seed, encounter)
}

/** @internal Exported for opponent policy tests. */
export function pickOpponent(
  player: City,
  rules: SimRules,
  battleSeed: string,
  encounter: { round: number; wins: number },
): OpponentSpec {
  for (const profile of orderProfiles(FALLBACK_PROFILES, battleSeed)) {
    const fixture = createProceduralRival(profile, deriveSeed(battleSeed, `opponent:${profile}`), rules)
    if (!fixture.ok) continue
    const spec: OpponentSpec = {
      city: fixture.city,
      round: encounter.round,
      wins: 0,
      losses: 0,
      origin: { type: 'scripted', agent: 'createProceduralRival', profile },
    }
    if (preparesMatchup(player, spec.city, rules, battleSeed)) return spec
  }
  const minimalSeed = deriveSeed(battleSeed, 'opponent:minimal-hq')
  let minimalRun
  try {
    minimalRun = createRunWithRules(rules, { seed: minimalSeed })
  } catch (error) {
    if (!(error instanceof RunCreationError)) throw error
    throw new Error(MATCHUP_FAILURE, { cause: error })
  }
  const committed = executeCommand(minimalRun, { type: 'commitCity' })
  if (committed.ok) {
    const spec: OpponentSpec = {
      city: committed.run.city,
      round: encounter.round,
      wins: 0,
      losses: 0,
      origin: { type: 'scripted', agent: 'minimal-headquarters' },
    }
    if (preparesMatchup(player, spec.city, rules, battleSeed)) return spec
  }
  throw new Error(MATCHUP_FAILURE)
}

function preparesMatchup(player: City, enemy: City, rules: SimRules, seed: string): boolean {
  return prepareBattle(player, enemy, rules, seed).ok
}

function orderProfiles(
  profiles: readonly ProceduralRivalProfile[],
  battleSeed: string,
): ProceduralRivalProfile[] {
  const rng = createRng(deriveSeed(battleSeed, 'opponent-order'))
  const copy = [...profiles]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng.nextFloat() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}