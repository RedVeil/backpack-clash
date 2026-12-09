# Terrain-aware ranged line of sight · E02.5d

The headless module lives in `src/battlefield/ranged/` and uses the E02.5a battlefield and the validated terrain table. E02.5e owns combat integration. [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Legacy combat audit

| Area | Shipped resolver | Design or integration requirement |
|---|---|---|
| Tower targeting | Tower pulses select the closest living enemy unit within the configured tower radius, using squared Euclidean distance from the occupied-cell centroid. A side-specific column cap limits reach into the lane. The last equally distant candidate wins. Towers skip building LOS entirely. | The GDD permits towers to shoot over friendly walls and across neutral ground into enemy territory within range. Other buildings obstruct fire unless an explicit exception applies. E02.5e owns the tower reach and LOS call site. |
| Units with the ranged role | The role has a separately configured acquisition radius. `nearestFoe` compares Euclidean distance between world positions and ordinarily checks building LOS between floored tiles. Hunt acquires across the lane and skips that check. Equal-distance candidates follow encounter order. `planEngage` uses the same strike gate for all roles, an orthogonal neighbor or a unit inside configured melee range. | This module supplies sight for ordinary ranged shots when combat has a ranged shot to evaluate. E02.5e owns the distinction between acquiring a target and qualifying a shot. |
| Unit attacks on buildings | Building assault uses contact, the objective from the active flow and available orthogonal slots on the footprint perimeter. Hunt can switch to building assault once enemy units are gone. The resolver has no dedicated ranged building-targeting path. | E02.5e decides which occupied cells to try and how to order candidates. Keep centroid-based measurements where required by the existing targeting and range policy. |
| Building geometry | Legacy unit LOS checks only the intermediate tiles on a Bresenham-style walk. Any building there blocks, including friendly walls. Occupancy and destruction use actual placed cells. | The new traversal includes corner-touching cells and checks occupied endpoints unless their building is exempt. Use the tower wall exception explicitly. Supply current occupancy by world cell, including liveness. |
| Side symmetry | Swapping cities reflects x and swaps sides. Unit LOS already has mirrored diagnostics. IDs can repeat across sides, and lateral tie-breaks in combat use side-relative ordering. | Reflect continuous points and occupied tile anchors separately. Match origin and target building exemptions by side and ID. Keep candidate tie-breaks side-relative when integrating. |

See [GDD](../design/GDD.md), [FOOTPRINTS](FOOTPRINTS.md), [SYMMETRY](SYMMETRY.md) and [BATTLEFIELD](BATTLEFIELD.md).

## Query interfaces

| Export | Contract |
|---|---|
| `traverseRangedTiles(grid, ray, visit)` | Streams row-major world indices and their roles. Returns `complete`, `stopped` when the visitor returns false, or `invalid-origin` / `invalid-target`. Both endpoints are validated before visiting. |
| `rangedCellCenter(cell)` | Returns the world-space centre of one occupied cell for use as an endpoint. Supply cells projected into the current battlefield. |
| `checkRangedTerrain(battlefield, ray, terrainRules)` | Checks each visited tile against the table's ranged flags. Supply a validated table and opt in to the provisional forest policy explicitly. |
| `checkRangedBuildings(battlefield, ray, buildingRules)` | Checks an indexed view of building occupancy. Optional origin and target exceptions apply to the entire footprint of their respective buildings. |
| `checkRangedEligibility(battlefield, ray, terrainRules, buildingRules)` | Checks both layers in one walk. Returns `{ eligible: true }` or a diagnostic with `eligible: false` and the reason. A terrain diagnostic identifies the index, terrain and blocking role. A building diagnostic identifies the index, role, side and ID. Sight leaves range, target selection, attack timing and damage to the caller. |

Diagnostics report the first encountered obstruction, with terrain checked before occupancy within each cell. Ties between cells touched at the same instant can produce different first-blocker coordinates under reversal or reflection. The set of visited cells and their roles reflect, and clear/blocked eligibility reflects when terrain, building occupancy, sides and exemptions reflect together.

## Terrain and provisional forest policy

Grass and water allow ranged shots. Rock blocks outgoing, incoming and intermediate shots. The module uses `rangedBlocks` by role for all kinds, including fertile and mineral. Movement passability is independent.

Development and test callers supply `forestPolicy: PROVISIONAL_FOREST_POLICY`. Only the designated origin cell receives the outgoing exception. A shot may leave forest if the rest of the ray is clear. A forest target or any other forest tile touched by the shot blocks it. This includes shots between distinct forest cells, consecutive forest tiles beyond the origin, and forest touched at an edge or corner adjacent to the origin. When both endpoints occupy the same tile, both outgoing and incoming flags apply. These forest edge decisions are provisional pending owner approval. Melee, splash and special abilities are outside this policy. The separate `evaluateRangedShot` API in `src/terrain` still reports its established unresolved cases. [TERRAIN](TERRAIN.md)

## Traversal and boundaries

Coordinates are world points measured from tile edges. The shot is the closed segment between the origin and target. The traversal visits each in-bounds tile whose closed square intersects the segment, including contact only at an endpoint. Each visited tile is assigned one role.

- A point inside a tile selects that tile. A point on an internal edge or corner must name a touching in-bounds `cell` explicitly. This preserves endpoint roles when the point and chosen cell are reflected separately. Where only one tile is available on the outer boundary, the point alone suffices.
- Both endpoints may select the same tile, which is visited once with role `both`. Every other contacted tile has role `intermediate`, even when the contact occurs at an endpoint.
- At an exact interior corner crossing the traversal visits both flank tiles before the diagonally entered tile. Either flank can stop the shot. A ray running along a grid edge checks both adjacent strips. An outer edge checks the in-bounds strip only. Nonfinite points and points outside the field bounds are invalid.
- Points are snapped to the nearest binary subtile (1/65,536 tile), with half ties rounded to even. The snap uses the same coordinate in each reflected half of the battlefield to preserve reflection through the floating-point world transform. Role anchoring and corner or edge contacts use the snapped point. Axis-crossing order is compared by integer cross products, which fit exactly within the supported 576 × 256 battlefield limits.

## Occupied buildings and E02.5e

Pass `buildingAt(index)` over current world occupancy painted from projected `PlacedBuilding.cells`. Each occupied cell resolves to its building's ID, side, wall flag and liveness. An empty irregular footprint corner has no occupant. A reference to a destroyed building is ignored if its liveness reflects destruction. Repaint or update occupancy when another live building changes which cells it owns. There is no internal occupancy, terrain or ray cache to invalidate.

Set `shootOverFriendlyWalls: true` for GDD tower shots. An enemy wall or a friendly ordinary building still blocks. Supply the shooter and target buildings by side and ID as needed. These exemptions affect their occupied cells only and leave the terrain checks in force.

For a multi-cell building, the caller can evaluate one or more occupied-cell centres individually. For example, with `targetCells` projected from a live target footprint and `buildingRules` identifying the target:

```ts
const visible = targetCells.some((cell) =>
  checkRangedEligibility(
    battlefield,
    { origin, target: rangedCellCenter(cell) },
    { table, forestPolicy: PROVISIONAL_FOREST_POLICY },
    buildingRules,
  ).eligible,
)
```

The example answers whether there is sight to any candidate. Integration owns which occupied cells qualify for a shot, their ordering, where a building shot originates, and whether its range metric uses the centroid or a separate target point. Preserve the legacy combat path and replay inputs. Validate the selected forest policy and run procedural side swaps before enabling procedural combat.

## Verification and cost

Traversal does work proportional to the number of grid crossings before the first blocker. It uses constant working space, streams indices, and builds no tile list or per-tile objects. Eligibility returns a shared clear result and creates a diagnostic only on failure. The package precomputes no tile pairs.

The focused suite includes 2,000 seeded rays with varied rectangles, several endpoint precisions and explicit boundary anchors. It compares each visited set against independent closed segment–tile intersection, then checks reversal and horizontal reflection with endpoint roles. Focused cases also cover approved terrain, provisional forest exceptions, building destruction, irregular footprints and alternative target cells.

Run the query benchmark with `npm test -- --mode bench --disableConsoleIntercept src/battlefield/ranged/ranged.bench.ts`. It times the combined query over 128 reproducible rays on a 66 × 30 assembled battlefield. Each workload uses five warm-up batches and 30 measured batches of 16,384 queries. Setup and the count of obstruction reasons are outside the timed region. The rows report per-query time averaged within each batch, then summarized at p50 and p95.

Measured on Node 24.22.3 on an AMD EPYC 9V74 Cloud host. Obstacle-heavy terrain blocks in this fixture are rock.

| Workload | Clear rays | Terrain blocks | Building blocks | p50 | p95 |
|---|---:|---:|---:|---:|---:|
| Unobstructed | 128 | 0 | 0 | 5.213 µs | 5.468 µs |
| Forest-heavy | 22 | 106 | 0 | 1.638 µs | 2.437 µs |
| Obstacle-heavy | 22 | 40 | 66 | 2.282 µs | 2.519 µs |
