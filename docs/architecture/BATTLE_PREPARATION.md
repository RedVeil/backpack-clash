# Battlefield and deployment preparation · E02.5e.1

E02.8 checks stored natural geography with the same route and deployment validators. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

The headless preparation entry point accepts two cities after opponent selection and produces one immutable battle context. The shipped game uses the legacy lane. Procedural Ready, combat, recording and replay use this field when the development configuration opts in. [Activation and recording](PROCEDURAL_COMBAT.md) [Prepared movement](TERRAIN_COMBAT.md) · [Prepared tower fire](TERRAIN_LOS.md) · [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Interfaces

```ts
prepareBattle(
  player: BattleCity, opponent: BattleCity, rules: SimRules, seed: string,
): BattlePreparationResult

createProceduralRival(
  profile: ProceduralRivalProfile, seed: string, rules: SimRules,
): ProceduralRivalResult
```

| Type | Contract |
|---|---|
| `BattlePreparationResult` | `{ ok: true, context: PreparedBattle }` or a `BattlePreparationFailure` with `ok: false`, a code and a message. A failure contains no context. |
| `PreparedBattle` | `cities` and `buildings` are indexed by side, 0 for player and 1 for opponent. `cities` holds deeply read-only snapshots of the two city inputs, including parcels and buildings. `rules` is the prepared `SimRules`, with the exact sealed configuration on `rules.config`. `seed` is the canonical battle seed. `battlefield`, `width` and `height` describe the final world. `mode` selects the shape of `neutral` and `deployment`. |
| `PreparedBuilding` | `{ id, bounds, cells, centroid, output }`, in the same order as the corresponding city buildings. `bounds` is the half-open world rectangle of actual occupied `cells`. `centroid` is the mean of the occupied tile centres. `output` is a world `{ cell, facing }` for a military building or `null`. Identify a building by side and ID. |
| Procedural `neutral` | `PreparedNeutralTerrain` exposes `version`, the derived neutral `seed`, the active `params`, `attempts`, `reservedTiles`, `composition`, permanent-terrain `connectivity`, and the two world-space `headquartersApproaches` selected for opposing-frontage reachability. The drawn separation is `battlefield.neutral.w`. |
| Procedural `deployment` | `TacticalDeployment` exposes the occupied-grid `routes` report, the sides in `headquartersWithoutApproach` and the `warnings` described below. |
| Legacy `neutral` and `deployment` | `neutral` is null. `deployment` lists `DeploymentIssue` values with side, building ID, reason, and the local and projected cells when available. This retains historical script layouts with a blocked barracks output. Player Ready still rejects the first blocked or out-of-city output as before. |

Parcels and city-local building cells remain authoritative. The context keeps derived geometry and one immutable copy of each city with no references to the caller's mutable city data. Ownership, terrain and indexing are read via the shared [Battlefield API](BATTLEFIELD.md). Building bounds and centroids derive from the projected occupied tiles. The shared facing helper resolves authored rotations or the calculated rectangular midpoint in city coordinates before the battlefield transform reflects the opponent and centres both city rectangles vertically. Each city rectangle comes from its owned cells, including any expansion into negative coordinates.

## Settings and version provenance

Schema 2 procedural documents may supply `territory.battlefield` of type `ProceduralBattlefieldConfig`. All fields below are required if the section is supplied. Legacy documents use their stored square grid and `fight.neutralTiles`. Existing schema 2 procedural documents without the section use the provisional defaults at rule preparation time. The resolved settings are on `rules.territory.procedural.battlefield`. Reading or preparing an existing document leaves the field absent from the sealed configuration and preserves its fingerprint.

| Field | Provisional development default |
|---|---|
| `separation: { min, max }` | Inclusive uniform draw of 8–12 tiles. The lower bound is the assembly module's existing example. The 12-tile upper bound is a new provisional value. |
| `minHeight`, `maxWidth`, `maxHeight` | 12, 128 and 64 tiles, from the assembly example. |
| `neutral.regions` | Central strip. An explicit document can also select extra neutral space above and below city rectangles. |
| `neutral.terrain` | Grass/forest/rock/water weights 55/25/12/8. Minima 0 for all four. Maxima 100%/55%/30%/25%. |
| `neutral.cluster` | 75% chance per start, target 2–7 placement groups. |
| `neutral.minTraversableFraction`, `neutral.minRoutes`, `neutral.maxAttempts` | 65%, two disjoint routes and eight attempts. |

Validation uses the assembly hard limits and the [neutral parameter validator](NEUTRAL_TERRAIN.md), including region names, fractions, weights, clustering and attempt bounds. A drawn matchup can still exceed the configured envelope or make an otherwise valid composition infeasible. There is one draw per matchup, with failure retaining the original configuration, cities and seed.

The canonical battle seed derives `battlefield:v1`, which derives the independent `separation` and `neutral` streams. The generator derives its `neutral-terrain:v1` stream from the latter. The two inputs in the same order and the same seed give the same field. Swapping the cities at the same seed keeps dimensions and separation and reflects terrain, occupied cells, output poses and reserved headquarters approaches. Symmetric inputs produce a symmetric neutral field. No config schema, snapshot schema or simulation rules version changes are needed for this headless slice. Tests pin the pre-change schema and SHA-256 fingerprints for four representative documents.

## What the generated field guarantees

A procedural output must resolve to a world tile within the battlefield, on the producing city's owned and traversable land, and clear of all actual building cells. The city-local ownership and walkability rule comes from build/Ready validation. City-gap grass can carry movement beyond the output. Shared command validation still determines construction legality.

Generation tests four-neighbour paths on **terrain only**. It preserves owned terrain and city-gap grass, treats rock and water as permanent obstacles, and ignores destructible occupancy. The painted field must meet all three conditions:

1. The configured number of vertex-disjoint routes connects one neutral-facing city-rectangle edge to the other, with distinct frontage endpoints.
2. Every valid output can reach at least one opposing frontage tile, and each HQ has an orthogonally adjacent eligible approach reachable from the opposing frontage. The reported `headquartersApproaches` are the first such candidates in city-local row-major order on the base field. Generation keeps those two routes open.
3. Every valid output can reach at least one traversable orthogonally adjacent approach to the **opposing headquarters**. An approach can lie on that HQ's own side or in neutral space. Outputs can reach different approaches and share path cells. The redundancy target applies to the frontages.

For the end-to-end check the neutral generator searches from all opposing approach candidates at once. It first uses protected terrain and the existing frontage and endpoint reservations, then reserves more neutral cells for outputs that still need a route. It verifies all three conditions on the painted field. The route search uses the seeded, side-swap-invariant orientation and the configured attempt budget. Within that budget it samples route orders, so a different reservation layout could fit when the tried layouts exhaust the composition budget. These are terrain guarantees. Movement around living buildings and unit congestion depend on the resolver.

After generation, preparation checks the actual footprint occupancy in a separate route query. It reports `destructible-building-obstruction` if all frontage paths disappear, a valid output cannot reach opposing frontage, or every eligible approach to an HQ is unreachable. That HQ check considers all approaches so a blocked reserved approach alone does not cause a warning. `tactical-congestion` means at least one frontage path remains but fewer than the configured redundancy. These are static diagnostics for initial building occupancy. The movement and combat resolver will determine which obstructions units can destroy and what happens when units claim the same tile.

| Failure code | Detail |
|---|---|
| `invalid-seed`, `legacy-territory` | Invalid battle seed or a city outside the legacy square model. |
| `assembly-failed` | Shared assembly rejection, including territory validation or a world envelope over its limits. |
| `invalid-headquarters` | A side has no HQ or more than one. |
| `invalid-footprint` | Invalid placement, unknown kind, duplicated ID, incorrect occupied cells or bounds, overlap, non-buildable terrain, or cells projected outside owned land. Includes side and building ID. |
| `invalid-deployment` | Procedural output cannot spawn. The issues identify the buildings, cells and reasons. |
| `permanent-terrain-obstruction` | Permanent terrain prevents the required frontage, endpoint, or output-to-HQ routes, or isolates an HQ. Connectivity lists the side and world cell of each affected output in `outputsWithoutHeadquartersRoute`. An isolated HQ report names its side. |
| `neutral-generation-failed` | The neutral generator could not produce a field, with its cause and attempt count. Examples include impossible route geometry, composition quotas and exhausted route reservations. |
| `movement-cost-overflow` | The actual field and its terrain and building costs cannot fit the flow distance sentinel. |
| `route-inspection-failed` | The post-generation occupancy query rejected its inputs. Includes the route query's cause. |

## Integration audit and handoff

The audit below records the E02.5e.1 baseline. The development harness now uses prepared geometry, deployment, movement and ranged terrain. [E02.5e.2 movement](TERRAIN_COMBAT.md) · [E02.5e.3 ranged eligibility](TERRAIN_LOS.md)

| Seam | E02.5e.1 and remaining assumptions |
|---|---|
| `SimRules.geometry`, `worldSettings`, `world.ts`, `LANE_*`, `MAP_*` | Still describe the legacy lane, two equal squares, legacy neutral width, opponent origin, fixed tower reach columns and a common y origin. Procedural preparation derives its own dimensions and transforms once. Use those in later consumers of world space and decide tower frontage policy at ranged integration. |
| `runSiege`, `resolveSiege`, `observeSiege`, `computeKeepFlowFields`, LOS diagnostics | Still guard procedural battles and derive geometry from the legacy city pair. Route subsequent procedural combat and inspection through the same prepared context. The headless sample currently exercises legacy combat and uses legacy placement coordinates. |
| `makeGrid`, occupancy, goal fields, legacy path debug | `mapGeometry` and row-major indices already accept rectangles, but allocation still keys off `rules.geometry.laneW/laneH`. Legacy occupancy and contact unit arrays use packed integers, the neighbor cache is keyed by dimensions, and field cost validation is sized from the legacy lane. Review buffer bounds, cost sentinel, search budgets, cache growth and packed frame paths for actual larger fields. |
| `makeSimBuildings`, `worldOutput`, `freeOutput` | Still do legacy projection and mirroring with zero y shift. Legacy spawning checks world bounds and live building occupancy. Prepared geometry validates initial procedural deployment independently. Keep rechecking passability, occupancy and unit claims at runtime. |
| Legacy path costs, tower gate and LOS | Continue using the existing break costs and square-lane tower reach. Legacy LOS reads building occupancy. The headless graph checks route existence only. Terrain-aware costs, ranged shot checks and attack policies still need integration. |
| Run creation, build and Ready | `createRun` still creates a square for legacy or generates a territory from its own seed for procedural rules. The build viewport, grid drawing, pointer/ghost bounds and left-city preview still use one square. City commit continues to check the city-local output and locks parcels. Connect any future opponent selection and preparation to the correct commit stage without revealing the rival early. |
| `rivalForWins` / `scriptedRivalForWins` | The playable scripted roster is square-only. The authored roster and its budget/covered outputs stay on that path. The fixture provider uses the current generator and shared commands with the compact development catalogue. Its recipes are farm + market, barracks + workshop, tower + wall, and barracks + farm. It tries legal placements on the same generated start, then returns a diagnostic if the recipe does not fit or cannot be afforded. |
| Recording and replay provenance | The controller refuses procedural battles. A legacy attempt freezes and stores its configuration and canonical `battleSeed(run.seed, round)`; historical records may carry `null`. The city-only procedural capture path still works. Future battle records need both original city identities, this battle seed, exact parameters and generator/stream version provenance or equivalent lossless field storage. Existing records keep their original data and exact or approximate territory status. |
| `FightScene`, `drawLane`, camera, hover, path and field overlays | The scene receives a run, rival city and frames, and reconstructs visibility, projection and layout from legacy geometry. Building HP and cycles follow array order. Playback frames use world positions and packed Int16 tile coordinates; they carry no terrain or field. Procedural playback needs the exact prepared field and the same building order for terrain drawing, hit tests, labels, camera, paths and field inspection. The isolated Snapshot Explorer city view already draws irregular land. |
| Regression, symmetry and benchmark fixtures | Shipped constants and authored square layouts remain valid for the legacy checks. Variable-field combat checks must use each matchup's dimensions and reflect the full terrain, topology and frame coordinates. |

### E02.5e.2 requirements

1. Use `PreparedBattle` on the procedural resolver and inspection paths. Size per-battle occupancy and path fields from the prepared dimensions. Keep the legacy resolver as a compatibility baseline while validating any shared adapter.
2. Wire [terrain movement](TERRAIN_MOVEMENT.md) to projected footprints and the exact terrain table. Publish topology revisions on live building changes, enforce actual field cost bounds, and spend departure-tile movement budget consistently for every move source while preserving side-relative tie breaks and contact semantics.
3. Exercise spawns, routes that require demolition, terrain barriers, topology invalidation and side-swapped whole fights on variable geometry. Profile larger fields against a playable budget and rerun the locked legacy comparisons.
4. Keep the activation gate in place until ranged eligibility, recording/retry provenance and replay consumers use the decided battlefield inputs. E02.5e.3 supplies the prepared tower eligibility check. [Terrain LOS](TERRAIN_LOS.md)

## Verification

Run the repeatable sample with `npm test -- src/sim/battlePreparationSample.test.ts --disableConsoleIntercept`. The fixed seed states are 0–1,599. Each matchup derives independent player, opponent and battle seeds. The four profiles are paired in all 16 combinations. Every eighth index attempts a seeded left-side expansion when both recipes are legal. Fixture, expansion and preparation failures are counted separately. The test requires every legal pair that reaches preparation to succeed on its original cities and seeds. 36 selected pairs were also checked in both side orders. An adversarial fixture with two disconnected cross-field components satisfies the frontage and endpoint checks but fails with `permanent-terrain-obstruction`. A one-tile neutral strip can bridge those components when the composition allows enough traversable tiles. A two-tile traversable budget in the same strip exhausts the reservation attempts.

| Measure | Observed |
|---|---:|
| Matchups with two legal fixtures and successful preparation | 1,182 / 1,600 (73.9%) |
| Successful preparations among calls | 1,182 / 1,182 (100%) |
| Preparation failures / expansion failures | 0 / 0 |
| Fixture failures | 418 matchups (198 left only, 182 right only, 38 both), all `no-legal-layout` |
| Individual fixture failures by recipe | 53 economy, 109 military, 246 defensive, 48 mixed |
| Expansion attempts on legal pairs | 159, all attached and prepared |
| Unequal city heights | 913 |
| Destructible-building obstruction and tactical congestion | 91 and 10 |
| Width range and most frequent widths | 21–35 tiles, with 27 (216), 26 (190), and 25 (154) |
| Height distribution | 12 (1,145), 13 (21), 14 (9), 15 (7) |
| Separation distribution from 8 through 12 | 222, 252, 243, 225, 240 |
| Preparation latency p50 / p95 / max | 1.230 / 1.873 / 11.399 ms |
| Sample wall time | 15.101 s |

The latency samples cover original-order preparation calls, including assembly, generation, route diagnostics and freezing. The wall clock includes fixture construction, expansions and swap checks. Measurements used Node 24.22.3 on an AMD EPYC 9V74 Codex Cloud host. Verification was headless. `npm test` passed with 868 tests and 3 skipped. The dedicated combat regression and symmetry run passed all 44 checks against the locked references. `npm run build` passed with the Vite chunk-size advisory.
