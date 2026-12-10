# Configuration schema — E01.2a

E02.8 adds a versioned full-map section to procedural configuration. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

Status: schema, validation, and document utilities. E01.2b threads a validated document through the simulation and records a seed. The architecture and the remaining global reads are in [INJECTION](INJECTION.md). No balance number was changed. Evidence tags: **[read]** code inspection. The shipped table passes `validateConfig` **[run]**.

Balance Lab UI is E10.

## Audit

`src/balance.ts` is one `as const` object. Content (ids, labels, who upgrades into whom), tunable numbers, and structural markers share that object. There is no second catalogue.

The wide types in `src/config/types.ts` accept a different catalogue. They are not the literal types of today's ids. Roles, orders, and `shape: 'rect'` stay closed, because the simulation branches on those values.

### Tunable numbers

| Field | Current | What reads it |
|---|---|---|
| `grid` | 30 | City bounds, lane size |
| `keepOrigin` | (6, 6) | Starting keep. Footprint is the keep building, 8×8 |
| `startGold` | 80 | `createRun`, rival budget |
| `stipend` | 12 | `settleFight`, rival budget |
| `scarYield` | 0.75 | Scarred eco gold, tower damage, military spawn charge |
| `winsToEnd` / `lossesToEnd` | 10 / 3 | Run end. A draw increments neither |
| `shop.moveFeeFraction` | 0.2 | Fee after a building is locked |
| `fight.tick` | 0.05 s | Simulation step. The loop count is `Math.round(duration / tick)` |
| `fight.duration` | 75 s | Timeout when `resolveSiege` is not given another duration. 75 / 0.05 rounds to 1,500 ticks |
| `fight.neutralTiles` | 8 | Empty columns between the cities |
| `fight.towerNeutralReach` | 2 | How far towers fire into that gap |
| `fight.engageRange` / `rangedEngageRange` | 3 / 7 | Peel distance. Only `role: 'ranged'` uses the wider value |
| `fight.meleeRange` | 2.5 | Strike distance |
| `fight.smashBreakCost` / `avoidBreakCost` | 4 / 1000 | Integer flow-field cost to step on an enemy building. An empty tile costs 1, hardcoded in `enemyStepCost` |
| Building `cost`, `hp`, `w`, `h`, `loot`, `interval`, `goldPulse`, `upkeep`, `spawnCount`, `range`, `damage` | see `balance.ts` | Shop, combat, economy |
| Unit `hp`, `damage`, `interval`, `speed` | see `balance.ts` | Spawned unit |
| Upgrade `cost` | 22–40 | One-step specialization |

`fight.breakCost` is 4 and is not read. It is the old name of `smashBreakCost`. Schema 1 keeps it and requires the two numbers to stay equal, so the stored document cannot carry two break costs.

`fight.unitSize` is 0.85. `fight.ts` re-exports it as `UNIT_SPACING` and never reads it. Schema 1 still requires the field, so a round trip does not drop it and change the fingerprint.

### Content definitions

Shop bases are buildings with `base: true`. `SHOP_KINDS` is that set, in object-key order. Twelve bases, the keep, and thirty specializations: 43 buildings. Thirteen units. Labels are display strings. They are not ids. The unit label "Catapult" and the building label "Catapult" (`catapultWorks`) both exist today.

| Building | Class today | Specializations |
|---|---|---|
| `keep` | Headquarters. Not sold | — |
| `wall` | Obstacle, shop | — |
| `farm` | Eco (`goldPulse`) | plantation, ranch, supplyDepot |
| `market` | Eco | tradingPost, treasury, merchantGuild |
| `smithy` | Support stub. No sim effect | armoury, weaponsmith, engineeringWorkshop |
| `barracks` | Spawns `guard` | guardhouse (`guard`), raiderCamp (`raider`), pikemenCamp (`pikeman`) |
| `archery` | Spawns `archer` | crossbowmen, longbowmen, skirmishers |
| `stables` | Spawns `lightCav` | heavyCavalry, lightCavalry, mountedArchers |
| `workshop` | Spawns `ram` | catapultWorks (`catapult`), batteringRam (`ram`), siegeBallista (`ballista`) |
| `tower` | Tower | archerTower, cannon, mortar |
| `magicTower` | Tower | frostTower, flameTower, lightningTower |
| `temple` | Support stub | hospital, warShrine, sanctuary |
| `academy` | Support stub. No upgrades | — |

Support buildings and their specializations store an `interval`. The fight loop ignores that interval, because they are not eco, military, or towers. The values are valid schema 1 data, not a validation failure.

Every current unit has `attackBuildings: true`. `ram` and `catapult` have `peelToUnits: false`. The others have `peelToUnits: true`.

| Unit | Role | Order | Spawned by |
|---|---|---|---|
| guard | hq | smash | barracks, guardhouse |
| raider | raid | loot | raiderCamp |
| pikeman | antiCav | smash | pikemenCamp |
| archer | ranged | hunt | archery |
| crossbow | ranged | hunt | crossbowmen |
| longbow | ranged | hunt | longbowmen |
| skirmisher | raid | loot | skirmishers |
| lightCav | hq | rush | stables, lightCavalry |
| heavyCav | assault | smash | heavyCavalry |
| horseArcher | ranged | hunt | mountedArchers |
| ram | siege | siege | workshop, batteringRam |
| catapult | siege | siege | catapultWorks |
| ballista | siege | siege | siegeBallista |

Roles are `hq`, `raid`, `assault`, `ranged`, `siege`, `antiCav`. Orders are `smash`, `rush`, `hunt`, `loot`, `siege`. Adding a role or an order is a simulation change, not a new content id.

### Structural rules that are not extra fields

These are how the current simulation interprets the object. Schema 1 checks the ones that would make a document the simulation cannot run. It does not copy the rules into new fields.

- A building is eco when `goldPulse` is present, military when `spawns` is present, and a tower when `range` is present and `spawns` is absent. The three markers cannot be combined. The fight loop checks tower, then eco, then military, so a combination would silently drop a behavior.
- `isWallKind` is `kind === 'wall'`. `wall` may be omitted. It cannot also be eco, military, or a tower.
- The headquarters id is `keep`. Smash and rush goals, keep death, and `createRun` use that string. Schema 1 requires `buildings.keep`. The keep is not a shop item, not a specialization, and not a producer or tower.
- `shape` is `rect` or, in a schema 2 document, `cells`. `rect` is shorthand for every tile of `w` by `h`. `cells` lists the occupied local tiles; `w` and `h` are derived and must not be stated. An optional `output` (`x`, `y`, `facing`) is the military spawn tile relative to that canonical footprint. A complete rectangle, including explicit cells that fill their box, may omit it and keep the calculated midpoint. An irregular military footprint must include it. Schema 1 rejects `cells` and `output`, so a stored schema 1 fingerprint does not change. The geometry contract is [FOOTPRINTS](FOOTPRINTS.md).
- An upgrade swaps `kind` and does not resize the placed footprint or its authored output. Schema 1 compares `w` and `h`. Schema 2 compares the occupied cells and the output. `upgradeOf` and `upgrades[base]` name each other, and a specialization is a single step. A specialization cannot itself be a base.
- Omitted `spawnCount` means 1. `spawnCount` and `upkeep` belong on a military building. Building `damage` belongs on a tower.
- Scarred eco gold and scarred tower damage are `Math.floor(full * scarYield)`. Scarred military buildings add `scarYield` spawn charge per paid pulse and spawn when the charge reaches 1.
- Lane width is `grid + neutralTiles + grid`. `laneGeometry` derives it for the config in use. It is not stored. The `world.ts` exports `NEUTRAL`, `LANE_W`, `LANE_H`, and `ENEMY_CITY_ORIGIN` stay the shipped lane.
- `createRun` places `keep-1` and starts `nextId` at 2. Settlement gold is `playerEndGold + stipend + loot`.

### Hardcoded parameters outside `balance.ts`

Not schema 1 fields. Adding them would change the balance fingerprint. E01.2b leaves them as code constants unless an owner accepts that fingerprint change.

| Location | Value | Effect |
|---|---|---|
| `content/rivals.ts` | `max(40, floor(budget * 0.5))` | Rival fight gold. The budget itself is `startGold + wins * stipend` |
| `sim/placement.ts` `moveFee` | basis `20` when `cost` is 0 | Zero-cost buildings still pay `ceil(20 * moveFeeFraction)` after lock |
| `sim/fight.ts` | `STEP_COST = 1` | Travel seconds per tile at speed 1 |
| `sim/fight.ts` | `INF = 1_000_000_000` | Unreachable flow distance |
| `sim/fight.ts` | `DIRS` east, west, south, north | Next-step tie break |
| `sim/fight.ts` | tile center `+ 0.5` | Unit position inside a tile |
| `game/fightScene.ts` | playback `1.25` | Replay speed. Not a simulation input |
| `game/draw.ts` | `TILE = 16` | Presentation |
| `sim/catalog.ts` `scarCutPercent` | `round((1 - scarYield) * 100)` | Tooltip text. The shipped 0.75 is a 25% cut |
| `game/buildingInfo.ts` `linkFamily` | eco / army / defense / support | Placement highlight. No simulation effect |

The barracks batch test clones a config and passes `rules` into `resolveSiege`. It does not write `balance`. `loadCurrentConfig` clones; it does not freeze `balance`. The global object is still mutable. The simulation does not swap it.

### Existing invalidity

None. `validateConfig(balance)` returns no issues, and the canonical JSON of a sealed copy equals the canonical JSON of `balance`. The unused `breakCost` alias, the unread `unitSize`, and the unread support `interval` values are kept as they are.

No GDD system that is not already in `balance.ts` is given a field. That includes food, parcels, terrain, synergies, boons, levels, and overtime.

## Document shape

There are two schema versions. Schema 1 is the shipped document: no `territory` section, the city is a square of side `grid`. Schema 2 adds a `territory` section ([Schema 2 and the territory section](#schema-2-and-the-territory-section)). The versions are told apart by the section: a body with `territory` is schema 2, a body without it is schema 1 and hashes exactly as before.

Current version is **2** (`CONFIG_SCHEMA_VERSION`). Schema 1 is `LEGACY_CONFIG_SCHEMA_VERSION`.

```ts
{ schemaVersion: 1 | 2, config: GameConfig }
```

`configFingerprint` hashes `config` with `fingerprintBalance` from `src/snapshot/fingerprint.ts`. That is SHA-256 of `canonicalJson`. The envelope is not part of the hash. A bare body, which is what the snapshot library already stores, is also accepted by `deserializeConfig`. Hashing the envelope on purpose produces a different id. The 32-bit FNV in `src/sim/regression/record.ts` is a regression drift check. It is not this fingerprint.

`canonicalJson` sorts keys. Key order in a draft does not change the id.

Section views (`economySettings`, `worldSettings`, `progressionSettings`) are frozen reads. `startGold` and `stipend` are stored once and appear in both the economy view and the progression view. Combat is `config.fight`. Buildings, units, and upgrades are the maps on the body. Editing a view does not edit the document. Drafts go through `cloneConfig`.

## Validation

`validateConfig` returns every issue it can see. `loadConfig` and `deserializeConfig` throw `ConfigValidationError` with that list. Nothing is sealed when the list is not empty.

```ts
{ code, path, message }
```

`path` is relative to the config body (`buildings.farm.hp`, `upgrades.farm[0].into`), so a later Balance Lab can point at the field it edits. Envelope mistakes use `schemaVersion` and `config`.

| Code | When |
|---|---|
| `syntax` | The text is not JSON, or it has trailing data |
| `duplicate` | A JSON object repeats a key, or two upgrade rows name the same specialization |
| `schema` | `schemaVersion` is not 1 or 2, or it disagrees with the body (schema 2 needs a `territory` section, schema 1 must not have one). The inner document is not migrated or filled in |
| `required` | A schema 1 field is missing |
| `type` | Wrong JSON type, a bad role or order, a shape other than `rect`, or an id that is not a letter followed by letters and digits (1–64 characters) |
| `finite` | `NaN` or `Infinity` |
| `integer` | A grid, count, or coordinate is not a safe integer |
| `range` | Outside the safety bounds below |
| `reference` | `spawns`, an upgrade base, or `into` does not name a unit or building in this document |
| `contradiction` | A territory section that cannot work (see below), mixed class markers, keep or wall given a class, footprint mismatch, upgrade graph disagreement, `breakCost !== smashBreakCost`, keep that does not fit, a break cost whose worst-case path does not fit in the flow field, or a duration/tick pair whose rounded tick count is outside 1…100,000 |
| `unknown-field` | A key the schema does not define, including inside `territory`. A typo is not dropped |

The bounds are safety limits, not tuning targets. Today's numbers sit inside them.

| Values | Bound |
|---|---|
| `grid`, building `w` and `h` | integers 1–128, and each footprint must fit on `grid` |
| `keepOrigin` | integers 0–128, and the keep rectangle must lie inside the grid |
| gold, costs, upkeep | 0–1e9 |
| `scarYield`, `moveFeeFraction` | 0–1. A scar yield above 1 would increase output |
| win and loss caps | integers 1–10,000 |
| `fight.tick`, `fight.duration` | each greater than 0. Together, `Math.round(duration / tick)` must be an integer from 1 to 100,000 |
| `breakCost`, `smashBreakCost`, `avoidBreakCost` | integers from 1 to 2,147,483,647, and the worst-case lane path must stay below the flow sentinel |
| `neutralTiles` | integers 0–64 |
| `unitSize` | greater than 0 and at most 10 |
| engage, melee, and tower `range` | greater than 0 and at most 10,000 |
| `towerNeutralReach` | 0–64 |
| unit and building damage, loot, `goldPulse` | 0–1e9 |
| hp | greater than 0 and at most 1e9 |
| speed | greater than 0 and at most 1,000 |
| `interval` | greater than 0 and at most 100,000 |
| labels | 1–64 characters |
| `spawnCount` | integers 1–100 |

`deserializeConfig` rejects duplicate keys before `JSON.parse`, including keys that differ only by a `\u` escape. `validateConfig` on an object cannot see duplicates `JSON.parse` has already collapsed. Identifiers are the same letter-and-digit pattern the snapshot library uses for building kinds.

### Implementation limitations and design rules

The pathfinder and the tick loop force the joint checks above. They are limits of this prototype's data structures, not GDD battle-length or break-cost targets. A later pathfinder can raise them without a balance change. The shipped numbers are far inside them: break costs 4 and 1,000 on a 68×30 lane, and 1,500 ticks.

| Check | Kind | Why it is here |
|---|---|---|
| Break costs are positive integers | Implementation limitation | `dist` is an `Int32Array`. A fractional cost is truncated. `0` is the goal-cell distance, so a free building step is indistinguishable from a goal. A negative step breaks the search. |
| Worst-case distance `< 1_000_000_000` | Implementation limitation | `fight.ts` fills unvisited cells with `INF = 1_000_000_000` and treats `dist >= INF` as unreachable, including `alt >= dist[ni]` when the cell is still at the sentinel. The worst case is `(lane cells − 1) × max(1, smashBreakCost, avoidBreakCost)`. Lane width is `grid + neutralTiles + grid` and height is `grid`. One empty-tile step costs the hardcoded `1`. |
| That same sum `<= 2,147,483,647` | Implementation limitation | An `Int32Array` store wraps past this value. A wrapped negative distance compares as reachable. With the current sentinel below this maximum, the sentinel rejects a sum first. The integer check stays so a sentinel change cannot drop the overflow guard. A single cost above 2,147,483,647 is rejected on the field because the array cannot store it. |
| `tick > 0` and `duration > 0` | Rule of this discrete simulation | The loop divides duration by tick and subtracts tick from cooldowns. Zero or a negative value does not define a fight. The GDD does not fix either number. |
| Rounded tick count from 1 to 100,000 | Implementation limitation | `maxTicks = Math.round(duration / tick)`, and the `while` loop runs once per tick. 100,000 is about 67 times the shipped 1,500-tick fight. It is not a cap on how long a battle should be. Duration and tick are not given separate upper bounds; a long duration with a matching tick is accepted, and a short tick that would schedule a million iterations is rejected. |

Other schema 1 checks are current prototype rules, and several will change when the GDD system that replaces them lands: scars are a penalty so `scarYield` stays in `[0, 1]`; `shape` is `rect` on schema 1 because that is the shorthand the shipped catalogue uses; `keep` and `wall` are hardcoded ids; class markers are mutually exclusive because the fight loop checks tower, then eco, then military; specializations keep the base footprint because upgrade swaps kind and does not resize. Those are not permanent content limits. Grid, gold, and label ceilings in the table above are validator safety caps of the same sort.

A version other than 1 or 2 is an error. This module does not archive it and does not fill missing keys from today's table.

## Schema 2 and the territory section

`territory` is one of two modes.

```ts
{ mode: 'legacy' }
{ mode: 'procedural', limits, starting, parcel, terrain, pricing, market, constructionRules? }
```

`legacy` is the shipped game: a rectangular grid city whose side is the document's `grid`, every tile owned grass, no market. It carries nothing else. `procedural` is available only through headless tests and explicit development configurations. The shipped game never selects it, and procedural combat stays disabled until E02.5.

| Field | Meaning |
|---|---|
| `limits` | Largest territory width and height in tiles |
| `starting` | Starting territory generator parameters ([TERRITORY_GENERATION](TERRITORY_GENERATION.md)): exactly one of `tileCount` and `tileRange` (`{ min, max }`, inclusive), shape, buildable block (`minTiles`, `minRectWidth`, `minRectHeight`, optional `minFraction`), terrain weights and optional hard `composition` (per-kind `min`/`max` fractions and combined `groups`), acceptance, `maxAttempts`. The buildable terrain list is derived from `terrain` and may not be stated here |
| `parcel` | Market parcel generator parameters: size and shape, terrain weights and optional hard `composition`, optional `buildable` (`minTiles`, `minFraction`, size-dependent `rects` of `{ minParcelTiles, width, height }`), `maxAttempts`. The market assigns ids, so none is stated. The buildable terrain list is derived from `terrain`, as for the starting territory, and may not be stated here |
| `terrain` | The terrain property table: construction, movement, ranged, clearing, food bonus per terrain ([TERRAIN](TERRAIN.md)) |
| `pricing` | `baseTilePrice`, a modifier per terrain, `expansionRate` ([LAND_MARKET](LAND_MARKET.md)) |
| `market` | `offerCount`, `maxGenerationAttempts`, `refresh` (`each-build-phase` or `manual`), optional `reroll: { cost }`. Rerolls are disabled unless `reroll` is present |
| `battlefield` | Optional. Procedural separation range, minimum height, maximum width and height, and neutral terrain settings. See [BATTLE_PREPARATION](BATTLE_PREPARATION.md#settings-and-version-provenance) for validation, defaults and seed provenance. |
| `constructionRules` | Optional. Building id to `{ allowedTerrain }`, replacing the table's default for that building. The keep cannot be overridden |

`loadConfig` validates a procedural section as a whole at load, not per command: limits, the approved structural terrain rules (water and rock do not allow building, forest requires clearing and becomes buildable, and so on), pricing, market counts and attempt limits, generator parameters, and the contradictions between them. In particular, the starting territory's guaranteed buildable block must be able to hold the headquarters footprint, upright or turned, or the document is rejected with a `contradiction`. Every count in a `tileRange` must be generable: the generator skips counts it can prove infeasible, so a range that would quietly shrink is rejected, naming the counts that could never be drawn. Misspelled keys inside `starting`, `parcel`, `terrain`, `composition`, `groups`, `tileRange` and `rects` are `unknown-field` issues, so a typo cannot silently drop a constraint. The new keys carry no schema bump: a document without them has the same fingerprint as before, and `tileCount` documents behave exactly as they did. Run creation can still fail with `run-creation-failed` when a valid document draws an unlucky seed that exhausts the generator's attempts. That is a failed start, not a corrupted run.

Rules are immutable and prepared once. `prepareRules` copies, validates and deep-freezes `TerritoryRules` (`src/config/territoryRules.ts`) into `SimRules.territory`, so there is no global mutable territory config and no validation or cloning per command.

### Versioning and migration

- A schema 1 document stays readable, keeps its fingerprint, and is never rewritten by reading it. `prepareRules` derives legacy territory rules from its `grid`, so a stored schema 1 document, however large, plays the legacy game on a square of that side. The shipped regression reference (`balanceFingerprint` `71f237d3`) and `fingerprintBalance(balance)` are unchanged.
- `upgradeToSchema2(doc)` is the explicit conversion. It adds `territory: { mode: 'legacy' }` and returns a new document with its own fingerprint. Combat, rivals and gameplay from the migrated configuration are the same as the original. The input is not modified and a schema 2 document is returned as it is. Stored documents are never rewritten by the game.
- `proceduralDevelopmentConfig(options?)` in `src/config/proceduralDev.ts` is the integration fixture (options: `startGold`, `offerCount`, `refresh`, `rerollCost`). `smallStartDevelopmentConfig(options?)` is the representative small-start configuration with the E02.2b constraints, described below. Both are explicit development documents; the shipped game uses neither.

All numbers in it are PROVISIONAL test values, not balance decisions: limits 24×24; starting area 320 tiles with at least 220 buildable and an 8×8 buildable block; market parcels 4–16 tiles, at most 6×6; base price 2 gold per tile with terrain modifiers and an expansion rate of 0.01; three offers, 60 generation attempts, refresh each build phase. The GDD leaves the starting area, limits, parcel sizes, terrain mix, prices, offer count and refresh timing open. The `each-build-phase` refresh and the rule that a bought offer stays unavailable until the next refresh are test policies, not approved market rules.

`smallStartDevelopmentConfig` (all PROVISIONAL test values, not balance decisions): the compact catalogue from `compactDevelopmentConfig`, limits 24×24. Starting land: a random 48–64 tiles, compactness 70–100 % (`minFillRatio` 0.7, `maxFillRatio` 1), aspect ratio at most 1.5, minimum thickness 2, at least 65 % immediately buildable, grass 45–80 %, forest 5–25 %, rock, water and mineral at most 10 %, fertile at most 20 %, rock plus water at most 15 %, and a reserved buildable block of the compact headquarters, 4×4. Acquired parcels: 4–16 tiles (at most 6×6), at least 60 % buildable, grass 40–85 %, forest at most 30 %, rock and water at most 15 %, fertile at most 40 %, mineral at most 25 %, rock plus water at most 20 %. Construction rectangles, one tier per parcel (the greatest `minParcelTiles` not above its size): 1×2 from 4 tiles, 2×2 from 6 tiles, 2×3 from 10 tiles.

Calibration against the compact footprints (keep 4×4, wall 1×1, standard 2×2, larger 2×3). The shipped catalogue is unchanged.

| Combination | Result |
|---|---|
| 8×8 headquarters on a 48–64 tile start | Still infeasible. The block needs 64 buildable tiles and forest must be at least 5 %, so at least 68 tiles. No count in 48–64 works, and that document is rejected. The alternative that keeps the shipped keep is a tile range from 68 |
| 4×4 headquarters on the same range | Feasible for every count from 48 to 64. `SMALL_START_KEEP` is 4×4 and the reserved block matches |
| Parcel tiers 1×2 / 2×2 / 2×3 | Feasible together with the composition limits. A 1,000-seed sample still drew every size from 4 to 16 and every shape family. No approved constraint was relaxed |
| Space after the headquarters | Across 1,000 seeds the headquarters is always 16 cells and at least 16 buildable tiles remain. 979 seeds have both a legal 2×2 farm placement and a legal L barracks placement. 21 do not, even though tiles remain. See [FOOTPRINTS](FOOTPRINTS.md) |

The smallest further adjustment, if a later decision wants every seed to have a 2×2 beside the headquarters, is to reserve a 6×4 buildable block instead of 4×4. That still fits 48–64 and does not weaken composition or parcel limits. It is not applied: a rectangle does not guarantee the L, and 21 of 1,000 seeds is the measured gap rather than a broken constraint.

How the three versions relate: the config schema version says how to read a configuration document; the snapshot schema version says how to read a stored city; `RULES_VERSION` says which simulation rules produced a record. A config schema bump does not force a snapshot schema bump (schema 2 of both happened together here because a stored city must now carry its land). See [SNAPSHOTS](SNAPSHOTS.md#schema-2-and-versions).

## Utilities

| Function | Behavior |
|---|---|
| `loadCurrentConfig()` | Validate and clone `balance`. Does not freeze the global |
| `loadConfig(value)` | Validate a body and return a frozen `{ schemaVersion, config }`. `schemaVersion` is 2 when the body has a `territory` section |
| `upgradeToSchema2(doc)` | Explicit schema 1 to schema 2 conversion with a legacy territory section and a new fingerprint |
| `proceduralDevelopmentConfig(options?)` | The explicit provisional procedural configuration for headless tests and dev (320 tile start, exact `tileCount`) |
| `compactDevelopmentConfig()` | The compact catalogue on a legacy territory section, so explicit footprints validate as schema 2. The shipped game never loads it |
| `smallStartDevelopmentConfig(options?)` | The small-start configuration: compact catalogue, 48–64 tiles, 4×4 headquarters, parcel tiers 1×2 / 2×2 / 2×3 |
| `cloneConfig(doc)` | Deep writable copy for a draft |
| `serializeConfig` / `deserializeConfig` | Canonical envelope, or a bare body on the way in |
| `configFingerprint(doc)` | `fingerprintBalance(doc.config)` |
| `economySettings` / `worldSettings` / `progressionSettings` | Frozen views over the one stored body |

Two sealed documents do not share objects. Editing a clone does not change the sealed document, another clone, or `balance`.

## Tests

`src/config/config.test.ts` covers the shipped table, canonical equality with `balance`, the envelope round trip, a bare snapshot body, a catalogue with a new unit and without `academy`, missing fields, wrong types, unknown fields, `NaN` and both infinities, range and integer failures, bad unit and building references, repeated and shared upgrade targets, footprint and class contradictions, duplicate JSON keys, and the old schema 2 rejection (now an envelope/body disagreement). `src/config/territory.test.ts` covers the territory section: legacy and procedural documents, each validation failure, fingerprints (schema 1 unchanged, a migrated document new), immutability and `upgradeToSchema2`. It also checks that sealed objects throw on write and that the global `balance` object stays mutable.

Boundary cases for the pathfinder: the largest break cost the shipped lane can store, the next integer, the same pair on a 128×128 city with 64 neutral columns, a zero cost, a fractional cost, a negative cost, and a cost past the Int32 maximum. Tick cases: a pair that rounds to 1, a pair that rounds to 0, exactly 100,000 ticks, 100,001 ticks, a duration and tick that are each modest but schedule 1,000,000 iterations, and a ratio that is not finite. After those drafts, the shipped break costs, tick, duration, canonical JSON, and `fingerprintBalance` are still the original values.

## E01.2b

Done. The sequence below is the plan this slice followed. The result, including seeds, is [INJECTION](INJECTION.md). The regression reference and `fingerprintBalance(balance)` stayed put. `breakCost` and `unitSize` were not deleted.

The original plan left seeds for a later slice. This slice added `mulberry32-1` because the task required a versioned generator and a stored battle seed. Combat does not draw from it.

1. Validate when a document is loaded, not on every tick.
2. Add an optional config argument that reads the live `balance` object when the caller omits it. Do not capture a frozen copy at import time. The barracks batch test now passes its own rules, so it no longer needs to mutate the global.
3. Move one module at a time, and keep a characterization check that default fights do not change:
   - `economy.ts`, `placement.ts`, `upgrade.ts` (reads only).
   - `world.ts`. `NEUTRAL`, `LANE_W`, `LANE_H`, and `ENEMY_CITY_ORIGIN` are computed at import. Recompute them from the passed config inside the functions, and keep the exported constants equal to the default table so existing imports still compile. Two grids in one process cannot share those constants. That has to be true before a lab runs two configs at once.
   - `run.ts`, then `content/rivals.ts`. Leave the fight-gold literals `40` and `0.5`, and the zero-cost move basis `20`, as code constants.
   - `fight.ts` last. `MAP_W`, `MAP_H`, and `MELEE_RANGE` close over the import the same way the lane constants do. Pass the config into `resolveSiege` without changing its result type.
   - `game/` last. Labels, costs, and the scar tooltip still import `balance` directly. The tooltip should read `scarYield` instead of a fixed "−25%" string, still showing the current 0.75 as a 25% cut.
4. Turn `isEcoKind(kind)` and the other predicates into `(rules, kind)` in `sim/catalog.ts`. The one-argument functions remain on `balance.ts` for the shipped catalogue. Simulation and UI call sites use the catalog.
5. `commitSnapshot` must receive the config body that was hashed, not the envelope. The snapshot module already stores that body and refuses a different body under the same fingerprint.
6. A new field, a renamed `keep`, or removal of an unused key is a schema bump. Schema 2 stays rejected until a migrator exists.

## Risks and gaps

- The rival gold floor, the rival gold fraction, and the zero-cost move basis are real economy parameters that are not in the document. Moving them is a fingerprint change and needs an explicit decision.
- Schema 1 cannot express food, synergies, levels, or a headquarters id other than `keep`. Those wait for the system that uses them, and for a schema bump.
- Rival layouts that match the authored 30-column sizes use the historical builder, including one covered barracks door on tiers 5–9. Other grids and footprints place only legal buildings. See [INJECTION](INJECTION.md).
- `ShopKind` is the shipped union. Adding a shop id is a catalogue change, not a numeric edit.
- Optional rules arguments on economy, placement, and the other helpers still fall back to `shippedRules()`. The fight loop and both scenes pass rules explicitly. The list is in [INJECTION](INJECTION.md).


### Procedural combat opt-in

A procedural schema 2 document can set `territory.battlefield.combatRules` to `"procedural-combat:v1"`. Supply the full explicit battlefield section with the activation marker. Existing documents without the marker keep their fingerprints and territory-only behavior. The shipped default is the legacy document. See [supported configurations and provenance](PROCEDURAL_COMBAT.md#supported-configurations).
