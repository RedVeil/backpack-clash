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

/**
 * Why a stored field could not be reused.
 * `cold` is the first build. `topology` is occupancy, goals, or traversal cost.
 * `contact-mask` is smash-only and means the blocked tiles changed.
 * `loot-targets` means loot stopped using its own goals and followed smash.
 */
export type InvalidationReason = 'cold' | 'topology' | 'contact-mask' | 'loot-targets'

export const INVALIDATION_REASONS: readonly InvalidationReason[] = [
  'cold',
  'topology',
  'contact-mask',
  'loot-targets',
]

export type FlowTiming = {
  /** Dijkstra builds. A cache hit is not a call. */
  calls: number
  ms: number
  hits: number
  misses: number
}

export type FlowKindTiming = FlowTiming & {
  invalidations: Record<InvalidationReason, number>
  sides: [FlowTiming, FlowTiming]
}

export type RangedTiming = {
  /** Entire tower target search, including sight queries. */
  targetingMs: number
  /** Living opposing unit candidates scanned on ready procedural tower pulses. */
  candidates: number
  frontageRejected: number
  rangeRejected: number
  preferenceRejected: number
  losCalls: number
  losMs: number
  terrainBlocked: number
  buildingBlocked: number
  invalidEndpoints: number
  shots: number
}

export type FightMeter = {
  /** Wall time of the instrumented run. Sampling cost is included. */
  totalMs: number
  ticks: number
  flow: Record<FlowKind, FlowKindTiming>
  /** Tower target picks plus unit nearest-foe searches. Excludes attack-slot scans. */
  targetingMs: number
  targetingCalls: number
  ranged: RangedTiming
  /** Movement planning and resolution, including engagement queries and strikes. */
  movementMs: number
  /** Tick-loop assignAttackSlots only. Replay snapshots are not included. */
  attackSlotsMs: number
  attackSlotsCalls: number
  /** Revision checks, contact-mask fills, and mask compares. Excludes Dijkstra. */
  cacheCheckMs: number
  invalidations: Record<InvalidationReason, number>
  /** Times loot was pointed at the current smash field instead of running Dijkstra. */
  lootFallbackSyncs: number
  lootFallbackSides: [number, number]
  /** Contact mask returned to empty and the unblocked smash field was restored. */
  emptyMaskRestores: number
  /** Occupancy generations for this battle, including the opening paint. */
  topologyRevision: number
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
  /** Normal-speed tile budget, sampled by the prepared movement harness. */
  moveBudget?: number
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

export type SandCombatReport = {
  successfulSteps: number
  rejectedIntentions: number
  stationaryBlockers: number
  contestedDestinations: number
  alternativeMovements: number
  dependencyLinks: number
  resolverPasses: number
  occupancySafeguardActivations: number
  atomicExecutionFailures: number
  targetDeprioritizations: number
  trappedExcluded: number
  excludedSpawns: number
  missingForwardRoutes: number
  maskRegenerations: number
  aggroMs: number
  movementMs: number
  maskMs: number
}

export type FightObservation = {
  meter: FightMeter
  geometry: { width: number; height: number; costScale: number }
  /** [player, enemy] fight gold after the last tick. */
  endGold: [number, number]
  deaths: BuildingDeath[]
  samples: TickSample[]
  /** Present for sand-inspired combat. Historical observations omit it. */
  sand?: SandCombatReport
}

export type Probe = {
  observation: FightObservation
}

function emptyReasons(): Record<InvalidationReason, number> {
  return { cold: 0, topology: 0, 'contact-mask': 0, 'loot-targets': 0 }
}

function emptyTiming(): FlowTiming {
  return { calls: 0, ms: 0, hits: 0, misses: 0 }
}

function emptyKindTiming(): FlowKindTiming {
  return { calls: 0, ms: 0, hits: 0, misses: 0, invalidations: emptyReasons(), sides: [emptyTiming(), emptyTiming()] }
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
    ranged: {
      targetingMs: 0, candidates: 0, frontageRejected: 0, rangeRejected: 0, preferenceRejected: 0,
      losCalls: 0, losMs: 0, terrainBlocked: 0, buildingBlocked: 0, invalidEndpoints: 0, shots: 0,
    },
    movementMs: 0,
    attackSlotsMs: 0,
    attackSlotsCalls: 0,
    cacheCheckMs: 0,
    invalidations: emptyReasons(),
    lootFallbackSyncs: 0,
    lootFallbackSides: [0, 0],
    emptyMaskRestores: 0,
    topologyRevision: 0,
  }
}

export function createProbe(): Probe {
  return {
    observation: {
      meter: emptyMeter(),
      geometry: { width: 0, height: 0, costScale: 1 },
      endGold: [0, 0],
      deaths: [],
      samples: [],
    },
  }
}

export function noteFlow(
  meter: FightMeter,
  kind: FlowKind,
  side: 0 | 1,
  ms: number,
  reason: InvalidationReason,
) {
  const row = meter.flow[kind]
  row.calls += 1
  row.ms += ms
  row.misses += 1
  row.invalidations[reason] += 1
  const sideRow = row.sides[side]
  sideRow.calls += 1
  sideRow.ms += ms
  sideRow.misses += 1
  meter.invalidations[reason] += 1
}

export function noteFlowHit(meter: FightMeter, kind: FlowKind, side: 0 | 1) {
  const row = meter.flow[kind]
  row.hits += 1
  row.sides[side].hits += 1
}

/** Loot followed smash without a Dijkstra build. */
export function noteLootFallback(meter: FightMeter, side: 0 | 1, reason: InvalidationReason) {
  meter.lootFallbackSyncs += 1
  meter.lootFallbackSides[side] += 1
  meter.flow.loot.invalidations[reason] += 1
  meter.invalidations[reason] += 1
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
