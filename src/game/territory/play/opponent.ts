import {
  createProceduralRival,
  type ProceduralRivalProfile,
} from '../../../content/proceduralRivals'
import type { CommitInput } from '../../../recording/commit'
import type { BattleSimContext } from '../../../recording/recorder'
import { createRng, deriveSeed } from '../../../sim/rng'
import type { SimRules } from '../../../sim/rules'

const FALLBACK_PROFILES: readonly ProceduralRivalProfile[] = ['mixed', 'economy', 'military', 'defensive']

/** Deterministic opponent order for a battle seed; tries each recipe until one fits. */
export function proceduralOpponentSelector(rules: SimRules): NonNullable<CommitInput['selectOpponent']> {
  return (encounter, battle: BattleSimContext) => {
    const ordered = orderProfiles(FALLBACK_PROFILES, battle.seed)
    const errors: string[] = []
    for (const profile of ordered) {
      const fixture = createProceduralRival(profile, deriveSeed(battle.seed, `opponent:${profile}`), rules)
      if (fixture.ok) {
        return {
          city: fixture.city,
          round: encounter.round,
          wins: 0,
          losses: 0,
          origin: { type: 'scripted', agent: 'createProceduralRival', profile },
        }
      }
      errors.push(`${profile}: ${fixture.message}`)
    }
    throw new Error(
      `No procedural opponent could be built for this battle (${errors.join(' · ')}). `
      + 'Expand or adjust your city, then try Ready again.',
    )
  }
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