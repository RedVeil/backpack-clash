# Simulation benchmark and regression harness — E00.3a

Status: harness only. No gameplay rule changed. Pathfinding still dominates combat, and mirrored cities still fail to draw. Those are measurements and a known defect. This slice does not optimize either one.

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

## Known defect: side asymmetry
Identical cities should end in a draw with the same states. They do not. This is the E00.2 combat defect. It is locked so an optimization cannot silently "fix" or reshuffle it. Fixing it changes battle outcomes and still needs owner approval.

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

## E00.3b: instrumentation that assumes a rebuild every tick
The current code rebuilds all 8 flow fields at the opening, once per tick (contact-blocked smash), and again after any death. Some instrumentation checks encode that. An optimization that skips unchanged rebuilds, or builds fields per side or on demand, must update the checks below in the same PR. The behavior reference must not change.

**Must change when rebuilds are skipped, per side, or lazy:**

| Location | Current check | Why it breaks |
|---|---|---|
| `src/sim/bench/run.ts`, `assertMeter` | Throws if any field type has fewer than `ticks + 1` calls | Skipping unchanged ticks drops calls below one per tick. The benchmark aborts. |
| `src/sim/bench/run.ts`, `assertMeter` | Throws if side 0 and side 1 call counts differ | Per-side invalidation rebuilds only the side whose inputs changed. |
| `src/sim/regression.test.ts`, "matches an uninstrumented fight and records every flow type" | Every type has `calls >= ticks + 1`, equal side calls, and `sides[0].ms > 0` | Same reasons. A side that is never rebuilt after the opening can also report near-zero time. |
| `src/sim/benchmark.bench.ts` | Every type has `calls > 0` in every scenario | Holds while the opening builds all 8 fields. Fails if fields are built only when a unit uses that order (for example, `quiet-keeps` and `economy-only` have no units). |

What replaces them is an E00.3b decision. A check that still fits a skipped, per-side, or lazy rebuild is: calls per type are deterministic across repeats, calls do not exceed the current every-tick count, and skipped or cached rebuilds are counted separately so the calls column is not read as work done.

**Reporting that changes meaning:**
- Flow timing is recorded inside `computeFlow` (`noteFlow`). A new incremental or cached path that bypasses `computeFlow` is not timed unless it calls the meter itself.
- The loot fallback that copies the smash field counts as a call.
- The findings above ("all 8 fields every tick", "at least 2N + 2 calls per type") describe this baseline. Re-run `npm run bench` and record new numbers. Do not edit these.

**Must stay identical (behavior reference):**
- `directed` and `settled` flow checksums hash the full `dist`, `next`, and `around` arrays of all 8 fields at ticks 0, 80, 400, and the final tick. A cached field must equal the field a fresh rebuild would produce at those ticks. `directed` is read right after the in-tick contact-blocked rebuild point, whether that rebuild runs or is skipped.
- A field type that is never built, or is stored in a different layout, changes its checksum even when no unit moves differently. That is a reference change. Re-capture only with owner review, and record why.
- `rebuiltAfterDeaths` records whether the tick was marked dirty, not whether `computeFlow` ran.
- `attackSlotsCalls === ticks` does not depend on flow rebuilds and should keep holding.

## Remaining gaps
- One machine and one run. No CPU pinning, no isolation from other VM load.
- No browser timing. Phaser playback cost is not measured.
- Cross-engine determinism is still unverified (`Math.hypot`, float rounding). The reference was captured on Node 22 / V8 only.
- Unit samples hold 8 living units per side in full. Every other unit is covered only by a checksum, so a mismatch there shows that something changed, not which unit.
- The reference file is about 290 kB of generated TypeScript. Its diff is reviewable per scenario but not small.
- Run-level behavior (`settleFight`, rival selection, caps) is outside this harness. It covers single battles only.
