# Sand-inspired simultaneous movement resolver · E06.1c

Status: isolated headless module; not wired into `src/sim/fight.ts` yet.

## Purpose

Coordinate per-tick unit movement intentions across the full battlefield without flow fields, pathfinding, attack-slot allocation, or future reservations. Planning, conflict resolution, and execution are separate phases so live occupancy is not mutated while intentions are evaluated.

## API

| Export | Role |
|---|---|
| `SandMovementIntention` | Stable id, side, anchor, occupied cells, movement budget, ranked candidates |
| `SandMovementCandidate` | Destination footprint + movement cost |
| `SandBattlefield` | Width, height, tick (parity), external `isNavigable` |
| `resolveSandMovements` | Deterministic acceptance set + optional diagnostics |
| `executeSandMovements` | Apply accepted moves to budgets, anchors, and footprints |
| `projectOccupancy` | Post-resolution occupancy map for tests and callers |

Navigation masks and aggro are **not** implemented here; callers supply eligibility and optional `shouldRemainStationary` when a lost contest still satisfies melee approach behavior.

## Evaluation order

Fixed **right-to-left** by evaluation anchor column (`max x` of the footprint). Within a column, **even ticks** evaluate top-to-bottom (`min y` at that column); **odd ticks** evaluate bottom-to-top (`max y`). Input array order is ignored.

When destinations overlap, the earlier evaluator in that order gets priority **only if** its claim passes validation. A failed preferred claim does not block a later eligible claimant.

## Validation rules

For each candidate attempt:

- In bounds; navigable; budget ≥ cost.
- Destination cells already claimed by another **accepted** move are contested.
- **Direct swaps** (mutual single-step exchange of footprints) are rejected.
- **Acquired** cells (destination minus origin) must be vacated by occupants that have **accepted** moves; intentions alone do not free cells.
- **Retained** cells (overlap of origin and destination) may stay occupied by other units without blocking the mover.
- Dependency edges form a directed graph; **cycles** reject the candidate.

## Resolution passes

Default `maxPasses = 64` (configurable). Each pass walks evaluation order; units without an accepted outcome try the current candidate index. Dependency failures keep the same candidate for a later pass; hard failures advance to the next ranked candidate. Passes stop when no new acceptances occur or the cap is hit.

## Execution

`executeSandMovements` deducts cost only for successful moves, updates footprints once per unit per phase, and is idempotent if called again with the same acceptance list.

## Diagnostics (optional)

When `diagnostics: true`, the resolver records passes, contests, dependency failures, stationary blockers, cycles, alternative attempts, and units that wanted to move but did not.

## Guarantees and limits

- Deterministic for fixed field, tick, and intentions.
- At most one accepted displacement per unit; projected occupancy has no overlaps.
- Multi-cell footprints move atomically; no rotation or playable multi-cell units in this slice.
- Does not replace `acceptedMoves` / `applyPlans` in active combat until a later integration epic.
- Positional asymmetry from evaluation order is accepted by design.

## Verification

- Unit tests: `src/sim/sandMovement/resolver.test.ts`
- Benchmark: `vitest run --mode sand-movement-bench src/sim/sandMovement/resolver.bench.ts`

## Benchmark (median / p95 ms, isolated resolver)

Command:

```sh
node node_modules/vitest/vitest.mjs run --mode sand-movement-bench src/sim/sandMovement/resolver.bench.ts
```

11 samples and 2 warmups per scenario on the E06.1c development host (Node, Codex Cloud). These timings are **resolver-only**; they are not whole-battle movement phase comparisons.

| Units | Scenario | Median ms | P95 ms |
|---:|---|---:|---:|
| 50 | open | 4.77 | 13.56 |
| 50 | dense-columns | 1.85 | 5.06 |
| 50 | congestion | 1.18 | 5.62 |
| 50 | contested | 3.18 | 5.71 |
| 50 | blocked-chains | 2.36 | 3.01 |
| 50 | alternatives | 2.87 | 3.96 |
| 100 | open | 7.08 | 7.79 |
| 100 | dense-columns | 7.07 | 11.42 |
| 100 | congestion | 3.22 | 4.09 |
| 100 | contested | 3.16 | 3.48 |
| 100 | blocked-chains | 7.72 | 8.99 |
| 100 | alternatives | 18.20 | 22.23 |
| 250 | open | 43.46 | 44.60 |
| 250 | dense-columns | 35.21 | 36.48 |
| 250 | congestion | 21.16 | 22.09 |
| 250 | contested | 11.01 | 11.31 |
| 250 | blocked-chains | 43.84 | 46.42 |
| 250 | alternatives | 248.22 | 270.39 |
| 500 | open | 195.44 | 208.87 |
| 500 | dense-columns | 71.95 | 74.10 |
| 500 | congestion | 84.72 | 98.39 |
| 500 | contested | 43.03 | 57.86 |
| 500 | blocked-chains | 192.68 | 204.32 |
| 500 | alternatives | 1895.29 | 2103.87 |

Heavy alternative-ranking workloads scale superlinearly; open and blocked-chain workloads are dominated by long dependency chains across many passes.