# Building footprints — E02.F

Status: geometry for arbitrary connected footprints is in the simulation, the commands, combat occupancy, drawing and the Snapshot Explorer. The shipped catalogue is unchanged. Procedural combat is still refused. Parent issue: #4. Design rules: [GDD](../design/GDD.md).

## Representation

One runtime value, `Footprint` in `src/geometry/footprint.ts`: normalized occupied cells (minimum x and y are 0, row-major), derived `w` and `h`, and an optional output anchor. A catalogue rectangle is shorthand for every tile of that box. Nothing in the module special-cases an L, T, S or cross.

Rotation is clockwise, matching territory shapes: `(x, y)` becomes `(-y, x)`, then the result is shifted back to the origin. The output tile and its facing rotate with the cells. Facing is 0 east, 1 south, 2 west, 3 north, so a turn adds 1 to the facing, modulo 4. Negative coordinates exist only between those two steps. Four turns restore the original cells and output.

Validation of an explicit footprint rejects an empty list, a non-integer coordinate, a duplicate, an origin other than `(0, 0)`, a diagonal-only connection, an enclosed hole, and a span above 16 or a count above 128. Concave shapes are legal. The territory rule that every row and column is one solid run does not apply to buildings. An authored output must sit outside the cells, within 16 of the origin, and the tile behind it (opposite its facing) must be occupied, so the anchor is on an exposed edge and agrees with its direction.

A military building whose occupied cells do not fill the bounding box must author that output. A complete rectangle, whether written as `rect` or as an explicit cell list that fills the box, may omit it and keep the calculated midpoint. The shipped catalogue is all rectangles, so its fingerprints are unchanged. The compact catalogue already authors the L and T outputs.

`PlacedBuilding.cells` is the authoritative occupancy. `x`, `y`, `w` and `h` are the bounding box of those cells. Empty cells inside that box are not part of the building: another building may stand there, and a unit may walk there.

## Where rectangles were assumed

| Site | What it assumed | What it does now |
|---|---|---|
| Building definitions (`balance.ts`) | `shape: 'rect'` plus `w` and `h` | Unchanged. Schema 2 may instead list `cells` and an optional `output` |
| Configuration validation | `shape` must be `rect`; specializations compare `w` and `h` | Schema 1 still requires `rect` and rejects `cells` and `output`. Schema 2 accepts both shapes and compares cells and output |
| Placement and movement | Filled a `w` by `h` rectangle, with `rot % 2` | `cellsFor` returns the rotated occupied cells. Only those cells need owned buildable land |
| Rotation | Non-square rectangles toggle 0 and 1; squares stay | `distinctRotations` / `nextRotation`. A rectangle still toggles or stays. A less symmetric shape steps through all four |
| Military output | Midpoint of the exposed side of the rectangle | Calculated rule kept when the kind has no `output`. An authored anchor rotates with the footprint and `setOutputDirection` is rejected (`output-direction-fixed`) |
| Upgrades | Same `w` and `h` | Command rejects `footprint-changed` when the cells or the facing at that origin and rotation differ |
| Combat occupancy, pathfinding, destruction | Already painted from `cells` | Unchanged, and now covered for a non-rectangular cell list. An empty corner is open. Destruction clears exactly those cells |
| Tower centre and target mark | Centre of the bounding box | Centroid of the occupied cells. For a full rectangle the two are equal |
| Scripted rivals | Rectangle overlap and the calculated door | Cell overlap. The calculated door remains for the shipped catalogue; an authored door is used when the kind has one |
| Snapshots | `cells` plus a recorded box | No schema change. `buildingFootprintIssue` reports a box that is not the bounding box of `cells`. Import still accepts the record and rebuilds from `cells` |
| Explorer | Midpoint output, one rectangle per captured cell | Captured cells were already per tile. An authored output from the stored document is rotated by the stored `rot` |
| Rendering | A stroke around the bounding box | A fill per occupied cell and an outline of the exposed edges. Hit tests use `buildingAt` on cells |
| Influence | Not implemented | `influenceArea` is the union of Chebyshev neighbourhoods of the occupied cells, for a radius of 0 through 32. It does not fill an empty corner unless a real cell is within the radius. `influences` answers the same distance without allocating the neighbourhood. No food or synergy effect calls either |

## Commands

Place, move, rotate and upgrade go through `evaluateCommand` / `executeCommand`. The preview's `footprint` and `output` are the cells and door execution uses. A rejection returns the same run. Rotation is still a `rot` on place and move, and a locked move still costs the move fee, including a move that only changes `rot`.

In procedural mode the output tile must be owned and walkable, and repositioning a parcel rechecks the occupied cells and that output. Buildings may span parcels. Terrain blocking applies to occupied cells only.

## Combat, and what E02.5 still has to do

Legacy rectangular fights are unchanged: the regression references were not regenerated, and a full rectangle still occupies every cell of its box. Irregular buildings on a legacy square are playable in combat. `resolveSiege` spawns on the authored output when the kind has one, and the enemy spawn is that tile mirrored across the lane.

E02.5a assembles the variable battlefield and provides transforms for the occupied cells and the authored output, including the horizontal mirror. Later slices combine these transforms with terrain-aware routing and sight. Integration must preserve occupied-cell centroids for towers and target marks and validate the full combat path before replacing the guard. [BATTLEFIELD](BATTLEFIELD.md)

## Compact catalogue and the small start

`compactDevelopmentConfig()` is the shipped effects and numbers with smaller footprints, plus `territory: { mode: 'legacy' }` so the document is schema 2. `revisedGridDevelopmentConfig()` and `revisedGridBuildings()` (E02.9) apply the ~1.5× footprint catalogue on the same effects; `sandMovementDevelopmentConfig()` is the active procedural-play document; `fullMapDevelopmentConfig()` is the same geography with flow-field movement. `smallStartDevelopmentConfig()` uses the compact catalogue on the 48–64 tile procedural start. None of these are the shipped game. The build scene loads the compact document only at `?catalogue=compact`. Any other address keeps the shipped catalogue, and that page stays a legacy square, so procedural combat stays off. Footprint deltas: [REVISED_GRID](REVISED_GRID.md).

Provisional assignment, 30 of 43 kinds rectangular (about 70%):

| Footprint | Kinds |
|---|---|
| 4×4 | keep |
| 1×1 | wall |
| 2×2 | farm family, market family, magic tower family, temple family |
| 1×2 | smithy family |
| 2×3 | archery family, stables family |
| L, output east of the foot | barracks family |
| T, output south of the stem | workshop family |
| cross | tower family |
| S | academy |

No effect, cost, health, range, spawn rate or damage was changed.

The small-start parcel tiers are 1×2 from 4 tiles, 2×2 from 6 tiles and 2×3 from 10 tiles. The reserved headquarters block is 4×4. Every count from 48 to 64 stays generable. The composition limits and the 60% parcel buildable fraction are unchanged. A 1,000-seed sample (`src/sim/smallStartDistribution.test.ts`, seeds `mulberry32-1:1` through `:1000`) measured:

| Measure | min | p50 | mean | max |
|---|---:|---:|---:|---:|
| Owned tiles | 48 | 56 | 55.9 | 64 |
| Immediately buildable | 32 | 44 | 43.9 | 58 |
| Headquarters cells | 16 | 16 | 16 | 16 |
| Buildable tiles after the headquarters | 16 | 28 | 27.9 | 42 |
| Legal 2×2 farm placements (overlapping candidates) | 0 | 6 | 6.7 | 17 |
| Those farms packed at once (greedy lower bound) | 0 | 3 | 3.3 | 8 |
| Legal L barracks placements (candidates) | 0 | 7 | 8.5 | 33 |
| Those barracks packed at once (greedy lower bound) | 0 | 3 | 2.8 | 8 |

979 seeds can place both a farm and a barracks without buying land. 21 cannot, although at least 16 buildable tiles always remain: the free tiles do not always form a 2×2 or the L. The 3,000 market offers covered every size from 4 to 16. Derived from the tiles (the offer does not store the generator's shape id): 914 rectangles, 627 elongated rectangles, 1,195 L-like and 264 other.

The shipped 8×8 keep is still impossible on 48–64 tiles under the forest minimum. Keeping it would mean a range from 68. If a later decision wants every seed to contain a 2×2 beside the headquarters, the smallest change is a reserved 6×4 block. It was not applied.

## What this package does not change

Mirroring a footprint, more than one output, holes, food, synergies, new effects, rebalancing, procedural combat, and the playable territory UI.
