# Simulation benchmark and regression harness — E00.3a through E00.3e

Status: the harness still locks battle results in `src/sim/regression/reference.ts`. E00.3b caches flow fields inside one battle. E00.3c speeds each Dijkstra that still runs. E00.3d changes combat resolution so mirrored cities draw; the reference was regenerated for that correction. The historical tables below are the runs from those slices. The tick rate is unchanged. The correction and the outcome diffs are in [SYMMETRY](SYMMETRY.md). E00.3e measures the merged E00.3d code again and does not change it. The final baseline, playtesting throughput, and the rules for reading a later timing change are in [PERFORMANCE](PERFORMANCE.md).

Roles for this slice: design lead scoped it, then prototype development implemented it. Systems design, economy design, and playtest review were skipped. The probe does not change rules, resources, or what a player sees. There is no player-experience hypothesis to judge. Manual gameplay was not run.

## Baseline
- Player action: unchanged. Build and fight play the same.
- Hypothesis: a later flow-field optimization is acceptable when `npm test` still matches this reference. A timing drop in `npm run bench` is evidence of speed, not of correctness.
- Rule sources: current `sim/fight.ts` and [BASELINE](BASELINE.md). The GDD is not implemented here.
- Delta: opt-in observation, a scenario catalogue, a committed behavior reference, and a repeatable timing run.
- Completion: `npm test` locks behavior; `npm run bench` reports the timings below; `npm run build` typechecks and bundles.

## What is locked
`npm test` re-simulates every scenario and compares it to `src/sim/regression/reference.ts`.

Locked for each scenario:
- Outcome, end reason, tick count, and the duration float produced by `ticks * tick`.
- Keep destruction times, in ticks and in the existing float seconds.
- Units spawned, raid loot, and both players' end gold.
- Destroyed building ids, plus each death's id, side, kind, and tick.
- Path and unit samples at ticks 0, 80, 400, and the final tick. Each sample stores flow-field checksums for smash, rush, loot, and siege, on both sides, before movement and after a destruction rebuild. It also stores a checksum of every unit still in the array and the first 8 living units per side (position, hp, intent, flow layer, next step).
- A digest of every replay frame (building hp, unit position, intent, target, and path tiles).

Replay on and replay off must produce the same fight result apart from frames. `quiet-keeps`, `symmetry-barracks`, and `economy-only` are simulated twice with replay on; the second run must match the first.

`observeSiege` is checked against `resolveSiege` on an 8-second prefix of `early-small`. The clock is read only when a probe is present. Simulation branches never read it.

Call counts and milliseconds are not locked. A faster field that leaves these battles unchanged passes. A faster field that moves a unit, a death, or a checksum fails.

Refresh the file with `npm run regression:capture` only when a behavior change is intentional. Review the diff as a gameplay change. Do not refresh it to make a performance-only patch pass.

## Known defect: side asymmetry (fixed in E00.3d)
Identical cities should end in a draw with the same states. At the time of this table they did not. This was the E00.2 combat defect, locked so an optimization could not silently reshuffle it. E00.3d removes the bias. `symmetry-barracks` and `congestion-gate` now draw, and `src/sim/symmetry.test.ts` checks every frame. The numbers in the table are the pre-fix lock.

The favored side depends on the layout. E00.2 saw a player loss on mirrored rivals and on one barracks versus one barracks. This harness records both directions:

| Scenario | Cities | Outcome | Ticks | Duration | Spawns (player/enemy) | End gold (each) | Keep that falls |
|---|---|---|---:|---:|---:|---:|---|
| `symmetry-barracks` | Keep + one barracks, 80 gold | player loss | 1136 | 56.800000000000004 s | 18/18 | 44 | player |
| `congestion-gate` | Five barracks and a two-tile wall gap, 500 gold | player win | 1396 | 69.8 s | 115/115 | 270 | enemy |

Spawn counts and end gold match. The winner does not. `economy-only` and `quiet-keeps` are also mirrored and do draw, because no units fight: the first times out at 1500 ticks with farms and markets, and the second ends at tick 0 as `armies-gone`.

## Scenarios
All battles use the default 75 s duration unless the simulation ends earlier. Cities are built with `makeBuilding` and rejected if a footprint overlaps or leaves the 30×30 city.

| Id | Category | What it stresses |
|---|---|---|
| `early-small` | early | One barracks and 40 gold against rival 0 |
| `mid-rival` | mid | Two barracks, a tower, and a farm against rival 4 |
| `late-rival` | late | Mixed barracks, archery, stables, workshop, towers, farms, and walls against rival 9 |
| `congestion-gate` | congestion | Five barracks each, 500 gold, units funnelled through a two-tile gap. Known defect |
| `dense-defense` | defense | Guards and rams against a solid wall line and towers |
| `destruction-line` | destruction | Guards breaking farms and markets. Deaths are recorded on more than one tick |
| `target-smash` | targeting | Barracks (smash) against a barracks, a farm, and a tower |
| `target-hunt` | targeting | Archery (hunt) |
| `target-rush` | targeting | Stables (rush) |
| `target-loot` | targeting | Raider camp (loot) |
| `target-siege` | targeting | Workshop (siege) |
| `economy-only` | no military | Farms and markets only. Full timeout, zero spawns |
| `quiet-keeps` | no military | Keeps only. Ends before the first tick |
| `symmetry-barracks` | symmetry | Identical keep and barracks. Known defect |

Targeting time is tower nearest-enemy selection plus each unit's nearest-foe search inside `engageEnemyUnit`. Attack-slot time is `assignAttackSlots` in the tick loop, including its own foe scan that skips units already in contact. Replay snapshots call that function again and are not included in the slot time. They are included in the replay-on wall time.

Flow time is every `computeFlow` call, split by smash, rush, loot, and siege, and by side. The opening rebuild and any rebuild after a death are included.

## How to run
```
npm test
npm run bench
npm run regression:capture
```

The scripts select behavior with Vitest's `--mode` flag (`--mode bench`, `--mode capture`), read in tests as `import.meta.env.MODE`. They use no shell variable syntax, so they run the same in bash, PowerShell, and `cmd.exe`. `npm test` runs in the default `test` mode, which skips the benchmark and compares against the reference instead of rewriting it.

The benchmark is not a pass/fail gate. One warm-up run is discarded for each mode, then three runs are measured. Mean and median use the measured runs only. The report is written to `bench-report.md` in the repo root (gitignored). The optional `BENCH_OUT` environment variable overrides that path.

Cost: 14 scenarios × 3 modes × 4 runs = 168 full battles. That took 360 s on the machine below. The regression check in `npm test` re-simulates all 14 battles with replay on, plus a plain run of each. That raised `npm test` from about 13 s (E00.2) to about 68 s.

Modes:
- Replay off and replay on: uninstrumented `resolveSiege` wall time. This is the total simulation runtime.
- Instrumented: `observeSiege` with replay off. This supplies tick count, flow calls and time by field type, targeting time, and attack-slot time. Timer and sample cost sit inside this wall time, so subsystem milliseconds are not a partition of the uninstrumented total. Flow share is flow time divided by the instrumented wall time.

## Measured run
The table below is one run of `npm run bench` on this machine. It is a snapshot, not a budget. Re-run the command before comparing an optimization. Do not treat a difference of a few percent as a result.

Captured: Monday, 7 December 2026 at 19:32:05 GMT+5:30 (Asia/Calcutta); 2026-12-07T14:02:05Z UTC. Commit: this branch, before any optimization.
Environment: Node v22.23.5, V8 12.4.254.21-node.57, linux x64, Intel Xeon Processor (4 logical CPUs), 16 004 MiB. Cloud VM, single-threaded run, other load not controlled.

| Scenario | Ticks | Off mean ms | Off median | On mean ms | On median | Flow ms | Flow share | Targeting ms | Slots ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| early-small | 667 | 1525.18 | 1519.72 | 1568.04 | 1573.23 | 1429.76 | 97.2% | 2.02 | 23.36 |
| mid-rival | 810 | 1771.62 | 1770.47 | 1845.64 | 1845.56 | 1741.33 | 96.9% | 5.55 | 29.73 |
| late-rival | 1500 | 3437.66 | 3442.07 | 3858.14 | 3842.73 | 3363.94 | 93.6% | 60.33 | 102.26 |
| congestion-gate (known defect) | 1396 | 3293.45 | 3293.04 | 3523.93 | 3532.52 | 3008.58 | 92.9% | 51.14 | 116.69 |
| dense-defense | 1391 | 2473.68 | 2452.84 | 2465.98 | 2450.72 | 2292.59 | 97.2% | 1.04 | 31.60 |
| destruction-line | 792 | 1755.86 | 1755.97 | 1844.10 | 1842.71 | 1713.86 | 96.6% | 6.32 | 31.56 |
| target-smash | 948 | 2092.20 | 2094.61 | 2130.97 | 2129.67 | 2041.17 | 97.6% | 1.70 | 27.07 |
| target-hunt | 722 | 1622.38 | 1628.13 | 1608.64 | 1602.18 | 1545.47 | 98.0% | 1.00 | 15.78 |
| target-rush | 998 | 2188.53 | 2175.62 | 2245.96 | 2239.90 | 2163.85 | 97.4% | 1.31 | 34.74 |
| target-loot | 884 | 1975.32 | 1974.99 | 2028.35 | 2029.75 | 1923.13 | 97.8% | 1.39 | 22.78 |
| target-siege | 781 | 1731.89 | 1722.22 | 1813.17 | 1792.74 | 1731.12 | 97.4% | 0.94 | 25.52 |
| economy-only | 1500 | 3308.54 | 3306.79 | 3307.69 | 3305.86 | 3280.50 | 99.3% | 0.00 | 2.00 |
| quiet-keeps | 0 | 1.71 | 1.61 | 1.54 | 1.45 | 1.51 | 78.7% | 0.00 | 0.00 |
| symmetry-barracks (known defect) | 1136 | 2412.85 | 2413.40 | 2488.94 | 2479.70 | 2371.78 | 97.9% | 2.15 | 24.32 |

Flow fields by type (instrumented run, calls are identical across repeats):

| Scenario | smash calls | smash ms | rush calls | rush ms | loot calls | loot ms | siege calls | siege ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| early-small | 1344 | 365.10 | 1344 | 329.71 | 1344 | 385.63 | 1344 | 349.32 |
| mid-rival | 1626 | 446.43 | 1626 | 386.52 | 1626 | 491.00 | 1626 | 417.38 |
| late-rival | 3008 | 875.94 | 3008 | 650.15 | 3008 | 1085.89 | 3008 | 751.96 |
| congestion-gate | 2814 | 786.91 | 2814 | 625.15 | 2814 | 894.20 | 2814 | 702.33 |
| dense-defense | 2802 | 732.76 | 2802 | 508.55 | 2802 | 370.09 | 2802 | 681.20 |
| destruction-line | 1596 | 443.89 | 1596 | 370.07 | 1596 | 495.89 | 1596 | 404.00 |
| target-smash | 1900 | 519.90 | 1900 | 472.70 | 1900 | 554.39 | 1900 | 494.17 |
| target-hunt | 1448 | 393.38 | 1448 | 357.20 | 1448 | 420.22 | 1448 | 374.67 |
| target-rush | 2000 | 551.56 | 2000 | 501.45 | 2000 | 587.03 | 2000 | 523.82 |
| target-loot | 1772 | 490.32 | 1772 | 445.40 | 1772 | 521.53 | 1772 | 465.88 |
| target-siege | 1566 | 440.92 | 1566 | 401.84 | 1566 | 468.51 | 1566 | 419.85 |
| economy-only | 3002 | 831.01 | 3002 | 740.16 | 3002 | 909.91 | 3002 | 799.42 |
| quiet-keeps | 2 | 0.53 | 2 | 0.51 | 2 | 0.01 | 2 | 0.46 |
| symmetry-barracks | 2276 | 618.40 | 2276 | 564.34 | 2276 | 622.04 | 2276 | 567.00 |

## Findings
- **Flow-field rebuilds are 93–99% of instrumented time** in every battle that ticks. E00.2's CPU profile put `computeFlow` at about 89%. That was a sampling profile of the whole process. This figure is wall-clock timing around each call. Both point the same way.
- **Rebuilds do not depend on activity.** `economy-only` has no units and no deaths, yet it costs 3.3 s, about the same as the busiest battles. Each tick rebuilds all 8 fields (4 types × 2 sides). A battle of N ticks makes at least 2N + 2 calls per type. Extra calls come only from rebuilds after a death.
- **A call typically costs 0.25–0.36 ms.** Loot is the most expensive when both sides have loot targets (0.36 ms in `late-rival`). Rush is cheaper when walls seal routes (0.18 ms in `dense-defense`). Loot is cheapest when one side has no loot targets and copies the smash field instead (0.13 ms average in `dense-defense`).
- **Targeting and attack slots are small.** The busiest battles spend about 50–60 ms on targeting and about 100–120 ms on attack slots. Together that is under 5% of total time.
- **Replay adds 0–12%.** The largest share is in `late-rival` (+12%). In battles with few units, the difference is inside run-to-run noise.
- **Run-to-run spread is small.** Median and mean differ by under 1.5% in every battle that ticks. Treat changes smaller than that as noise.

## E00.3b: flow-field caching

Roles: the task scoped the slice. Prototype development implemented it. Systems design, economy design, and playtest review were skipped. Rules, resources, and what a player sees are unchanged. There is no player-experience hypothesis. Manual gameplay was not run. The behavior gate is the E00.3a reference. The speed gate is the benchmark below.

### Invalidation
The cache is stored on the fight grid and discarded with it. Nothing is reused across battles.

`paint` bumps a topology revision. That is the opening occupancy and one bump per tick that destroys any number of buildings, not one bump per building. Goal cells and step costs are read from that occupancy, so the cache does not hash the map. A later terrain or traversal-cost change should bump the same revision.

- **Rush and siege** recompute when the revision changes (`cold` the first time, then `topology`).
- **Loot with goals** does the same.
- **Loot with no goals** points its arrays at the current smash arrays. The first switch is `cold` if loot was never built, otherwise `loot-targets`. Later smash writes, including contact-mask rebuilds and the unblocked rebuild after a death, stay visible without a copy.
- **Smash** is not reused just because occupancy is unchanged. Each contact-blocked rebuild fills a reused mask buffer from the smash field already stored (the previous rebuild), then compares it to the mask that built the stored field. A different mask is `contact-mask`. An empty mask restores the unblocked field saved for this revision, which is the same result as building with no mask. The post-death rebuild does not apply the contact mask. A field built with a non-empty mask is not used for that unblocked rebuild.

`calls` in the meter are Dijkstra builds. Hits are separate. A loot alias sync is neither.

### Checks that replaced the every-tick assertions
`assertMeter` now requires, per field type: misses equal calls, calls do not exceed the old ceiling of both sides times (opening + one contact rebuild per tick + one unblocked rebuild per tick), and calls plus hits plus loot fallback syncs is at least 1. Side counts may differ. Repeats must produce the same call, hit, and invalidation counts. `attackSlotsCalls === ticks` still holds. `src/sim/benchmark.bench.ts` still requires a smash, rush, and siege computation in every scenario, because the opening still builds those fields. Loot may be only an alias (`quiet-keeps`).

The behavior reference was not regenerated. `directed` and `settled` checksums still hash the full field arrays. `rebuiltAfterDeaths` still means the tick was marked dirty.

### Measured run
Same machine and method as a fresh before-run of the uncached code, then the cached code. Replay-off median is the runtime compared below. Speedup is that median divided by the cached median.

Before: Monday, 7 December 2026 at 20:55:12 GMT+5:30 (Asia/Calcutta); 2026-12-07T15:25:12.649Z UTC. The whole `npm run bench` took 360.70 s.
After: Monday, 7 December 2026 at 21:05:27 GMT+5:30 (Asia/Calcutta); 2026-12-07T15:35:27.250Z UTC. The whole `npm run bench` took 33.46 s.
Environment for both: Node v22.23.5, V8 12.4.254.21-node.57, linux x64, Intel Xeon Processor (4 logical CPUs), 16 004 MiB. Cloud VM, single-threaded, other load not controlled. The E00.3a table above is an earlier run on the same machine class and is not the before column here.

Previous flow computations are the E00.3a-style counts: every type was rebuilt every tick, so each type has the same count and the total is 4 times that. Those counts include the loot copy. Cached loot calls are Dijkstra only.

| Scenario | Before median ms | After median ms | Speedup | Before flow computations | After (smash/rush/loot/siege) | Smash hit rate | Rush hit rate |
|---|---:|---:|---:|---:|---|---:|---:|
| early-small | 1541.29 | 196.60 | 7.84× | 5376 | 622/10/10/10 | 53.7% | 99.3% |
| mid-rival | 1768.44 | 139.94 | 12.64× | 6504 | 402/6/6/6 | 75.3% | 99.6% |
| late-rival | 3442.82 | 174.78 | 19.70× | 12032 | 8/8/8/8 | 99.7% | 99.7% |
| congestion-gate (known defect) | 3178.15 | 530.95 | 5.99× | 11256 | 1300/22/22/22 | 53.8% | 99.2% |
| dense-defense | 2354.10 | 259.79 | 9.06× | 11208 | 825/20/10/20 | 70.6% | 99.3% |
| destruction-line | 1772.16 | 142.63 | 12.43× | 6384 | 354/12/12/12 | 77.8% | 99.2% |
| target-smash | 2092.64 | 195.46 | 10.71× | 7600 | 644/4/4/4 | 66.1% | 99.8% |
| target-hunt | 1593.91 | 97.21 | 16.40× | 5792 | 312/4/4/4 | 78.5% | 99.7% |
| target-rush | 2242.25 | 203.19 | 11.04× | 8000 | 669/4/4/4 | 66.5% | 99.8% |
| target-loot | 1941.35 | 152.26 | 12.75× | 7088 | 486/4/4/4 | 72.6% | 99.8% |
| target-siege | 1715.01 | 169.10 | 10.14× | 6264 | 554/4/4/4 | 64.6% | 99.7% |
| economy-only | 3293.56 | 12.48 | 263.91× | 12008 | 2/2/2/2 | 99.9% | 99.9% |
| quiet-keeps | 1.45 | 1.47 | 0.99× | 8 | 2/2/0/2 | 0% | 0% |
| symmetry-barracks (known defect) | 2400.22 | 161.96 | 14.82× | 9104 | 523/4/4/4 | 77.0% | 99.8% |

Rush and siege hit rates match in every scenario. `dense-defense` loot does not: that enemy has no loot goals, so the player side aliases smash (0 Dijkstra builds) and the enemy side builds loot 10 times. Hit rate 99.6%, plus one fallback sync. `quiet-keeps` aliases both loot fields (2 fallback syncs) and has no tick in which a field can be reused.

Smash builds are not even across sides, because the two armies do not enter and leave contact on the same ticks. Counts are player/enemy: `symmetry-barracks` 2/521, `mid-rival` 3/399, `target-hunt` 2/310, `dense-defense` 815/10. Rush and siege stay even.

Economy-only computations fell from 12 008 to 8, which is 99.93% fewer. Every battle that ticks is at least 5.99× faster. `quiet-keeps` stays about 1.5 ms. The 0.02 ms median difference is inside the noise of a battle that ends before the first tick.

### Remaining bottlenecks
- **Smash contact changes.** Where units keep stepping into and off buildings, smash is still most of the time: 347 ms of the 531 ms congestion-gate median, and 67–84% of instrumented time in the other contact-heavy battles. The Dijkstra heap is still an array of objects. That replacement was out of scope.
- **Stable battles are no longer flow-bound.** `late-rival` recomputes each field 8 times (opening plus three death revisions, both sides) and spends 8.63 ms in Dijkstra. Replay-on median is 411.87 ms against replay-off 174.78 ms. Attack slots are 74.10 ms and targeting is 50.85 ms.
- **Cache checks are small.** The slowest check total is 10.93 ms (`late-rival`, 1 500 ticks). `economy-only` spends 9.56 ms checking and 2.29 ms in Dijkstra, inside a 12.48 ms battle.
- **`quiet-keeps` still pays for the opening fields.** There is no second tick to cache.

Not done in E00.3b, on purpose: lazy per-order fields, a new pathfinding algorithm, multithreading, tick-rate changes, and any combat-symmetry fix. E00.3c measured the search ideas again. The result is in the next section. The heap replacement named here did not pay. The symmetry fix is E00.3d, in the section after that.

## E00.3c: faster Dijkstra, same fields

Roles: the task scoped the slice. Prototype development implemented it. Systems design, economy design, and playtest review were skipped. Rules, resources, and what a player sees are unchanged. There is no player-experience hypothesis. Manual gameplay was not run. The behavior gate is the E00.3a reference, which was not regenerated. The speed gate is the benchmark below.

### What changed inside one search
The cache rules from E00.3b are unchanged. A rebuild still runs Dijkstra. Two things inside that search changed.

- Neighbor indices for the battlefield width and height are built once per size and shared. Order is east, west, south, north, the same order as the old direction list. The next-step and around passes read that table. The around pass still ignores the contact mask.
- The cost of entering each cell is cached per field and side on the topology revision. -1 means impassable. The contact mask is not in the table. A terrain or cost change still has to bump that revision.

The queue is still an array of objects. A typed-array heap was measured and reverted. See the experiments.

Flow computation counts are unchanged. The comparison below is time.

### Measured run
Same machine and method as a fresh before-run of the E00.3b code, then this branch. Replay-off median is the runtime. Speedup is that median divided by the after median. Flow milliseconds are the instrumented mean. Smash is the contact-heavy part of that flow time.

Before: Tuesday, 8 December 2026 at 09:59:49 GMT+5:30 (Asia/Calcutta); 2026-12-08T04:29:49.087Z UTC. The whole `npm run bench` took 66.27 s.
After: Tuesday, 8 December 2026 at 10:15:17 GMT+5:30 (Asia/Calcutta); 2026-12-08T04:45:17.339Z UTC. The whole `npm run bench` took 34.27 s.
Environment for both: Node v22.23.5, V8 12.4.254.21-node.57, linux x64, Intel Xeon Processor (4 logical CPUs), 16 004 MiB. Cloud VM, single-threaded, other load not controlled.

| Scenario | Before median ms | After median ms | Speedup | Before flow ms | After flow ms | Before smash ms | After smash ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| early-small | 349.10 | 229.06 | 1.52× | 387.90 | 144.80 | 371.35 | 136.90 |
| mid-rival | 319.75 | 115.95 | 2.76× | 220.57 | 78.74 | 210.91 | 74.92 |
| late-rival | 290.79 | 212.66 | 1.37× | 16.22 | 7.53 | 4.02 | 1.98 |
| congestion-gate (known defect) | 1045.76 | 474.38 | 2.20× | 741.98 | 386.92 | 707.93 | 365.40 |
| dense-defense | 464.18 | 285.20 | 1.63× | 426.74 | 212.98 | 404.25 | 199.39 |
| destruction-line | 240.95 | 184.70 | 1.30× | 182.66 | 74.03 | 166.72 | 66.53 |
| target-smash | 385.72 | 145.65 | 2.65× | 357.56 | 118.27 | 351.56 | 115.77 |
| target-hunt | 229.33 | 90.66 | 2.53× | 202.89 | 64.93 | 194.89 | 62.37 |
| target-rush | 544.11 | 245.03 | 2.22× | 538.98 | 134.98 | 527.53 | 132.32 |
| target-loot | 287.73 | 132.15 | 2.18× | 214.17 | 84.42 | 208.83 | 82.03 |
| target-siege | 315.52 | 139.13 | 2.27× | 244.80 | 100.04 | 240.01 | 97.62 |
| economy-only | 16.64 | 14.62 | 1.14× | 4.03 | 1.92 | 0.91 | 0.48 |
| quiet-keeps | 2.76 | 1.65 | 1.67× | 2.85 | 1.14 | 0.97 | 0.39 |
| symmetry-barracks (known defect) | 367.71 | 130.51 | 2.82× | 237.10 | 92.65 | 232.47 | 90.35 |

`quiet-keeps` stays under 3 ms. The 1.11 ms gap is a battle that ends before the first tick. `economy-only` stays cache-check bound (13.30 ms of a 14.62 ms median). Computation counts match the E00.3b table, including congestion-gate 1300/22/22/22 and the uneven smash sides.

### Where the time went before the edit
One instrumented pass, before any of these edits. `congestion-gate` spent 791 ms in Dijkstra: search 467 ms, next-step 278 ms, around 36 ms, clear 1.6 ms, seed 4.5 ms. The search pushed 2 462 469 queue nodes and popped the same number. None were stale. Every reached cell was inserted once.

The next-step pass does not use the queue. After neighbor indices, that pass on the same battle was 39 ms and the around pass was 18 ms. That split was taken while a typed heap was still installed. The next-step pass does not read the queue, so the drop is the neighbor table.

### Experiments that were not kept
- **Typed-array heap.** Back to back on `congestion-gate`, with neighbor indices and the cost cache in both. Five replay-off runs, then one instrumented smash timing. Object heap: wall median 455.83 ms (439–621), smash 235.43 ms. Typed heap: wall median 570.14 ms (472–657), smash 245.43 ms. The wall ranges overlap, and the smash gap is one pass. The typed heap was removed. V8 is already cheap at short-lived queue nodes, and this search does not decrease-key.
- **Lazy fields.** Not implemented. On the before profile, rush, loot, and siege were 70 ms of 791 ms in `congestion-gate`. After the search speedup those three are 21 ms (6.07 + 8.40 + 7.05) of a 474 ms battle. Sample ticks hash all four fields. Rush reads its own distance to decide the smash fallback. Hunt switches to siege when enemies are gone. Skipping a field only on the uninstrumented path would make probed and unprobed battles different. The dependency is larger than the time.
- **Per-edge traversal cost, instead of the cache.** Back to back on `congestion-gate` after the neighbors were in and the typed heap was gone. Cost cache: wall median 462.36 ms (449–510), smash median 256.02 ms across 244.82, 262.00, 256.02. Per-edge cost: wall median 616.28 ms (587–649), smash median 378.41 ms across 374.78, 378.41, 393.80. The ranges do not overlap. The cache stays. It is rebuilt only when the topology revision changes, so contact-mask rebuilds reuse it.

### Recommendation
Further pathfinding work on this 68×30 map is past the cheap wins. Instrumented smash time on `congestion-gate` is still 365 ms, against a 474 ms replay-off median. Those are different runs, and the subsystem timer is not a slice of the wall time. A second queue shape did not move the search. Hierarchical search was out of scope and would put the tie-break at risk.

What is worth doing next is not another pathfinder:

- Attack slots are 178 ms in `congestion-gate` and 108 ms in `late-rival`.
- Targeting is 90 ms in `congestion-gate` and 70 ms in `late-rival`. It was not the bottleneck before this change. It is large enough now to profile before editing it, especially in stable battles, where Dijkstra is 7.53 ms.
- Replay recording dominates `late-rival` when it is on: median 578 ms against 213 ms with replay off. That is outside this task.

On a larger map the same full-grid Dijkstra will grow again. Neighbor indices and the cost table are sized from width and height, so that map does not need a new search structure first. Re-profile before adding one.

## E00.3d: symmetric combat, same cache

Roles: design lead scoped the contract, systems design recorded the rule delta in [SYMMETRY](SYMMETRY.md), and prototype development implemented it. Economy design was skipped. Gold amounts, prices, and upkeep did not change. Playtest review is the scenario evidence in that file. Manual gameplay was not run.

The cache rules and the Dijkstra from E00.3b and E00.3c are unchanged. What changed is which fights reach a building, so smash call counts move with the battle. `economy-only` and `quiet-keeps` still compute each field once per side. That is the check that the cache itself was not reopened.

### Measured run
Before is the E00.3c code on this machine, saved before the symmetry edit. After is this branch. Replay-off median is the runtime. Flow milliseconds and smash calls come from the instrumented pass. Smash calls are written `total (player/enemy)` in the raw report; the table uses the total.

Before: Tuesday, 8 December 2026 at 10:59:49 GMT+5:30 (Asia/Calcutta); 2026-12-08T05:29:49.066Z UTC.
After: Tuesday, 8 December 2026 at 11:26:09 GMT+5:30 (Asia/Calcutta); 2026-12-08T05:56:09.455Z UTC. The after `npm run bench` took 30.16 s inside Vitest.
Environment for both: Node v22.23.5, V8 12.4.254.21-node.57, linux x64, Intel Xeon Processor (4 logical CPUs), 16 004 MiB. Cloud VM, single-threaded, other load not controlled.

| Scenario | Before ticks | After ticks | Before median ms | After median ms | Before flow ms | After flow ms | Before smash calls | After smash calls |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| early-small | 667 | 634 | 124.84 | 112.65 | 97.02 | 85.79 | 622 | 531 |
| mid-rival | 810 | 807 | 91.23 | 100.45 | 60.23 | 64.82 | 402 | 429 |
| late-rival | 1500 | 1424 | 161.10 | 352.94 | 5.73 | 54.65 | 8 | 319 |
| congestion-gate | 1396 | 1500 | 395.37 | 501.33 | 216.29 | 1.49 | 1300 | 2 |
| dense-defense | 1391 | 1403 | 160.37 | 160.65 | 121.01 | 124.65 | 825 | 828 |
| destruction-line | 792 | 834 | 98.91 | 79.37 | 66.11 | 49.14 | 354 | 219 |
| target-smash | 948 | 1072 | 126.37 | 149.55 | 93.76 | 117.53 | 644 | 799 |
| target-hunt | 722 | 747 | 61.24 | 71.39 | 45.80 | 53.16 | 312 | 363 |
| target-rush | 998 | 1039 | 127.64 | 157.57 | 96.57 | 119.25 | 669 | 826 |
| target-loot | 884 | 892 | 94.35 | 103.82 | 69.49 | 78.95 | 486 | 542 |
| target-siege | 781 | 716 | 104.81 | 90.81 | 82.80 | 69.26 | 554 | 463 |
| economy-only | 1500 | 1500 | 12.19 | 11.92 | 1.51 | 1.78 | 2 | 2 |
| quiet-keeps | 0 | 0 | 0.97 | 1.02 | 0.92 | 0.93 | 2 | 2 |
| symmetry-barracks | 1136 | 1500 | 105.78 | 17.61 | 78.74 | 1.52 | 523 | 2 |

### What the numbers mean
`symmetry-barracks` and `congestion-gate` no longer walk into buildings, so smash is the opening field only (2 calls, 99.9% hits). Their flow time fell from 78.74 ms and 216.29 ms to 1.52 ms and 1.49 ms. `symmetry-barracks` wall time fell with it, 105.78 ms to 17.61 ms, even though the fight now runs all 1 500 ticks. `congestion-gate` wall time rose, 395.37 ms to 501.33 ms, because the units stay alive and fight each other: attack slots 95.68 ms to 232.31 ms, targeting 48.05 ms to 184.21 ms. That is the stalemate, not a cache miss.

`late-rival` is the opposite movement. It used to time out with 8 smash calls. It now enters the enemy city and wins, so smash calls go to 319 and the median goes from 161.10 ms to 352.94 ms. Slots and targeting roughly double (73.54 ms to 141.37 ms, 50.28 ms to 99.80 ms). The rush, loot, and siege hit rates stay at 99.5%.

`dense-defense` is the stable contact battle: 160.37 ms to 160.65 ms, smash calls 825 to 828. `economy-only` and `quiet-keeps` are flat. The equal-distance planner does not show up as its own cost next to Dijkstra.

Cache-check time stays in the same band, 0 ms to about 12 ms. The slowest after check is `congestion-gate` at 12.10 ms across 1 500 ticks.

### Where time goes now
Contact smash is still the cost when an army reaches buildings. `dense-defense` spends 116.24 ms of its flow time in smash, inside a 160.65 ms median. `target-rush` spends 117.23 ms of flow in smash, inside a 157.57 ms median.

On a mirrored stalemate the cost has moved. `congestion-gate` spends 1.49 ms in Dijkstra and 232.31 ms in attack slots. Replay-on median for that battle is 1 330.06 ms against 501.33 ms with replay off. Recording the frames is the larger gap, and it was already the pattern on `late-rival` before this change.

The planner groups units by remaining distance and resolves one group at a time. It does not rebuild a flow field and it does not repaint the whole occupancy map between groups. Those two choices are what keep the E00.3b and E00.3c gains.

The validation pass on this branch did not change the resolver. A rerun on Tuesday, 8 December 2026 at 12:48:13 GMT+5:30 (Asia/Calcutta); 2026-12-08T07:18:13.850Z UTC took 30.02 s inside Vitest. Tick counts and flow-call counts match the table above, including `congestion-gate` and `symmetry-barracks` at 2 smash calls and `late-rival` at 319. Replay-off medians moved by a few milliseconds (`congestion-gate` 501.33 to 509.95, `symmetry-barracks` 17.61 to 17.03, `dense-defense` 160.65 to 160.28). That is the same fight measured again.

## Remaining gaps
- One machine and one run, in each slice above. No CPU pinning, no isolation from other VM load. The same code has already differed by more than the optimization gaps when the runs were on different days. [PERFORMANCE](PERFORMANCE.md) records that spread.
- No browser timing. Phaser playback cost is not measured.
- Cross-engine determinism is still unverified (`Math.hypot`, float rounding). The reference was captured on Node 22 / V8 only.
- Unit samples hold 8 living units per side in full. Every other unit is covered only by a checksum, so a mismatch there shows that something changed, not which unit.
- The reference file is about 290 kB of generated TypeScript. Its diff is reviewable per scenario but not small.
- Run-level behavior (`settleFight`, rival selection, caps) is outside this harness. It covers single battles only.
- Movement resolution has no timer. The E00.3e report names the untimed remainder of the instrumented pass instead of calling that remainder movement.

## E00.3e: final baseline on the merged symmetry fix

Roles: the task scoped a measurement. Prototype development ran the existing harness and wrote the record. No rule, cost, or simulation path changed. There is no player-experience hypothesis. Manual gameplay was not run.

Pinned commit: `ad52626157ff9c3f67c45becf82001f561f64855` (`Merge pull request #24 from RedVeil/e00.3d/combat-symmetry`). Every figure in this section and in [PERFORMANCE](PERFORMANCE.md) is that commit.

Captured: Tuesday, 8 December 2026 at 16:30:34 GMT+5:30 (Asia/Calcutta); 2026-12-08T11:00:34.759Z UTC. The Vitest run took 34.75 s. Method is unchanged: one warm-up discarded per mode, then three measured runs. Replay off and replay on are uninstrumented `resolveSiege`. Flow, targeting, attack slots, and cache checks are a separate `observeSiege` pass with replay off. Range is the minimum and maximum of those three measured runs.

Environment: Node v22.23.5, V8 12.4.254.21-node.57, linux x64, Intel Xeon Processor (4 logical CPUs, KVM, BogoMIPS 4800, no CPU frequency exposed), 16 004 MiB. Load average 0.02 at the start. This is the same Node and the same machine class as E00.3a–E00.3d, and a different session. Tick counts and smash calls match the E00.3d table, including `congestion-gate` and `symmetry-barracks` at 2 smash calls and `late-rival` at 319. The fights are the same fights. The milliseconds are not a new optimization result.

| Scenario | Ticks | Off median ms | Off range | On median ms | On range | Flow ms | Smash calls | Smash hit rate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| early-small | 634 | 127.19 | 119.12–127.25 | 160.03 | 151.88–199.94 | 94.08 | 531 | 58.5% |
| mid-rival | 807 | 112.05 | 111.66–113.27 | 161.73 | 161.35–167.81 | 72.65 | 429 | 73.5% |
| late-rival | 1424 | 397.93 | 390.54–402.66 | 891.07 | 881.89–895.19 | 59.58 | 319 | 88.9% |
| congestion-gate | 1500 | 554.87 | 553.86–555.02 | 1437.67 | 1435.43–1481.22 | 1.89 | 2 | 99.9% |
| dense-defense | 1403 | 175.85 | 175.00–188.80 | 225.40 | 223.37–227.76 | 135.70 | 828 | 70.7% |
| destruction-line | 834 | 86.99 | 85.93–87.00 | 138.49 | 136.10–175.80 | 51.36 | 219 | 87.0% |
| target-smash | 1072 | 168.01 | 164.37–171.70 | 210.20 | 209.63–220.18 | 146.25 | 799 | 62.8% |
| target-hunt | 747 | 84.39 | 81.00–87.48 | 110.51 | 106.95–111.05 | 67.00 | 363 | 75.8% |
| target-rush | 1039 | 200.04 | 198.52–218.24 | 254.50 | 253.29–266.01 | 148.61 | 826 | 60.3% |
| target-loot | 892 | 126.16 | 126.16–126.71 | 150.37 | 147.14–157.80 | 93.69 | 542 | 69.7% |
| target-siege | 716 | 186.40 | 159.15–186.66 | 143.47 | 140.46–145.41 | 83.08 | 463 | 67.8% |
| economy-only | 1500 | 14.11 | 13.96–14.43 | 17.20 | 16.20–17.34 | 1.74 | 2 | 99.9% |
| quiet-keeps | 0 | 1.20 | 1.15–1.21 | 1.13 | 1.07–1.16 | 1.07 | 2 | 0% |
| symmetry-barracks | 1500 | 20.78 | 20.64–21.20 | 38.08 | 37.26–40.94 | 1.59 | 2 | 99.9% |

`target-siege` is the sample to distrust. Its three replay-off runs were 159.15–186.66 ms, and its replay-on median was 143.47 ms. A later 71-repeat replay-off series on the same commit, in [PERFORMANCE](PERFORMANCE.md), has median 106.77 ms and range 98.05–182.18 ms. One suite sample sits inside that range, well above the median. The other two sit just above the later maximum. Use the long-run median for that scenario's steady cost. The flow time above is the instrumented pass, which is a different run from the wall-clock columns.

Contact battles are still smash-bound (`dense-defense` smash 126.51 ms, `target-rush` smash 146.18 ms). The mirrored stalemate is not: `congestion-gate` spends 1.89 ms in Dijkstra, 291.22 ms in attack slots, and 227.89 ms in targeting. `late-rival` is slots and targeting as well (153.89 ms and 109.82 ms) with 59.58 ms of Dijkstra. Replay recording is the largest single gap on those two: 1 437.67 ms and 891.07 ms with replay on.

Rush, loot, and siege stay at a handful of builds per battle except where buildings actually fall. `economy-only`, `quiet-keeps`, `symmetry-barracks`, and `congestion-gate` still build each of those fields once per side. `dense-defense` loot is still the alias case: 0 player builds, 10 enemy builds, one fallback sync, 99.6% hits.
