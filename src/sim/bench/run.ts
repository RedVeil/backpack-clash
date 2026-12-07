import { cpus, totalmem } from 'node:os'
import { balance } from '../../balance'
import { observeSiege, resolveSiege } from '../fight'
import { FLOW_KINDS, type FightMeter, type FlowKind } from '../observe'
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
  { calls: number; meanMs: number; sideCalls: [number, number] }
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
  return Math.round(duration / balance.fight.tick)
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

function assertMeter(id: string, meter: FightMeter) {
  if (meter.attackSlotsCalls !== meter.ticks) {
    throw new Error(`${id} attack-slot calls ${meter.attackSlotsCalls} did not match ticks ${meter.ticks}`)
  }
  for (const kind of FLOW_KINDS) {
    const row = meter.flow[kind]
    if (row.calls < meter.ticks + 1) {
      throw new Error(`${id} ${kind} flow calls ${row.calls} were below ticks+1 (${meter.ticks + 1})`)
    }
    if (row.sides[0].calls !== row.sides[1].calls) {
      throw new Error(`${id} ${kind} flow calls differed by side`)
    }
  }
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
  const calls = runs[0]!.meter.flow.smash.calls
  for (const run of runs) {
    if (run.meter.ticks !== runs[0]!.meter.ticks || run.meter.flow.smash.calls !== calls) {
      throw new Error(`${scenario.id} instrumented structure changed across repeats`)
    }
  }
  return { meters: runs.map((run) => run.meter), instrumentedMs: runs.map((run) => run.ms) }
}

function flowReport(meters: readonly FightMeter[]): FlowReport {
  const report = {} as FlowReport
  for (const kind of FLOW_KINDS) {
    const calls = meters[0]!.flow[kind].calls
    report[kind] = {
      calls,
      meanMs: mean(meters.map((meter) => meter.flow[kind].ms)),
      sideCalls: [meters[0]!.flow[kind].sides[0].calls, meters[0]!.flow[kind].sides[1].calls],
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
    'Modes: replay off and replay on are uninstrumented `resolveSiege` wall times. Flow, targeting and attack-slot times come from a separate instrumented `observeSiege` run with replay off. Those subsystem times include timer overhead and are not a partition of the uninstrumented total.',
    'Flow share is flow time divided by the instrumented wall time.',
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
  lines.push('| Scenario | smash calls | smash ms | rush calls | rush ms | loot calls | loot ms | siege calls | siege ms |')
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const scenario of report.scenarios) {
    const cell = (kind: FlowKind) => `${scenario.flow[kind].calls} | ${ms(scenario.flow[kind].meanMs)}`
    lines.push(
      `| ${scenario.id} | ${cell('smash')} | ${cell('rush')} | ${cell('loot')} | ${cell('siege')} |`,
    )
  }
  lines.push('')
  return lines.join('\n')
}
