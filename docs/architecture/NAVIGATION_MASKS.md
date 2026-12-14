# Directional navigation masks · E06.1b

Status: wired into sand-inspired combat (`procedural-combat:full-map-v2-sand-movement-v1` and `procedural-combat:full-map-v2-sand-movement-v2`). Flow-field combat rules do not consult these masks. See [SAND_COMBAT](SAND_COMBAT.md).

`src/battlefield/navigation/` builds shared battlefield navigation masks from immutable battlefield terrain and building footprints only. Living units never participate.

## Layer contract (integration)

| Array | Movement use | Meaning |
|---|---|---|
| `physicalBlocked` | Physical terrain only | Rock, water and any terrain with `blocksMovement` from the validated `TerrainTable`. Battlefield edges are impassable by leaving the grid, not by marking boundary tiles blocked. |
| `enclosed` | Diagnostics / general mask | Physically open cells disconnected from the four map edges (interior pockets). |
| `generalStrategicExclusion` | Strategic (both sides) | Border-connected terrain where **neither** march direction can reach its forward frontier using terrain-only forward advance (see below). |
| `generalNavigable` | Strategic baseline | Physical open, border-connected, usable for at least one march direction. |
| Side `friendlyBuildingBlocked` | Preprocessing only | Friendly footprint on `generalNavigable`. Enemy buildings are **not** marked here. |
| Side `navigable` | Preprocessing traversable | `generalNavigable` minus friendly building occupancy. Enemy buildings remain traversable for mask purposes. |
| Side `directionalExclusion` | Preprocessing | `navigable` cells that fail forward/lateral reachability toward this side's forward frontier. |
| Side `advancePermitted` | **Ordinary advance authority (E06.1c)** | Reverse reachability on `navigable` from the forward edge with forward and lateral steps only. |
| `openingDistanceUp` / `openingDistanceDown` | Lane / row spacing | Lateral steps along a column through `navigable` cells to the nearest forward-opening cell; `NO_OPENING_DISTANCE` (-1) when none exists. |

`ordinaryAdvancePermitted(masks, side)` returns the `advancePermitted` array movement should consult for sand-style advancement during navigation preprocessing. Physical movement must still treat **all** living buildings as blockers via terrain movement (`canStandAt` / flow fields). Enemy transparency applies **only** to the navigation mask pipeline above.

Diagnostics expose per-side `forwardRouteExists`, directional exclusion counts, friendly block counts, enclosed pockets, general strategic exclusions, and optional `spawnExcludedCount` when spawn indices are supplied. A missing strict forward route does **not** silently zero the entire field.

## API

Import from `src/battlefield/navigation`.

| Entry | Contract |
|---|---|
| `generateNavigationMasks(battlefield, table, buildings, revision?, spawnIndices?)` | Pure generation from current topology. Returns compact `Uint8Array` / `Int16Array` layers. |
| `createNavigationMaskManager(battlefield, table)` | `initialize(buildings, spawnIndices?)` at revision `1`; `regenerate(buildings, topologyRevision, spawnIndices?)` on destruction or occupancy refresh. Always recomputes from scratch. |
| `forwardAdvanceReachable(grid, traversable, side)` | Exported building block: reverse BFS from the forward edge on a traversable mask. |
| `NavigationBuilding` | `{ side, cells, alive? }` footprint indices only; `alive: false` removes friendly blocking. |

Topology revisions align with `createTerrainMovement.updateTopology` but the packages are independent until E06.1c integration.

### E06.1c handoff (documented only)

Consume read-only `NavigationMaskLayers` after battle initialization and optional regeneration following building destruction. Do not mutate returned arrays; copy when retaining history. Unit congestion and multi-cell footprints are out of scope for E06.1b.

## Algorithms (summary)

1. **Physical open** from terrain adapters (`blocksMovement`).
2. **Exterior flood** from all four edges; interior pockets are enclosed and strategically excluded.
3. **General strategic mask (terrain-only)** — on border-connected physical open cells, compute player and enemy `forwardAdvanceReachable` **without** buildings. A cell is `generalNavigable` when at least one side can advance to its forward frontier; otherwise `generalStrategicExclusion`. This identifies areas unsuitable for **either** direction of march (backward alcoves, sealed side pockets, etc.) without graph bridge/spur heuristics. Valid narrow chokepoints that connect both forward frontiers stay navigable. Long dead-end spurs may remain advance-permitted for the owning march direction; they are not removed from the main route.
4. **Side layers** — copy `generalNavigable`, apply friendly building blocks, ignore enemy buildings for preprocessing, then compute per-side `advancePermitted` and `directionalExclusion` on the side `navigable` mask.
5. **Opening distances** — column scans on `navigable` toward the nearest cell whose forward neighbor is also advance-permitted.

Deterministic tie order follows fixed neighbor index order in grid floods.

### Limitations of general OR-reachability

Terrain-only bilateral advance is intentionally simple: it does not simulate combat width, congestion, or building placement. A cell deep in the opponent's starting edge may be marked general-navigable because the **enemy** march direction can reach it even though player units would not stage there; side masks and friendly blocks refine that for each army. Cycles and wide dead-end chambers without articulation bridges are handled by directional reachability rather than component deletion, so corridors are not removed merely because they are narrow.

## Development visualization

`npm run dev` and open `/?navigation-masks=1` (development builds only). The scene shows battlefield terrain context (grass, rock, water), friendly building tinting, physical blockers, general strategic exclusions, **player and enemy `advancePermitted` masks**, and lateral opening distances. Normal combat UI is untouched.

## Tests and benchmarks

- `src/battlefield/navigation/navigation.test.ts` — acceptance fixtures (spurs, chokepoints, multi-spur, asymmetry, friendly alleys, destruction openings, spawns in exclusions, no forward route, full mask mirror, determinism).
- `src/battlefield/navigation/devFixtures.ts` — representative layouts including `obstacle-heavy` and procedural `full-map` 54×21.
- Benchmark: `npx vitest run --mode navigation-bench src/battlefield/navigation/navigation.bench.ts` reports initialization/regeneration on 54×21 grass, obstacle-heavy, `fullMapDevelopmentConfig` prepared battles, and compact procedural layouts.

## Performance notes

Mask generation is O(cells) with small constants (exterior flood plus two terrain advance passes and two side passes per regeneration). Sampled on the CI-class host with Node 24 (see `navigation.bench.ts` for sample counts):

| Case | p50 ms | p95 ms |
|---|---:|---:|
| 54×21 grass initialization | 0.34 | 0.77 |
| 54×21 obstacle-heavy initialization | 0.31 | 0.51 |
| 54×21 full-map prepared (terrain + buildings) init | 0.69 | 1.71 |
| Full-map regeneration after one destroyed building | 0.42 | 0.55 |
| Compact procedural prepared init | 0.11 | 0.12 |

Re-run the bench target after substantive changes; numbers drift with host load.