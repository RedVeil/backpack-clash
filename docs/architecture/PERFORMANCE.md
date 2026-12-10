# Final performance baseline — E00.3e

Status: measurement of `main` after PR #24. No simulation, combat, balance, configuration, or snapshot code changed. The scenario harness is the one in [BENCHMARK](BENCHMARK.md). This file is the record for later agents: what was measured, what was only estimated, and when a timing change is a regression.

Roles: the task scoped the measurement. Prototype development ran it and wrote this record. Systems design, economy design, and playtest review were skipped. There is no player-experience hypothesis. Manual gameplay was not run.

After this write-up, on the same commit plus these two documents: `npm test` passed 21 files and 167 tests, skipped 1 file and 1 test (the benchmark, which runs only under `npm run bench`), in 37.39 s. `npm run build` completed `tsc --noEmit` and `vite build`.

For prepared procedural battle timings, cache hit rates, memory and slot sampling, see [E02.5e.2 performance](TERRAIN_COMBAT.md#whole-battle-benchmark). The development activation adds [end-to-end procedural timings and a 1,000-battle retention run](PROCEDURAL_COMBAT_PERFORMANCE.md).

## Pinned commit

Every number below is commit `ad52626157ff9c3f67c45becf82001f561f64855`, `Merge pull request #24 from RedVeil/e00.3d/combat-symmetry`. That commit is `origin/main` at the time of the run. Tick counts and flow-call counts match the E00.3d table, so these are the same fights measured again.

## Environment

| Item | Value |
|---|---|
| When | Suite started Tuesday, 8 December 2026 at 16:30:34 GMT+5:30 (Asia/Calcutta); 2026-12-08T11:00:34.759Z UTC. Throughput results were written at 16:39:11 GMT+5:30. |
| Node | v22.23.5 |
| V8 | 12.4.254.21-node.57 |
| OS | Linux 6.18.66+, x86_64 |
| CPU | Intel Xeon Processor, family 6 model 207 stepping 2, 4 logical CPUs, 1 thread per core, KVM guest. BogoMIPS 4800. The guest reports CPU speed 0; no frequency was available to pin. L1d 192 KiB, L2 8 MiB, L3 320 MiB. |
| Memory | 16 004 MiB (`MemTotal` 16 387 692 kB). |
| Load | Suite start load average 0.02, 0.03, 0.00. The suite process was the only busy core. Throughput ended at 1.00, 0.79, 0.40 because that process was the load. |
| Map | 68×30 = 2 040 cells (`GRID` 30, neutral 8). |
| Threading | One Node process, one battle at a time. |

This is the same Node, V8, and machine class as the E00.3a–E00.3d tables. It is a different session. Wall-clock gaps against those tables are session speed unless a paired before/after in the older section says otherwise.

## Method

The scenario suite is `runBenchmark()` from `src/sim/bench/run.ts`, which is what `npm run bench` calls.

- One warm-up run is discarded for each mode, then three runs are measured.
- Replay off and replay on call `resolveSiege` with no probe. That is the wall time.
- A third mode calls `observeSiege` with replay off. Flow, targeting, attack slots, and cache-check times come from that pass. They include timer overhead. They are not slices of the uninstrumented wall time.
- Range is the minimum and maximum of the three measured runs. Mean and median use those three only.
- The Vitest run that produced the suite took 34.75 s.

The suite's markdown report omits the range. The ranges below were read from the same `TimeStats` objects the report already computes.

Playtesting throughput is a separate process. It calls `resolveSiege(player, enemy, { replay: false })` and drops the result after folding a checksum, so frames are not kept and the city objects are reused. `makeSimBuildings` copies each building into the fight; the input cities are not rewritten. The process was started with `--expose-gc`. Explicit GC runs only at memory samples, outside the timed sections.

- Catalogue: the 14 scenarios in `BENCH_SCENARIOS` order, cycling. One discarded cycle (14 battles), then a timed run of 100, then a separate timed run of 1 000. The 1 000-run follows the 100-run in the same process.
- Mixture: `early-small`, `mid-rival`, `late-rival`, round-robin. One discarded pass of the three, then 300 battles (100 of each).
- Retained memory: 200 repeats of one scenario, in batches of 50, with `global.gc()` before each sample. Done for `late-rival`, `congestion-gate`, and `economy-only`.

Movement resolution is not timed. `resolveUnits` has no probe clock. The untimed remainder is the instrumented wall time minus flow, targeting, attack slots, and cache checks. That remainder holds movement, strikes, damage, spawns, economy pulses, building deaths, occupancy paints, and the probe samples on ticks 0, 80, 400, and the last tick.

## 1. Scenario benchmark

Replay-off median is the headless cost. Replay-on median is the same fight while frames are stored. Flow milliseconds and smash calls are the instrumented pass.

| Scenario | Ticks | Off mean | Off median | Off range | On median | On range | Flow ms | Flow share | Targeting ms | Slots ms | Cache ms | Untimed remainder | Smash calls (player/enemy) | Smash hit rate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|
| early-small | 634 | 124.52 | 127.19 | 119.12–127.25 | 160.03 | 151.88–199.94 | 94.08 | 73.8% | 1.74 | 17.90 | 3.81 | 9.96 | 531 (234/297) | 58.5% |
| mid-rival | 807 | 112.33 | 112.05 | 111.66–113.27 | 161.73 | 161.35–167.81 | 72.65 | 61.1% | 6.18 | 21.04 | 5.36 | 13.60 | 429 (3/426) | 73.5% |
| late-rival | 1424 | 397.04 | 397.93 | 390.54–402.66 | 891.07 | 881.89–895.19 | 59.58 | 14.7% | 109.82 | 153.89 | 11.33 | 71.93 | 319 (312/7) | 88.9% |
| congestion-gate | 1500 | 554.58 | 554.87 | 553.86–555.02 | 1437.67 | 1435.43–1481.22 | 1.89 | 0.3% | 227.89 | 291.22 | 15.38 | 93.40 | 2 (1/1) | 99.9% |
| dense-defense | 1403 | 179.88 | 175.85 | 175.00–188.80 | 225.40 | 223.37–227.76 | 135.70 | 73.8% | 0.97 | 20.89 | 9.93 | 16.46 | 828 (818/10) | 70.7% |
| destruction-line | 834 | 86.64 | 86.99 | 85.93–87.00 | 138.49 | 136.10–175.80 | 51.36 | 46.2% | 8.03 | 26.28 | 7.34 | 18.26 | 219 (196/23) | 87.0% |
| target-smash | 1072 | 168.02 | 168.01 | 164.37–171.70 | 210.20 | 209.63–220.18 | 146.25 | 75.2% | 2.05 | 26.66 | 8.09 | 11.33 | 799 (71/728) | 62.8% |
| target-hunt | 747 | 84.29 | 84.39 | 81.00–87.48 | 110.51 | 106.95–111.05 | 67.00 | 69.7% | 0.85 | 13.85 | 5.51 | 8.85 | 363 (2/361) | 75.8% |
| target-rush | 1039 | 205.60 | 200.04 | 198.52–218.24 | 254.50 | 253.29–266.01 | 148.61 | 75.2% | 1.31 | 30.39 | 7.23 | 10.17 | 826 (66/760) | 60.3% |
| target-loot | 892 | 126.34 | 126.16 | 126.16–126.71 | 150.37 | 147.14–157.80 | 93.69 | 73.8% | 1.09 | 17.21 | 6.25 | 8.68 | 542 (2/540) | 69.7% |
| target-siege | 716 | 177.41 | 186.40 | 159.15–186.66 | 143.47 | 140.46–145.41 | 83.08 | 72.3% | 0.69 | 18.14 | 5.08 | 7.85 | 463 (3/460) | 67.8% |
| economy-only | 1500 | 14.16 | 14.11 | 13.96–14.43 | 17.20 | 16.20–17.34 | 1.74 | 9.7% | 0.00 | 0.21 | 11.92 | 4.09 | 2 (1/1) | 99.9% |
| quiet-keeps | 0 | 1.19 | 1.20 | 1.15–1.21 | 1.13 | 1.07–1.16 | 1.07 | 68.7% | 0.00 | 0.00 | 0.00 | 0.49 | 2 (1/1) | 0% |
| symmetry-barracks | 1500 | 20.87 | 20.78 | 20.64–21.20 | 38.08 | 37.26–40.94 | 1.59 | 6.4% | 1.60 | 3.06 | 11.53 | 7.09 | 2 (1/1) | 99.9% |

Rush, loot, and siege hit rates are 99.2–99.9% on every battle that ticks, and the call counts are the small side of the table: 2–20 builds, except loot on `dense-defense` (10 builds, all on the enemy side, plus one fallback sync) and `quiet-keeps` (loot is only the smash alias, 2 fallback syncs, 0 hits, because the fight ends before a tick). `economy-only` spends 11.92 ms of its 17.95 ms instrumented time in cache checks and 1.74 ms in Dijkstra.

`target-siege` replay-off median of 186.40 ms is the three-run figure. It is a poor steady-state estimate. The 1 000-battle catalogue below repeats it 71 times with replay off and records median 106.77 ms, range 98.05–182.18 ms. One suite sample (159.15 ms) is inside that range and well above the median. The other two (186.40 ms and 186.66 ms) are just above the later maximum. The instrumented mean for the same scenario is 114.85 ms, which is the pass that produced the 83.08 ms flow number. Divide that flow time by the instrumented pass, not by 186.40.

Uneven smash sides are the two armies entering contact on different ticks. They are expected on rival scenarios. The mirrored scenarios (`congestion-gate`, `economy-only`, `quiet-keeps`, `symmetry-barracks`) are 1/1.

## 2. Where the time goes

Measured on this commit, from the table above.

- **Contact smash.** `dense-defense`, `target-smash`, `target-rush`, and `target-loot` spend about 70–75% of instrumented time in Dijkstra, and almost all of that is smash. Smash hit rate on those battles is 60–71%. Rush and siege are already cached.
- **Long fights with living units.** `congestion-gate` rebuilds each field twice (opening only, 99.9% hits) and spends 291.22 ms in attack slots and 227.89 ms in targeting. `late-rival` is the same shape at a smaller scale: 153.89 ms slots, 109.82 ms targeting, 59.58 ms flow. The untimed remainder on those two is 93.40 ms and 71.93 ms. That is the upper bound on movement plus the other unmetered tick work, on the instrumented pass.
- **Replay.** Recording frames is larger than pathfinding on the long fights. `congestion-gate` replay-on median is 1 437.67 ms against 554.87 ms replay-off. `late-rival` is 891.07 ms against 397.93 ms. `symmetry-barracks` is 38.08 ms against 20.78 ms. Headless analytics should leave replay off.
- **Cache checks.** The slowest check total is `congestion-gate` at 15.38 ms across 1 500 ticks. That is the cost of the E00.3b invalidation logic when it is hitting.
- **Opening fields.** `quiet-keeps` is a 1.20 ms battle that ends at tick 0. It still builds smash, rush, and siege once per side.

## 3. Playtesting throughput

Headless, replay off, one thread. Battles per second are measured wall time. The 10 000 and 100 000 figures are `count / measured battles per second`. They assume the same mix, the same machine, and a rate that stays inside the band measured here. They were not run.

### Catalogue cycle

Scenarios in harness order, repeating. The 100-run contains 8 of `early-small` and `mid-rival` and 7 of each other scenario. The 1 000-run contains 72 of the first six scenarios and 71 of the rest.

| Run | Battles | Wall time | Battles/s | ms/battle |
|---|---:|---:|---:|---:|
| Measured | 100 | 15.523 s | 6.44 | 155.2 |
| Measured | 1 000 | 159.853 s | 6.26 | 159.9 |
| Estimate | 10 000 | 1 599 s (26 min 39 s) | — | — |
| Estimate | 100 000 | 15 985 s (4 h 26 min) | — | — |

The 10 000 and 100 000 rows use the 1 000-battle rate, 6.26 battles/s. The 100-battle rate is 6.44/s. The difference is 3%.

The 1 000-run was also split into successive hundreds. Those rates were 6.62, 6.12, 6.51, 6.62, 6.23, 6.53, 5.55, 6.35, 5.83, 6.39 battles/s. The slowest hundred would stretch 10 000 battles to about 1 801 s and 100 000 battles to about 18 012 s (5 h 0 min). The fastest hundred would bring them to about 1 509 s and 15 094 s (4 h 12 min). That band is the extrapolation uncertainty on this machine. It is still an estimate.

### Early, mid, and late mixture

Round-robin of `early-small`, `mid-rival`, and `late-rival`. Measured: 100 of each, 300 battles, 62.017 s, 4.84 battles/s, 206.7 ms/battle.

Steady medians inside that run: early 118.01 ms (107.96–142.13), mid 109.74 ms (104.47–136.86), late 379.17 ms (349.95–631.32).

| Run | Battles | Wall time | Battles/s |
|---|---:|---:|---:|
| Measured | 300 | 62.017 s | 4.84 |
| Estimate | 10 000 | 2 067 s (34 min 27 s) | — |
| Estimate | 100 000 | 20 672 s (5 h 45 min) | — |

A batch that is mostly late-game fights is closer to this row than to the catalogue row. The catalogue includes `quiet-keeps` (about 1.3 ms) and `economy-only` (about 14 ms), which pull the average down.

### One scenario, repeated

These 10 000-battle figures are the long-run replay-off median times 10 000. They were not timed as a 10 000-run. The median ignores the slow tail; `late-rival`'s slowest sample in the 1 000-run was 647 ms against a 399 ms median. Use the measured catalogue and mixture rows when the batch mixes scenarios. Use this column to reweight.

| Scenario | Repeats in the 1 000-run | Median ms | Range ms | Estimate for 10 000 |
|---|---:|---:|---:|---:|
| early-small | 72 | 126.45 | 113.22–210.27 | 1 265 s |
| mid-rival | 72 | 117.07 | 106.26–199.31 | 1 171 s |
| late-rival | 72 | 399.12 | 367.61–647.41 | 3 991 s |
| congestion-gate | 72 | 534.75 | 491.92–841.49 | 5 348 s |
| dense-defense | 72 | 185.18 | 172.37–330.43 | 1 852 s |
| destruction-line | 72 | 90.58 | 83.35–144.55 | 906 s |
| target-smash | 71 | 171.03 | 160.15–286.37 | 1 710 s |
| target-hunt | 71 | 82.52 | 76.15–138.31 | 825 s |
| target-rush | 71 | 179.25 | 163.24–286.32 | 1 793 s |
| target-loot | 71 | 117.20 | 106.63–194.43 | 1 172 s |
| target-siege | 71 | 106.77 | 98.05–182.18 | 1 068 s |
| economy-only | 71 | 13.93 | 12.72–27.65 | 139 s |
| quiet-keeps | 71 | 1.28 | 1.14–2.31 | 13 s |
| symmetry-barracks | 71 | 20.37 | 18.30–37.84 | 204 s |

A 100 000-battle estimate for a single scenario is ten times the 10 000 column. `congestion-gate` at that size is about 53 500 s (14 h 51 min) on this core. `late-rival` is about 39 900 s (11 h 5 min).

## 4. Memory across repeated battles

Samples are `process.memoryUsage()` in the throughput process. "After GC" means `global.gc()` ran first. RSS is the resident set. The suite process is omitted here: it kept replay frames and was not forced to collect, so its 251 MiB ending RSS is not a leak measurement.

Catalogue, RSS without a forced collection inside the timed loop, then one forced collection at the end:

| Point | RSS | heapUsed | arrayBuffers |
|---|---:|---:|---:|
| Before the 14-battle warm-up, after GC | 72.4 MiB | 10.5 MiB | 19 KiB |
| After the warm-up, after GC | 86.7 MiB | 11.4 MiB | 3.7 MiB |
| After 100 catalogue battles, after GC | 115.6 MiB | 11.6 MiB | 10.3 MiB |
| After 1 000 catalogue battles, during the run (no GC) | 125.9 MiB | 26.7 MiB | 2.2 MiB |
| After 1 000, after GC | 125.9 MiB | 10.6 MiB | 1.5 MiB |

During the 1 000-run, RSS moved from 125.0 MiB at battle 200 to 125.9 MiB at battle 1 000. `arrayBuffers` sawtoothed between 2.2 MiB and 19.2 MiB and fell again at battles 500 and 800. That is allocation and collection of per-battle grids, not a cache that keeps each battle.

Same scenario, 200 times, heapUsed after GC:

| Scenario | After warm-up | After 50 | After 100 | After 150 | After 200 |
|---|---:|---:|---:|---:|---:|
| late-rival | 10.56 MiB | 10.57 MiB | 10.61 MiB | 10.63 MiB | 10.63 MiB |
| congestion-gate | 10.63 MiB | 10.63 MiB | 10.64 MiB | 10.64 MiB | 10.64 MiB |
| economy-only | 10.64 MiB | 10.64 MiB | 10.64 MiB | 10.64 MiB | 10.64 MiB |

`late-rival` heapUsed rose 69 KiB over 200 battles and was flat for the last 50. `congestion-gate` rose 7 KiB. `economy-only` rose 1 KiB. RSS on those probes stayed between 125.7 MiB and 127.1 MiB and did not climb. Nothing in these series retains a fight.

One external-memory detail: during the `late-rival` probe, `arrayBuffers` stayed near 15 MiB after each `gc()` call, then the next probe's warm-up collection dropped it to 60 KiB. The plateau did not step up from batch to batch. It is slack from that loop, released on the following collection. It is not a per-battle leak.

The only cross-battle allocation that is supposed to stay is `mapGeometry` in `src/sim/flowSearch.ts`: one neighbor table and two coordinate tables for 68×30, about 40 KiB, built once per process and not written again. The flow-field cache lives on the fight grid and is discarded with it.

## 5. Historical comparison

Replay-off medians, milliseconds. A column is comparable to the column before it only where the note says the two runs were paired in one session.

| Scenario | E00.3a | E00.3b after | E00.3c after | E00.3d after | E00.3e suite | E00.3e long-run |
|---|---:|---:|---:|---:|---:|---:|
| early-small | 1519.72 | 196.60 | 229.06 | 112.65 | 127.19 | 126.45 |
| mid-rival | 1770.47 | 139.94 | 115.95 | 100.45 | 112.05 | 117.07 |
| late-rival | 3442.07 | 174.78 | 212.66 | 352.94 | 397.93 | 399.12 |
| congestion-gate | 3293.04 | 530.95 | 474.38 | 501.33 | 554.87 | 534.75 |
| dense-defense | 2452.84 | 259.79 | 285.20 | 160.65 | 175.85 | 185.18 |
| destruction-line | 1755.97 | 142.63 | 184.70 | 79.37 | 86.99 | 90.58 |
| target-smash | 2094.61 | 195.46 | 145.65 | 149.55 | 168.01 | 171.03 |
| target-hunt | 1628.13 | 97.21 | 90.66 | 71.39 | 84.39 | 82.52 |
| target-rush | 2175.62 | 203.19 | 245.03 | 157.57 | 200.04 | 179.25 |
| target-loot | 1974.99 | 152.26 | 132.15 | 103.82 | 126.16 | 117.20 |
| target-siege | 1722.22 | 169.10 | 139.13 | 90.81 | 186.40 | 106.77 |
| economy-only | 3306.79 | 12.48 | 14.62 | 11.92 | 14.11 | 13.93 |
| quiet-keeps | 1.61 | 1.47 | 1.65 | 1.02 | 1.20 | 1.28 |
| symmetry-barracks | 2413.40 | 161.96 | 130.51 | 17.61 | 20.78 | 20.37 |

What was controlled:

- **E00.3b** rebuilt every field every tick, then cached. Same session, same fights. Ticking battles sped up 6.0× to 19.7×. `economy-only` sped up 264× because it has no deaths and no contact. Whole `npm run bench`: 360.70 s, then 33.46 s. That speedup is the cache.
- **E00.3c** changed the Dijkstra that still runs. Same session, same fights, same call counts. Speedup 1.14× (`economy-only`) to 2.82× (`symmetry-barracks`). Whole bench 66.27 s, then 34.27 s. A typed-array heap was tried in that session and was slower; it was not kept.
- **E00.3d** changed combat. The before and after are one session, and the tick counts moved. `symmetry-barracks` fell from 105.78 ms to 17.61 ms because smash calls fell from 523 to 2, while the fight grew from 1 136 ticks to 1 500. `congestion-gate` rose from 395.37 ms to 501.33 ms because the units stayed alive: smash calls fell from 1 300 to 2, and slots plus targeting became the cost. `late-rival` rose from 161.10 ms to 352.94 ms because it now enters the enemy city and wins (smash calls 8 to 319, ticks 1 500 to 1 424). Those three are behavior changes that moved the clock. They are not cache regressions. The full outcome diff is in [SYMMETRY](SYMMETRY.md).

What was not controlled:

- E00.3a is an earlier session. It is the pre-cache picture. It is not the "before" column of E00.3b. The paired before-run was 360.70 s and agrees with it closely enough to show the same regime.
- E00.3b's after column and E00.3c's before column are the same cache code in different sessions. `early-small` was 196.60 ms, then 349.10 ms. That is 1.8× on unchanged fights. `late-rival` was 174.78 ms, then 290.79 ms. Session noise on this VM class is large enough to swallow a small optimization.
- E00.3c's after column and E00.3d's before column differ the same way (`early-small` 229.06 ms, then 124.84 ms) even though E00.3d's before-run was the E00.3c code.
- E00.3e matches E00.3d's tick counts and smash calls on every scenario. The long-run medians sit about 1.1× to 1.2× above the E00.3d after column (`late-rival` 399.12 / 352.94, `congestion-gate` 534.75 / 501.33, `symmetry-barracks` 20.37 / 17.61). That gap is the same kind of session difference, smaller than the 1.8× already seen. The suite median for `target-siege` (186.40) is the exception inside this session, and the long-run median (106.77) puts it back with the others (106.77 / 90.81).

E00.3e did not make the simulation faster or slower. It measured the E00.3d simulation on a later afternoon.

## 6. Scaling risks

Measured bottlenecks are the ones in section 2. The rest are anticipated from the current structure and the GDD. None of them were implemented here.

### Measured now

- Smash Dijkstra while units are in contact with buildings. Hit rate 60–71% on the contact scenarios, and smash is about three quarters of instrumented time.
- Attack slots and nearest-foe targeting when many units live for the whole 75 s. `congestion-gate` is the measurement: 1.89 ms of Dijkstra against 519 ms of slots plus targeting.
- Replay frames on those same long fights. The headless path already avoids this. A tool that stores frames does not.
- Cache-check work on battles that never invalidate. `economy-only` is 14 ms, and 12 ms of the instrumented pass is the check.

### Larger and irregular territories

Anticipated. The battlefield is one 68×30 rectangle. Each Dijkstra walks that grid. Neighbor indices and the step-cost table are sized from width and height and already live in `mapGeometry` and the per-revision cost slots. A larger rectangle does not need a new search structure before someone profiles it.

Irregular parcels and a generated no-man's-land change which cells exist and which borders block. The current occupancy revision bumps when buildings are painted. A map whose shape or terrain changes on a different schedule has to bump that same revision, or the cached field and the cost table both go stale. That hook is already the one E00.3b and E00.3c documented. It has not been exercised by a non-rectangular map.

**Profile when** a representative battle's flow time exceeds about twice the contact figures here at a similar smash-call count (`dense-defense` flow 136 ms at 828 smash calls, `target-rush` flow 149 ms at 826), or when the cell count leaves 2 040. Profile `computeFlow` before adding hierarchical search. The E00.3c session already rejected a second heap on this map.

### Terrain traversal costs

Anticipated. `traversalStepCost` returns 1 for an empty tile. The cost table is cached on the topology revision. Forest, rock, and water that are static for the battle are one rebuild of that table, then the existing cache applies. Terrain that changed every tick would drop rush and siege hit rates from the 99% band toward the old every-tick rebuilds. E00.3a spent about 3.3 s on `economy-only` for that reason. E00.3c also measured per-edge cost, without a cache, as slower on `congestion-gate` (wall median 616 ms against 462 ms for the cached table) and removed it.

**Profile when** rush or siege hit rate on a battle that is not destroying buildings every tick falls below 95%. `late-rival` is 99.5% at 14 builds. `economy-only` is 99.9% at 2. Those are the reference rates.

### Larger armies

Measured at today's cap, anticipated beyond it. `congestion-gate` is five barracks a side and a full timeout, and slots plus targeting are the battle. More units on the field lengthen `assignAttackSlots` and the nearest-foe scans. The equal-distance planner groups units and does not rebuild a flow field between groups; that cost is inside the untimed remainder (93 ms on this battle's instrumented pass).

**Profile when** slot time or targeting time on a fight of at most 1 500 ticks exceeds the `congestion-gate` instrumented totals (291 ms and 228 ms), or when a new unit cap makes that happen on a fight that used to be smash-bound. Profile those two functions before touching Dijkstra. This session did not vary the unit cap, so the shape of the curve past this army is not measured.

### More building and unit types

Anticipated. Four orders each have a field per side. A new order that needs its own distances adds two Dijkstra builds per invalidation plus the arrays on the grid. Specializations that only change stats, and keep the same order, do not add a field. Towers and economy pulses are per-building work inside the tick; today's targeting time on `early-small` is 1.74 ms, so a handful of extra towers is invisible next to contact smash.

**Profile when** a new order's field time on a contact battle reaches the smash band (`dense-defense` smash 127 ms), or when a no-contact battle moves off the `economy-only` / `symmetry-barracks` band for a reason other than tick count.

### Local resources and synergies

Anticipated. Influence is a Chebyshev scan from footprints, and live auras tick. `economy-only` is the empty version of that battle: 1 500 ticks, no units, 13.93 ms long-run median, flow calls still 2 per kind. A per-tick aura over a full city adds a new term beside the 12 ms cache check. It does not, by itself, invalidate flow fields.

**Profile when** a battle with no unit contact and the same 2 builds per field exceeds about 30 ms, roughly twice today's `economy-only` median. The new per-tick work is the thing to profile.

### Automated AI runs

Measured for the battle, anticipated for the run. One core does about 6.3 catalogue battles per second, or 4.8 of the early/mid/late mix. A 10 000-battle catalogue batch is about 27 minutes. A 100 000-battle late-game batch is on the order of 11 hours. Those estimates are single-thread and replay-off.

Parallel workers fit the functions: a fight allocates its own grid, and the geometry table is read-only after the first 68×30 build. The obstacle is the process-global balance object recorded in [BASELINE](BASELINE.md). Two configs in one process are not safe. Separate processes are. A shared flow cache across battles does not exist and should not be added to make a worker pool faster; the cache is per fight on purpose.

**Profile when** a planned batch is long enough that the estimates above dominate the job, and the profile still shows smash or slots rather than the worker harness. Revisit workers at that point. Revisit them earlier if a second balance config has to run in-process.

### Large snapshot libraries

Partly measured, in a different session, on a different cost. [SNAPSHOTS](SNAPSHOTS.md) records one Vitest run committing 10 000 tiny cities: memory adapter 581 ms, `fake-indexeddb` 931 ms, then a full-run query of 254 ms and 279 ms. Those cities are one building. They are not battle frames. This session did not repeat that test.

What this session measured is the cost of keeping frames inside a fight. Replay-on is 2.6× replay-off on `congestion-gate` (1 438 ms against 555 ms) and 2.2× on `late-rival` (891 ms against 398 ms). Persisting those frames would move the library off the sub-second commit numbers. The snapshot design already stores inputs and summaries and resimulates. That choice matches this measurement.

**Profile when** a tool starts writing frames, or when replay-on time on a short fight (under a few dozen units) exceeds about 1.5× replay-off. `early-small` is 160 ms against 127 ms today. A batch analysis run should keep using replay off, which is the throughput section.

## 7. Future checks

### After a simulation change

Run `npm test` and `npm run bench`.

`npm test` is the behavior gate. It includes:

- `src/sim/regression.test.ts` against `src/sim/regression/reference.ts` (outcomes, ticks, deaths, path samples, replay digest).
- `src/sim/symmetry.test.ts`, `src/sim/symmetry.diagnostics.test.ts`, and `src/sim/symmetry.swap.test.ts` (frame mirrors, mechanism fights, benchmark swaps, the 100-pair swap, movement audit).
- `src/sim/flowCache.test.ts` and `src/sim/flowSearch.test.ts` (cache invalidation and the search).

Call counts and milliseconds stay unlocked. A faster field that preserves the reference passes. A faster field that moves a unit, a death, or a checksum fails. Refresh the reference with `npm run regression:capture` only when the behavior change is intentional, and review the diff as gameplay.

`npm run bench` is the timing record. Run it for any change to `computeFlow`, the flow cache, `assignAttackSlots`, targeting, `resolveUnits`, or the tick loop. Compare ticks, smash/rush/loot/siege calls, hit rates, and the subsystem times to section 1. Keep the report out of CI as a pass/fail wall-clock check. This machine has already moved the same fight by 1.8× between sessions.

### Telling a regression from a gameplay change

Use counts first.

- Tick count, outcome, end reason, spawn counts, destroyed ids, or a reference checksum moved: the fight changed. The clock is allowed to move with it. E00.3d's `late-rival` is the example: slower because it started winning and entered contact, not because the cache broke. Say so in the PR, next to the outcome diff.
- Those counts match this baseline, and a median inside one session moves well outside that session's own range: treat it as a performance change. The three-run ranges in section 1 are tight on most scenarios (a few milliseconds) and loose on `target-siege`. Prefer a paired before/after in the same process over a comparison with the table above.
- A median from a different day sits within about 1.2× of this long-run column, with the same call counts: that is the session noise already measured. It is not, on its own, a reason to change the search.

### When extra structure is worth it

Add a new algorithm, cache, or worker pool when all of these are true:

- The subsystem being replaced is the majority of a scenario the next epic will multiply. Contact smash for a larger map. Slots and targeting for a larger army. Replay is not that subsystem for headless runs; leaving it off is the fix.
- A paired run in one session shows a speedup outside that session's range, and `npm test` is unchanged.
- The simpler change was tried. E00.3c's heap replacement and its per-edge cost path both failed that test and were removed.

Leave `quiet-keeps` (about 1.3 ms) and the `economy-only` cache check (about 14 ms) alone unless a feature moves them onto the trigger in section 6. A structure that exists to win those two battles costs more to keep than it saves.

## Limitations

- One guest, one afternoon, no CPU pinning. Frequency was not readable. The historical 1.8× session gap is the reason the absolute milliseconds are a baseline band, not a budget.
- The suite uses three measured runs. That is enough when the range is a few milliseconds. It was not enough for `target-siege`, which is why the long-run column exists.
- Movement has no clock. The untimed remainder is an upper bound shared with spawns, damage, and probe samples.
- Throughput for 10 000 and 100 000 battles is a linear estimate. The measured evidence stops at 1 000 catalogue battles, 300 mixture battles, and 200 repeats of three single scenarios.
- Memory evidence is one process with explicit GC at the sample points. A single `gc()` during the `late-rival` loop left about 15 MiB of array-buffer slack that a later collection released. RSS across the 1 000-run is the practical leak check, and it was flat after the warm-up.
- No browser timing, no Phaser cost, no worker pool, no second map size, no terrain, no aura implementation.
- Cross-engine determinism is still unverified. The reference and these timings are Node 22 / V8.
- The battle harness is single fights. `settleFight`, rival selection, and a full run are outside it.

## Remaining bottlenecks

In the order they dominate a current fight:

1. Smash Dijkstra on contact (`target-rush` 146 ms of smash, `dense-defense` 127 ms), with hit rates of 60–71%.
2. Attack slots and targeting on a full-duration crowded fight (`congestion-gate` 291 ms and 228 ms) once smash has been cached down to two builds.
3. Replay recording, when it is turned on (up to 1 438 ms on that same fight).
4. Cache checks on a battle that never rebuilds (about 12 ms).

Items 1 and 2 are the ones a later map or a later army will multiply. Item 3 is avoided by the headless path this throughput used. Item 4 is too small to redesign.
