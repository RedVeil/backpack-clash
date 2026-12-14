# Directional navigation masks · E06.1b

Status: headless preprocessing for upcoming sand-inspired movement (E06.1c). **Not** wired into active combat movement, routing, or aggro. Combat continues to use terrain movement and flow fields unchanged.

`src/battlefield/navigation/` builds shared battlefield navigation masks from immutable battlefield terrain and building footprints only. Living units never participate.

## Layers

| Layer | Meaning |
|---|---|
| `physicalBlocked` | Rock, water and any terrain with `blocksMovement` from the validated `TerrainTable`. Battlefield edges are impassable by leaving the grid, not by marking boundary tiles blocked. |
| `generalStrategicExclusion` | Physically open cells that are still strategically unusable for both sides (enclosed pockets, dead-end spurs wider than one articulation point, bridge-separated tree components that never touch opposing borders). |
| `generalNavigable` | Physical open minus general strategic exclusion. |
| Side `navigable` | `generalNavigable` minus **friendly** building occupancy. Enemy buildings are transparent here so masks can open when structures are destroyed. Physical movement elsewhere still treats all buildings as blockers. |
| Side `advancePermitted` | Reverse directional reachability from the forward edge using forward and lateral steps only (player: west→east; enemy: east→west). No backward steps during evaluation. |
| `openingDistanceUp` / `openingDistanceDown` | Lateral steps along a column through side-navigable cells to the nearest forward-opening cell; `NO_OPENING_DISTANCE` (-1) when none exists. Blocked cells interrupt the scan. |

Diagnostics expose per-side `forwardRouteExists`, counts of directional exclusions, enclosed pockets and general strategic exclusions. A missing strict forward route does **not** silently zero the entire field.

## API

Import from `src/battlefield/navigation`.

| Entry | Contract |
|---|---|
| `generateNavigationMasks(battlefield, table, buildings, revision?)` | Pure generation from current topology. Returns compact `Uint8Array` / `Int16Array` layers. |
| `createNavigationMaskManager(battlefield, table)` | Battle lifecycle helper: `initialize(buildings)` at revision `1`, `regenerate(buildings, topologyRevision)` on building destruction or occupancy refresh. Always recomputes from scratch. |
| `NavigationBuilding` | `{ side, cells, alive? }` footprint indices only. |

Topology revisions align with `createTerrainMovement.updateTopology` but the packages are independent until E06.1c integration.

### E06.1c handoff (documented only)

E06.1c should consume read-only `NavigationMaskLayers` per tick after battle initialization and optional single regeneration following building destruction. Do not mutate returned arrays; copy when retaining history. Unit congestion and multi-cell footprints are out of scope for E06.1b; the side arrays are indexed by single world cells so future footprint-class masks can be added alongside without breaking callers.

## Algorithms (summary)

1. **Physical open** from terrain adapters (`blocksMovement`).
2. **Exterior connectivity** flood from all four map edges; interior pockets are strategically excluded.
3. **Dead-end pruning**: iterative removal of non-boundary degree-1 cells, then bridge-separated components that touch neither opposing east–west nor north–south borders.
4. **Side masks**: friendly building block OR, enemy ignored for preprocessing.
5. **Forward reachability**: reverse BFS from the forward edge with lateral and upwind (against march direction) adjacency only.
6. **Opening distances**: column scans on the side-navigable mask.

Deterministic tie order follows fixed neighbor index order (east, west, south, north).

## Development visualization

`npm run dev` and open `/?navigation-masks=1` (development builds only). The scene lists fixtures from `devFixtures.ts` and toggles physical blockers, general strategic exclusions, side navigable masks, advance masks and lateral opening distances. Normal combat UI is untouched.

## Tests and benchmarks

- `src/battlefield/navigation/navigation.test.ts` covers the acceptance cases in E06.1b (empty field, bypass, water, pockets, dead ends, wide dead ends, buildings, asymmetry, mirror, destruction, openings, diagnostics, determinism, boundaries, unit independence).
- Benchmark: `npx vitest run --mode navigation-bench src/battlefield/navigation/navigation.bench.ts` reports initialization on the 54×21 grass envelope and regeneration on a representative procedural `prepareBattle` layout.

## Limitations

- Single-cell units only; no orientation or footprint-class masks yet.
- Forward preprocessing ignores backward steps by design; retreat uses separate rules in E06.1c.
- Enemy building transparency applies only to these masks, not to `createTerrainMovement.canStandAt` or legacy combat.
- General strategic pruning uses graph bridges and leaf removal; unusually cyclic dead regions may require future refinement if playtests expose false positives.

## Performance notes

Mask generation is O(cells) with small constants (several floods and bridge passes). Sampled on the CI-class host with Node 24 and 200 grass / 50 procedural samples (see `navigation.bench.ts`):

| Case | p50 ms | p95 ms |
|---|---:|---:|
| 54×21 grass initialization | 0.40 | 1.09 |
| Procedural representative layout (312 cells, mixed fixture + `prepareBattle`) | 0.45 | 0.99 |
| Single regeneration after one destroyed building | 0.19 | 0.33 |