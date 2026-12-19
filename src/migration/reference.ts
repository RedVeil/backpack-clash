import { SAND_MOVEMENT_COMBAT_RULES_V3 } from '../config/battlefieldRules'
import { CONFIG_SCHEMA_VERSION } from '../config/version'
import { RNG_ALGORITHM } from '../sim/rng'
import { FULL_MAP_SNAPSHOT_SCHEMA_VERSION, RULES_VERSION } from '../snapshot/version'
import { FULL_MAP_VERSION_V2 } from '../territory/fullMap'

/** Merge commit on main that landed E06.1e.2 sand-movement v3. */
export const APPROVED_SOURCE_COMMIT = '1fa0a0aecaf0298cac29ca2117be360e8c7ac3ec'

/** Implementation commit for E06.1e.2 lane preservation and conditional HQ attraction. */
export const APPROVED_IMPLEMENTATION_COMMIT = 'd84446fabb5cda6b9bdaa5e7d9869bba119ed322'

/** Self-contained sand scenarios and expanded lane regression set. */
export const FIXTURE_FORMAT_VERSION = 2 as const

export const APPROVED_REFERENCE = Object.freeze({
  sourceCommit: APPROVED_SOURCE_COMMIT,
  implementationCommit: APPROVED_IMPLEMENTATION_COMMIT,
  rulesVersion: RULES_VERSION,
  combatRules: SAND_MOVEMENT_COMBAT_RULES_V3,
  fullMapVersion: FULL_MAP_VERSION_V2,
  configSchemaVersion: CONFIG_SCHEMA_VERSION,
  snapshotSchemaVersion: FULL_MAP_SNAPSHOT_SCHEMA_VERSION,
  rng: RNG_ALGORITHM,
  fixtureFormatVersion: FIXTURE_FORMAT_VERSION,
})