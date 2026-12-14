# Sand-inspired simultaneous movement resolver · E06.1c

Status: used by sand-inspired combat in `src/sim/fight.ts`. Historical combat versions do not call it. See [SAND_COMBAT](SAND_COMBAT.md).

## Purpose

Coordinate per-tick unit movement intentions across the full battlefield without flow fields, pathfinding, attack-slot allocation, or future reservations. Planning, conflict resolution, and execution are separate phases so live occupancy is not mutated while intentions are evaluated.

## API

| Export | Role |
|---|---|
| `SandMovementIntention` | Stable id, side, anchor, occupied cells, movement budget, ranked candidates |
| `SandMovementCandidate` | Destination footprint + movement cost |
| `SandBattlefield` | Width, height, tick (parity), external `isNavigable(cell, mover)` |
| `SandNavigationMover` | Id, side, origin, and destination footprint. Valid only during the `isNavigable` call |
| `resolveSandMovements` | Deterministic acceptance set, optional diagnostics, and `invalidReason` for bad input |
| `executeSandMovements` | Apply accepted moves to budgets, anchors, and footprints |
| `projectOccupancy` | Post-resolution occupancy map for tests and callers |

Navigation masks and aggro are **not** implemented here. Callers supply eligibility. `isNavigable` receives the cell and a mover context (`id`, `side`, `origin`, `destination`), so a side-specific mask can reject a cell for one army and allow it for the other. A predicate that ignores the mover argument remains valid. `shouldRemainStationary` is optional for a lost contest that still satisfies melee approach behavior.

## Evaluation order

Fixed **right-to-left** by evaluation anchor column (`max x` of the footprint). Within a column, **even ticks** evaluate top-to-bottom (`min y` at that column); **odd ticks** evaluate bottom-to-top (`max y`). Input array order is ignored.

When destinations overlap, the earlier evaluator in that order gets the cell only while its claim is still viable. A higher-priority claim that is waiting on a dependency reserves the cell. A lower-priority claim does not take it merely because that lower claim is ready sooner. If the preferred claimant then loses a required dependency, and no later candidate of that claimant frees the cell, the next claimant is accepted in the same wave.

## Validation rules

For each candidate attempt:

- In bounds; navigable; budget ≥ cost.
- Destination cells already claimed by another **accepted** move are contested.
- **Direct swaps** (mutual single-step exchange of footprints) are rejected.
- **Acquired** cells (destination minus origin) must be vacated by occupants that have **accepted** moves; intentions alone do not free cells.
- **Retained** cells (overlap of origin and destination) stay with the mover and are not offered to anyone else.
- Dependency edges form a directed graph; **cycles** reject the candidate.
- Overlapping starting footprints return `invalidReason: 'overlapping-start'` and an empty acceptance set. Duplicate ids return `'duplicate-id'`. The input is rejected before any move is accepted.

## Algorithm

Each wave looks at the current candidate of every unit that is still undecided. Static failures (bounds, navigation, budget) and explicit stay candidates are settled before any dependency work, so a unit does not wait on a candidate that can never succeed.

Acquired cells are destination cells the mover does not already occupy. A retained cell stays with the mover and is not offered to anyone else.

For each acquired cell the resolver distinguishes three cases:

- **Vacated by the occupant's current candidate.** The mover depends on that occupant. The whole dependency graph is accepted or rejected together, including long chains in either direction. A chain is not walked one unit per wave.
- **Unresolvable.** The occupant is already stationary, already moved without leaving the cell, or has no later candidate that leaves the cell. The candidate fails and the mover tries its next ranked destination. A permanent block propagates through the current chain in the same wave, so a stuck file does not retry one unit at a time.
- **Unresolved.** The occupant's current candidate does not leave the cell, but a later candidate might. The mover keeps this destination and waits for the occupant to choose. That wait is not treated as a permanent block, so a lateral escape at the front of a file can still release the units behind it.

Direct swaps are 2-cycles in that graph. Longer cycles are rejected the same way. Neither accepts a partial exchange.

Contested cells are labeled inside the wave. A unit is accepted only when every dependency is accepted and no higher-priority claim on its cells is still open. A deferred higher-priority claim stays open, so it reserves those cells. A higher-priority unit that loses a dependency with no later candidate that frees the cell is eliminated, and the next claimant can be accepted before the wave ends. Each unit is labeled at most once. Accepted moves are not revoked so a later alternative can be searched.

`maxPasses` defaults to 64 (`DEFAULT_MAX_PASSES`). One pass is one wave. Waves stop when every unit has moved or stayed, when a wave changes nothing, or when the cap is hit. Candidate indexes only move forward. If a wave would otherwise stall because every remaining unit is deferred, each of those units advances one candidate. That promotion is the bound when the current preferences cannot be satisfied together. The resolver does not search combinations of candidates for a globally best assignment.

The hot path uses integer cell indexes, dense occupancy and claim arrays, and flat dependency buffers. Scratch buffers grow to the largest battlefield seen and are reused on later calls. Diagnostics are collected only when requested.

## Execution

`executeSandMovements` checks the whole batch before it writes. Every move must match the unit's current footprint, fit the remaining budget, and leave a non-overlapping occupancy after all departures and arrivals, including retained cells. If any check fails, the state is left unchanged. A second application of the same batch is stale and is rejected, so a unit is not moved or charged twice.

## Diagnostics (optional)

When `diagnostics: true`, the resolver records passes, contests, dependency failures, stationary blockers, cycles, alternative attempts, and units that wanted to move but did not.

## Guarantees and limits

- Deterministic for a fixed field, tick, and set of intentions. Equal evaluation anchors break ties by unit id, not by input order.
- At most one accepted displacement per unit.
- Valid input (disjoint starts, unique ids) returns a batch whose final footprints do not overlap. A final sweep drops a mover if a finished footprint would still share a cell. Execution rejects an inconsistent batch as well.
- Overlapping starts and duplicate ids are rejected. `accepted` is empty and `invalidReason` names the error.
- `placementOverlaps` reports cells that would be shared after the accepted moves.
- Multi-cell footprints move atomically. A move with several dependencies is accepted only when every dependency leaves. This slice does not add rotation, playable multi-cell units, or navigation-mask generation.
- Direct swaps and longer dependency cycles are rejected.
- A deferred higher-priority claim is not lost to a lower-priority claim that becomes ready earlier. Eliminating the preferred claimant because a dependency failed does not leave the cell empty when another claimant is ready.
- When the current preferences cannot all be satisfied, the stall promotion above is the defined behavior. It is deterministic and bounded by one candidate step per stalled wave. The resolver does not search combinations of candidates.
- Does not replace `acceptedMoves` / `applyPlans` in active combat. Flow fields, aggro, snapshots, and historical replays are unchanged.
- Positional asymmetry from the evaluation order is accepted by design.

## Verification

- Unit tests: `src/sim/sandMovement/resolver.test.ts`
- Benchmark: `node node_modules/vitest/vitest.mjs run --mode sand-movement-bench src/sim/sandMovement/resolver.bench.ts`

## Benchmark

11 samples and 2 warmups per cell, same fixtures before and after the resolver rewrite, on this Codex Cloud host. Times are `resolveSandMovements` only. They are not whole-battle costs. Scratch buffers are reused after the warmup, which is the per-tick case.

The `blocked-chains` fixture places its rock at `width - 4`. For these unit counts the chain ends before that cell, so the row times an open eastward chain. A chain that actually dead-ends is covered by the regression test, which stays within 4 waves for 40 units.

### Before

| Units | Scenario | Median ms | P95 ms |
|---:|---|---:|---:|
| 50 | open | 2.891 | 6.239 |
| 50 | dense-columns | 1.625 | 1.905 |
| 50 | congestion | 1.064 | 1.219 |
| 50 | contested | 2.692 | 4.554 |
| 50 | blocked-chains | 1.786 | 1.892 |
| 50 | alternatives | 3.175 | 4.797 |
| 100 | open | 6.902 | 7.289 |
| 100 | dense-columns | 7.345 | 13.662 |
| 100 | congestion | 3.261 | 5.235 |
| 100 | contested | 3.179 | 3.522 |
| 100 | blocked-chains | 6.820 | 7.158 |
| 100 | alternatives | 17.788 | 22.584 |
| 250 | open | 42.756 | 45.247 |
| 250 | dense-columns | 35.442 | 36.831 |
| 250 | congestion | 21.787 | 22.763 |
| 250 | contested | 11.703 | 12.148 |
| 250 | blocked-chains | 44.965 | 45.707 |
| 250 | alternatives | 247.242 | 272.952 |
| 500 | open | 246.215 | 309.165 |
| 500 | dense-columns | 127.103 | 144.924 |
| 500 | congestion | 82.867 | 114.644 |
| 500 | contested | 37.408 | 51.347 |
| 500 | blocked-chains | 191.389 | 206.107 |
| 500 | alternatives | 2260.346 | 2498.370 |

### After the dense-array rewrite

These rows are the previous rewrite, kept for comparison. `contested` still submitted overlapping starts, and the resolver kept the last writer. `blocked-chains` is the open eastward chain described above. Congestion in that run also submitted duplicate ids; the current fixture gives the two lines distinct ids so the same geometry is resolved instead of rejected.

| Units | Scenario | Median ms | P95 ms |
|---:|---|---:|---:|
| 50 | open | 0.170 | 0.284 |
| 50 | dense-columns | 0.194 | 0.249 |
| 50 | congestion | 0.161 | 0.194 |
| 50 | blocked-chains | 0.137 | 0.267 |
| 50 | alternatives | 0.144 | 0.167 |
| 50 | contested | 0.283 | 0.581 |
| 100 | open | 0.193 | 0.412 |
| 100 | dense-columns | 0.228 | 0.253 |
| 100 | congestion | 0.097 | 0.131 |
| 100 | blocked-chains | 0.196 | 0.393 |
| 100 | alternatives | 0.292 | 0.327 |
| 100 | contested | 0.208 | 0.906 |
| 250 | open | 0.318 | 0.544 |
| 250 | dense-columns | 0.250 | 0.342 |
| 250 | congestion | 0.224 | 0.677 |
| 250 | blocked-chains | 0.067 | 0.098 |
| 250 | alternatives | 0.100 | 0.108 |
| 250 | contested | 0.500 | 0.936 |
| 500 | open | 0.118 | 0.442 |
| 500 | dense-columns | 0.495 | 0.570 |
| 500 | congestion | 0.453 | 0.617 |
| 500 | blocked-chains | 0.131 | 0.160 |
| 500 | alternatives | 0.188 | 0.760 |
| 500 | contested | 0.938 | 1.476 |

Ordinary 500-unit resolution in that run was under 1 ms median. The slowest 500-unit p95 was the overlapping contested fixture at 1.476 ms. Medians are not monotonic in unit count because the samples sit near the timer floor and later sizes reuse the scratch buffers allocated during warmup. The previous multi-second alternative case was a full battlefield scan per unit of a chain; that scan is gone.

### Corrected workloads

Same host, 2 warmups and 11 samples, after deferred claims reserve their cells and overlapping starts are rejected. Historical kind names are unchanged.

`blocked-real` is a chain whose front cell is rock. `contested-disjoint` is pairs with disjoint starts that both want the cell between them. `multi-cell` is disjoint 2×2 footprints moving east into an empty column. `alt-stress` fails an east step into rock and then steps west into an empty cell. `contested` is now the rejection path for overlapping starts, so its time is not a resolution time. `blocked-chains` is still the open chain.

| Units | Scenario | Median ms | P95 ms |
|---:|---|---:|---:|
| 50 | open | 0.231 | 1.249 |
| 50 | dense-columns | 0.246 | 0.986 |
| 50 | congestion | 0.176 | 0.200 |
| 50 | contested | 0.142 | 0.465 |
| 50 | blocked-chains | 0.179 | 0.275 |
| 50 | alternatives | 0.185 | 0.209 |
| 50 | blocked-real | 0.131 | 0.164 |
| 50 | contested-disjoint | 0.164 | 0.217 |
| 50 | multi-cell | 0.256 | 0.364 |
| 50 | alt-stress | 0.082 | 1.851 |
| 100 | open | 0.117 | 0.150 |
| 100 | dense-columns | 0.150 | 0.489 |
| 100 | congestion | 0.045 | 0.227 |
| 100 | contested | 0.275 | 0.423 |
| 100 | blocked-chains | 0.282 | 0.366 |
| 100 | alternatives | 0.140 | 0.510 |
| 100 | blocked-real | 0.141 | 0.160 |
| 100 | contested-disjoint | 0.197 | 0.230 |
| 100 | multi-cell | 0.171 | 0.706 |
| 100 | alt-stress | 0.147 | 0.158 |
| 250 | open | 0.350 | 0.880 |
| 250 | dense-columns | 0.330 | 0.378 |
| 250 | congestion | 0.315 | 0.346 |
| 250 | contested | 0.212 | 0.701 |
| 250 | blocked-chains | 0.284 | 0.826 |
| 250 | alternatives | 0.321 | 0.341 |
| 250 | blocked-real | 0.080 | 0.520 |
| 250 | contested-disjoint | 0.112 | 0.143 |
| 250 | multi-cell | 0.161 | 0.295 |
| 250 | alt-stress | 0.142 | 0.173 |
| 500 | open | 0.199 | 0.693 |
| 500 | dense-columns | 0.202 | 0.407 |
| 500 | congestion | 0.196 | 0.230 |
| 500 | contested | 0.223 | 1.506 |
| 500 | blocked-chains | 0.378 | 0.592 |
| 500 | alternatives | 0.310 | 1.146 |
| 500 | blocked-real | 0.161 | 0.177 |
| 500 | contested-disjoint | 0.221 | 0.320 |
| 500 | multi-cell | 0.295 | 0.341 |
| 500 | alt-stress | 0.277 | 1.006 |

Resolving 500-unit workloads stay under 1 ms median. The 500-unit `contested` row is input rejection. A few p95 samples sit above 1 ms next to the timer floor; the medians do not.