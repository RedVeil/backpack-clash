# Terrain rules — E02.4

The rules in `src/terrain/` drive procedural construction, `clearTerrain` and the configuration's `territory.terrain` table. The guarded development resolver uses them for pathfinding, movement and tower LOS. [Prepared movement](TERRAIN_COMBAT.md) · [Prepared tower fire](TERRAIN_LOS.md) · [Territory contract](TERRITORY.md) · [GDD](../design/GDD.md) · [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

`TerrainKind` and `TERRAIN_KINDS` are defined once, in `src/territory/types.ts`. This module imports them and defines no second list. A new kind needs an entry in `TERRAIN_KINDS` and in every terrain table; `validateTerrainTable` rejects a table missing one.

## Rule status

**Approved** (GDD terrain categories; encoded as table structure):

| Terrain | Construction | Movement | Ranged shots | Other |
|---|---|---|---|---|
| grass | allowed | normal | open | |
| forest | requires clearing | slowed | blocked into and through; leaving permitted | clearable for gold, becomes grass |
| rock | blocked | blocked | blocked | permanent |
| water | blocked | blocked | open | permanent |
| fertile | allowed | normal | open | proportional food bonus |
| mineral | allowed (see open) | normal | open | enables mine construction |

**Provisional parameters** (placeholders in `PROVISIONAL_TERRAIN_TABLE`; not balance decisions; real values come from configuration): forest `speedModifier` 0.5, forest clearing `cost` 10, fertile `foodBonus` 0.5. The "mineral is `allowed` for non-mine construction" default is also a placeholder.

**Open design decisions** (not decided here):

- Which non-mine buildings may be built on mineral tiles, and how much mineral a mine needs. Mine coverage is a per-building parameter (`minerals`), not a terrain rule.
- Forest to forest shots (shooter and target both in forest), and several consecutive forest tiles. `evaluateRangedShot` returns `unresolved` for these instead of choosing. See Ranged rules.
- Whether melee, splash or abilities are affected by forest cover; only ranged attacks are modelled.
- Exact line-of-sight endpoints and which tiles a shot crosses (GDD: for the implementation specs).
- Whether clearing is limited to the build phase, and whether a building footprint can be cleared as one action.
- Who may clear: committed and `new` parcels are both clearable; whether `new` parcels should differ is open.
- Whether `foodBonus` applies to all food buildings or only some; eligibility is the caller's.

## Data model (`types.ts`, `table.ts`)

```ts
TerrainTable = Record<TerrainKind, TerrainProperties>
TerrainProperties {
  construction: 'allowed' | 'requires-clearing' | 'blocked'
  movement:     { blocksMovement: true } | { blocksMovement: false; speedModifier: number }   // (0, 1]
  ranged:       { blocksOutgoing; blocksIncoming; blocksThrough }                             // booleans
  clearing:     { clearable: false } | { clearable: true; cost: number; becomes: TerrainKind }
  foodBonus:    number                                                                         // full-coverage, >= 0
}
```

A blocked terrain has no `speedModifier` field, so it cannot be made traversable by a number. Tables are passed as arguments; there are no globals. Functions that take a table default to `PROVISIONAL_TERRAIN_TABLE` only where noted.

Two validators, with different jobs:

- `validateTerrainTable(unknown)`: generic well-formedness only (shape, finite numbers, ranges). It accepts a table in which rock is buildable.
- `validateApprovedTerrainRules(unknown)`: runs the generic check, then enforces the approved structural rules below. **The integration layer must use this one on loaded gameplay configuration.** It returns `approved-rule-violation` with the offending `terrain`.

Enforced as approved (not configurable): rock and water block movement and construction; rock blocks ranged attacks in every role; water blocks none; forest is traversable with a speed modifier below 1, requires clearing for ordinary construction, is clearable and clears to grass, blocks incoming and intermediate shots and permits outgoing ones; grass is buildable, traversable and unrestricted for shots; fertile and mineral are traversable and fertile is buildable; only forest is clearable. Left configurable: forest speed modifier (any value in (0, 1)), clearing cost (any finite value >= 0, including 0), fertile `foodBonus` (any finite value >= 0). Left open and not enforced: ordinary construction on mineral, ranged rules of fertile and mineral, and the forest line-of-sight cases that `evaluateRangedShot` reports as `unresolved`.

`validateTerrainTable(unknown)` returns `{ ok: true }` or `{ ok: false, code, message, terrain? }`. Run it when configuration is loaded, not per query. It rejects: missing or unknown terrain (`missing-terrain`, `unknown-terrain`); a bad construction rule; a `speedModifier` that is non-finite, zero, negative or above 1, or present on blocked terrain (`invalid-movement`); non-boolean ranged flags; a clearing cost that is non-finite or negative, a `becomes` that is not a kind, equals the source, or is itself clearable (`invalid-clearing`); and a non-finite or negative `foodBonus`.

## Construction validation (`construction.ts`)

```ts
constructionIssue(index, cells, table?, requirements?): ConstructionIssueCode | null
checkConstruction(index, cells, table?, requirements?): { ok: true } | { ok: false, code, message, at?, terrain?, reason?, mineral? }
```

`index` is the existing `OccupancyIndex`; each cell costs one lookup and the territory is never rebuilt. `cells` are city coordinates. The first failure in cell order wins and is reported with `at`.

| Code | Meaning |
|---|---|
| `not-owned` | The cell is not owned. `at` names it |
| `terrain-blocked` | Owned but unusable. `reason`: `blocked` (rock, water), `requires-clearing` (forest), `not-allowed` (this building excludes it). `terrain` names the kind |
| `insufficient-mineral` | Every cell is fine but the mineral threshold fails. `mineral` has the counts |
| `invalid-footprint` | Empty, repeated or non-coordinate cells |
| `invalid-requirements` | Unknown terrain in `allowedTerrain`, or unusable mineral thresholds |

`ConstructionRequirements` carries building-specific eligibility as data: `allowedTerrain` (replaces the table's `allowed` set, so it can narrow it or admit forest; table-`blocked` terrain is never admitted) and `minerals: { minTiles?, minProportion? }` (at least one; both must hold; `minTiles` an integer >= 1; `minProportion` in (0, 1]). A `minerals` requirement makes mineral tiles supported for that building. There are no building ids in this module.

## Movement queries (`movement.ts`)

`isTraversable`, `blocksMovement`, `movementSpeedModifier(table, kind)`. A tile is traversable only when it is not blocked and has a finite modifier in (0, 1]. Anything else is treated as blocked with modifier 0, even for a table that skipped validation.

**Speed modifier versus traversal cost.** The speed modifier is physical: the fraction of normal speed while standing on the tile (0.5 is half speed). A pathfinding traversal cost is a routing preference used by Dijkstra or flow fields; it may be derived from the modifier (for example `1 / modifier`), capped, or ignore it. This module defines only the modifier. Blocked is a separate fact: pathfinding must exclude `blocksMovement` tiles instead of giving them a large cost. Cost tables and the flow cache stay in `src/sim` ([PERFORMANCE](PERFORMANCE.md)); terrain changes there bump the topology revision.

## Ranged rules (`ranged.ts`)

Per-role queries: `rangedBlocks(table, kind, 'origin' | 'target' | 'intermediate')`, where `origin` is the tile the shooter stands on, `target` the tile of the target, and `intermediate` a tile the shot crosses.

| Terrain | origin (leaving) | target (entering) | intermediate (crossing) |
|---|---|---|---|
| grass, fertile, mineral, water | permits | permits | permits |
| forest | permits | blocks | blocks |
| rock | blocks | blocks | blocks |

`evaluateRangedShot(table, kinds)` takes the terrain along one shot from shooter to target (at least two tiles; the caller's line-of-sight algorithm supplies it) and returns `permitted`, `blocked` (with the first blocking `index`, its `role` and `terrain`), `unresolved`, or `invalid` (fewer than two tiles). Definite blockers (rock) are decided first.

`unresolved` is returned, with a reason, for cases the approved rules do not decide:

- `origin-and-target-directional`: shooter in forest and target in forest. The rules allow leaving forest and forbid entering it; both apply.
- `consecutive-directional`: two forest tiles in a row anywhere along the shot (shooter and first tile, tile and next, last tile and target). It is unclear whether this is one entry, several, or depth-dependent cover.

Callers of `evaluateRangedShot` must surface `unresolved`. The separate battlefield LOS API uses an explicit provisional exact-origin policy for headless development. [Terrain LOS](TERRAIN_LOS.md#terrain-and-provisional-forest-policy)

## Clearing (`clearing.ts`)

```ts
clearTerrain(territory, x, y, table, index?): ClearingResult
// ok:   { ok: true, territory, cost, parcelId, at }
// fail: { ok: false, code: 'invalid-coordinate' | 'not-owned' | 'not-clearable' | 'invalid-table', message, at? }
```

The parcels in `territory` are the only authority. The function finds the parcel and local tile covering the coordinate by mapping through the same rotate, normalize and translate steps as `parcelTiles`, then reads that stored tile's terrain to decide eligibility, replacement terrain and cost. The optional `index` is only a lookup hint: its parcel id is tried first, and if that parcel does not cover the coordinate every parcel is checked. Its terrain and ownership are never used. So a stale index cannot allow a second clearing of a cleared tile, clearing with outdated terrain, clearing after a parcel was repositioned, or clearing a tile no longer owned. Callers should still rebuild the index after changing the territory; correctness no longer depends on it.

The authoritative parcel tile is rewritten (no overlay). Parcel id, position, rotation, status, other tiles, other parcels (shared by reference) and `startingTileCount` are unchanged. A rejection returns no territory and never mutates the input. The function does not charge gold, check the phase or run a command; `cost` is for the future command. It reads the table it is given and does not validate it; validate configuration at load.

## Footprint queries (`footprint.ts`)

`footprintProfile(index, cells)` returns counts per kind, `unowned` and `total`. From it: `terrainTileCount`, `terrainProportion`, `terrainProportions`, `foodProductionBonus(table, profile)` and `mineralEligibility(profile, requirement)`.

`foodProductionBonus` is the sum over kinds of coverage share times `foodBonus`: a footprint 25% fertile gets 25% of the full-coverage bonus (0.25 times 0.8 gives +0.2). The result is a fraction to apply to a building's food output; which buildings are eligible and how food is allocated belongs to E03. Unowned cells count in the denominator and add nothing. An empty footprint gives 0.

## Integration contracts

| Consumer | Uses | Notes |
|---|---|---|
| Territory generation (E02.2) | Terrain kinds only | No dependency on this module. Generator weights remain generator configuration |
| Placement commands (E02.I, done) | `checkConstruction` with the city's `OccupancyIndex` and a building's `ConstructionRequirements` | `not-owned`, `terrain-blocked`, `needs-clearing` and `terrain-not-allowed` are command codes in procedural mode; `out-of-bounds` stays for legacy footprints ([COMMANDS](COMMANDS.md)) |
| Clearing command (E02.I, done) | `clearTerrain` (authoritative; a stale index is harmless) | Command checks phase and gold, charges `cost`, stores `territory`. A rejected command returns the same run reference. Rotation-safe |
| Economy and production (E03) | `footprintProfile`, `foodProductionBonus`, `mineralEligibility` | Terrain benefit is independent of the building catalogue |
| Battlefield assembly (E02.5) | `isTraversable`, `blocksMovement`, terrain kinds from territories | Rock and water must keep a route; guaranteeing routes is E02.5's job |
| Pathfinding (E06) | `blocksMovement`, `movementSpeedModifier` | Derive traversal costs from the modifier; do not use the modifier as a cost directly |
| Line of sight (E06) | `rangedBlocks`, `evaluateRangedShot` | Supply terrain along the shot; handle `unresolved` per the eventual decision |
| Snapshots | Nothing new | Terrain lives in `Parcel.tiles`, so cleared forest is already part of the E02 territory snapshot content (see TERRITORY). The terrain table is configuration and belongs in the versioned balance document and its fingerprint when integrated, so a recorded city is re-evaluated under the table it was built with |

## Validation and performance

Table validation runs once at load. Construction checks are one `Set` pass for duplicates plus one index lookup per cell; the optional mineral check is another pass. Clearing builds an index only if the caller does not pass one, and maps one tile through its parcel (cost proportional to that parcel's tile count). No caching is used.

## Tests [run]

`src/terrain/terrain.test.ts`: all six kinds; stale-index clearing (double clear, stale terrain, reuse after repositioning at all four rotations, wrong parcel hint, tile no longer owned); approved-rule validator (about 30 structurally valid tables that violate approved semantics, configurable numbers, open decisions left open); table validation (missing and unknown terrain, non-finite, zero, negative and above-one modifiers, negative and infinite costs, bad `becomes`, clearing chains, bad bonuses); movement including fail-closed behaviour on corrupt tables; per-role and whole-shot ranged results including unresolved forest cases; owned versus unowned and mixed footprints; forest, rock, water; building-specific allowed terrain; mineral count and proportion thresholds and invalid thresholds; fertile proportional bonus; clearing at all four rotations with distinct tiles, unowned and non-forest rejections, preserved parcel geometry, and unchanged input after rejection.

## Not done

Integrated in E02.I: placement, move and upgrade checks (`constructionBlock` in `src/sim/landCheck.ts` calls `checkConstruction`), the `clearTerrain` command, the output tile rule (owned and walkable, via `isTraversable`), the configuration's `territory.terrain` table (validated with `validateApprovedTerrainRules` at load), the optional `territory.constructionRules` override, and the snapshot and Explorer terrain. See [TERRITORY](TERRITORY.md#integration-e02i-run).

E02.5a projects the terrain kinds into a headless battlefield. E02.5b–e cover neutral terrain generation, pathfinding, line of sight and combat integration. Procedural combat is still governed by the [combat guard](COMMANDS.md#combat-guard). [BATTLEFIELD](BATTLEFIELD.md)
