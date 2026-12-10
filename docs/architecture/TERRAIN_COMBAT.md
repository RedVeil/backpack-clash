# Prepared combat movement · E02.5e.2

Pass a successful procedural `prepareBattle` context to `observePreparedSiege(context, { audit: true, replay: true })` in a development or Vitest run. The harness runs the same tick planner and resolver as legacy combat. Its optional frames contain world-space positions, targets and packed paths. The observation gives the prepared width, height and fixed-point cost scale. Unit sample distances and budgets use normal-speed tile units. Flow digests hash the raw integer fields. [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Movement and topology

- The prepared battlefield supplies all procedural dimensions, coordinates, centroids and military outputs. Occupancy uses row-major indices and 32-bit marks. Fields retain their packed 16-bit tile coordinates within the supported assembly limits. Procedural neighbor tables, masks and field buffers are local to one battle.
- One `createTerrainMovement` instance uses the prepared terrain and exact rules. The opening paint publishes revision 1. Each tick that destroys buildings publishes one new revision containing the remaining footprints. Unit movement and congestion keep the current revision.
- The resolver reads Rush, Smash, Siege and Loot from the adapter. A sealed Rush uses Smash. Hunt units eligible for building attacks continue to use Siege after the last enemy unit dies. Loot follows the current clean or masked Smash when eligible loot targets run out.
- Each side's contact mask reads its previous Smash field. Both masks are filled before any adapter lookup can mutate a borrowed buffer. A clean field stays available when a masked variant is built, and field digests are sampled before destruction rebuilds overwrite old fields. Changes to a contact mask only affect that side's masked Smash; Loot can reference the same field.
- One fixed-point scale covers every field and both sides. Progress groups and priority comparisons use the original integers so equal costs stay equal. Movement gains base speed times tick duration, checks the departure cost and debits it only on success. Movement into forest pays the source tile's cost and its next departure pays the forest cost. A failed claim keeps the accrued budget. Building break penalties affect routing only.
- Projected footprints supply the orthogonal attack perimeter. Eligibility includes terrain and current building occupancy. Spawning and every movement proposal use the same physical passability check. Movement groups retain side-relative ties, cancel contested destinations and permit swaps when both departures succeed.

## Compatibility and tower timing

Legacy combat retains its embedded field builder and original pulse order. It seeds a masked goal at distance zero and can propagate distance from it, while its next-step writer skips the masked neighbor. For a predecessor with that goal as the only decreasing neighbor, the result is finite distance with no next step. The terrain module permits that goal in both passes, yielding a terminal attack hint. Units still cannot stand on the goal. The comparison covers eight opening fields over five shipped fixtures and a whole all-grass fixture with equal frames and sampled field digests. Retire the legacy builder after a bridge reproduces its field semantics and passes the full locked replay corpus, or after an explicitly versioned behavior transition.

The prepared harness applies the existing tower radius and column rules from the prepared city frontages, using occupied-cell centroids. Both cities process production before ready tower pulses. A zero-separation fixture reproduced 41 HP versus 55 HP on the first mirrored spawn under sequential city processing. After queuing the pulses both units take the same damage. This fixes a scheduling bias in the headless lane and uses the existing tower shot rules.

## Validation and handoff

`src/sim/terrainCombat.test.ts` covers forest departure timing, weighted detours, spawn eligibility, permanent blockers, retained budget on contested claims, swaps, destruction, irregular attack slots, cache invalidation, instance independence and the gameplay guard. Seed states 0–189 produced 139 legal pairs (278 battles), 22 with left-side expansions, across all 16 ordered profile combinations and 14 envelope sizes. The fixtures include 101 pairs with military spawns and 92 with building destruction. Every frame in both side orders checks mirrored unit positions, HP, intent, target and path coordinates, building HP and pulse progress. Fight summaries check outcomes, spawns, gold and destruction. The movement module suite also checks the masked-goal contract, mask mutation and clean-field reuse.

E02.5e.3 needs to join ranged shot eligibility to the prepared context for ranged units and towers. Decide tower frontage reach, acquisition versus shot eligibility, endpoint choice on occupied footprints, and cover through friendly walls, then run reflected shot and full-combat tests. Production activation also depends on a prepared battlefield reaching Ready, opponent selection, recording and retry provenance, and the replay, camera and overlay consumers. Existing historical records and references stay on their original versions. [Terrain LOS](TERRAIN_LOS.md) · [Battle preparation](BATTLE_PREPARATION.md)

## Whole-battle benchmark

```sh
node node_modules/vitest/vitest.mjs run --execArgv=--expose-gc --mode terrain-combat-bench --disableConsoleIntercept src/sim/terrainCombat.bench.ts
```

Node 24.22.3 on an Intel Xeon Platinum 8573C Codex Cloud host. Each scenario uses three warmups and seven measured battles without frames. The table gives whole-battle p50 and p95, plus median instrumented phase costs. The destruction fixture uses one attacking army, a fortified keep and low-HP buildings to exercise successive topology changes. Preparation is outside the timer. Replay is one separate audited run with frames, used for slot inspection. Movement includes planning, conflict resolution, engagement targeting and strikes. The phases overlap with some targeting counters.

| Scenario | World | Ticks / destroyed | Whole p50 / p95 ms | Replay ms | Build fields ms | Cache checks ms | Movement ms | Slots ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Starting cities | 26 × 12 | 689 / 2 | 227.64 / 314.36 | 406.45 | 61.83 | 21.00 | 43.80 | 49.53 |
| Medium expanded | 44 × 15 | 1,500 / 2 | 72.19 / 93.67 | 155.16 | 9.59 | 3.86 | 29.38 | 15.35 |
| Obstacle-heavy | 112 × 46 | 1,500 / 4 | 150.40 / 163.47 | 244.02 | 68.16 | 8.05 | 24.86 | 18.37 |
| Congested military | 45 × 15 | 1,500 / 0 | 348.95 / 363.99 | 936.88 | 6.31 | 6.00 | 190.89 | 128.69 |
| Frequent destruction | 45 × 15 | 1,500 / 15 | 204.77 / 211.97 | 564.19 | 19.43 | 7.31 | 77.83 | 52.75 |

Build counts sum both sides. Hit rates measure reused lookups, including Loot lookups that reuse the Smash alias.

| Scenario | Topology revisions | Smash builds / hit % | Rush builds / hit % | Loot builds / hit % | Siege builds / hit % |
|---|---:|---:|---:|---:|---:|
| Starting | 3 | 507 / 63.37 | 6 / 99.57 | 6 / 99.57 | 6 / 99.57 |
| Expanded | 3 | 6 / 99.80 | 6 / 99.80 | 6 / 99.80 | 6 / 99.80 |
| Obstacle-heavy | 5 | 55 / 98.17 | 10 / 99.67 | 10 / 99.67 | 10 / 99.67 |
| Congestion | 1 | 4 / 99.87 | 2 / 99.93 | 2 / 99.93 | 2 / 99.93 |
| Destruction | 10 | 23 / 99.24 | 20 / 99.34 | 15 / 99.50 | 20 / 99.34 |

The median ArrayBuffer increase immediately after a headless battle ranged from 54.84 KiB on the smallest field to 840.22 KiB on the largest. The median immediate heap increase ranged from 3.46 to 16.66 MiB. After releasing each battle and forcing GC, the median ArrayBuffer increase was 0 KiB in every scenario and heap deltas were 2.40–29.85 KiB. These are before-and-after samples. In-battle peak usage and long-running tournament memory were outside this measurement.

Every tenth replay frame sampled live assault slots. All 1,232 sampled claims used the unit's current eligible tile, so there were zero unreachable slots or extra approach steps in the five runs. A valid flow hint at a building points to an orthogonal neighbor, which often makes an existing contact tile the unit's first slot choice. The sample leaves the efficiency of remote assignments and the local engagement heuristic under harder obstacles open. Congestion spent most of its time in unit resolution and slot assignment despite a 99.87% Smash hit rate.

### Legacy benchmark comparison

The existing `npm run bench` ran all 14 legacy scenarios on base `85a66ac` and the integration branch. Tick counts, field builds, cache hits and hit rates matched. Separate-run wall times varied, so five scenarios were also timed with base and branch calls alternating on a single worker. Replay off used three warmup pairs and five measured pairs. Replay on used two warmup pairs and three measured pairs. The deltas are medians of the within-pair changes.

| Legacy scenario | Replay off base / branch ms | Paired delta | Replay on base / branch ms | Paired delta |
|---|---:|---:|---:|---:|
| early-small | 247.08 / 291.46 | +14.22% | 297.97 / 345.04 | +7.10% |
| late-rival | 634.32 / 673.78 | +7.66% | 1,261.43 / 1,496.92 | +11.30% |
| congestion-gate | 792.17 / 792.98 | +0.33% | 2,395.12 / 2,349.50 | −2.39% |
| dense-defense | 348.20 / 387.58 | +10.95% | 426.24 / 516.04 | +21.51% |
| symmetry-barracks | 35.86 / 27.07 | −23.91% | 65.81 / 54.21 | −15.74% |

The cache retains its existing build counts. Several scenarios show a wall-clock slowdown in the paired sample, with the largest measured delta in dense-defense replay. The mixed direction of the results and small sample sizes leave the size of any persistent slowdown uncertain. The locked references verify legacy frames and outcomes independently of timing.
