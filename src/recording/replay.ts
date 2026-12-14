import { NEUTRAL_TERRAIN_VERSION } from '../battlefield/neutral'
import {
  FULL_MAP_COMBAT_RULES_V2,
  FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES,
  isFullMapCombatRules,
  isSandMovementCombatRules,
  isUnitAttackRangesCombatRules,
  PROCEDURAL_COMBAT_RULES,
} from '../config/battlefieldRules'
import type { SnapshotLibrary } from '../persistence/types'
import {
  battleRecordFromFight, canonicalEqual, contentFingerprint, fingerprintBalance, readCityTerritory,
  FULL_MAP_SNAPSHOT_SCHEMA_VERSION, RULES_VERSION, SNAPSHOT_SCHEMA_VERSION, type BattleRecord, type CitySnapshotContent,
} from '../snapshot'
import { SnapshotReferenceError } from '../snapshot/errors'
import {
  BATTLEFIELD_STREAM_VERSION, fullMapVersionForCombatRules,
  FULL_MAP_BATTLEFIELD_VERSION, FULL_MAP_BATTLEFIELD_VERSION_V2, prepareBattle, type ProceduralBattle,
} from '../sim/battlePreparation'
import { proceduralCombatEnabled } from '../sim/battleMode'
import { resolvePreparedSiege, resolveSiege } from '../sim/fight'
import { asGameConfig, prepareRules, type SimRules } from '../sim/rules'
import type { City, FightResult } from '../sim/types'
import { recordBattlefield } from './battlefield'

type ReplayFailureCode =
  | 'missing-battle' | 'missing-config' | 'invalid-config' | 'missing-snapshot' | 'invalid-snapshot'
  | 'unsupported-rules' | 'missing-seed' | 'reconstruction-mismatch' | 'storage-error'

export type ReplayResult =
  | { ok: true; record: BattleRecord; rules: SimRules; player: City; enemy: City; prepared: ProceduralBattle | null; fight: FightResult; progress: { round: number; wins: number; losses: number } }
  | { ok: false; code: ReplayFailureCode; message: string }

function failure(code: ReplayFailureCode, message: string): ReplayResult {
  return { ok: false, code, message }
}

/** Reconstruct from the stored documents and verify both geometry and recorded outcome. */
export async function replayBattle(library: SnapshotLibrary, battleId: string): Promise<ReplayResult> {
  try {
    const record = await library.getBattle(battleId)
    if (!record) return failure('missing-battle', 'The battle is missing from this library.')
    return await reconstruct(library, record)
  } catch (error) {
    if (error instanceof SnapshotReferenceError) return failure(`missing-${error.missing}`, error.message)
    return failure('storage-error', error instanceof Error ? error.message : 'The snapshot library could not be read.')
  }
}

/** Verify an already prepared field and use its resolved fight when one is available. */
export function verifyPreparedReplay(
  record: BattleRecord,
  prepared: ProceduralBattle,
  { replay = true, resolved }: { replay?: boolean; resolved?: FightResult } = {},
): FightResult {
  if (!record.battlefield || !canonicalEqual(recordBattlefield(prepared), record.battlefield)) {
    throw new Error('The reconstructed battlefield differs from the recorded field.')
  }
  const fight = resolved ?? resolvePreparedSiege(prepared, { replay })
  verifyFightSummary(record, fight)
  return fight
}

function verifyFightSummary(record: BattleRecord, fight: FightResult): void {
  if (!canonicalEqual(battleRecordFromFight({ ...record, fight }), record)) {
    throw new Error('The reconstructed combat summary differs from the recorded result.')
  }
}

async function reconstruct(library: SnapshotLibrary, record: BattleRecord): Promise<ReplayResult> {
  const fixed = isFullMapCombatRules(record.rulesVersion)
    || isUnitAttackRangesCombatRules(record.rulesVersion)
    || isSandMovementCombatRules(record.rulesVersion)
  const procedural = fixed || record.rulesVersion === PROCEDURAL_COMBAT_RULES
  const expectedGenerator = fixed
    ? (record.rulesVersion === FULL_MAP_COMBAT_RULES_V2
        || record.rulesVersion === FULL_MAP_V2_ATTACK_RANGES_COMBAT_RULES
        || isSandMovementCombatRules(record.rulesVersion)
      ? FULL_MAP_BATTLEFIELD_VERSION_V2
      : FULL_MAP_BATTLEFIELD_VERSION)
    : BATTLEFIELD_STREAM_VERSION
  const expectedNeutralGenerator = fixed
    ? fullMapVersionForCombatRules(record.rulesVersion)
    : NEUTRAL_TERRAIN_VERSION
  if (procedural) {
    if (record.battlefield?.generator !== expectedGenerator ||
        record.battlefield.neutralGenerator !== expectedNeutralGenerator) {
      return failure('unsupported-rules', 'The recorded battlefield generator is missing or unavailable.')
    }
  } else if (record.battlefield || (record.rulesVersion !== RULES_VERSION && record.rulesVersion !== 'prototype-0.2')) {
    return failure('unsupported-rules', `Replay rules ${record.rulesVersion} are unavailable.`)
  }

  const [balance, playerEntry, enemyEntry] = await Promise.all([
    library.getBalance(record.balanceFingerprint),
    readContent(library, record.playerOccurrenceId),
    readContent(library, record.enemyOccurrenceId),
  ])
  if (!balance) return failure('missing-config', 'The recorded configuration document is missing.')
  if (!playerEntry || !enemyEntry) return failure('missing-snapshot', 'Both recorded city snapshots are required.')
  if ([playerEntry, enemyEntry].some(entry => contentFingerprint(entry.content) !== entry.id)) {
    return failure('invalid-snapshot', 'A stored city body does not match its content fingerprint.')
  }
  const playerContent = playerEntry.content
  const enemyContent = enemyEntry.content
  if ([playerContent, enemyContent].some(content =>
    content.rulesVersion !== record.rulesVersion || content.balanceFingerprint !== record.balanceFingerprint ||
    (procedural && content.schemaVersion !== (fixed ? FULL_MAP_SNAPSHOT_SCHEMA_VERSION : SNAPSHOT_SCHEMA_VERSION)) ||
    (!procedural && content.schemaVersion === FULL_MAP_SNAPSHOT_SCHEMA_VERSION))) {
    return failure('invalid-snapshot', 'City snapshots do not match the recorded rules or configuration.')
  }

  let rules: SimRules
  try {
    if (fingerprintBalance(balance.config) !== record.balanceFingerprint) {
      return failure('invalid-config', 'The stored configuration fingerprint does not match the battle.')
    }
    rules = prepareRules(asGameConfig(balance.config))
  } catch (error) {
    return failure('invalid-config', error instanceof Error ? error.message : 'The stored configuration is invalid.')
  }
  if (procedural
    ? !proceduralCombatEnabled(rules) || rules.territory.procedural?.battlefield.combatRules !== record.rulesVersion
    : rules.territory.mode !== 'legacy') {
    return failure('unsupported-rules', 'The stored configuration does not support the recorded combat rules.')
  }

  const player = readCity(playerContent, rules)
  const enemy = readCity(enemyContent, rules)
  if (!player || !enemy) return failure('invalid-snapshot', 'Exact city territory could not be recovered.')

  let prepared: ProceduralBattle | null = null
  let fight: FightResult
  try {
    if (procedural) {
      if (record.seed === null) return failure('missing-seed', 'This procedural battle has no recorded seed.')
      const result = prepareBattle(player, enemy, rules, record.seed)
      if (!result.ok) return failure('reconstruction-mismatch', result.message)
      if (result.context.mode !== 'procedural') return failure('reconstruction-mismatch', 'Expected a procedural battlefield.')
      prepared = result.context
      fight = verifyPreparedReplay(record, prepared)
    } else {
      fight = resolveSiege(player, enemy, { rules, seed: record.seed ?? undefined, replay: true })
      verifyFightSummary(record, fight)
    }
  } catch (error) {
    return failure('reconstruction-mismatch', error instanceof Error ? error.message : 'The recorded combat could not be reproduced.')
  }
  const { round, wins, losses } = playerContent
  return { ok: true, record, rules, player, enemy, prepared, fight, progress: { round, wins, losses } }
}

async function readContent(library: SnapshotLibrary, id: string) {
  const occurrence = await library.getOccurrence(id)
  if (!occurrence) return null
  const content = await library.getContent(occurrence.contentId)
  return content ? { id: occurrence.contentId, content } : null
}

function readCity(content: CitySnapshotContent, rules: SimRules): City | null {
  const land = readCityTerritory(content, rules.config.grid)
  if (land.status !== 'available' || land.approximate) return null
  return {
    gold: content.gold, nextId: content.nextId, territory: land.territory,
    buildings: content.buildings.map(building => ({
      ...building,
      kind: building.kind as City['buildings'][number]['kind'],
      cells: building.cells.map(cell => ({ ...cell })),
    })),
  }
}
