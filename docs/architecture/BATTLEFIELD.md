# Battlefield geometry · E02.5a

The ownership-dependent assembly below applies to historical parcel and legacy fields. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

`src/battlefield/` assembles the combat envelope for two independently generated or expanded territories. The result is a derived, immutable geometry and terrain view. `City.territory.parcels` remains the source of construction ownership and economic terrain. The shipped resolver uses the legacy lane. Opted-in procedural combat and replay consume the prepared field. [Activation](PROCEDURAL_COMBAT.md) [Movement integration](TERRAIN_COMBAT.md) · [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Coordinate conventions

- Local coordinates are city tile coordinates after parcel rotation and translation. They may be negative. World coordinates start at the battlefield's top left. Both systems use x to the right and y down.
- Side `0` is the player on the left. Side `1` is the opponent on the right, reflected horizontally. Each city's full owned bounding rectangle defines its transform. Headquarters position has no effect.
- Let `P` and `O` be the widths of the city bounds. World width is `P + neutralTiles + O`. Height `H` is the largest of the two city heights and `minHeight`. The player begins at x = 0, the opponent at x = `P + neutralTiles`. The central strip covers the full world height and has zero cells when separation is zero.
- Each rectangle starts at y = `floor((H - cityHeight) / 2)`. With odd padding, the extra row goes below the city. The rule is provisional, uses no random offsets, and gives each city the same y after a side swap.
- Rectangles are half-open, with fields `x, y, w, h`. Normalize a local coordinate by subtracting the rectangle's local origin. To project a tile, flip the normalized x for side 1 as `w - 1 - x` and add the world origin. For a continuous point measured from tile edges, flip as `w - x` instead. The center of tile `(x, y)` is `(x + 0.5, y + 0.5)`. On an exact shared tile edge, reflect the chosen tile and the point separately if the caller needs both.
- Whole-field reflection is `reflectCell(x, width) = width - 1 - x` for tile columns and `reflectPoint(x, width) = width - x` for points. East (`0`) and west (`2`) swap. South (`1`) and north (`3`) are preserved. Reflection is its own inverse.
- Reassembling `(A, B)` as `(B, A)` at the same parameters gives the same envelope and the same region and base terrain at reflected coordinates. The associated side and owner, when present, swap. This also holds for projected footprint cells, outputs, and points. The neutral terrain package must preserve the relation for its own assignments.

## Cells and terrain

| `cellAt(cell).region` | Location | `owner` | Base terrain |
|---|---|---|---|
| `owned-city` | An actual owned parcel tile | Side `0` or `1` | Parcel terrain, including blocked terrain |
| `city-gap` | An unowned tile within a city rectangle | `null`, with `city` identifying the surrounding rectangle | Traversable grass |
| `central-neutral` | Between the two city column bands | `null` | Traversable grass |
| `extra-neutral` | In either city column band above or below its rectangle | `null`, with `city` identifying the adjacent side | Traversable grass |

The entire rectangular envelope is classified. An irregular boundary with only one owned tile facing the central strip can still have open frontage through the gap cells. All neutral cells are outside construction ownership and city economic calculations. Fitting a building or its military output is still a city-local check. The combat view preserves blocked owned terrain, so walkable gaps alone cannot guarantee access to every output or headquarters.

## Assembly and queries

Import from `src/battlefield`.

| API | Contract |
|---|---|
| `assembleBattlefield(player: Territory, opponent: Territory, params: BattlefieldParams): BattlefieldAssemblyResult` | Validates both territories, derives bounds and checks battlefield dimensions before allocating its terrain grid. Returns `{ ok: true, battlefield }` or a discriminated error. Inputs are read-only for the operation, and the result snapshots their projected geometry and terrain. |
| `Battlefield.width`, `.height`, `.cities[side]`, `.neutral` | Envelope dimensions, two `CityRegion` values (side, local and world bounds), and the central rectangle. |
| `indexOf(cell): number \| undefined` and `coordinateAt(index): Coord \| undefined` | Checked row-major indexing, `index = y * width + x`. Fractional or out-of-range coordinates and indices return `undefined`. |
| `terrainAtIndex(index): TerrainKind \| undefined` and `cellAt(cell): BattlefieldCell \| undefined` | Indexed terrain lookup for hot loops and combined terrain, region and ownership lookup. Both return `undefined` outside the envelope. |
| `ownedCells(side): IterableIterator<WorldOwnedCell>` | World `{ x, y, terrain }` for actual owned tiles of one city, in world row-major order. |
| `withNeutralTerrain(assignments: Iterable<NeutralTerrainAssignment>): NeutralTerrainResult` | Returns a derived battlefield from `{ index, terrain }` assignments. The supported kinds are grass, forest, rock and water. Only central and extra neutral cells may be assigned. Selection of eligible cells within those regions belongs to E02.5b. An invalid assignment returns `invalid-neutral-assignment` with its index. Writes are applied in iteration order, with the last assignment winning on duplicate indices. |

`localToWorldCell` / `worldToLocalCell` and `localToWorldPoint` / `worldToLocalPoint` take a `CityRegion` followed by the cell or point. These are affine transforms without clamping, ownership checks, or bounds checks. Finite continuous points round-trip subject to floating-point precision. Use `indexOf` and `cellAt` for membership and ownership.

`localToWorldBuilding(city, occupied)` projects a non-empty placed footprint in input cell order and derives its world bounding box. Empty corners of an irregular footprint stay open. `localToWorldOutput(city, output)` projects the resolved `{ cell, facing }` or returns `null` for a null output. Resolve authored rotation and any calculated midpoint in city coordinates before projection. `transformFacing(city, facing)` works in both directions.

## Limits and failures

`BattlefieldParams` takes four explicit integers. The development example is `{ neutralTiles: 8, minHeight: 12, maxWidth: 128, maxHeight: 64 }`. Those values and centered placement are provisional. The hard cap is 576 × 256 (two 256-wide territory bounds plus 64 tiles of headroom, with a 256-tile height cap). Assembly permits maxima in 2–576 for width and 1–256 for height, a minimum height in 1–`maxHeight`, and a separation in 0–574 subject to the total width limit. The per-territory validator still enforces its own coordinate, tile count, extent and shape limits.

| Failure `code` | Detail |
|---|---|
| `invalid-parameters` | Field name in `parameter` |
| `invalid-territory` | `side` and the territory validator's structured `cause` |
| `empty-territory` | `side` of the empty city |
| `dimensions-exceeded` | Requested `width` and `height` plus configured `maxWidth` and `maxHeight` |

Assembly rejects over-limit envelopes in full. Projecting a building or output never crops the supplied coordinates. The caller supplies valid placed footprints and checks their projected positions before writing occupancy. The limits cover assembly storage. Effective battle sizes also depend on the costs and memory of pathfinding, line of sight and replay.

## Parallel implementation ownership

The foundation owns `src/battlefield/{index,assembly,geometry}.ts` and its tests. Each follow-up owns its directory and tests, exposes its entry point from its own directory, and tests with assembled fixtures and independent inputs.

| Slice | Owns | Exact inputs and outputs |
|---|---|---|
| E02.5b · Neutral terrain | `src/battlefield/neutral/` | Takes a `Battlefield`, explicit seeded RNG and generation parameters, validated `TerrainTable`, and world-space frontage, building and endpoint information needed for route validation. Reads `width`, `height`, `coordinateAt`, `indexOf`, `cellAt`, `terrainAtIndex` and `ownedCells`. Uses `reflectCell` for side-swap checks and `isTraversable(table, kind)` from `src/terrain` for route checks. Produces `NeutralTerrainAssignment` entries and applies them with `withNeutralTerrain` to get a separate `Battlefield`. Owns deterministic route verification and generation failure handling. |
| E02.5c · Movement and pathfinding | `src/battlefield/movement/` | Takes a `Battlefield`, validated `TerrainTable`, separate dynamic occupancy and a caller-owned topology revision. Reads `width`, `height`, `indexOf`, `coordinateAt`, `terrainAtIndex`, and `cellAt` for side/region when needed. Adapts terrain through `isTraversable(table, kind)` and `movementSpeedModifier(table, kind)` from `src/terrain`. Owns movement costs, routing and its cache rules. Occupancy, terrain/cost changes and battlefield replacement must invalidate any cached costs and paths that depend on them. |
| E02.5d · Ranged combat and sight | `src/battlefield/ranged/` | Takes a `Battlefield`, validated `TerrainTable`, separate building occupancy, and world-space ray endpoints. Uses `indexOf` with `terrainAtIndex` or `cellAt` for terrain, the cell/point transforms for city-local endpoints, and `rangedBlocks` or `evaluateRangedShot` from `src/terrain` for origin, target and intermediate terrain properties. Owns ray traversal and sight results. The unresolved directional-cover cases remain with the ranged rules and design decisions. |

The three packages can test against base grass or authored neutral assignments. They share the foundation's exports and the existing terrain adapters. E02.5e owns changes to shared entry points, the combat tick and rendering. Changes to the foundation contract go through a shared review before dependent changes.

## Legacy audit and E02.5e integration

E02.5e.1 exposes the assembled and generated battlefield through [battle preparation](BATTLE_PREPARATION.md). The audit below records the E02.5a baseline. The [prepared combat movement](TERRAIN_COMBAT.md) handoff describes the current headless resolver and remaining work.

| Current assumption or seam | Integration requirement |
|---|---|
| `SimRules.geometry` in `src/sim/rules.ts` derives `grid + neutral + grid`, height `grid`, enemy origin and tower reach from one config. `src/sim/world.ts` fixes the player's origin and y, and mirrors the enemy with the same grid width. `MAP_*` and `LANE_*` name the shipped lane. | Build one battlefield per procedural matchup from both cities and validated explicit parameters. Pass that instance to combat, inspection and playback. Derive the tower frontage lines from the two city bounds when applying any approved tower policy. Keep the existing configuration-driven lane for legacy fights. |
| `City.territory` and `PlacedBuilding.cells` already describe irregular land and occupied cells. Placement checks and authored outputs are city-local. The legacy rival builder, build-scene grid and legacy placement checks still use square dimensions. | Load or generate procedural opponents through a territory-aware source. Keep build checks and terrain bonuses tied to authoritative parcels. Project every occupied cell, retain building order and compute occupied-cell centroids in world space. Build UI remains E02.6. |
| `makeSimBuildings` uses `worldBuilding` and `mirrorCityX`. Authored output is mirrored after resolution. `worldOutput` inverts the enemy's tile x with the legacy lane width and assumes zero y shift for calculated outputs. `freeOutput` checks bounds and occupancy only. | Resolve authored or calculated output in city space before projecting cell and facing. Check world spawn eligibility with terrain and occupancy. Picking the calculated midpoint from world cells can move an even-front door off its mirror. |
| `makeGrid` takes lane dimensions from `SimRules`. `mapIndex` and `mapGeometry(width, height)` already use row-major, rectangular sizing. The neighbor cache shares by size, and step costs, flow and contact masks are per fight. `tileFreeFor` and `traversalStepCost` currently derive passability from occupancy. | Size arrays from assembled dimensions. Reuse size-only neighbors and side-specific tie order. Add terrain to occupancy-based costs and advance the same topology revision on dependent changes. Validate worst-case distances against the current flow sentinel and profile larger layouts, including cache growth across many map sizes. |
| `hasLineOfSight` reads building occupancy only. `towerMayEngage` uses the legacy reach columns and tower targeting follows its own path. | Integrate the ranged adapter into the relevant shot paths, including towers, preserving occupied-cell centroids and approved targeting, range and endpoint semantics. |
| `FightFrame` carries world point and target positions and packed Int16 tile paths but no battlefield. `FightScene`, lane drawing, camera bounds, hit tests and field previews reconstruct their layout from `run.rules.geometry`. | Pass the exact assembled battlefield to those consumers. Preserve frame building order and distinguish tile indices from continuous centers. Reconstruct the same geometry and neutral field from versioned battle inputs on replay. Existing recordings retain their legacy rules and geometry. |
| Existing combat symmetry tests compare whole replay frames, flow tie-breaks and LOS on the legacy layout. Some use `MAP_W` and fixed-grid scenario fixtures. | Keep the legacy suite and locked references intact. Add procedural combat swap tests with per-battle width, varied heights, mirrored neutral assignments and occupancy, and frame comparisons. Retain side-relative movement and attack-slot tie-breaks. |
| `battleModeSupported` and `assertBattleSupported` guard the resolver, inspection and game/recording entry points. | Activate procedural combat only when assembly, generation and route checks, movement, LOS, spawn validation and replay integration are ready. Surface assembly and generation errors coherently at the commit boundary and preserve snapshot and battle record semantics. |

The compatibility tests assemble the shipped 68 × 30 lane and a second legacy grid using their own neutral separation and an unconstraining minimum height. The dimensions, enemy origin and projected footprints match the existing functions. The legacy simulator and regression references stay on their existing path.

## Verification and cost

The deterministic suite compares 1,024 pairs in both orders using the 48–64 tile and 320-tile development generators. It attaches and commits seeded, legally placed parcels to one or both cities in 409 pairs (460 total expansions), checks every world cell, and independently verifies owned-tile placement, terrain, transforms and row-major indexing. Focused cases cover frontage, width and height asymmetry, odd and even padding, negative origins, rotated irregular footprints, authored doors, reflection, neutral assignments, bounds and invalid inputs.

Assembly retains one byte per world cell plus fixed-size metadata. The grid uses at most 147,456 bytes (144 KiB), including neutral space. It holds neither an owned-cell object array nor city references. The main temporary allocations come from territory validation, sorting and tile derivation. Querying terrain by index is constant time. Iterating one city's owned tiles scans its projected bounding rectangle. Applying a nonempty neutral assignment copies the byte grid once. Simulation grids, replay frames and route checks have separate costs.

Assembly timings were sampled on Node 24.22.3 on an AMD EPYC 9V74 Cloud host. For the procedural fixtures, starts use seeds 123 and 456 with the `start` stream. The expanded case attaches the first legal placement from the derived `parcel` stream to each territory. Timed calls include territory validation and projection. Generation, expansion and combat run outside the timed calls. Each representative case used 30 warmups and 300 samples. The ceiling case used 5 warmups and 20 samples.

| Fixture | World dimensions | Retained terrain bytes | Assembly p50 | Assembly p95 |
|---|---:|---:|---:|---:|
| 48–64 tile starts | 23 × 12 | 276 | 0.14 ms | 0.29 ms |
| 320-tile starts with one parcel each | 49 × 23 | 1,127 | 0.93 ms | 1.15 ms |
| 30 × 30 legacy cities | 68 × 30 | 2,040 | 2.10 ms | 2.52 ms |
| Two 256 × 256 territories with 64 tiles of separation | 576 × 256 | 147,456 | 254 ms | 277 ms |

The ceiling case is a storage boundary and carries substantial validation cost. E02.5e needs its own combat performance budget before adopting larger playable limits.
