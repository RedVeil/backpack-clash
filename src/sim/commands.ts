import { battleModeSupported, proceduralCombatEnabled } from './battleMode'
import type { Facing } from '../balance'
import { validateConfig } from '../config/validate'
import type { GameConfig } from '../config/types'
import { commitParcels } from '../territory'
import { isHeadquartersKind, isMilitaryKind, requireBuilding } from './catalog'
import { authoredOutput, buildingOutput, facingIssue, firstOutputIssue, hasAuthoredOutput, outputCell, type FacingIssue } from './facing'
import { RunCreationError } from './land'
import { constructionBlock, type LandBlockCode } from './landCheck'
import { isLandCommand, landParameterIssue, runLandCommand } from './landCommands'
import type { LandCommand, LandRejectionCode } from './landCommands'
import {
  boundsOf,
  cellsFor,
  facingAt,
  footprintIssue,
  lockAllBuildings,
  moveBuilding,
  moveFee,
  placeBuilding,
  setFacing,
} from './placement'
import { battleSeed, parseSeedState } from './rng'
import { applyFightResult, beginBuildPhase, createRun, type CreateRunOptions } from './run'
import { isShopKind } from './shop'
import type { Cell, FightResult, PlacedBuilding, RunState } from './types'
import { upgradeBuilding, upgradeOptions } from './upgrade'

/**
 * Stable rejection codes. Messages are explanations; callers branch on `code`.
 * The contract is docs/architecture/COMMANDS.md.
 */
export type RejectionCode =
  | 'run-complete'
  | 'wrong-phase'
  | 'not-shop-kind'
  | 'insufficient-gold'
  | 'out-of-bounds'
  | 'overlap'
  | 'unknown-building'
  | 'immovable'
  | 'not-military'
  | 'output-blocked'
  | 'output-out-of-bounds'
  | 'unknown-upgrade'
  | 'already-settled'
  | 'invalid-coordinate'
  | 'invalid-rotation'
  | 'invalid-facing'
  | 'invalid-config'
  | 'invalid-seed'
  | 'invalid-run-key'
  | 'stale-battle'
  | 'invalid-battle'
  | 'output-impassable'
  | 'output-direction-fixed'
  | 'footprint-changed'
  | 'unsupported-mode'
  | 'run-creation-failed'
  | LandBlockCode
  | LandRejectionCode

export type { BuyParcelCommand, ClearTerrainCommand, LandCommand, RepositionParcelCommand, RerollLandMarketCommand } from './landCommands'

export type PlaceBuildingCommand = {
  type: 'placeBuilding'
  kind: string
  x: number
  y: number
  /** Omitted means 0, the same default as `placeBuilding`. */
  rot?: 0 | 1 | 2 | 3
  /** Omitted means east (0). */
  facing?: Facing
}

export type MoveBuildingCommand = {
  type: 'moveBuilding'
  buildingId: string
  x: number
  y: number
  rot: 0 | 1 | 2 | 3
}

export type SetOutputDirectionCommand = {
  type: 'setOutputDirection'
  buildingId: string
  facing: Facing
}

export type UpgradeBuildingCommand = {
  type: 'upgradeBuilding'
  buildingId: string
  into: string
}

export type StartRunCommand = {
  type: 'startRun'
  config?: GameConfig
  seed?: string
  /** Distinguishes this run from another run that uses the same seed. */
  runKey?: string
}

export type GameplayCommand =
  | PlaceBuildingCommand
  | MoveBuildingCommand
  | SetOutputDirectionCommand
  | UpgradeBuildingCommand
  | { type: 'commitCity' }
  | { type: 'beginBattle'; recordId?: string | null }
  | { type: 'applyBattleResult'; fight: FightResult; battleId: string }
  | { type: 'beginBuildPhase' }
  | StartRunCommand
  | LandCommand

/**
 * A quote. `goldDelta` is negative when the action spends gold, zero when it is free,
 * and null when there is nothing to quote. No current action refunds gold.
 * `buildingId` on a purchase is the id execution would assign. It is not reserved.
 */
export type CommandPreview = {
  legal: boolean
  code: RejectionCode | null
  message: string | null
  goldDelta: number | null
  buildingId: string | null
  footprint: readonly Cell[] | null
  output: Cell | null
}

export type CommandSuccess = {
  ok: true
  run: RunState
  preview: CommandPreview
}

export type CommandRejection = {
  ok: false
  run: RunState
  code: RejectionCode
  message: string
  preview: CommandPreview
}

export type CommandResult = CommandSuccess | CommandRejection

type Quote = {
  goldDelta?: number | null
  buildingId?: string | null
  footprint?: readonly Cell[] | null
  output?: Cell | null
}

export function evaluateCommand(run: RunState, command: GameplayCommand): CommandPreview {
  const shape = parameterIssue(command)
  if (shape) return shape
  switch (command.type) {
    case 'placeBuilding':
      return evaluatePlace(run, command)
    case 'moveBuilding':
      return evaluateMove(run, command)
    case 'setOutputDirection':
      return evaluateFacing(run, command)
    case 'upgradeBuilding':
      return evaluateUpgrade(run, command)
    case 'commitCity':
      return evaluateCommit(run)
    case 'beginBattle':
      return evaluateBeginBattle(run, command.recordId ?? null)
    case 'applyBattleResult':
      return evaluateApply(run, command)
    case 'beginBuildPhase':
      return evaluateBeginBuild(run)
    case 'startRun':
      return evaluateStart(command)
    case 'buyTile':
    case 'buyParcel':
    case 'repositionParcel':
    case 'clearTerrain':
    case 'rerollLandMarket':
      return evaluateLand(run, command)
  }
}

/** Identity of the battle `commitCity` opens. Recording and settlement both name it. */
export function battleCommitmentId(runKey: string, seed: string, round: number): string {
  return JSON.stringify([runKey, seed, round])
}

/**
 * Apply `command` to `run`. A rejection returns the same `run` reference.
 * A preview does not authorize this call; the checks run again.
 */
export function executeCommand(run: RunState, command: GameplayCommand): CommandResult {
  const preview = evaluateCommand(run, command)
  if (!preview.legal || preview.code) {
    return {
      ok: false,
      run,
      code: preview.code ?? 'wrong-phase',
      message: preview.message ?? 'The command was rejected.',
      preview,
    }
  }
  try {
    return { ok: true, run: applyCommand(run, command), preview }
  } catch (error) {
    if (command.type !== 'startRun') throw error
    if (error instanceof RunCreationError) {
      const failed = rejection('run-creation-failed', error.message, {})
      return { ok: false, run, code: 'run-creation-failed', message: error.message, preview: failed }
    }
    const failed = evaluateStart(command)
    if (failed.legal || !failed.code || !failed.message) throw error
    return { ok: false, run, code: failed.code, message: failed.message, preview: failed }
  }
}

/** Catalogue price, or null when `kind` is not a shop building in these rules. */
export function shopPrice(rules: RunState['rules'], kind: string): number | null {
  if (!isShopKind(kind, rules)) return null
  return requireBuilding(rules, kind).cost
}

/** Gold check used by the shop buttons. Placement legality is a separate command. */
export function canAffordShopPrice(run: RunState, kind: string): boolean {
  const price = shopPrice(run.rules, kind)
  return price !== null && run.city.gold >= price
}

function applyCommand(run: RunState, command: GameplayCommand): RunState {
  switch (command.type) {
    case 'placeBuilding':
      return applyPlace(run, command)
    case 'moveBuilding':
      return applyMove(run, command)
    case 'setOutputDirection':
      return applyFacing(run, command)
    case 'upgradeBuilding':
      return applyUpgrade(run, command)
    case 'commitCity':
      return lockedCommit(run)
    case 'beginBattle':
      return { ...run, phase: 'battle' }
    case 'applyBattleResult':
      return {
        ...applyFightResult(run, command.fight), phase: 'settled',
        ...(run.commitment?.procedural ? { commitment: { ...run.commitment, procedural: undefined } } : {}),
      }
    case 'beginBuildPhase':
      return beginBuildPhase(run)
    case 'startRun':
      return startRun(command)
    case 'buyTile':
    case 'buyParcel':
    case 'repositionParcel':
    case 'clearTerrain':
    case 'rerollLandMarket':
      return applyLand(run, command)
  }
}

function lockedCommit(run: RunState): RunState {
  return {
    ...run,
    city: commitTerritory(lockAllBuildings(run.city), run),
    phase: 'committed',
    commitment: {
      id: battleCommitmentId(run.runKey, run.seed, run.round),
      round: run.round,
      seed: run.seed,
      recordId: null,
    },
  }
}

/** Procedural parcels become permanent with the city. A legacy territory is already committed and stays as it is. */
function commitTerritory(city: RunState['city'], run: RunState): RunState['city'] {
  if (run.rules.territory.mode === 'legacy') return city
  return { ...city, territory: commitParcels(city.territory) }
}

function startRun(command: StartRunCommand): RunState {
  const options: CreateRunOptions = {}
  if (command.config) options.config = command.config
  if (command.seed) options.seed = command.seed
  if (command.runKey) options.runKey = command.runKey
  return beginBuildPhase(createRun(options))
}

function applyPlace(run: RunState, command: PlaceBuildingCommand): RunState {
  const rot = command.rot ?? 0
  const facing = command.facing ?? 0
  if (!isShopKind(command.kind, run.rules)) throw new Error('placeBuilding rejected a shop kind evaluate accepted.')
  const placed = placeBuilding(run.city, command.kind, command.x, command.y, rot, facing, run.rules)
  if (!placed.ok) throw new Error(`placeBuilding rejected a command evaluate accepted: ${placed.reason}`)
  return { ...run, city: placed.city }
}

function applyMove(run: RunState, command: MoveBuildingCommand): RunState {
  const moved = moveBuilding(run.city, command.buildingId, command.x, command.y, command.rot, run.rules)
  if (!moved.ok) throw new Error(`moveBuilding rejected a command evaluate accepted: ${moved.reason}`)
  return { ...run, city: moved.city }
}

function applyFacing(run: RunState, command: SetOutputDirectionCommand): RunState {
  const next = setFacing(run.city, command.buildingId, command.facing)
  if (!next) throw new Error('setFacing rejected a command evaluate accepted.')
  return { ...run, city: next }
}

function applyUpgrade(run: RunState, command: UpgradeBuildingCommand): RunState {
  const next = upgradeBuilding(run.city, command.buildingId, command.into as PlacedBuilding['kind'], run.rules)
  if (!next) throw new Error('upgradeBuilding rejected a command evaluate accepted.')
  return { ...run, city: next }
}

function evaluateLand(run: RunState, command: LandCommand): CommandPreview {
  const closed = buildClosed(run)
  if (closed) return closed
  const outcome = runLandCommand(run, command)
  const quote: Quote = { goldDelta: outcome.quote.goldDelta, footprint: outcome.quote.footprint }
  return outcome.ok ? legal(quote) : rejection(outcome.code, outcome.message, quote)
}

function applyLand(run: RunState, command: LandCommand): RunState {
  const outcome = runLandCommand(run, command)
  if (!outcome.ok) throw new Error(`${command.type} was rejected after evaluate accepted it: ${outcome.code}`)
  return outcome.run
}

function evaluatePlace(run: RunState, command: PlaceBuildingCommand): CommandPreview {
  const closed = buildClosed(run)
  if (closed) return closed
  const rot = command.rot ?? 0
  if (!isShopKind(command.kind, run.rules)) {
    return rejection('not-shop-kind', 'Only shop buildings can be bought.', {})
  }
  const facing = facingAt(command.kind, rot, command.facing ?? 0, run.rules)
  const cost = requireBuilding(run.rules, command.kind).cost
  const cells = cellsFor(command.kind, command.x, command.y, rot, run.rules)
  const output = militaryOutput(run, command.kind, cells, rot, facing)
  const quote: Quote = {
    goldDelta: -cost,
    buildingId: `${command.kind}-${run.city.nextId}`,
    footprint: cells,
    output,
  }
  // The build scene checks the output before it calls placeBuilding.
  // placeBuilding itself still accepts a blocked door. Match the scene.
  const door = doorIssue(run, command.kind, cells, rot, facing)
  if (door) return rejection(door.code, door.message, quote)
  if (run.city.gold < cost) return rejection('insufficient-gold', 'Not enough gold.', quote)
  return footprintRejection(run, command.kind, cells, undefined, quote)
}

function evaluateMove(run: RunState, command: MoveBuildingCommand): CommandPreview {
  const closed = buildClosed(run)
  if (closed) return closed
  const current = findBuilding(run, command.buildingId)
  if (!current) return rejection('unknown-building', `No building has id ${command.buildingId}.`, {})
  const cells = cellsFor(current.kind, command.x, command.y, command.rot, run.rules)
  const output = militaryOutput(run, current.kind, cells, command.rot, facingAt(current.kind, command.rot, current.facing, run.rules))
  const fee = current.locked ? moveFee(current.kind, run.rules) : 0
  const quote: Quote = { goldDelta: -fee, buildingId: current.id, footprint: cells, output }
  // The build scene never starts a move on the keep. moveBuilding itself would.
  if (isHeadquartersKind(current.kind)) {
    return rejection('immovable', 'The headquarters cannot be moved.', quote)
  }
  const fit = footprintRejection(run, current.kind, cells, current.id, quote)
  if (!fit.legal) return fit
  if (run.city.gold < fee) return rejection('insufficient-gold', 'Not enough gold.', quote)
  return legal(quote)
}

function evaluateFacing(run: RunState, command: SetOutputDirectionCommand): CommandPreview {
  const closed = buildClosed(run)
  if (closed) return closed
  const current = findBuilding(run, command.buildingId)
  if (!current) return rejection('unknown-building', `No building has id ${command.buildingId}.`, {})
  const cells = current.cells
  const authored = authoredOutput(current, run.rules)
  const output = authored ? authored.cell : outputCell({ cells, facing: command.facing })
  const quote: Quote = { goldDelta: 0, buildingId: current.id, footprint: cells, output }
  if (!isMilitaryKind(run.rules, current.kind)) {
    return rejection('not-military', 'Only military buildings have an output direction.', quote)
  }
  if (hasAuthoredOutput(current.kind, run.rules)) {
    return rejection('output-direction-fixed', 'This building turns its output with its rotation. Rotate the building instead.', quote)
  }
  const issue = facingIssue(run.city, current, command.facing, run.rules)
  if (issue) return facingRejection(issue, quote)
  return legal(quote)
}

function evaluateUpgrade(run: RunState, command: UpgradeBuildingCommand): CommandPreview {
  const closed = buildClosed(run)
  if (closed) return closed
  const current = findBuilding(run, command.buildingId)
  if (!current) return rejection('unknown-building', `No building has id ${command.buildingId}.`, {})
  const option = upgradeOptions(current.kind, run.rules).find((row) => row.into === command.into)
  const output = militaryOutput(run, current.kind, current.cells, current.rot, current.facing)
  if (!option) {
    return rejection('unknown-upgrade', 'That building cannot specialize into that kind.', {
      buildingId: current.id,
      footprint: current.cells,
      output,
    })
  }
  const quote: Quote = {
    goldDelta: -option.cost,
    buildingId: current.id,
    footprint: current.cells,
    output,
  }
  const into = option.into as PlacedBuilding['kind']
  const sameFootprint =
    sameCells(cellsFor(into, current.x, current.y, current.rot, run.rules), current.cells) &&
    facingAt(into, current.rot, current.facing, run.rules) === current.facing
  if (!sameFootprint) {
    return rejection('footprint-changed', 'A specialization keeps the footprint of the building it replaces.', quote)
  }
  if (run.rules.territory.mode === 'procedural') {
    const block = constructionBlock(run.city.territory, option.into, current.cells, run.rules)
    if (block) return rejection(block.code, landBlockMessage(block.code), quote)
  }
  if (run.city.gold < option.cost) return rejection('insufficient-gold', 'Not enough gold.', quote)
  return legal(quote)
}

function evaluateCommit(run: RunState): CommandPreview {
  if (run.over) return rejection('run-complete', 'The run is over.', {})
  if (run.phase !== 'build') return wrongPhase(run)
  const issue = firstOutputIssue(run.city, run.rules)
  if (!issue) return legal({ goldDelta: 0 })
  const building = findBuilding(run, issue.buildingId)
  const output = building ? buildingOutput(building, run.rules) : null
  const quote: Quote = { goldDelta: 0, buildingId: issue.buildingId, output }
  return facingRejection(issue.issue, quote)
}

function facingRejection(issue: FacingIssue, quote: Quote): CommandPreview {
  const found = outputProblem(issue)
  return rejection(found.code, found.message, quote)
}

function outputProblem(issue: FacingIssue): { code: 'output-blocked' | 'output-out-of-bounds' | 'output-impassable'; message: string } {
  if (issue === 'occupied') return { code: 'output-blocked', message: 'The output tile is occupied.' }
  if (issue === 'impassable') return { code: 'output-impassable', message: 'The output tile is terrain units cannot walk on.' }
  if (issue === 'unowned') return { code: 'output-out-of-bounds', message: 'The output tile is outside your territory.' }
  return { code: 'output-out-of-bounds', message: 'The output tile is out of bounds.' }
}

function evaluateBeginBattle(run: RunState, recordId: string | null): CommandPreview {
  if (run.over) return rejection('run-complete', 'The run is over.', {})
  if (run.phase !== 'committed' || !run.commitment) return wrongPhase(run)
  if (!battleModeSupported(run.rules, run.city)) return unsupportedBattle()
  if (proceduralCombatEnabled(run.rules)) {
    const battle = run.commitment.procedural
    if (!battle || battle.prepared.rules !== run.rules || battle.recordId !== recordId ||
        run.commitment.id !== battleCommitmentId(run.runKey, run.seed, run.round) ||
        battle.prepared.seed !== battleSeed(run.seed, run.round)) {
      return rejection('stale-battle', 'A recording for the current prepared battlefield is required.', {})
    }
  }
  if (recordId !== run.commitment.recordId) {
    return rejection('stale-battle', 'That recording is not the committed battle.', {})
  }
  return legal({ goldDelta: 0 })
}

function evaluateApply(run: RunState, command: { fight: FightResult; battleId: string }): CommandPreview {
  if (run.phase === 'settled') return rejection('already-settled', 'The battle result was already applied.', {})
  if (run.over) return rejection('run-complete', 'The run is over.', {})
  if (!battleModeSupported(run.rules, run.city)) return unsupportedBattle()
  if (run.phase !== 'battle') return wrongPhase(run)
  if (!run.commitment || command.battleId !== run.commitment.id || run.commitment.round !== run.round || run.commitment.seed !== run.seed) {
    return rejection('stale-battle', 'That battle result is not the current battle.', {})
  }
  if (proceduralCombatEnabled(run.rules) && run.commitment.procedural?.fight !== command.fight) {
    return rejection('stale-battle', 'That fight did not resolve the current prepared battlefield.', {})
  }
  if (!isFightResult(command.fight)) {
    return rejection('invalid-battle', 'The battle result is not a fight.', {})
  }
  return legal({})
}

function evaluateStart(command: StartRunCommand): CommandPreview {
  if (command.config !== undefined) {
    const issues = validateConfig(command.config)
    const first = issues[0]
    if (first) return rejection('invalid-config', first.message, {})
  }
  if (command.seed !== undefined && !isSeed(command.seed)) {
    return rejection('invalid-seed', 'Seed must look like mulberry32-1:<uint32>.', {})
  }
  if (command.runKey !== undefined && !isRunKey(command.runKey)) {
    return rejection('invalid-run-key', 'Run key must be a non-empty string without control characters.', {})
  }
  return legal({})
}

function evaluateBeginBuild(run: RunState): CommandPreview {
  if (run.phase === 'committed' || run.phase === 'battle') return wrongPhase(run)
  return legal({ goldDelta: 0 })
}

function landBlockMessage(code: LandBlockCode): string {
  switch (code) {
    case 'not-owned':
      return 'The footprint covers land you do not own.'
    case 'needs-clearing':
      return 'The footprint covers forest that must be cleared first.'
    case 'terrain-blocked':
      return 'The footprint covers terrain that cannot be built on.'
    case 'terrain-not-allowed':
      return 'This building cannot be built on that terrain.'
  }
}

function footprintRejection(
  run: RunState,
  kind: string,
  cells: readonly Cell[],
  ignoreId: string | undefined,
  quote: Quote,
): CommandPreview {
  const blocked = footprintIssue(run.city.buildings, cells, run.rules, ignoreId, { territory: run.city.territory, kind })
  if (blocked === 'bounds') return rejection('out-of-bounds', 'The footprint is out of bounds.', quote)
  if (blocked === 'overlap') return rejection('overlap', 'The footprint overlaps another building.', quote)
  if (blocked) return rejection(blocked, landBlockMessage(blocked), quote)
  return legal(quote)
}

function doorIssue(
  run: RunState,
  kind: string,
  cells: readonly Cell[],
  rot: 0 | 1 | 2 | 3,
  facing: Facing,
): { code: 'output-blocked' | 'output-out-of-bounds' | 'output-impassable'; message: string } | null {
  if (!isMilitaryKind(run.rules, kind)) return null
  const box = boundsOf(cells)
  const probe: PlacedBuilding = {
    id: 'preview',
    kind: kind as PlacedBuilding['kind'],
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rot,
    facing,
    cells: [...cells],
    scarred: false,
    locked: false,
  }
  const issue = facingIssue(run.city, probe, facing, run.rules)
  return issue ? outputProblem(issue) : null
}

function militaryOutput(run: RunState, kind: string, cells: readonly Cell[], rot: 0 | 1 | 2 | 3, facing: Facing): Cell | null {
  if (!isMilitaryKind(run.rules, kind)) return null
  return buildingOutput({ kind, rot, cells, facing }, run.rules)
}

function sameCells(a: readonly Cell[], b: readonly Cell[]): boolean {
  return a.length === b.length && a.every((cell, index) => cell.x === b[index]!.x && cell.y === b[index]!.y)
}

function findBuilding(run: RunState, id: string): PlacedBuilding | null {
  return run.city.buildings.find((building) => building.id === id) ?? null
}

function parameterIssue(command: GameplayCommand): CommandPreview | null {
  if (isLandCommand(command)) {
    const issue = landParameterIssue(command)
    return issue ? rejection(issue.code, issue.message, {}) : null
  }
  if (command.type === 'placeBuilding' || command.type === 'moveBuilding') {
    if (!isCellCoordinate(command.x) || !isCellCoordinate(command.y)) {
      return rejection('invalid-coordinate', 'Coordinates must be integers.', {})
    }
  }
  if (command.type === 'moveBuilding' || (command.type === 'placeBuilding' && command.rot !== undefined)) {
    if (!isRotation(command.rot)) return rejection('invalid-rotation', 'Rotation must be 0, 1, 2, or 3.', {})
  }
  if (command.type === 'setOutputDirection' || (command.type === 'placeBuilding' && command.facing !== undefined)) {
    if (!isFacingValue(command.facing)) return rejection('invalid-facing', 'Facing must be 0, 1, 2, or 3.', {})
  }
  if (command.type === 'applyBattleResult' && typeof command.battleId !== 'string') {
    return rejection('stale-battle', 'That battle result is not the current battle.', {})
  }
  if (command.type === 'beginBattle' && command.recordId !== undefined && command.recordId !== null && typeof command.recordId !== 'string') {
    return rejection('stale-battle', 'That recording is not the committed battle.', {})
  }
  return null
}

function isCellCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function isRotation(value: unknown): value is 0 | 1 | 2 | 3 {
  return value === 0 || value === 1 || value === 2 || value === 3
}

function isFacingValue(value: unknown): value is Facing {
  return value === 0 || value === 1 || value === 2 || value === 3
}

function isRunKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f]/.test(value)
}

function isSeed(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    parseSeedState(value)
    return true
  } catch {
    return false
  }
}

function isFightResult(value: unknown): value is FightResult {
  if (!value || typeof value !== 'object') return false
  const fight = value as FightResult
  return (
    (fight.outcome === 'win' || fight.outcome === 'loss' || fight.outcome === 'draw') &&
    Number.isFinite(fight.playerEndGold) &&
    Number.isFinite(fight.loot) &&
    Number.isFinite(fight.duration)
  )
}

function buildClosed(run: RunState): CommandPreview | null {
  if (run.over) return rejection('run-complete', 'The run is over.', {})
  if (run.phase !== 'build') return wrongPhase(run)
  return null
}

function unsupportedBattle(): CommandPreview {
  return rejection('unsupported-mode', 'Battles are not available in procedural territory mode yet.', {})
}

function wrongPhase(run: RunState): CommandPreview {
  return rejection('wrong-phase', `That action is not available during ${run.phase}.`, {})
}

function rejection(code: RejectionCode, message: string, quote: Quote): CommandPreview {
  return {
    legal: false,
    code,
    message,
    goldDelta: quote.goldDelta ?? null,
    buildingId: quote.buildingId ?? null,
    footprint: quote.footprint ?? null,
    output: quote.output ?? null,
  }
}

function legal(quote: Quote): CommandPreview {
  return {
    legal: true,
    code: null,
    message: null,
    goldDelta: quote.goldDelta ?? null,
    buildingId: quote.buildingId ?? null,
    footprint: quote.footprint ?? null,
    output: quote.output ?? null,
  }
}
