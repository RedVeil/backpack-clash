# Procedural combat performance · E02.5e.4

Run `npm run bench:procedural -- --disableConsoleIntercept` for the six matchup workloads and the 1,000-battle retention run. Measurements here are from Node 24.22.3 and V8 13.6 on an AMD EPYC 7763 Codex Cloud worker, pinned to one logical CPU. Host load and garbage collection still vary. [Activation](PROCEDURAL_COMBAT.md)

## Procedural runtime

Each row uses two warm-up resolutions and 11 battle seeds. Assembly, neutral generation and validation are included in preparation. Off/on are wall-clock resolver results with frame capture off/on. The replay delta is measured within each seed. The path, movement, attack slots and tower LOS timers are from a separate instrumented pass and include timer overhead. Movement includes engagement queries and strikes. Times are milliseconds. The nearest-rank p95 is the maximum with 11 samples.

| Workload | Field | Prep p50 / p95 | Off p50 / p95 | On p50 / p95 | Replay delta p50 / p95 | Path p50 | Move p50 | Slots p50 | Tower LOS p50 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Small start, mixed cities | 23–27 × 12 | 8.10 / 11.13 | 57.76 / 146.43 | 97.48 / 182.55 | 36.12 / 107.18 | 22.98 | 11.77 | 15.92 | 0.00 |
| Small start, economy only | 23–27 × 12 | 2.81 / 24.48 | 2.68 / 23.04 | 12.41 / 21.57 | 5.27 / 18.94 | 0.31 | 0.18 | 0.27 | 0.00 |
| Expanded compact | 42–46 × 15 | 8.02 / 23.93 | 38.61 / 129.53 | 72.52 / 193.71 | 41.24 / 95.47 | 8.61 | 10.17 | 7.30 | 0.34 |
| Defensive congestion | 58–62 × 19 | 9.89 / 12.90 | 378.68 / 998.49 | 1,124.65 / 2,476.46 | 720.26 / 1,477.98 | 1.43 | 242.45 | 175.98 | 0.57 |
| Large military-heavy | 74–78 × 24 | 18.10 / 51.24 | 472.04 / 730.95 | 1,346.45 / 1,892.96 | 900.86 / 1,169.03 | 2.48 | 262.79 | 196.23 | 0.38 |
| Large terrain-heavy | 110–114 × 46 | 39.88 / 96.30 | 39.44 / 391.19 | 112.43 / 372.88 | 39.45 / 114.60 | 22.28 | 12.11 | 6.22 | 0.25 |

The densely contested fights ran all 1,500 ticks and spent their time on movement, slots and frame capture, with eight median path builds. In the terrain-heavy row the median was 17 path builds and the tail reached 487, so sparse armies on large fields can still hit expensive topology rebuilds. Separate ranged-heavy fixtures with repeated tower fire are covered in [the tower LOS benchmark](TERRAIN_LOS.md#procedural-combat-verification-and-cost).

These are headless timers for preparation, simulation and capture. Browser painting and IndexedDB latency are outside those timers.

## Retained memory and cache growth

The same process then ran 1,000 consecutive battles over 51 distinct width/height pairs. The mix covers economy, generated starts, expansion and defensive fights. It records frames for 100 and discards each result. After forced GC, sampled every 100 fights, V8 heap moved from 24.29 to 26.67 MiB and peaked at 26.70 MiB. It stayed between 26.31 and 26.70 MiB from fight 500 onward. ArrayBuffer memory stayed at 0.76 MiB across all samples. Process RSS moved from 447.32 to 448.28 MiB and peaked at 449.69 MiB in those checkpoints. These include Vitest and are checkpoint readings, so short-lived peaks during a battle are not measured.

Each procedural movement search owns its dimension-specific buffers. The retention sweep found no increasing retained ArrayBuffer total as dimensions varied. The legacy neighbor cache remains a dimension-keyed process cache and is outside the procedural path.

## Initial E02.6 playtest budget

Start with 48–64 owned tiles per city and target around **48 × 16 total battlefield tiles** for expanded playtests, with a compact military producer count. The measured fields through 46 × 15 replayed below 194 ms at the sampled tail. Dense fights at 58–62 × 19 took up to 2.48 seconds to generate frames on this host. A unit-density limit and browser timing should accompany any width/height increase. Keep 110 × 46 and the assembly envelope as stress-test sizes.

## Legacy baseline comparison

The [documented E00.3e baseline](PERFORMANCE.md#1-scenario-benchmark) ran the legacy 68 × 30 game on Node 22 and a different host. Its replay-off/on medians include 127/160 ms for early-small, 398/891 ms for late-rival and 555/1,438 ms for congestion-gate. Those workloads use different terrain, armies, topology and battle lengths from the procedural rows above.

On this host, `npm run bench` ran all 14 legacy scenarios at base `851bce2` and on the activation branch. Tick counts plus per-field build counts, cache hits and hit rates matched across all scenarios. Whole-suite wall times were 89.58 s and 73.30 s, with substantial variation between individual wall-time samples. A separate comparison alternated base and branch call order in one pinned process, discarded one warm-up pair and took five measured pairs per mode. Fight summaries and frame counts matched across the paired cases. The table shows process CPU milliseconds and median within-pair percent changes.

| Legacy scenario | Off p50 base / branch ms | Off paired change | On p50 base / branch ms | On paired change |
|---|---:|---:|---:|---:|
| Early-small | 306.63 / 286.61 | −3.64% | 352.27 / 330.19 | +0.33% |
| Mid-rival | 249.75 / 244.68 | −3.24% | 315.88 / 335.80 | −7.35% |
| Late-rival | 591.85 / 580.49 | −1.72% | 1,101.93 / 1,259.80 | +8.22% |
| Congestion-gate | 710.34 / 685.37 | +6.08% | 2,360.69 / 2,084.16 | −15.87% |
| Economy-only | 28.73 / 13.96 | −9.70% | 14.19 / 13.86 | −2.48% |

The mixed paired deltas and sample sizes leave persistent timing changes unresolved. Locked legacy regression tests cover frame and outcome equivalence separately.

The existing whole prepared-combat, movement and ranged benchmarks also passed. In the prepared ranged-heavy rows, tower LOS p50 was 27.06 ms on the forest field and 26.07 ms on the rock field, 3.24% and 4.70% of instrumented battle wall time respectively. Those rows deliberately fielded many more ranged interactions than the procedural activation workloads.
