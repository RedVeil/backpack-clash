import { cpus, totalmem } from 'node:os'
import { shippedRules } from '../rules'
import { observeSiege, resolveSiege } from '../fight'
import {
  FLOW_KINDS,
  INVALIDATION_REASONS,
  type FightMeter,
  type FlowKind,
  type InvalidationReason,
} from '../observe'
import { BENCH_SCENARIOS, type BenchScenario } from './scenarios'
import { collectRuns, summarizeTimes, type TimeStats } from './stats'

export const DEFAULT_WARMUP = 1
export const DEFAULT_REPEATS = 3

export type ExecutionEnvironment = {
  capturedAt: string
  node: string
  v8: string
  platform: string
  arch: string
  cpuModel: string
  logicalCpus: number
  totalMemoryBytes: number
}

export type FlowReport = Record<
  FlowKind,
  {
    /** Dijkstra computations. Cache hits are not included. */
    calls: number
    meanMs: number
    sideCalls: [number, number]
    hits: number
    sideHits: [number, number]
    /** Hits divided by hits plus computations. Loot fallback syncs are not in this rate. */
    hitRate: number
  }
>

export type ScenarioBench = {
  id: string
  label: string
  category: BenchScenario['category']
  knownDefect: BenchScenario['knownDefect']
  ticks: number
  replayOff: TimeStats
  replayOn: TimeStats
  instrumentedMeanMs: number
  flow: FlowReport
  flowMeanMs: number
  /** Flow time divided by instrumented wall time. Sampling overhead is in the denominator. */
  flowShareOfInstrumented: number
  targetingMeanMs: number
  targetingCalls: number
  attackSlotsMeanMs: number
  attackSlotsCalls: number
  cacheCheckMeanMs: number
  invalidations: Record<InvalidationReason, number>
  lootFallbackSyncs: number
  emptyMaskRestores: number
}

export type BenchReport = {
  environment: ExecutionEnvironment
  warmup: number
  repeats: number
  scenarios: ScenarioBench[]
}

type Measured = { ms: number; ticks: number }

export function executionEnvironment(now = new Date()): ExecutionEnvironment {
  const cpu = cpus()
  const zone = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Calcutta',
    dateStyle: 'full',
    timeStyle: 'long',
  }).format(now)
  return {
    capturedAt: `${zone} (Asia/Calcutta); ${now.toISOString()} UTC`,
    node: process.version,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    cpuModel: cpu[0]?.model ?? 'unknown',
    logicalCpus: cpu.length,
    totalMemoryBytes: totalmem(),
  }
}

function ticksOf(duration: number): number {
  return Math.round(duration / shippedRules().tick)
}

function timeResolve(scenario: BenchScenario, replay: boolean): Measured {
  const start = performance.now()
  const result = resolveSiege(scenario.player, scenario.enemy, { replay })
  return { ms: performance.now() - start, ticks: ticksOf(result.duration) }
}

function assertSameTicks(id: string, label: string, runs: readonly Measured[]) {
  const ticks = runs[0]?.ticks
  for (const run of runs) {
    if (run.ticks !== ticks) {
      throw new Error(`${id} ${label} tick count changed across repeats (${ticks} vs ${run.ticks})`)
    }
  }
}

/** Opening, one contact rebuild per tick, and one unblocked rebuild if that tick also destroys a building. */
function everyTickCeiling(ticks: number): number {
  return 2 * (1 + 2 * ticks)
}

function reasonTotal(reasons: Record<InvalidationReason, number>): number {
  return INVALIDATION_REASONS.reduce((sum, reason) => sum + reasons[reason], 0)
}

function assertMeter(id: string, meter: FightMeter) {
  if (meter.attackSlotsCalls !== meter.ticks) {
    throw new Error(`${id} attack-slot calls ${meter.attackSlotsCalls} did not match ticks ${meter.ticks}`)
  }
  const ceiling = everyTickCeiling(meter.ticks)
  let misses = 0
  for (const kind of FLOW_KINDS) {
    const row = meter.flow[kind]
    if (row.misses !== row.calls) {
      throw new Error(`${id} ${kind} misses ${row.misses} did not match computations ${row.calls}`)
    }
    if (row.calls > ceiling) {
      throw new Error(`${id} ${kind} computations ${row.calls} exceeded the every-tick ceiling ${ceiling}`)
    }
    const fallbacks = kind === 'loot' ? meter.lootFallbackSyncs : 0
    if (row.calls + row.hits + fallbacks < 1) {
      throw new Error(`${id} ${kind} produced no field`)
    }
    if (reasonTotal(row.invalidations) !== row.misses + fallbacks) {
      throw new Error(`${id} ${kind} invalidations did not match computations and loot fallbacks`)
    }
    misses += row.misses
  }
  if (reasonTotal(meter.invalidations) !== misses + meter.lootFallbackSyncs) {
    throw new Error(`${id} invalidation total did not match computations and loot fallbacks`)
  }
  if (meter.cacheCheckMs < 0) {
    throw new Error(`${id} cache-check time was negative`)
  }
}

function flowSignature(meter: FightMeter): string {
  const kinds = FLOW_KINDS.map((kind) => {
    const row = meter.flow[kind]
    const reasons = INVALIDATION_REASONS.map((reason) => row.invalidations[reason]).join(',')
    return `${kind}:${row.calls}:${row.hits}:${row.sides[0].calls}:${row.sides[1].calls}:${reasons}`
  }).join('|')
  return `${kinds}|fb:${meter.lootFallbackSyncs}|empty:${meter.emptyMaskRestores}|topo:${meter.topologyRevision}`
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function profileScenario(scenario: BenchScenario, warmup: number, repeats: number): {
  meters: FightMeter[]
  instrumentedMs: number[]
} {
  const runs = collectRuns(warmup, repeats, () => {
    const start = performance.now()
    const observed = observeSiege(scenario.player, scenario.enemy, { replay: false })
    return { ms: performance.now() - start, meter: observed.observation.meter }
  })
  for (const run of runs) assertMeter(scenario.id, run.meter)
  const signature = flowSignature(runs[0]!.meter)
  for (const run of runs) {
    if (run.meter.ticks !== runs[0]!.meter.ticks || flowSignature(run.meter) !== signature) {
      throw new Error(`${scenario.id} instrumented structure changed across repeats`)
    }
  }
  return { meters: runs.map((run) => run.meter), instrumentedMs: runs.map((run) => run.ms) }
}

function hitRate(hits: number, calls: number): number {
  const total = hits + calls
  return total === 0 ? 0 : hits / total
}

function flowReport(meters: readonly FightMeter[]): FlowReport {
  const report = {} as FlowReport
  for (const kind of FLOW_KINDS) {
    const first = meters[0]!.flow[kind]
    report[kind] = {
      calls: first.calls,
      meanMs: mean(meters.map((meter) => meter.flow[kind].ms)),
      sideCalls: [first.sides[0].calls, first.sides[1].calls],
      hits: first.hits,
      sideHits: [first.sides[0].hits, first.sides[1].hits],
      hitRate: hitRate(first.hits, first.calls),
    }
  }
  return report
}

export function measureScenario(
  scenario: BenchScenario,
  warmup = DEFAULT_WARMUP,
  repeats = DEFAULT_REPEATS,
): ScenarioBench {
  const replayOff = collectRuns(warmup, repeats, () => timeResolve(scenario, false))
  const replayOn = collectRuns(warmup, repeats, () => timeResolve(scenario, true))
  assertSameTicks(scenario.id, 'replay off', replayOff)
  assertSameTicks(scenario.id, 'replay on', replayOn)
  if (replayOff[0]!.ticks !== replayOn[0]!.ticks) {
    throw new Error(`${scenario.id} replay changed the tick count`)
  }
  const profiled = profileScenario(scenario, warmup, repeats)
  if (profiled.meters[0]!.ticks !== replayOff[0]!.ticks) {
    throw new Error(`${scenario.id} observation changed the tick count`)
  }
  const flow = flowReport(profiled.meters)
  const flowMeanMs = FLOW_KINDS.reduce((sum, kind) => sum + flow[kind].meanMs, 0)
  const instrumentedMeanMs = mean(profiled.instrumentedMs)
  const flowShareOfInstrumented = instrumentedMeanMs === 0 ? 0 : flowMeanMs / instrumentedMeanMs
  return {
    id: scenario.id,
    label: scenario.label,
    category: scenario.category,
    knownDefect: scenario.knownDefect,
    ticks: replayOff[0]!.ticks,
    replayOff: summarizeTimes(replayOff.map((run) => run.ms)),
    replayOn: summarizeTimes(replayOn.map((run) => run.ms)),
    instrumentedMeanMs,
    flow,
    flowMeanMs,
    flowShareOfInstrumented,
    targetingMeanMs: mean(profiled.meters.map((meter) => meter.targetingMs)),
    targetingCalls: profiled.meters[0]!.targetingCalls,
    attackSlotsMeanMs: mean(profiled.meters.map((meter) => meter.attackSlotsMs)),
    attackSlotsCalls: profiled.meters[0]!.attackSlotsCalls,
    cacheCheckMeanMs: mean(profiled.meters.map((meter) => meter.cacheCheckMs)),
    invalidations: { ...profiled.meters[0]!.invalidations },
    lootFallbackSyncs: profiled.meters[0]!.lootFallbackSyncs,
    emptyMaskRestores: profiled.meters[0]!.emptyMaskRestores,
  }
}

export function runBenchmark(options?: {
  warmup?: number
  repeats?: number
  scenarios?: readonly BenchScenario[]
  now?: Date
}): BenchReport {
  const warmup = options?.warmup ?? DEFAULT_WARMUP
  const repeats = options?.repeats ?? DEFAULT_REPEATS
  const scenarios = options?.scenarios ?? BENCH_SCENARIOS
  return {
    environment: executionEnvironment(options?.now),
    warmup,
    repeats,
    scenarios: scenarios.map((scenario) => measureScenario(scenario, warmup, repeats)),
  }
}

function ms(value: number): string {
  return value.toFixed(2)
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

export function formatBenchReport(report: BenchReport): string {
  const env = report.environment
  const lines = [
    '# Simulation benchmark',
    '',
    `Captured: ${env.capturedAt}`,
    `Runtime: Node ${env.node}, V8 ${env.v8}, ${env.platform} ${env.arch}`,
    `CPU: ${env.cpuModel} (${env.logicalCpus} logical), memory ${Math.round(env.totalMemoryBytes / (1024 * 1024))} MiB`,
    `Method: ${report.warmup} warm-up run discarded per mode, then ${report.repeats} measured runs. Mean and median use measured runs only.`,
    'Modes: replay off and replay on are uninstrumented `resolveSiege` wall times. Flow, targeting, attack-slot and cache-check times come from a separate instrumented `observeSiege` run with replay off. Those subsystem times include timer overhead and are not a partition of the uninstrumented total.',
    'Flow calls are Dijkstra computations. A cache hit reuses the stored field. Flow share is Dijkstra time divided by the instrumented wall time. Hit rate is hits divided by hits plus computations. Loot fallback syncs are not part of that rate.',
    '',
    '| Scenario | Ticks | Off mean ms | Off median | On mean ms | On median | Flow ms | Flow share | Targeting ms | Slots ms |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (const scenario of report.scenarios) {
    const defect = scenario.knownDefect ? ' (known defect)' : ''
    lines.push(
      `| ${scenario.id}${defect} | ${scenario.ticks} | ${ms(scenario.replayOff.meanMs)} | ${ms(scenario.replayOff.medianMs)} | ${ms(scenario.replayOn.meanMs)} | ${ms(scenario.replayOn.medianMs)} | ${ms(scenario.flowMeanMs)} | ${pct(scenario.flowShareOfInstrumented)} | ${ms(scenario.targetingMeanMs)} | ${ms(scenario.attackSlotsMeanMs)} |`,
    )
  }
  lines.push('', '## Flow fields by type', '')
  lines.push(
    '| Scenario | smash calls | smash hits | smash hit rate | smash ms | rush calls | rush hits | rush hit rate | rush ms | loot calls | loot hits | loot hit rate | loot ms | siege calls | siege hits | siege hit rate | siege ms |',
  )
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const scenario of report.scenarios) {
    const cell = (kind: FlowKind) => {
      const row = scenario.flow[kind]
      return `${row.calls} (${row.sideCalls[0]}/${row.sideCalls[1]}) | ${row.hits} | ${pct(row.hitRate)} | ${ms(row.meanMs)}`
    }
    lines.push(`| ${scenario.id} | ${cell('smash')} | ${cell('rush')} | ${cell('loot')} | ${cell('siege')} |`)
  }
  lines.push('', '## Cache checks and invalidations', '')
  lines.push(
    '| Scenario | cache check ms | cold | topology | contact-mask | loot-targets | loot fallbacks | empty-mask restores |',
  )
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|')
  for (const scenario of report.scenarios) {
    const reasons = scenario.invalidations
    lines.push(
      `| ${scenario.id} | ${ms(scenario.cacheCheckMeanMs)} | ${reasons.cold} | ${reasons.topology} | ${reasons['contact-mask']} | ${reasons['loot-targets']} | ${scenario.lootFallbackSyncs} | ${scenario.emptyMaskRestores} |`,
    )
  }
  lines.push('')
  return lines.join('\n')
}
