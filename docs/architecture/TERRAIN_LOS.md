# Terrain-aware ranged line of sight · E02.5d

The headless module lives in `src/battlefield/ranged/` and uses the assembled battlefield and validated terrain table. E02.5e.3 integrates it into ordinary tower fire in the prepared procedural resolver. [Development activation](PROCEDURAL_COMBAT.md) [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Legacy combat audit

| Area | Shipped resolver | Design or integration requirement |
|---|---|---|
| Tower targeting | Tower pulses select the closest living enemy unit within the configured tower radius, using squared Euclidean distance from the occupied-cell centroid. A side-specific column cap limits reach into the lane. The last equally distant candidate wins. Legacy tower shots ignore LOS. | Ordinary ranged damage. The prepared resolver checks the centroid radius, frontage limit and LOS on each pulse. |
| Ranged-role unit targeting and retention | `nearestFoe` uses the configured ranged acquisition radius for units that peel to enemies, with the usual intermediate-building check. Hunt acquires across the lane with no sight requirement. Both pick again when planning an engagement. | Shipped with `procedural-combat:v1` / full-map v1. With `procedural-combat:unit-attack-ranges-v1`, each unit's `acquisitionRange` and `attackRange` are independent configuration fields; see [UNIT_ATTACK_RANGES](UNIT_ATTACK_RANGES.md). |
| Melee against units | `planEngage` plans pursuit or a strike based on orthogonal adjacency or configured melee distance for every role. The strike resolves within the current progress group, subject to target liveness and the unit's existing cooldown. | Versioned attack-range combat replaces the legacy melee gate with Manhattan/cardinal melee reach and configured ranged strikes. |
| Unit attacks on buildings | Assault uses flow contact and eligible orthogonal slots on the occupied perimeter. Hunt can switch to building assault once enemy units are gone. | Building damage continues through those melee/contact paths. The reusable footprint query is available for future ranged building attacks. |
| Special damage and area damage | Tower kinds with a configured range use one unit target and one damage value, including kind names that suggest effects. Unit damage resolves against individual units or buildings. | There is no separate splash propagation or special damage handler in this resolver. That design work belongs to E06. |

See [GDD](../design/GDD.md), [FOOTPRINTS](FOOTPRINTS.md), [SYMMETRY](SYMMETRY.md) and [BATTLEFIELD](BATTLEFIELD.md).

## Prepared tower shots

Both cities finish production before ready towers fire. On each scheduled pulse, a tower scans living opposing units. It first checks the existing `fight.towerNeutralReach` cap from its own neutral-facing city edge, then the configured Euclidean radius from the tower's occupied-cell centroid. The limits are inclusive and mirror across the field, regardless of city widths or neutral separation. By default the cap is two tiles, so a wide gap can keep opposing territory out of reach. A short enough gap allows shots into enemy territory within both limits. The cap is a prototype balance convention.

The closest eligible unit wins. Equal distances prefer smaller world y, then smaller x in the shooter's orientation. Distance comparisons use the integer sums of doubled cell centres and scale both the unit coordinates and the configured radius by twice the occupied count. This keeps the comparisons equal on reflected tile-centred positions, including fractional centroids. A blocked candidate leaves the tower free to shoot another unit on the same pulse. Damage, cooldown and the base radius come from the existing tower configuration.

The provisional LOS origin is the centre of the occupied cell nearest the exact centroid, using the same spatial tie order in the tower's orientation. A concave footprint can have its centroid in an empty cell. A rectangular footprint can have its centroid on a shared edge. Both still get one occupied-cell origin. Range continues to use the centroid. Each unit carries its authoritative occupied cell from deployment and accepted movement. The sight query reads the unit's world position with that cell as the endpoint anchor. The resolver commits movement between tile centres, so continuous edge and corner positions are covered at the query interface and movement transitions are covered in combat.

The combined query reads the exact prepared battlefield and the movement resolver's live occupancy marks. It uses the explicit exact-origin forest policy and matches building identities by side and ID. A tower may shoot over friendly walls and its own footprint. Enemy walls and other living buildings obstruct. Destruction updates building liveness and occupancy before the next pulse. The resolver performs a single combined traversal for each candidate that reaches LOS. The terrain-only query is available for diagnosis and tests.

## Query interfaces

| Export | Contract |
|---|---|
| `traverseRangedTiles(grid, ray, visit)` | Streams row-major world indices and their roles. Returns `complete`, `stopped` when the visitor returns false, or `invalid-origin` / `invalid-target`. Both endpoints are validated before visiting. |
| `rangedCellCenter(cell)` | Returns the world-space centre of one occupied cell for use as an endpoint. Supply cells projected into the current battlefield. |
| `checkRangedTerrain(battlefield, ray, terrainRules)` | Checks each visited tile against the table's ranged flags. Supply a validated table and opt in to the provisional forest policy explicitly. |
| `checkRangedBuildings(battlefield, ray, buildingRules)` | Checks an indexed view of building occupancy. Optional origin and target exceptions apply to the entire footprint of their respective buildings. |
| `checkRangedEligibility(battlefield, ray, terrainRules, buildingRules)` | Checks both layers in one walk. Returns `{ eligible: true }` or a diagnostic with `eligible: false` and the reason. A terrain diagnostic identifies the index, terrain and blocking role. A building diagnostic identifies the index, role, side and ID. Sight leaves range, target selection, attack timing and damage to the caller. |
| `rangedFootprintEndpoints(cells, side)` | Returns occupied-cell centres and anchors ordered by distance to the footprint centroid and then by the side-relative spatial tie rule. |
| `findRangedBuildingTarget(battlefield, origin, building, terrainRules, buildingRules)` | Finds the first visible occupied cell on a live target. It applies the target building's side and ID exemption for its footprint and evaluates terrain at every candidate. Callers supply their range policy. |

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

## Occupied buildings

Pass `buildingAt(index)` over current world occupancy painted from projected `PlacedBuilding.cells`. Each occupied cell resolves to its building's ID, side, wall flag and liveness. An empty irregular footprint corner has no occupant. A reference to a destroyed building is ignored if its liveness reflects destruction. Repaint or update occupancy when another live building changes which cells it owns. There is no internal occupancy, terrain or ray cache to invalidate.

Set `shootOverFriendlyWalls: true` for GDD tower shots. An enemy wall or a friendly ordinary building still blocks. Supply the shooter and target buildings by side and ID as needed. These exemptions affect their occupied cells only and leave the terrain checks in force.

For a future attack with a per-cell range policy, use `rangedFootprintEndpoints` to filter by range before calling `checkRangedEligibility` with the target identity. The development tower path targets units only.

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

## Procedural combat verification and cost

The focused resolver tests exercise actual pulses across water, forest and rock, friendly and enemy buildings, a vacant footprint corner, an irregular tower with a rock-filled centroid cell, and a shot that opens after demolition. The range and frontage tests check that out-of-reach targets incur zero ray queries. A unit leaving its forest spawn becomes eligible at the next pulse. Ranged-role units still deal melee damage at contact and can acquire a foe farther away without dealing ranged damage. The traversal suite checks explicit edge and corner anchors and reflected eligibility.

The audited replay sample covers both orders of 139 representative procedural pairs from seed states 0–189, including all 16 ordered profile combinations, 22 expansions and 94 pairs with building destruction. A second suite checks both orders of 24 ranged-heavy pairs from seed states 820–831, half forest-heavy and half rock-heavy. It compares every frame over the first 12 seconds along with outcomes, spawns, gold, destruction and LOS decision counts. The forest and rock groups respectively recorded 17,234 and 9,457 LOS calls and 239 and 330 shots in the original order. Both groups had zero invalid endpoints.

```sh
npm test -- --disableConsoleIntercept src/sim/terrainCombat.test.ts src/sim/rangedCombat.test.ts src/battlefield/ranged/ranged.test.ts
node node_modules/vitest/vitest.mjs run --execArgv=--expose-gc --mode terrain-combat-bench --disableConsoleIntercept src/sim/terrainCombat.bench.ts
```

The whole-battle benchmark counts living opposing unit candidates on ready tower pulses. Early rejection counts the candidates discarded by frontage, radius or the preference for an already visible, better-ranked target, before tracing any ray. The LOS timers cover the actual combined terrain and building query. Tower targeting includes candidate scans and LOS. All targeting also includes unit acquisition. Preparation and replay are outside the reported headless battle time. The resolver stores no ray cache, so it checks against the current position and topology on each pulse.

Measured on Node 24.22.3 and an AMD EPYC 7763 Codex Cloud host, after three warmups and across seven measured battles per row. The ranged-heavy cities each fielded three archery producers, four towers and a 21-cell academy. The destruction workload paired an attacking army with two defending towers and low-HP obstacles. Times are in milliseconds. Columns with a single time report the median.

| Scenario | World | Spawns / demolitions | Candidates | Early rejected | LOS calls | Terrain / building blocks | Shots | LOS ms | Tower / all targeting ms | Whole p50 / p95 ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Expanded | 44 × 15 | 62 / 4 | 537 | 88.08% | 64 | 6 / 20 | 30 | 0.48 | 0.66 / 3.75 | 62.44 / 72.40 |
| Obstacle-heavy | 112 × 46 | 68 / 3 | 546 | 81.14% | 103 | 21 / 0 | 53 | 0.73 | 0.95 / 4.55 | 90.79 / 110.61 |
| Frequent destruction with towers | 45 × 15 | 125 / 17 | 105 | 79.05% | 22 | 0 / 14 | 6 | 0.18 | 0.24 / 0.24 | 284.04 / 303.32 |
| Ranged forest-heavy | 51 × 18 | 161 / 7 | 12,696 | 58.07% | 5,324 | 4,876 / 187 | 137 | 10.00 | 12.80 / 61.20 | 273.72 / 303.73 |
| Ranged rock-heavy | 52 × 18 | 168 / 1 | 12,031 | 52.98% | 5,657 | 5,445 / 1 | 131 | 9.58 | 11.95 / 56.46 | 215.21 / 359.79 |

Across the ranged-heavy workloads, median per-battle LOS shares were 3.74% and 4.57%. All five workloads reported zero invalid endpoints. On the same host, isolated query p50 was 8.44 µs unobstructed, 2.52 µs with forest and 3.52 µs with rock and buildings. These samples include the timing overhead and apply to the measured workloads.

Headless verification passed the full suite, the focused ranged and procedural suite, the dedicated legacy combat regression and symmetry suite, and the production build. The legacy reference data stays on its original version. Manual gameplay verification is pending for the recording and activation package.
