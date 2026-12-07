/**
 * Opt-in fight observation. Timers and digests are recorded only.
 * Simulation branches never read them, so enabling a probe does not change outcomes.
 */

export type FlowKind = 'smash' | 'rush' | 'loot' | 'siege'

export const FLOW_KINDS: readonly FlowKind[] = ['smash', 'rush', 'loot', 'siege']

/** Ticks whose pathfinding fields and unit states are stored, plus the final tick. */
export const PATH_SAMPLE_TICKS: readonly number[] = [0, 80, 400]

/** Living units stored in full on each sample. The checksum still covers every unit. */
export const MARKS_PER_SIDE = 8

export type FlowTiming = {
  calls: number
  ms: number
}

export type FlowKindTiming = FlowTiming & {
  sides: [FlowTiming, FlowTiming]
}

export type FightMeter = {
  /** Wall time of the instrumented run. Sampling cost is included. */
  totalMs: number
  ticks: number
  flow: Record<FlowKind, FlowKindTiming>
  /** Tower target picks plus unit nearest-foe searches. Excludes attack-slot scans. */
  targetingMs: number
  targetingCalls: number
  /** Tick-loop assignAttackSlots only. Replay snapshots are not included. */
  attackSlotsMs: number
  attackSlotsCalls: number
}

export type BuildingDeath = {
  id: string
  side: 0 | 1
  kind: string
  /** Tick index when the building's hp reached 0. */
  tick: number
}

export type FlowDigest = {
  kind: FlowKind
  side: 0 | 1
  checksum: number
  reachable: number
}

export type UnitMarkSample = {
  side: 0 | 1
  /** Index among living units of this side, in simulation array order. */
  index: number
  kind: string
  order: string
  x: number
  y: number
  hp: number
  intent: string
  /** Flow layer used after the tick, or null when the unit is hunting. */
  flow: FlowKind | null
  nextX: number
  nextY: number
  /** -1 when the tile has no finite flow distance. */
  dist: number
}

export type TickSample = {
  tick: number
  /** Fields that directed movement this tick (contact-blocked when inside the loop). */
  directed: FlowDigest[]
  /** Fields after this tick's destruction rebuild. Same as directed when nothing died. */
  settled: FlowDigest[]
  rebuiltAfterDeaths: boolean
  playerUnits: number
  enemyUnits: number
  /** All units still in the array, including those reduced to 0 hp this tick. */
  unitChecksum: number
  marks: UnitMarkSample[]
}

export type FightObservation = {
  meter: FightMeter
  /** [player, enemy] fight gold after the last tick. */
  endGold: [number, number]
  deaths: BuildingDeath[]
  samples: TickSample[]
}

export type Probe = {
  observation: FightObservation
}

function emptyTiming(): FlowTiming {
  return { calls: 0, ms: 0 }
}

function emptyKindTiming(): FlowKindTiming {
  return { calls: 0, ms: 0, sides: [emptyTiming(), emptyTiming()] }
}

export function emptyMeter(): FightMeter {
  return {
    totalMs: 0,
    ticks: 0,
    flow: {
      smash: emptyKindTiming(),
      rush: emptyKindTiming(),
      loot: emptyKindTiming(),
      siege: emptyKindTiming(),
    },
    targetingMs: 0,
    targetingCalls: 0,
    attackSlotsMs: 0,
    attackSlotsCalls: 0,
  }
}

export function createProbe(): Probe {
  return {
    observation: {
      meter: emptyMeter(),
      endGold: [0, 0],
      deaths: [],
      samples: [],
    },
  }
}

export function noteFlow(meter: FightMeter, kind: FlowKind, side: 0 | 1, ms: number) {
  const row = meter.flow[kind]
  row.calls += 1
  row.ms += ms
  const sideRow = row.sides[side]
  sideRow.calls += 1
  sideRow.ms += ms
}

/** FNV-1a over the 32-bit two's-complement bits of `value`. */
export function fnv32(hash: number, value: number): number {
  let h = hash >>> 0
  const bits = value | 0
  h = Math.imul(h ^ (bits & 0xff), 16777619) >>> 0
  h = Math.imul(h ^ ((bits >>> 8) & 0xff), 16777619) >>> 0
  h = Math.imul(h ^ ((bits >>> 16) & 0xff), 16777619) >>> 0
  h = Math.imul(h ^ ((bits >>> 24) & 0xff), 16777619) >>> 0
  return h
}

export function hashText(hash: number, text: string): number {
  let h = hash >>> 0
  for (let i = 0; i < text.length; i++) h = fnv32(h, text.charCodeAt(i))
  return h
}

const UNREACHABLE = 1_000_000_000

export function digestFlow(
  dist: Int32Array,
  nextX: Int16Array,
  nextY: Int16Array,
  aroundX: Int16Array,
  aroundY: Int16Array,
): { checksum: number; reachable: number } {
  let hash = 2166136261
  let reachable = 0
  for (let i = 0; i < dist.length; i++) {
    const distance = dist[i]!
    if (distance < UNREACHABLE) reachable += 1
    hash = fnv32(hash, distance)
    hash = fnv32(hash, nextX[i]!)
    hash = fnv32(hash, nextY[i]!)
    hash = fnv32(hash, aroundX[i]!)
    hash = fnv32(hash, aroundY[i]!)
  }
  return { checksum: hash, reachable }
}
