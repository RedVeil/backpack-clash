import type { SandMovementIntention } from '../sim/sandMovement'
import { resolveSandMovements } from '../sim/sandMovement'
import { openField } from '../sim/sandMovement/testHelpers'
import type { SandCombatBuilding, SandCombatField, SandCombatUnit } from '../sim/sandCombat/types'
import {
  battlefieldFromScenarioCells,
  deserializeSandMemory,
  makeSandField,
  navigationBuilding,
  type PaintedLayout,
  runSandMarch,
  runSandStep,
  serializeSandMemory,
  type SandScenarioPortableInput,
} from './sandFixtureKit'

export type PortableMovementScenarioInput = {
  readonly resolver: 'resolveSandMovements'
  readonly field: { readonly width: number; readonly height: number; readonly tick: number }
  readonly navigation: {
    readonly mode: 'open'
    readonly blockedCells?: readonly { readonly x: number; readonly y: number }[]
  }
  readonly units: readonly PortableMovementIntention[]
}

export type PortableMovementIntention = {
  readonly id: string | number
  readonly side: 0 | 1
  readonly anchor: { readonly x: number; readonly y: number }
  readonly occupiedCells: readonly { readonly x: number; readonly y: number }[]
  readonly movementBudget: number
  readonly candidates: readonly {
    readonly destinationCells: readonly { readonly x: number; readonly y: number }[]
    readonly movementCost: number
  }[]
}

export function serializeMovementIntention(intention: SandMovementIntention): PortableMovementIntention {
  return {
    id: intention.id,
    side: intention.side,
    anchor: intention.anchor,
    occupiedCells: intention.occupiedCells,
    movementBudget: intention.movementBudget,
    candidates: intention.candidates.map((candidate) => ({
      destinationCells: candidate.destinationCells,
      movementCost: candidate.movementCost,
    })),
  }
}

export function openFieldFromMovementInput(input: PortableMovementScenarioInput) {
  const blocked = input.navigation.blockedCells ?? []
  return openField(input.field.width, input.field.height, input.field.tick, blocked)
}

export function intentionsFromMovementInput(input: PortableMovementScenarioInput): SandMovementIntention[] {
  return input.units.map((unit) => ({
    id: unit.id,
    side: unit.side,
    anchor: unit.anchor,
    occupiedCells: unit.occupiedCells,
    movementBudget: unit.movementBudget,
    candidates: unit.candidates.map((candidate) => ({
      destinationCells: candidate.destinationCells,
      movementCost: candidate.movementCost,
    })),
  }))
}

export function replayMovementInput(input: PortableMovementScenarioInput) {
  return resolveSandMovements(openFieldFromMovementInput(input), intentionsFromMovementInput(input))
}

export function summarizeMovementReplay(result: ReturnType<typeof resolveSandMovements>) {
  return {
    accepted: result.accepted,
    occupancySafeguardActivations: result.occupancySafeguardActivations,
    counts: result.counts ?? null,
    invalidReason: result.invalidReason ?? null,
  }
}

export type SandReplayOutcome = {
  readonly trace: readonly (readonly { readonly x: number; readonly y: number }[])[] | null
  readonly finals: Readonly<Record<number, { readonly x: number; readonly y: number }>>
  readonly behaviors: Readonly<Record<number, string>>
  readonly debugByUnitId: Readonly<Record<number, unknown>>
  readonly finalMemory: ReturnType<typeof serializeSandMemory>
}

function unitsFromPortable(units: readonly SandCombatUnit[]): SandCombatUnit[] {
  return units.map((unit) => ({ ...unit }))
}

function buildingsFromPortable(buildings: readonly SandCombatBuilding[]): SandCombatBuilding[] {
  return buildings.map((building) => ({ ...building, cells: building.cells.map((cell) => ({ ...cell })) }))
}

export function reconstructSandScenario(input: SandScenarioPortableInput) {
  const layout = input.paintedLayout as PaintedLayout | undefined
  const map = layout
  ? battlefieldFromScenarioCells(layout, input.battlefield.cells)
  : battlefieldFromScenarioCells(
    {
      playerWidth: Math.floor(input.battlefield.width / 3),
      mapHeight: input.battlefield.height,
      enemyWidth: Math.floor(input.battlefield.width / 3),
      neutralWidth: input.battlefield.width - 2 * Math.floor(input.battlefield.width / 3),
    },
    input.battlefield.cells,
  )
  const buildings = buildingsFromPortable(input.buildings)
  const nav = buildings.filter((building) => building.alive).map((building) => navigationBuilding(map, building))
  const field = makeSandField(map, nav, {
    revision: (input.simulation.combatRevision ?? 3) as 1 | 2 | 3,
    hqBands: input.hqBands as SandCombatField['hqBands'],
    tick: input.simulation.tick,
    forwardRouteMissing: input.simulation.forwardRouteMissing as [boolean, boolean],
    debug: input.simulation.debug ?? false,
  })
  const units = unitsFromPortable(input.units)
  const memory = deserializeSandMemory(input.memory)
  return { field, units, buildings, memory, layout: layout ?? null }
}

export function replaySandScenarioInput(input: SandScenarioPortableInput): SandReplayOutcome {
  const { field, units, buildings, memory } = reconstructSandScenario(input)
  const duration = input.simulation.durationTicks
  if (duration != null && duration > 0) {
    const marched = runSandMarch(field, units, buildings, duration, memory)
    const finals: Record<number, { x: number; y: number }> = {}
    for (const unit of marched.finalUnits) finals[unit.id] = unit.cell
    return {
      trace: marched.trace,
      finals,
      behaviors: {},
      debugByUnitId: {},
      finalMemory: serializeSandMemory(memory),
    }
  }
  const stepped = runSandStep(field, units, buildings, memory)
  const finals: Record<number, { x: number; y: number }> = {}
  for (const [id, cell] of stepped.positions.entries()) finals[id] = cell
  const behaviors: Record<number, string> = {}
  for (const [id, behavior] of stepped.behaviors.entries()) behaviors[id] = behavior
  const debugByUnitId: Record<number, unknown> = {}
  for (const row of stepped.debugUnits ?? []) debugByUnitId[row.id] = row
  return {
    trace: null,
    finals,
    behaviors,
    debugByUnitId,
    finalMemory: serializeSandMemory(memory),
  }
}