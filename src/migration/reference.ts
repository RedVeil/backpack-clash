import { SAND_MOVEMENT_COMBAT_RULES_V2 } from '../config/battlefieldRules'
import { CONFIG_SCHEMA_VERSION } from '../config/version'
import { RNG_ALGORITHM } from '../sim/rng'
import { FULL_MAP_SNAPSHOT_SCHEMA_VERSION, RULES_VERSION } from '../snapshot/version'
import { FULL_MAP_VERSION_V2 } from '../territory/fullMap'

/** Merge commit on main that landed the latest approved sand-movement corrections. */
export const APPROVED_SOURCE_COMMIT = 'e9cb7a8bab76964f2cf26c85a78c2a52d0e1ceb2'

/** Implementation commit for E06.1e.1, the last approved sand-movement change. */
export const APPROVED_IMPLEMENTATION_COMMIT = '845f1648ef2724e182446972fd31b152fc99ebb8'

/**
 * Unmerged E06.1e.2 candidate. Not the fixture source. Recorded so the port
 * does not silently treat lane preservation as approved gameplay.
 */
export const UNMERGED_LANE_COMMIT = 'd84446fabb5cda6b9bdaa5e7d9869bba119ed322'

export const FIXTURE_FORMAT_VERSION = 1 as const

export const APPROVED_REFERENCE = Object.freeze({
  sourceCommit: APPROVED_SOURCE_COMMIT,
  implementationCommit: APPROVED_IMPLEMENTATION_COMMIT,
  rulesVersion: RULES_VERSION,
  combatRules: SAND_MOVEMENT_COMBAT_RULES_V2,
  fullMapVersion: FULL_MAP_VERSION_V2,
  configSchemaVersion: CONFIG_SCHEMA_VERSION,
  snapshotSchemaVersion: FULL_MAP_SNAPSHOT_SCHEMA_VERSION,
  rng: RNG_ALGORITHM,
  fixtureFormatVersion: FIXTURE_FORMAT_VERSION,
})
