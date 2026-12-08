import { rivalForWins } from '../content/rivals'
import type { OpponentSpec } from './recorder'

/**
 * Scripted layouts are not a player run.
 * Round 1 and a 0–0 record keep the same layout one content row.
 * `profile` is the win count that selected the layout. The battle cites the occurrence id.
 */
export function scriptedRivalForWins(wins: number): OpponentSpec {
  const profile = String(Math.max(0, Math.floor(wins)))
  return {
    city: rivalForWins(wins),
    origin: { type: 'scripted', agent: 'rivalForWins', profile },
    round: 1,
    wins: 0,
    losses: 0,
  }
}
