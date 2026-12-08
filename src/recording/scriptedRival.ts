import { rivalForWins } from '../content/rivals'
import type { SimRules } from '../sim/rules'
import type { OpponentSpec } from './recorder'

/** The round being fought, and the wins that select the layout. */
export type ScriptedEncounter = {
  round: number
  wins: number
}

/**
 * The content round is the encounter round.
 * Wins and losses stay 0: a scripted layout has no career, and the player's record is not copied onto it.
 * A later encounter of the same layout is a different content row.
 * `profile` is the win count that selected the layout. The battle cites the occurrence id.
 */
export function scriptedRivalForWins(encounter: ScriptedEncounter, rules?: SimRules): OpponentSpec {
  const profile = String(Math.max(0, Math.floor(encounter.wins)))
  return {
    city: rivalForWins(encounter.wins, rules),
    origin: { type: 'scripted', agent: 'rivalForWins', profile },
    round: encounter.round,
    wins: 0,
    losses: 0,
  }
}
