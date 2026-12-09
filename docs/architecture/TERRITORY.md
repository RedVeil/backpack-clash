# Territory foundation — E02.1

Status: the pure territory model and validator exist in `src/territory/`. Nothing in the game, the commands, the configuration, the snapshot schema or combat uses them yet. The shipped configuration fingerprint, `SNAPSHOT_SCHEMA_VERSION` (1) and `RULES_VERSION` (`prototype-0.2`) are unchanged. Design rules are in the [GDD](../design/GDD.md); this file is the technical contract for E02.2 to E02.6.

Evidence tags: **[run]** executed in this slice, **[design]** a plan for later slices, not implemented.

## Conventions

- `x` grows right, `y` grows down. Coordinates are integers with magnitude at most `MAX_COORDINATE` (2^30). Fractional, `NaN`, infinite, larger and unsafe values are `invalid-coordinate`. The cap keeps every sum, difference and translation of accepted values inside the safe-integer range. Derived coordinates (after normalization, rotation and translation) are checked against the same cap.
- `MAX_TERRITORY_DIMENSION` (256) is the largest configurable `maxWidth` or `maxHeight`. It bounds the flood fill, the enumeration ranges and the tile count (256² = 65,536 tiles per parcel and per territory). The shipped legacy square is 30.
- `rot` is a count of clockwise quarter turns, 0 to 3. A turn maps `(x, y)` to `(-y, x)`, then the shape is shifted so its bounding rectangle starts at (0, 0).
- Every tile list is row-major (by `y`, then `x`). Parcel order in a territory is acquisition order and is never re-sorted.
- Orthogonal means the four edge neighbours. Diagonal contact does not connect land.

## Data model (`types.ts`)

```ts
Territory { startingTileCount: number; parcels: readonly Parcel[] }
Parcel    { id; tiles: ParcelTile[]; x; y; rot: 0|1|2|3; status: 'new' | 'committed' }
ParcelTile{ x; y; terrain: TerrainKind }          // local coordinates, rotation 0
TerrainKind = 'grass' | 'forest' | 'rock' | 'water' | 'fertile' | 'mineral'
```

- **Parcels are the only authoritative record of owned land.** The city tiles of a parcel are its `tiles` turned `rot` times, normalized, then translated by (`x`, `y`). So `x`, `y` is the top-left corner of the turned parcel's bounding rectangle.
- Owned tiles, terrain per tile, size, and the bounding rectangle are derived: `ownedTiles`, `territoryBounds`, `tileCount`, `additionalTileCount`, `buildOccupancyIndex`. The index is rebuilt on demand and is never stored, so it cannot disagree with the parcels.
- Starting land is a set of `committed` parcels. `startingTileCount` is stored because the starting parcels cannot be told apart from later committed ones. `additionalTileCount` (current minus starting) is the pricing input. Free reward parcels count.
- `status: 'new'` parcels can be moved and turned for this build phase (approved). Removing a new parcel and refunding it are **not** approved and not implemented; see Open questions. `commitParcels` marks all `new` parcels `committed`. Committed parcels are refused by `repositionParcel` with `committed-parcel`.
- The territory is not assumed to be a rectangle and has no origin. A legacy square city is one `committed` grass parcel whose side is its configuration's `grid` (see migration below).
- Terrain is data only. Nothing reads it yet.

## Geometry and validation

`geometry.ts` (pure helpers) and `validate.ts` (rules). No function mutates its input; a rejection returns the caller's object untouched.

| Function | Purpose |
|---|---|
| `normalizeShape`, `rotateShape`, `translateShape` | Shape transforms; terrain and parcel data ride along |
| `parcelTiles`, `ownedTiles` | Derive city coordinates |
| `shapesOverlap` | Shared-tile test |
| `isOrthogonallyConnected`, `isOrthogonallyConvex`, `firstEnclosedHole`, `firstLineGap` | Geometry predicates |
| `boundingRect`, `territoryBounds` | Bounding rectangle (`null` when empty) |
| `validateParcel(parcel, limits?)` | One parcel on its own: data, its own orthogonal connectivity, and its turned size against `limits` when given |
| `validateTerritory(territory, limits)` | The whole territory |
| `attachParcel(territory, candidate, limits)` | Add as `new`, then validate the whole result |
| `repositionParcel(territory, id, placement, limits)` | Move or turn a `new` parcel, then validate the whole result |
| `commitParcels` | `new` to `committed` |
| `enumeratePlacements(territory, shape, limits)` | All legal `{x, y, rot}` for a shape |

A parcel must be orthogonally connected by itself. This is checked independently of the territory, so a parcel with two pieces is rejected as `parcel-disconnected` even when the pieces together with the existing land would form a connected, orthogonally convex territory. A parcel need not be convex on its own (a U-shaped parcel can fill an indentation); only the resulting territory must be.

`TerritoryLimits = { maxWidth, maxHeight }`, positive integers. The values belong in configuration; this module takes them as an argument and has no defaults.

### Rejection codes

Results are `{ ok: true }` or `{ ok: false, code, message, at? }`. Branch on `code`. `at` is the first offending tile, or the first gap tile, when there is one. `invalid-coordinate` and `invalid-rotation` use the same spelling as the [COMMANDS](COMMANDS.md) codes so a command can pass them through. A territory code is never returned in place of an existing command code; the integration slice chooses the command-level wrapper names.

Whole-territory checks run in this order and the first failure wins. Every size check precedes the connectivity and flood-fill work: each parcel is checked for count, coordinates, duplicates, turned size against the limits and its own connectivity; then ids, the tile total, starting size, derived coordinates, overlap and the territory's bounding rectangle; then territory connectivity, holes and gaps. The table below lists the codes; it is not the order.

| Code | Meaning |
|---|---|
| `invalid-limits` | `maxWidth` or `maxHeight` is not an integer from 1 to `MAX_TERRITORY_DIMENSION` |
| `invalid-parcel` | Missing or empty id, bad `status`, or no parcels array |
| `invalid-coordinate` | A tile, a parcel position or a derived coordinate is not an integer within ±`MAX_COORDINATE` |
| `invalid-rotation` | `rot` is not 0, 1, 2 or 3 |
| `empty-parcel` | A parcel has no tiles |
| `invalid-terrain` | Terrain is not one of the six kinds |
| `tile-limit` | A parcel or the territory lists more than 65,536 tiles. Checked before the tiles are read |
| `duplicate-tile` | A parcel lists the same local tile twice |
| `parcel-disconnected` | A parcel's own tiles are not one orthogonally connected region |
| `duplicate-parcel-id` | Two parcels share an id |
| `invalid-starting-size` | `startingTileCount` is not an integer in 0..tile count |
| `overlap` | Two parcels cover the same city tile |
| `disconnected` | Not one orthogonally connected region (diagonals do not connect) |
| `enclosed-hole` | An unowned tile inside the bounding rectangle cannot reach the outside by edge moves |
| `row-gap` | Some occupied row is not one uninterrupted run |
| `column-gap` | Some occupied column is not one uninterrupted run (checked after rows) |
| `max-width`, `max-height` | A parcel's turned size or the territory's bounding rectangle exceeds the limit. Reported before `disconnected`, holes and gaps |

`attachParcel` and `repositionParcel` add `unknown-parcel` and `committed-parcel`. Parcel data is checked first, then the whole territory. A hole is also a row and column gap; the hole code is reported first because it names the stronger defect. A U shape or a notch that breaks a line is a gap, not a hole. An indentation open to the outside that leaves every row and column in one run (an L, a plus, a step) is legal.

Gaps are never filled. Battlefield gap filling is a separate combat operation (E02.5).

### Placement enumeration

`enumeratePlacements` first requires valid limits and a valid territory, and skips any rotation whose parcel fails `validateParcel` with those limits. For each remaining rotation it visits only the `y` then `x` positions whose combined bounding rectangle stays within the limits, so the ranges are at most 256 wide, and also clamps origins so every derived tile stays within ±`MAX_COORDINATE`. It keeps a position when the turned shape touches owned land by an edge, does not overlap it, and leaves every row and column it touches as one run. Because the territory and the parcel are each valid and connected, an edge contact keeps the union connected, and a convex union has no enclosed hole, so this equals what `attachParcel` accepts without revalidating the whole territory per candidate. An empty territory uses `attachParcel` for its one candidate position. The result order is rotation, then `y`, then `x`. When two rotations give the same tiles with the same terrain at the same position (a square, or a symmetric shape) only the lowest rotation is listed. An empty territory has one candidate position, (0, 0). An invalid shape or invalid limits give `[]`; call `attachParcel` for the reason. Cost is one territory validation plus, per candidate position, work proportional to the parcel's tile count. A 100×100 territory with a domino and 256×256 limits enumerated in about a second including test start-up in a local run [run]; it was not otherwise benchmarked. The exhaustive 3×3 test below compares it with brute force through independent geometry predicates.

## Module responsibilities for later slices

The parallel slices each own new files and only import from `src/territory/`. Changes to `src/territory/` itself go through a small PR that names the dependent slices.

| Slice | Owns | Consumes | Provides |
|---|---|---|---|
| E02.2 seeded starting territory and parcel generation | `src/territory/generate/` (new) | `TerritoryLimits`, `Parcel`, `validateTerritory`, `attachParcel`, a seeded generator passed in (`mulberry32-1`, never `Math.random`) | `generateStartingTerritory(rng, params): Territory` and `generateParcel(rng, params): Parcel` (status `new`, `x`=`y`=0, any terrain mix). Output always passes `validateTerritory`. Params (shape sizes, terrain weights, limits) come from configuration, not constants |
| E02.3 land market, pricing, acquisition commands | `src/market/` (new) | `additionalTileCount`, `tileCount`, `attachParcel`, `repositionParcel`, `commitParcels`, `enumeratePlacements` | `priceParcel(parcel, additionalOwnedTiles, pricing): number`, `rollOffers(rng, ...)`, command evaluators for buy, reposition and reward grant that return the territory codes above. Pricing values in configuration. Does not touch `src/sim/commands.ts` until the integration slice |
| E02.4 terrain properties and construction validation | `src/terrain/` (new) | `OccupancyIndex`, `TerrainKind` | Terrain property table (buildable, passable, movement cost, blocks shots in/through/out) and `constructionIssue(index, cells): 'not-owned' | 'terrain-blocked' | null`. Pure; not wired into `placeBuilding` until integration |
| E02.5 battlefield assembly and terrain-aware combat | `src/sim/world.ts` successor, combat inputs | Two territories, terrain table | Battle map from two territories: neutral gap fill inside each bounding rectangle, frontage connection, minimum height and separation, seeded neutral terrain, guaranteed route. Bumps the same topology revision the flow cache uses ([PERFORMANCE](PERFORMANCE.md)) |
| E02.6 integrated territory UI and playtesting | `src/game/` | Everything above through shared commands | Parcel shop, ghost placement and repositioning, overlays, recording of every pre-battle city |

E02.2, E02.3 and E02.4 share only the types in `src/territory/types.ts`. None of them needs another to merge first. `TerrainKind` is the single shared vocabulary: adding a terrain means editing `TERRAIN_KINDS` once, in a PR that updates E02.4's table.

An **integration slice** (name and issue number not assigned) follows E02.2 to E02.4 and precedes E02.5/E02.6. It alone edits `RunState`, `City`, `src/sim/commands.ts`, `src/config/`, `src/snapshot/`, `src/explorer/` and the build scene. It is the single point where the schema, fingerprint and rules version change.

## Integration plan [design]

Nothing below is implemented. Each item needs an owner review before it ships, because it changes a fingerprint or schema.

### RunState and City

- Add `territory: Territory` to `City` (`src/sim/types.ts`). It is the only owned-land field. `GRID` and `inBoundsCells` become a lookup on the occupancy index. `City.cells`, building footprints and `Cell` stay as they are.
- `createRun` builds the legacy territory (one `committed` grass parcel of `rules.grid` × `rules.grid` tiles; 30×30 and `startingTileCount` 900 for the shipped document) so the playable build stays behaviorally unchanged until the generator is switched on by configuration.
- `place`, `move` and `upgrade` validity adds "every footprint cell is owned" (E02.4 adds buildable terrain). The existing `out-of-bounds` code is kept for legacy footprints outside owned land; new terrain-specific codes are added next to it, not instead of it.
- `City` must be copy-on-write like the rest of the run: a rejected command returns the same `run` reference.

### Versioned configuration

- Add a `territory` section: `limits { maxWidth, maxHeight }`, starting-territory generator parameters, parcel size and terrain weights, `pricing { baseTilePrice, terrainModifiers, expansionRate }`, offers per round, rerolls. Values marked provisional in the GDD stay provisional in the document.
- This changes the document shape, so `CONFIG_SCHEMA_VERSION` goes from 1 to 2 with a migrator that fills defaults reproducing today's game (limits equal to the document's `grid`, no market). Schema 1 documents stay readable. `fingerprintBalance` of a schema 2 document is a new id; schema 1 documents keep theirs, and snapshots keep the fingerprint of the document they were captured under. The shipped document moves to schema 2 only in the integration PR, with the regression references re-verified unchanged.
- The market and generator read `run.rules` like every other rule. No global configuration.

### Shared gameplay commands

- New `GameplayCommand` members: `buyParcel`, `repositionParcel`, `claimRewardParcel`. Each is a branch in `evaluateCommand` and `applyCommand`, with the territory rejection codes passed through unchanged and the phase, gold and `run-complete` order of [COMMANDS](COMMANDS.md). `commitCity` also runs `commitParcels`.
- AI uses the same commands and `enumeratePlacements`; there is no second path that skips price or placement.
- Parcel randomness comes from a generator derived from the run seed and round, passed in. The command layer stays free of `Math.random` and the clock.

### Snapshot capture and persistence

- `SNAPSHOT_SCHEMA_VERSION` 2 adds `territory` to `CitySnapshotContent`: `startingTileCount` and parcels (`id`, `status`, `x`, `y`, `rot`, `tiles`). Canonical JSON, parcel array order and tile order are part of the content id, as building order is today.
- Capture happens at the existing point in `commitCity`/the commit controller, so every pre-battle city is recorded with its territory.
- Schema 1 records are never rewritten. A read-time adapter maps a schema 1 city to a rectangular legacy territory for display and re-evaluation; the stored row and its `contentId` do not change. The side length is **not assumed to be 30**. The city's `balanceFingerprint` names the stored configuration document (the library keeps it under that fingerprint), and that document's `grid` is the side of the square: one `committed` grass parcel of `grid` × `grid` tiles at (0, 0), `startingTileCount` = `grid`². Fallback when the document is missing or unreadable: the city is shown on the smallest rectangle from (0, 0) that covers every stored building cell, is marked `approximate`, and is excluded from rules re-evaluation until a document is supplied. Silently using the shipped 30 is not allowed, because a wrong size changes which cells are owned. Whether `approximate` cities may enter matchmaking is open. This is a plan; the adapter is not implemented. A schema 2 reader archives unknown versions as today. `RULES_VERSION` is bumped in the same PR that makes territory rules active, so old records keep the rules they were recorded under.
- Library file `formatVersion` is bumped only if the file layout changes; adding a content schema does not require it, but the importer must accept both content schemas.

### Snapshot Explorer

- Render owned tiles and terrain from the stored territory, buildings on top. Schema 1 cities render with the adapter above and say so. No placeholder fields on schema 1.

### Combat geometry

- `src/sim/world.ts` builds the battle map from two territories (E02.5): the mirrored lane and `LANE_*` constants give way to a composed map. Owned tiles are placeable; neutral gap-fill tiles are traversable and never owned.
- Any map whose shape or terrain differs from the 68×30 rectangle must bump the same occupancy and topology revision the flow cache and cost table use, or cached fields go stale ([PERFORMANCE](PERFORMANCE.md) section 6). Profile `computeFlow` before accepting larger maps; the thresholds there apply.
- The regression references in `src/sim/regression/reference.ts` must be unchanged for legacy cities. A difference there is a rules change and needs a `RULES_VERSION` bump and an owner decision.

### Preservation

Historical snapshots, battle records, balance documents and regression references are not edited by this slice or by the migration above; they are read through adapters.

## Tests [run]

Review revision: the `parcel connectivity` and `hardened bounds` groups cover a parcel whose pieces connect only through existing land, a diagonal-only parcel at every rotation, sizes exactly at and one beyond the limits on each rotation, limits at 256 and beyond, coordinates at ±2^30 and one beyond, derived coordinates that leave the range after translation, a 65,537-tile list, a territory over the tile cap, and size reported before `disconnected`.

`src/territory/territory.test.ts` covers rectangular, stepped, L, plus and multi-parcel territories; disconnected and diagonal-only land; enclosed holes; U shapes; row and column gaps; overlap; rotation, translation and terrain carried through turns; maximum dimensions at the limit and one beyond; expansion north, south, east and west; malformed coordinates, rotation, terrain, limits and ids; unchanged territory after every rejection; committed parcels refusing moves; deterministic, ordered enumeration. Two exhaustive checks cover small grids:

- Every non-empty subset of a 4×4 grid (65,535) is validated and compared with an independent oracle (union-find plus run-length strings).
- Every legal 3×3 territory is combined with four shapes and every rotation and offset in a bounded window; the brute-force legal set equals `enumeratePlacements`.

## Open questions

- Starting territory shape, size and fairness evaluation between two cities.
- Maximum width and height values, and whether limits differ per axis by round.
- Whether a reward parcel is chosen from offers or fixed, and whether it can be refused.
- Whether a `new` parcel can be removed or returned, and whether that refunds gold. Only repositioning is approved.
- Parcel orphaning: if buildings sit on a `new` parcel that is moved, the building move rule (all buildings must stay on owned land; are they moved with it?) is for the integration slice.
- Whether forest clearing changes a tile's terrain in the stored territory (it must, for snapshots) and what it costs.
- Battlefield dimensions, minimum height and separation, terrain distribution.
