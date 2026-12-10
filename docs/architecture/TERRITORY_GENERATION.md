# Territory generation — E02.2 and E02.2b

The starting and parcel generators below document historical procedural territory. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

Status (E02.2b adds optional constraints, see "Generation constraints"): seeded starting-territory and parcel generators exist in `src/territory/generate/`. E02.I wired them into run creation (the starting territory), the land market adapter and the configuration's `territory` section, for procedural mode only. The shipped game uses the legacy square. `CONFIG_SCHEMA_VERSION` and `SNAPSHOT_SCHEMA_VERSION` are 2 and `RULES_VERSION` is `prototype-0.3`. `src/territory/index.ts` and every E02.1 module are untouched; import the generators from `src/territory/generate`.

Parent: [TERRITORY](TERRITORY.md) (data model, validator, the contract this slice implements). Design rules: [GDD](../design/GDD.md). Parent issue: #4.

Evidence tags: **[run]** executed in this slice, **[design]** a requirement on a later slice, not implemented.

## Agreed, provisional, open

| Item | State |
|---|---|
| Starting territory is compact or moderately irregular, orthogonally connected and convex, no enclosed gap, never branching; identical starting conditions in the prototype | Agreed (GDD) |
| Maximum width and height are configurable | Agreed |
| Every number below (tile counts, limits, fill ratios, thickness, buildable minimums, parcel sizes, terrain weights) | **Not decided.** Only `provisional.ts` contains values, they are for tests and the analysis, and nothing may import that file outside them |
| Which terrain kinds count as buildable | Not decided here. The generator takes the list as a parameter; E02.4 owns the real table |
| What "fair" means between two cities, and any threshold | **Open.** The metrics below describe a territory. No claim of competitive balance is made |
| Parcel removal, rerolls, offer count, prices | Not in this slice (E02.3 and the owner) |

## Exports (`src/territory/generate/index.ts`)

```ts
generateStartingTerritory(rng: Rng, params: StartingTerritoryParams): Territory
generateStartingTerritoryDetailed(rng, params): { territory; metrics: TerritoryMetrics; attempts: number }
generateParcel(rng: Rng, params: ParcelParams): Parcel
generateParcelDetailed(rng, params): { parcel; kind: ParcelShapeKind }
validateStartingParams(params): GenerationCheck      // never throws
validateParcelParams(params): GenerationCheck        // never throws
measureTerritory(territory, { limits, buildableTerrains }): TerritoryMetrics
measureParcel(parcel): ParcelMetrics
acceptanceViolations(metrics, acceptance): string[]
class TerritoryGenerationError extends Error { code: 'invalid-params' | 'unsatisfiable' | 'attempts-exhausted' | 'internal-invalid' }
```

`Rng` is the `mulberry32-1` generator from `src/sim/rng.ts`. The generators import nothing else from `src/sim`, and nothing from Phaser, the DOM, the clock or `Math.random` [run: a test scans the sources].

### Starting territory parameters

```ts
StartingTerritoryParams {
  limits: TerritoryLimits            // maximum width and height
  tileCount: number                  // exact number of owned tiles
  parcelId?: string                  // default 'starting'
  shape: { minFillRatio, maxFillRatio, maxAspectRatio, minThickness }
  buildable: { terrains: TerrainKind[], minTiles, minRectWidth, minRectHeight }
  terrain: { weights, clustering, weightJitter? }
  acceptance?: { minBuildableFraction?, minLargestBuildableRectArea?, minFrontierTiles?, maxTerrainFraction? }
  maxAttempts?: number               // 1..10000, default DEFAULT_MAX_ATTEMPTS (32)
}
```

- `tileCount` is exact. There is no tolerance: the carve below removes exactly `boxArea - tileCount` tiles or reports failure.
- `fillRatio` is tiles divided by bounding-box area. `minFillRatio` is the compactness floor. A `maxFillRatio` below 1 forces irregularity; 1 allows a rectangle.
- `minThickness` is the fewest tiles in every occupied row and every occupied column. It is what rules out narrow extensions.
- `buildable.minRectWidth` by `minRectHeight` is the contiguous all-buildable block reserved for the headquarters and the first buildings, in either orientation.
- Nothing has a default except the attempt bound, which is an algorithm limit and not a gameplay value.

### Parcel parameters

```ts
ParcelParams {
  id: string                         // supplied by the caller, always
  minTiles, maxTiles, maxWidth, maxHeight
  shape: { weights: { rectangle?, elongated?, lShaped?, stepped? }, compactMaxAspect, elongatedMinAspect, steppedMinFill }
  terrain: { weights, clustering, weightJitter? }
}
```

### Terrain parameters

`weights` are relative, need not sum to 1, and a missing kind has weight 0. Each weight is a number from 0 to `MAX_WEIGHT` (1e9, the same cap for shape weights). Larger, infinite, `NaN`, negative and non-numeric weights are `invalid-params`. The cap keeps every sum, including the sums after jitter (at most twice a weight), far inside the finite range, so selection needs no rescaling and ordinary configurations draw exactly as before [run: output fingerprints taken before and after this revision match]. `clustering` (0 to 1) is the probability that a tile copies its west or north neighbour instead of drawing from the weights. The marginal distribution of every tile is still the weights; clustering only changes the spatial correlation, so composition does not drift as clustering rises [run: frequency test with clustering 0 and 0.8]. `weightJitter` (0 to 1) scales each weight by a factor from `[1 - j, 1 + j]` once per call, so compositions differ between parcels. If jitter happens to leave every weight at 0 (a weight of 1 with jitter 1 and a draw of exactly 0, or an underflow), the configured weights are used for that call. There is no noise function and no biome model. Terrain has no gameplay effect here.

## Generation constraints (E02.2b)

All additions are optional. A configuration that uses none of them takes the original code path and draws the same random numbers, so every earlier output is unchanged [run: the fingerprints in `hardening.test.ts` pass untouched]. Every number in this section is **provisional**; the game does not use any of it.

### Agreed design, provisional values

| Item | State |
|---|---|
| Starting territories are relatively small, independently randomized, and may differ in size, terrain and construction opportunity; some imbalance is wanted | Agreed |
| Minimum viability constraints prevent excessively disadvantageous starts; starting territories and parcels both guarantee usable buildable space | Agreed |
| Acquired parcels may vary more in terrain and shape than starting territories | Agreed |
| Starting size 48-64 tiles; every percentage in the example below; rectangle sizes | **Provisional test values** |

### New optional parameters

```ts
StartingTerritoryParams {
  tileCount?: number                  // exact (existing). Now optional: give exactly one of the two
  tileRange?: { min, max }            // inclusive; a size is drawn per territory
  buildable: { ...existing, minFraction?: number }
  terrain: { ...existing, composition?: CompositionConstraints }
}
ParcelParams {
  ...existing
  buildable?: { terrains, minTiles?, minFraction?, rects?: { minParcelTiles, width, height }[] }
  terrain: { ...existing, composition?: CompositionConstraints }
  maxAttempts?: number                // 1..10000, default 32; used only when constraints are enabled
}
CompositionConstraints {
  min?: Partial<Record<TerrainKind, fraction>>
  max?: Partial<Record<TerrainKind, fraction>>
  groups?: { kinds: TerrainKind[]; min?: fraction; max?: fraction }[]   // combined share of several kinds
}
```

`generateParcelDetailed` also returns `attempts` (1 on the original path). New exports: `feasibleStartingSizes`, `compositionViolations`, `buildCountConstraints`, `solveCounts`, `minCount`, `maxCount`.

**Type compatibility note.** `StartingTerritoryParams.tileCount` changed from `number` to `number | undefined` so a range can replace it. Code that builds parameters is unaffected. Code that reads `params.tileCount` as a `number` needs `?? params.tileRange.min` or a cast; at run time every existing configuration behaves identically.

Weights, composition and acceptance are different tools:

| Tool | Kind | Effect |
|---|---|---|
| `terrain.weights` | Relative sampling weights | Bias the target composition. A kind with weight 0 never appears |
| `terrain.composition` | Hard constraints, constructive | Guaranteed. Counts are chosen to satisfy them, nothing is rejected |
| `buildable.minFraction`, `minTiles`, `rects` | Hard constraints, constructive | Guaranteed |
| `acceptance` (starting only) | Measured after generation | Rejection: a violating territory is discarded and the attempt repeats. Unchanged |

Buildable terrain kinds stay an explicit caller input (`buildable.terrains`) to be derived from E02.4's table during integration. Forest is buildable only if the caller lists it. No kind, including mineral, is hardcoded.

### Integer rounding semantics

Fractions are inclusive shares of the tile count `N`, in `0..1`.

- A minimum of fraction `f` means at least `ceil(f * N)` tiles. A maximum means at most `floor(f * N)` tiles. Both round inward, so the integer count always satisfies the stated fraction. `minCount` and `maxCount` are exported.
- A tolerance of 1e-9 absorbs binary error: 15% of 40 tiles is 6, not 7.
- Examples: 5% minimum on a 3-tile parcel is 1 tile; 20% maximum on 3 tiles is 0 tiles; 60% buildable on 3 tiles is 2 tiles; 65% of 64 is 42.
- Small parcels can therefore be infeasible. Equal minimum and maximum of 5% on 3 tiles needs at least 1 and at most 0 tiles, and is reported as `unsatisfiable` [run].
- The buildable group's minimum is the largest of `minTiles`, `ceil(minFraction * N)` and the rectangle area (the reserved rectangle must be buildable).

### Constraint precedence

1. Hard composition, buildable and rectangle constraints win over everything else.
2. Weight 0 caps a kind at 0 tiles. A positive minimum on a zero-weight kind is a conflict and is reported, not resolved by overriding the weight.
3. Shape limits (size, thickness, fill, aspect) are never relaxed to meet terrain constraints, and terrain constraints are never relaxed to meet shape limits.
4. Clustering and weights apply only inside what the constraints leave open.

### Constructive algorithm

1. **Size.** Starting: the feasible sizes are the counts in `tileRange` that pass the size checks and have an integer composition; one is drawn from a dedicated `size` stream, per attempt. Sizes that fail are skipped, so a result never leaves the range. Parcels: the count is drawn only among counts with a feasible composition and rectangle.
2. **Shape.** As before (box and carve for starting territories; kind and shape for parcels).
3. **Counts.** Integer count constraints are built (`buildCountConstraints`): a range per kind, a sum range per group, and the buildable group. A multinomial draw from the (jittered) weights gives the composition an unconstrained generator would have produced. `solveCounts` moves it to the nearest integer composition that satisfies every constraint: interval propagation over all sum constraints, plus depth-first search over the six kinds, ordered by distance from the draw. If the draw already satisfies everything it is kept.
4. **Reserved space.** A rectangle position that lies on owned tiles is chosen (either orientation) and filled first with buildable kinds taken from the counts. Because the counts already include the rectangle area in the buildable group, the final composition cannot be pushed out of range by the reservation.
5. **Assignment.** Remaining tiles are visited row-major: with probability `clustering` a tile copies its west or north neighbour if that kind still has tiles left, otherwise it draws from the remaining counts. The totals match the solved counts exactly.
6. **Validation.** The result is re-counted against the integer constraints (`compositionViolations`) and run through the shared validators. A failure is `internal-invalid`, a generator defect.

Parcel rectangle requirements are tiered by parcel size: the entry with the largest `minParcelTiles` not above the parcel's tile count applies; smaller parcels have none. A 1x3 entry suits strips, 2x2 or 3x2 entries larger compact parcels; orientation is free. Rectangle and elongated parcels are filtered by size exactly (their box must hold the rectangle). L and stepped parcels cannot be filtered exactly, so the shape is drawn and checked: if it cannot hold the rectangle the attempt is spent and a new shape is drawn.

### Infeasibility and failure handling

| Situation | Result |
|---|---|
| Malformed constraint (fraction outside 0..1, unknown kind, min above max, empty or duplicate group, `tileCount` together with `tileRange`, bad rectangle entry) | `invalid-params`, no draw |
| Propagation or search proves no integer composition exists for a size (minimums above 100%, group maximum below member minimums, buildable minimum above what the maximums allow, positive minimum on a zero-weight kind, rounding conflicts, rectangle larger than the parcel or the limits) | That size is infeasible. Starting: if no size in the range is feasible, `unsatisfiable` naming the smallest size's reason. Parcel: if no count in the range is feasible, `unsatisfiable` |
| A positive-weight parcel shape kind has no feasible shape under the constraints | `unsatisfiable` (existing strictness) |
| The search budget (20,000 nodes) ends before an answer | Not a proof. The size stays in play and a failed attempt counts; `attempts-exhausted` if every attempt ends that way |
| Shape cannot be carved, or cannot hold the rectangle | The attempt counts; the next attempt draws a new shape |
| `maxAttempts` used up | `attempts-exhausted`, naming the last reason |

Detection is exact for the common cases because the constraints are interval constraints over six counts and propagation resolves them. A non-nested family of group constraints could in principle leave an integer gap that propagation misses; the bounded search then finds it or ends at the budget (reported as above, never as a proof). Nothing is weakened silently: a caller receives a result that meets every constraint, or an error.

Rejection is bounded and structural. Terrain composition never rejects: counts are solved before terrain is placed. The only rejections are shape-related (a starting carve that cannot reach the count, an L or stepped parcel that cannot hold the rectangle). Both are capped by `maxAttempts`.

### Determinism

Same sources as before: one `nextUint32()` per call, `attempt:<n>` streams with independent `shape` and `terrain` streams; the starting size comes from a separate `size` stream so it never shifts the shape or terrain draws. A one-value range generates the same territory as the equivalent `tileCount` [run].

### Review hardening

- **Duplicate buildable kinds.** `buildable.terrains` (starting and parcel) must list each kind at most once; a repeat is `invalid-params`. The count constraints also deduplicate indices, so a repeated kind could never be counted twice [run: regression tests].
- **Bounded range cost.** `tileRange` may span at most `MAX_TILE_RANGE_SPAN` (512) sizes, otherwise `invalid-params` before any scan. Feasibility stops at the first admissible bounding box per size instead of listing them all, and the box pools used for generation are built lazily, only for sizes actually drawn. Worst-case validation is about 512 x (maxWidth x maxHeight) steps. Ordinary configurations draw identically [run: fingerprints unchanged].
- **Independent post-generation check.** `verify.ts` recounts buildable tiles, the buildable fraction and the required contiguous rectangle(s) directly from the final tiles, sharing nothing with the solver. A failure is `internal-invalid`. It runs for every starting territory and for parcels with a `buildable` block.

### Provisional example

`provisional.ts` holds `PROVISIONAL_CONSTRAINED_STARTING` (10x10 limits, 48-64 tiles, 4x4 block, grass 45-80%, forest 5-25%, rock/water/mineral at most 10%, fertile at most 20%, rock+water at most 15%, buildable at least 65%) and `PROVISIONAL_CONSTRAINED_PARCEL` (3-16 tiles within 8x8, grass 40-85%, forest at most 30%, rock/water at most 15%, fertile at most 40%, mineral at most 25%, rock+water at most 20%, buildable at least 60%, rectangle tiers 1x3 from 3 tiles, 2x2 from 8, 3x2 from 12). Test-only; not balance values.

### Results [run]

`constraints.test.ts`, 1,000 seeds each, one machine, one run:

| Configuration | Failures | Attempts mean / max | Attempts rejected | Runtime mean / p95 / max (ms) |
|---|---:|---|---:|---|
| Starting, 48-64 tiles, all constraints | 0 | 1.96 / 10 | 49% | 0.43-0.53 / 0.8-1.5 / 7-9 |
| Parcel, 3-16 tiles, all constraints | 0 | 1.09 / 3 | 7.8% | 0.08-0.12 / 0.11-0.14 / 1-6 |
| L-only 5-tile parcel needing 2x2, `maxAttempts` 1 | 104 of 300 `attempts-exhausted` | | | |
| The same with `maxAttempts` 64 | 0 of 300 | | | |

All 17 sizes in 48-64 occurred. Compositions were re-counted in the tests by integer cross-multiplication, independently of the generator. The starting rejections are all carve failures of the existing shape rules (minimum thickness 5 on 8x7-like boxes), not terrain: with `maxAttempts` 1, every failure was a box that could not be carved. The constraint solver itself never rejected. A looser thickness lowers the rate.

### Compatibility requirements for E02.I

- No change is needed to existing configuration, `RunState`, `City`, commands, the market adapter or snapshots. `generateParcel(rng, params).tiles` and the error adaptation table above are unchanged.
- Constraints are all optional in the configuration the integration slice carries. The configuration validator should keep calling `validateStartingParams` and `validateParcelParams`: impossible constraints surface there as `unsatisfiable`, at load time.
- Parcel `buildable.terrains` and starting `buildable.terrains` should be derived from the E02.4 table. Percentages in a configuration are fractions in `0..1`.
- `startingTileCount` is the drawn count. Record it with the territory in the snapshot; the range itself belongs to the configuration.
- Changing constraints changes output for the same seed, like any generator change, and falls under the versioning note below.
- Readers of `params.tileCount` must handle `undefined` (see the type note).

### Remaining balancing decisions

Starting range and limits; every composition percentage; whether starting and acquired terrain should differ in clustering; rectangle sizes per parcel size once building footprints are known; whether starting territories should exclude water or rock; how much imbalance between players is acceptable; and whether constraints should depend on the round.

## Starting territory algorithm

Constructive. Nothing is generated and then tested for convexity.

1. **Box.** List every bounding box `w x h` within the limits whose area, fill ratio, aspect ratio, thickness and room for the buildable rectangle are acceptable. Pick one uniformly. The list is empty exactly when the parameters are unsatisfiable, which is reported before any random draw.
2. **Carve.** Remove `w * h - tileCount` tiles from the full box, one convex corner at a time (`carve.ts`). A tile is removable only if it ends both its row run and its column run, its row and column keep at least `minThickness` tiles, and, when it has two owned neighbours, the diagonal tile between them is owned. Each rule keeps its invariant, so the result is orthogonally connected and convex with no enclosed gap by construction. It is still run through `validateTerritory` before it is returned. A tile that is illegal now stays illegal, so it leaves the candidate list at once and the carve is O(area + removed).
3. **Buildable block.** Choose uniformly among the positions where a `minRectWidth x minRectHeight` rectangle (either orientation) lies entirely on owned tiles and give those tiles buildable terrain.
4. **Terrain.** (Buildable draws use the jittered weights restricted to the buildable kinds; if jitter left none of them positive, the configured weights restricted the same way. Validation guarantees those have a positive weight, so the reserved block and the top-up always draw a buildable kind. A draw with no positive weight at all throws instead of returning an undefined terrain.) Every other tile takes terrain from the weights, with clustering. If the territory then has fewer buildable tiles than `buildable.minTiles`, non-buildable tiles are converted in a seeded random order until it has enough. That is a repair, not a rejection, so it cannot loop. Because of the block and the repair, the buildable share ends above what the raw weights would give (provisional `small`: weights give 79% buildable tiles, results average 85%).
5. **Result.** One `committed` parcel at (0, 0), rotation 0, tiles row-major, `startingTileCount` equal to the tile count.

`acceptance` adds measurable constraints that the construction does not guarantee. A territory that violates one is discarded and the attempt repeats with a new box, carve and terrain.

### Attempts, limits and fallback

| Situation | Behavior |
|---|---|
| Parameters malformed, at any nesting depth (a missing, `null`, array or wrongly typed nested object, a bad weight or acceptance entry) | `invalid-params`, no draw. The validators check each nested object's type before reading it, so malformed input never surfaces as a `TypeError` [run: table of malformed shapes] |
| Parameters well formed and provably impossible (tiles above the limits, rectangle outside the limits or larger than the tile count, buildable minimum above the tile count, no buildable terrain with weight, no admissible box) | `unsatisfiable`, no draw |
| A box cannot be carved to the count | That box is dropped and the attempt counts. Other boxes remain |
| The carved shape has no room for the buildable rectangle, or acceptance fails | The attempt counts |
| `maxAttempts` attempts used, or every box dropped | `attempts-exhausted`; the message names the attempt count, the limit and the last reason |
| A generated territory fails `validateTerritory` | `internal-invalid`. This is a generator defect and is never returned as a territory |

There is no fallback shape. A caller never receives a territory that does not meet its parameters; it receives an exception. Each attempt costs one carve and one measurement, so a failing call costs at most `maxAttempts` of them.

## Parcel algorithm

A kind is drawn by `shape.weights`, then a tile count, then a shape of exactly that count.

| Kind | Shape | Constraint |
|---|---|---|
| `rectangle` | Full `w x h` | Longest side at most `compactMaxAspect` times the shortest |
| `elongated` | Full `w x h` | Longest side at least `elongatedMinAspect` times the shortest |
| `lShaped` | `w x h` box minus an `a x b` notch in one corner, both arms at least 1 thick; all four corners occur | None beyond the limits |
| `stepped` | A box carved by the same corner carve as the starting territory, thickness 1 | Tiles at least `steppedMinFill` of the box, at least one tile removed |

- The tile count is drawn uniformly from the counts the kind can reach (a handful of uniform draws, then one scan from a random start), so it is not biased toward large parcels. The shape for that count is uniform over the solutions found.
- Terrain is assigned after the shape. Generator shapes stay compact; player expansion may produce concave territory via minimum attachment (default 3 orthogonal parcel-tile contacts) and the no-enclosed-hole rule, not whole-territory convexity.
- Parcel limits come from `maxWidth` and `maxHeight` of the parameters. A parcel is not compared with any territory.

**Strict feasibility.** A shape kind with a positive weight must be able to produce at least one parcel under the count and size constraints. If not, `validateParcelParams` returns `unsatisfiable` naming the kind, rather than silently drawing the other kinds more often. Set the weight to 0 to remove a kind. Example: exactly 7 tiles with a positive `rectangle` weight and a strict aspect is refused, because no rectangle has 7 tiles. For `stepped` the check is necessary, not sufficient: a carve can in principle be blocked, in which case 32 boxes are tried and then `generateParcel` throws `attempts-exhausted`. It did not occur in the randomized sweep below (1,110 parcels from 222 accepted configurations).

## Deterministic randomness

- `mulberry32-1` only, through the `Rng` passed in. No other source.
- **One draw per call.** Each generator takes exactly one `nextUint32()` from the supplied `Rng` and builds a private root stream from it. `Rng.derive` does not advance its parent, so deriving alone would hand a caller who generates many parcels from one stream the same parcel every time. Taking one draw advances it by one step per call, whatever the parameters were, so changing one parcel's parameters does not change the parcel after it [run].
- **Independent shape and terrain streams.** Inside a call the root derives `attempt:<n>`, and each attempt derives `shape` and `terrain`. Changing terrain weights keeps the silhouette for equal seeds [run, 50 starting seeds and 100 parcel seeds].
- Same seed and parameters give an equal result, including key and tile order [run]. Iteration order is fixed: boxes, positions and terrain kinds are visited in sorted or declared order, never in object-key or set order.
- Identical starting conditions for the prototype: every player builds the stream from the same seed, for example `createRng(runSeed).derive('territory:start')`, and gets the same territory. Comparable but not identical territories: give players different derived labels.

## Parcel identity

The generator invents no identity. `ParcelParams.id` is required and is copied to the parcel unchanged; it is not hashed from the shape, time or a counter. The caller owns uniqueness within the territory and the offer list. Suggested scheme for E02.3: `offer:<round>:<index>`, `reroll:<round>:<n>:<index>`, `reward:<round>`. The territory validator already refuses duplicate ids (`duplicate-parcel-id`). The starting parcel uses `parcelId` (default `starting`); a caller that later adds parcels must not reuse it.

## Fairness metrics

`measureTerritory(territory, { limits, buildableTerrains })` is cheap, pure, works on any valid territory, and reports:

| Field | Meaning |
|---|---|
| `totalTiles`, `buildableTiles`, `buildableFraction` | Owned and buildable counts |
| `width`, `height`, `boundingArea` | Bounding dimensions |
| `compactness` | Tiles over bounding area; 1 is a rectangle |
| `perimeter` | Unit edges between owned and unowned land |
| `largestOwnedRect`, `largestBuildableRect` | Largest rectangles of owned or of buildable tiles (the room for a headquarters and first buildings) |
| `terrain` | Tile count per terrain kind |
| `expansion.frontierTiles`, `expansion.exposedEdges` (north, east, south, west) | Unowned tiles touching owned land; owned sides facing unowned land. They sum to `perimeter` |
| `expansion.widthSlack`, `heightSlack` | Room left under the limits |

`measureParcel` reports tiles, size, compactness and terrain. These describe opportunity; none is a fairness threshold.

[run] The provisional `small` configuration (96 tiles, 14x14 limits) gave buildable tiles from 64 to 94 and a largest buildable rectangle from 25 to 72 tiles over 1,000 seeds. The rectangle varies by more than the buildable count (spread of 1.30 against 0.37, as maximum minus minimum over the mean). Terrain scattered by the weights breaks up large rectangles, and only the reserved block is guaranteed. If two cities must offer comparable room, `acceptance.minLargestBuildableRectArea` is the lever, at the cost of more attempts. The owner has not chosen a fairness criterion.

## Generation analysis [run]

`src/territory/generate/analysis.ts` and `analysis.test.ts`. The test runs 300 seeds by default and writes a Markdown report when `GENERATION_REPORT_OUT` is set; `GENERATION_SEEDS` changes the count:

```
GENERATION_REPORT_OUT=/tmp/generation.md GENERATION_SEEDS=1000 npx vitest run src/territory/generate/analysis.test.ts
```

It does not change `package.json`. The figures below are from that command on this slice's development machine (one run; runtime varies between runs and machines). All configurations are provisional test values.

Starting territories, 1,000 seeds each:

| Configuration | Tiles | Compactness min / mean / max | Width min..max | Buildable tiles min / mean | Largest buildable rect min / mean / max | Attempts mean / max | Runtime mean / p95 / max (ms) |
|---|---:|---|---|---|---|---|---|
| `small` (limits 14x14) | 96 | 0.727 / 0.799 / 0.889 | 9..14 | 64 / 81.3 | 25 / 36.1 / 72 | 1.00 / 2 | 0.29 / 0.60 / 6.6 |
| `medium` (24x24, with acceptance) | 320 | 0.762 / 0.844 / 0.941 | 16..24 | 224 / 249.5 | 64 / 76.1 / 169 | 1.19 / 4 | 0.75 / 1.18 / 1.9 |
| `rectangleOnly` (12x12) | 72 | 1.000 | 6..12 | 72 / 72 | 72 | 1.00 / 1 | 0.15 / 0.18 / 1.0 |

Every `small` and `medium` seed produced a distinct silhouette (1,000 of 1,000). `rectangleOnly` has four, which is all that 72 tiles allows within a 2:1 aspect and 6-tile minimum side.

Parcels, 1,000 seeds, provisional parameters (4 to 16 tiles, at most 6x6):

| Metric | min | mean | p50 | p95 | max |
|---|---:|---:|---:|---:|---:|
| tiles | 4 | 9.4 | 9 | 16 | 16 |
| compactness | 0.333 | 0.859 | 0.938 | 1.000 | 1.000 |
| runtime (ms) | 0.009 | 0.023 | 0.019 | 0.033 | 0.66 |

Shape share was rectangle 28.5%, elongated 21.2%, L 21.5%, stepped 28.8% against weights 3, 2, 2, 3 (30%, 20%, 20%, 30%). 409 of 1,000 parcels had distinct shapes ignoring terrain, which reflects the small size range. Mean terrain share was grass 54.7%, forest 14.2%, rock 8.3%, water 8.3%, fertile 9.1%, mineral 5.3%.

## Performance

| Case | Cost |
|---|---|
| Starting territory 96 to 320 tiles | Under 1 ms mean, 7 ms worst seen [run] |
| Starting territory of 20,000 tiles under 256x256 limits | About 136 ms, one attempt [run, one measurement] |
| Parcel, 6x6 limits | About 0.02 ms [run] |
| Parcel, 256x256 limits, 100 to 5,000 tiles | About 6 ms per call [run, 20 calls] |

Cost grows with the limits, because the box list and the feasibility checks scan up to `maxWidth x maxHeight` candidates, and with the tile count, because the carve is linear in the box area. A caller that draws many parcels per round with small limits pays almost nothing. `validateParcelParams` also scans for feasibility on every `generateParcel` call; a caller that has validated its configuration once and needs the last millisecond could skip it only with a change to this module, which is not exposed today.

## Integration contract for later slices

### The market agent (E02.3)

E02.3 is merged: [LAND_MARKET](LAND_MARKET.md). It defines the generator contract and imports nothing from this module. `refreshMarket` hands the generator `rng.derive("market-refresh-<n>")`, calls it up to `maxGenerationAttempts` times with that same stream, and uses only the returned `tiles`. This module fits that shape:

```ts
const generate: ParcelGenerator = (rng) => generateParcel(rng, { ...config.territory.parcel, id: 'market' }).tiles
```

- Repeated calls on one stream give a different parcel each time and a reproducible sequence, because each call takes one draw (see Deterministic randomness). The market assigns the offer's identity, so the `id` here is a placeholder the market never reads.
- The generator does not look at the territory. The market keeps a shape only if `enumeratePlacements` finds a legal attachment and counts the rest as `rejected`.
- `generateParcel` throws on failure. The market accepts a returned `GenerationFailure` or a thrown `ParcelGenerationError` and lets every other throw propagate, so the integration layer adapts, with the adapter living in the integration layer, not in `src/market` or here:

| `TerritoryGenerationError.code` | Meaning | Adapted to |
|---|---|---|
| `invalid-params` | The configuration is malformed | `impossible` |
| `unsatisfiable` | The configuration can never produce a result | `impossible` |
| `attempts-exhausted` | This draw ran out of attempts | `exhausted` |
| `internal-invalid` | A generator defect | Not adapted: rethrown |
| Any other error (`TypeError`, a bug in the caller) | A programming error | Not adapted: rethrown |

```ts
function toGenerationFailure(error: unknown): GenerationFailure {
  if (error instanceof TerritoryGenerationError) {
    if (error.code === 'invalid-params' || error.code === 'unsatisfiable') return { ok: false, code: 'impossible', message: error.message }
    if (error.code === 'attempts-exhausted') return { ok: false, code: 'exhausted', message: error.message }
  }
  throw error
}
const generate: ParcelGenerator = (rng) => {
  try { return generateParcel(rng, params).tiles } catch (e) { return toGenerationFailure(e) }
}
```

- `impossible` stops a refresh at once with `generator-impossible`, which is the right outcome: `invalid-params` and `unsatisfiable` depend only on the parameters, so a retry cannot change them. Validate the configuration with `validateParcelParams` when it is loaded so this surfaces at load time instead of in round 3.
- `exhausted` is counted in the market's `failed` and `attempts` and retried. For parcels it can only come from a blocked `stepped` carve, which did not occur in the randomized sweep.
- The same adapter shape fits the starting territory, which the market does not use: `generateStartingTerritory` is called once at run creation, where `impossible` and `exhausted` should both fail run creation.
- A test applies this mapping to every error code against the market's published failure shape, without importing `src/market` [run].

### Configuration, RunState, snapshots (E02.I) [run]

Done in E02.I. The requirements below were the plan. How each was met: the configuration `territory` section carries the generator parameters and `validateTerritorySection` calls `validateStartingParams` and `validateParcelParams` at load; buildable terrains are derived from the terrain table and may not be stated in the document; the starting territory stream is `deriveSeed(seed, 'territory:start')`; the territory is stored in the snapshot. Revised after E02.2b (PR #33): the configuration also carries `tileRange`, `buildable.minFraction`, hard `terrain.composition` (per-kind bounds and combined groups), parcel `buildable` (`minTiles`, `minFraction`, size-dependent `rects`) and the `maxAttempts` bounds. Parcel and starting `buildable.terrains` are both derived from the validated terrain table and are rejected in a document. Every count in a configured `tileRange` must be feasible, otherwise the document is rejected, so the range cannot silently shrink. Optional `tileCount` reads were audited: the only readers outside the generator are the configuration key list and the development configurations; run creation reads `startingTileCount` from the generated territory, never the parameter. See [CONFIG](CONFIG.md#schema-2-and-the-territory-section) for the small-start development configuration and its calibration. The generator is still not covered by a version id of its own: a change that alters output for an existing seed must bump `RULES_VERSION`. Original requirements:

- **Configuration.** The `territory` section planned in [TERRITORY](TERRITORY.md) must carry `StartingTerritoryParams` (without `parcelId`) and `ParcelParams` (without `id`). The configuration validator should call `validateStartingParams` and `validateParcelParams` (passing a placeholder `id`) so an impossible configuration fails when it is loaded, not in round 3. The generator's types stay the source of truth; the document must not copy them.
- **Buildable terrain.** `StartingBuildableParams.terrains` should be derived from E02.4's terrain property table rather than listed twice. This slice cannot import `src/terrain/` while E02.4 is in parallel development.
- **Barrel export.** `src/territory/index.ts` does not re-export `generate/`. Add the export in the integration PR or keep importing the subpath.
- **Seeds.** Derive the territory stream from the run seed with a fixed label so a recorded run reproduces its starting land. Store only the run seed and configuration fingerprint; the territory itself belongs in the snapshot content in any case, because the generator's output is allowed to change between versions.
- **Versioning.** The algorithm is part of the rules. A change to the generator that alters output for an existing seed must bump `RULES_VERSION` or the generator needs its own version id, in the way `RNG_ALGORITHM` names its algorithm. Not done here.
- **Legacy.** The legacy square remains a single hand-built `committed` grass parcel of `grid x grid`; it does not go through this generator.

## Open balancing questions

- Starting tile count, maximum width and height, and whether the maximums differ per axis or per round.
- The fairness criterion between two cities, and thresholds on buildable tiles, largest buildable rectangle, compactness and expansion room. The current metrics do not claim any.
- Whether every player really gets the same starting territory (one seed) or comparable ones, and whether the second player sees a mirrored one.
- Minimum fill ratio, thickness and aspect ratio for "compact or moderately irregular", and whether a rectangle is allowed.
- Which terrain is buildable (forest is clearable at a cost; fertile and mineral are assumed buildable in the test configuration only), terrain weights, clustering strength, and whether the starting territory should exclude water or rock entirely.
- Parcel size range, shape mix, whether non-convex parcels should ever be offered, and whether very thin parcels belong in the market.
- Whether an offer that fits nowhere should be redrawn.

## Tests [run]

`src/territory/generate/generate.test.ts`, `hardening.test.ts` and `analysis.test.ts` cover:

- 1,000 seeds per starting configuration (three configurations) checked against `validateTerritory` and against the independent predicates from `geometry.ts`: connectivity, convexity, no enclosed gap; exact tile count; one committed parcel; limits, fill ratio, aspect ratio, row and column thickness; buildable minimum and a buildable rectangle of the required size.
- 1,000 seeds of parcels: `validateParcel` with the limits, status `new`, rotation 0, origin (0, 0), normalized row-major, count and size in range, connected.
- Determinism, one draw per call, parent stream unchanged beyond that draw, independent shape and terrain streams, different seeds varying, derived streams of one parent differing.
- Each parcel shape kind alone, including all four L corners; exact tile counts of 7 and 12; narrow and flat limits; one-tile and full-width strip parcels.
- Terrain: single-kind and zero-weight kinds, frequency against weights with and without clustering, clustering raising neighbour agreement, jitter raising variance, a mostly blocked mix still reaching the buildable minimum and rectangle.
- 26 invalid or impossible starting configurations and 21 for parcels, each with the expected error code, plus an unreachable acceptance constraint ending after the stated attempt bound and a carve that cannot reach the count.
- Boundaries of the existing geometry: 256x256 limits filled exactly, a 1x1 territory, a 1xN strip, one tile under a full box, one tile over the limits, a hand-built U parcel accepted by `validateParcel`, generated parcels attached with `enumeratePlacements` and `attachParcel`.
- Metrics against a hand-computed L-shaped territory and an empty territory.
- A randomized sweep of 400 starting and 400 parcel configurations: each produced a legal result or a named failure, never `internal-invalid`.
- `hardening.test.ts`: fingerprints of ordinary output taken before the hardening and unchanged after; weights at `MAX_WEIGHT` on every kind with jitter; rejection of oversized, infinite, `NaN`, negative and non-numeric weights; underflowing weights; zero effective buildable weights after jitter (forced with a scripted stream) falling back to the configured weights; 500 jittered territories meeting the buildable minimum; malformed nested objects, including `acceptance.maxTerrainFraction`, at every level of both parameter types, each giving `invalid-params`; the documented error adaptation, with `internal-invalid` and a `TypeError` propagating.
- A scan of the generator sources for platform random calls, the clock (outside the analysis timer), Phaser and DOM access.

## Limitations

- No manual gameplay check: nothing is wired into the playable build.
- The carve takes tiles from corners one at a time, so shapes tend toward rounded or stepped corners. Other irregular silhouettes that satisfy the same rules, for example a deliberate offset between the top and the bottom half, are not generated.
- Terrain clustering is a copy-from-neighbour rule over row-major order, so clusters lean to the south and east. It is simple on purpose.
- `buildableFraction`, rectangle size and expansion room vary between seeds with no enforced bound beyond what the parameters and `acceptance` give.
- The runtime figures come from one run on one machine.
- Parcels are always orthogonally convex and always rectangles, L shapes or carved boxes. A parcel built to fill a particular indentation is the market's job.
