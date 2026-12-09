import { compactDevelopmentConfig } from '../config'
import type { GameConfig } from '../config'

/**
 * Opt-in development catalogue. The shipped game has no `catalogue` parameter
 * and keeps the legacy table. `?catalogue=compact` is the compact legacy-square
 * document, so the build scene can show irregular footprints without turning on
 * procedural combat.
 */
export function developmentConfig(search: string): GameConfig | undefined {
  const name = new URLSearchParams(search).get('catalogue')
  if (name !== 'compact') return undefined
  return compactDevelopmentConfig()
}
