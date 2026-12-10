# Neutral battlefield terrain · E02.5b

The seeded per-battle neutral generation below applies to historical parcel combat. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

The neutral generator runs headlessly after [battlefield assembly](BATTLEFIELD.md). It returns a derived battlefield and diagnostics. It assigns grass, forest, rock and water only. Opted-in combat records the resulting field provenance. [Activation](PROCEDURAL_COMBAT.md) Parent issue [#4](https://github.com/RedVeil/backpack-clash/issues/4).

## Interfaces

Import from `src/battlefield/neutral`.

| Entry point | Contract |
|---|---|
| `validateNeutralTerrainParams(params)` | Checks region names, weights, fractions, cluster settings and effort bounds. Contradictory fractions fail here. Integer counts and reflection parity depend on the battlefield and are checked at generation time. |
| `generateNeutralTerrain(battlefield, rng, params, terrainTable, routeInputs?)` | Returns the derived battlefield, row-major assignments, composition, connectivity, attempt count and reserved tile count, or a typed failure. Takes an explicit `Rng` and derives private streams without advancing the input. |
| `checkNeutralRoutes(battlefield, terrainTable, minRoutes, routeInputs?)` | Checks the terrain already present. Returns a connectivity report with viability, routes found up to the requested count, and unreachable endpoints in original world coordinates. |
| `measureNeutralTerrain(battlefield, regions?)` | Counts terrain in the selected neutral regions, central by default. Fractions use that tile count. An empty selection reports zero fractions. |
| `PROVISIONAL_NEUTRAL_TERRAIN_PARAMS` | Development settings only. Eight attempts, two disjoint routes, and at least 65% traversable eligible tiles. The terrain weights are 55:25:12:8, with forest, rock and water capped at 55%, 30% and 25%. Cluster growth has a 75% chance per start and targets two to seven placement groups. |

`regions` may select the central strip, extra neutral space in the city columns, both or neither. Extra neutral space includes all rows above or below a city rectangle, even when the minimum field height caused the padding. Owned terrain, unowned city gaps, and ineligible neutral terrain remain as assembled or supplied. Positive per-kind minima round up to whole cells and maxima round down, using the territory generator's floating-point tolerance. A zero weight excludes the kind. Cluster sizes are targets: available neighbors, remaining quotas, reservations, and reflection grouping may end growth sooner. Adjacent growth from separate starts can produce larger terrain patches.

## Routes and generation

Movement uses four orthogonal neighbors. The generator uses the validated terrain table. Grass and forest must allow movement, and rock and water must block it. Supplied occupied building footprint cells block movement. By default, frontage is the neutral-facing edge of each city's rectangle, including gap grass. A caller may provide narrower frontage sets inside each city. An endpoint can be an eligible military output or a specific HQ approach, including one in neutral space. The caller supplies the endpoint's side and resolves eligibility from the placed buildings and deployment rules.

A successful field has at least `minRoutes` **vertex-disjoint** routes between the two frontages, with distinct start and end tiles. No single tile can cut all those routes when `minRoutes` is at least two. The routes may use gap grass, owned traversable terrain, and neutral cells. This is a redundancy guarantee across the field, with no minimum clearance around any particular path. Every supplied endpoint can reach at least one opposing frontage cell. Optional `headquartersRoutes: { outputs, approaches }` takes two sets indexed by side and also requires each output to reach at least one approach on the opposing side's list. In this mode the connectivity report includes `outputsWithoutHeadquartersRoute`. Endpoint routes may share tiles with one another and with the frontage routes. The checks inspect the occupancy supplied at generation time. [Battle preparation](BATTLE_PREPARATION.md) supplies terrain-only inputs for generation.

Generation temporarily treats every eligible cell as open and finds up to the requested number of paths using unit-capacity split vertices and augmenting paths. It reserves their eligible cells and adds paths from supplied endpoints using breadth-first trees rooted at the opposing frontage. For headquarters routes, it searches from the opposing set of approaches and reuses those reservations where they suffice. Outputs that remain disconnected receive additional reservations. For an exact reflection tie it also reserves the reflected cells. The composition planner fits integer quotas to the weights, fractions, traversable minimum, reflection groups, and reservations. Cluster growth assigns that composition while filling reserved slots with grass or forest. After assigning terrain it checks the actual routes again. It uses the shared territory generator's sampling and rounding helpers.

When the reservations leave insufficient space for the composition, the generator tries a different seeded route-search order. It considers at most eight distinct search orders, bounded by `maxAttempts`. It neither repairs a painted field nor searches all possible path reservations. Impossible or exhausted calls return diagnostics and no generated field.

| Failure | Interpretation |
|---|---|
| `invalid-parameters`, `invalid-route-input` | Parameter, terrain movement rule, or world-coordinate input error. |
| `owned-obstruction` | The guarantee fails with all eligible cells open and succeeds when owned blockers are hypothetically opened. No owned terrain or footprint is edited. |
| `protected-neutral-obstruction` | Ineligible neutral terrain alone can explain the failed baseline check. |
| `fixed-obstruction` | The baseline only succeeds when both categories of fixed blockers are hypothetically opened. |
| `route-impossible` | Even an empty, fully open envelope has too few routes for the supplied frontage. |
| `composition-impossible` | The fractions cannot fit the eligible cells and reflection groups, even before route reservations. |
| `attempts-exhausted` | None of the bounded reservations fit the requested composition. A different set of paths might fit. |
| `internal-invalid` | A constructed candidate failed the final check or the assembly assignment contract. |

Connectivity accompanying fixed obstruction and route failures describes the baseline with eligible terrain open and the supplied blockers in place. Connectivity accompanying composition or attempt failures describes the open baseline, since no generated battlefield exists.

## Deterministic orientation

Generation compares the row-major input with its horizontal reflection after swapping side labels. Each cell contributes its region, side, terrain, occupied status and any frontage, endpoint, output or approach markers. The lexicographically smaller view is the canonical search and paint orientation. Swapping cities and reflecting the route inputs selects the same canonical view. All generation draws use streams derived from the same neutral seed, and the output assignments map back to original world coordinates. IDs, iteration order of supplied coordinates, clocks and global state play no role.

If the two views are equal, the available inputs cannot select an orientation that reverses on swap. Terrain is assigned to reflection pairs, with a single cell on an odd-width center column. Exact fractions can be impossible on a tied field when a requested count has the wrong parity. Unequal canonical views can produce asymmetric terrain.

## Verification

Run the report from a clean checkout with dependencies installed.

```sh
npx vitest run src/battlefield/neutral/neutral.test.ts --reporter=verbose --disableConsoleIntercept
```

The sweep used 1,024 seeded pairs, each generated in both side orders. City generation used the repository's small and larger procedural starting configurations. There were 784 pairs with unequal city heights and 1,019 with at least one city gap. Separation ranged from one to ten cells. Minimum height varied among 1, 12 and 17. One quarter of the pairs enabled extra neutral terrain. The independent connectivity oracle searched for a single-vertex cut by removing each tile on a reference BFS path, and separately checked supplied endpoints.

| Measure | Observed |
|---|---:|
| Eligible tiles across the original side order | 97,261 |
| Grass | 53,505 (55.01%) |
| Forest | 24,322 (25.01%) |
| Rock | 11,649 (11.98%) |
| Water | 7,785 (8.00%) |
| Generation failures | 0 / 1,024 (0%) |
| Retried reservations | 0 / 1,024 (0%) |
| Post-paint repairs | 0 / 1,024 (0%) |
| Tiles reserved before painting | 13,207 (13.58%) |
| Generation latency, p50 / p95 / max | 0.25 / 0.57 / 2.74 ms |

Latency is one Node 24.22.3 Cloud run, timing generation of the original side order and excluding assembly, side-swapped generation, and the independent oracle. These are development fixtures. Tight fractions, short frontage, and blocked deployment can raise the failure rate. Focused tests cover those failures, attempt limits, composition parity, clustered placement, projected blockers, and immutability.

## E02.5e integration

1. Assemble both territories and project occupied footprint cells and resolved military outputs into that battlefield. Use city-local output selection before projecting it, as specified in [BATTLEFIELD](BATTLEFIELD.md). Pass the terrain table and the route inputs with separate sides for endpoints. If HQ accessibility is required, select an eligible HQ approach and supply it as an endpoint, or surface an explicit integration error if none exists.
2. Derive a dedicated neutral stream from the recorded battle seed. Pass the per-battle neutral configuration and handle the result before starting procedural combat. Carry the generated battlefield through movement, ranged combat, inspection and playback. Keep battle seed, generator version and parameter provenance sufficient to reproduce that field.
3. Surface owned obstructions separately from impossible geometry, composition and exhausted attempts. Keep deployment preview semantics aligned with the projected inputs used in generation. Re-run route checks when a preview's terrain or occupancy changes.
