# Configuration schema — E01.2a

Status: schema, validation, and document utilities. The simulation still reads the global `balance` object. No balance number was changed. Evidence tags: **[read]** code inspection. The shipped table passes `validateConfig` **[run]**.

E01.2b injects a config object into `sim/`. Seeded randomness is a separate slice. Balance Lab UI is E10.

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
| `fight.tick` | 0.05 s | Simulation step |
| `fight.duration` | 75 s | Timeout when `resolveSiege` is not given another duration |
| `fight.neutralTiles` | 8 | Empty columns between the cities |
| `fight.towerNeutralReach` | 2 | How far towers fire into that gap |
| `fight.engageRange` / `rangedEngageRange` | 3 / 7 | Peel distance. Only `role: 'ranged'` uses the wider value |
| `fight.meleeRange` | 2.5 | Strike distance |
| `fight.smashBreakCost` / `avoidBreakCost` | 4 / 1000 | Flow-field cost to step on an enemy building |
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
- `shape` is `rect`. Placement fills a rectangle. Irregular footprints are a later catalogue change.
- An upgrade swaps `kind` and does not resize the placed footprint. Schema 1 requires the specialization's `w` and `h` to match its base, `upgradeOf` and `upgrades[base]` to name each other, and a single step. A specialization cannot itself be a base.
- Omitted `spawnCount` means 1. `spawnCount` and `upkeep` belong on a military building. Building `damage` belongs on a tower.
- Scarred eco gold and scarred tower damage are `Math.floor(full * scarYield)`. Scarred military buildings add `scarYield` spawn charge per paid pulse and spawn when the charge reaches 1.
- Lane width is `grid + neutralTiles + grid`. It is derived in `world.ts`, not stored.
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
| `game/buildingInfo.ts` | tooltip "−25% output" | Copy, not `1 - scarYield`. It matches 0.75 only while that number stays |
| `game/buildingInfo.ts` `linkFamily` | eco / army / defense / support | Placement highlight. No simulation effect |

`withBarracksBatch` in `siege.test.ts` writes `balance.buildings.barracks.spawnCount` and restores it. The global object stays mutable for that test. `loadCurrentConfig` clones; it does not freeze `balance`.

### Existing invalidity

None. `validateConfig(balance)` returns no issues, and the canonical JSON of a sealed copy equals the canonical JSON of `balance`. The unused `breakCost` alias, the unread `unitSize`, and the unread support `interval` values are kept as they are.

No GDD system that is not already in `balance.ts` is given a field. That includes food, parcels, terrain, synergies, boons, levels, and overtime.

## Document shape

Schema version is **1** (`CONFIG_SCHEMA_VERSION`).

```ts
{ schemaVersion: 1, config: GameConfig }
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
| `schema` | `schemaVersion` is not 1. The inner document is not migrated or filled in |
| `required` | A schema 1 field is missing |
| `type` | Wrong JSON type, a bad role or order, a shape other than `rect`, or an id that is not a letter followed by letters and digits (1–64 characters) |
| `finite` | `NaN` or `Infinity` |
| `integer` | A grid, count, or coordinate is not a safe integer |
| `range` | Outside the safety bounds below |
| `reference` | `spawns`, an upgrade base, or `into` does not name a unit or building in this document |
| `contradiction` | The combinations listed in the audit: mixed class markers, keep or wall given a class, footprint mismatch, upgrade graph disagreement, `breakCost !== smashBreakCost`, keep that does not fit on the grid |
| `unknown-field` | A key schema 1 does not define. A typo is not dropped |

The bounds are safety limits, not tuning targets. Today's numbers sit inside them.

| Values | Bound |
|---|---|
| `grid`, building `w` and `h` | integers 1–128, and each footprint must fit on `grid` |
| `keepOrigin` | integers 0–128, and the keep rectangle must lie inside the grid |
| gold, costs, upkeep | 0–1e9 |
| `scarYield`, `moveFeeFraction` | 0–1. A scar yield above 1 would increase output |
| win and loss caps | integers 1–10,000 |
| `fight.tick` | greater than 0 and at most 60 |
| `fight.duration` | greater than 0 and at most 3,600 |
| break costs | 0–1e9. Negative costs break the flow field. `avoidBreakCost` is not required to exceed `smashBreakCost` |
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

A version other than 1 is an error. This module does not archive it and does not fill missing keys from today's table.

## Utilities

| Function | Behavior |
|---|---|
| `loadCurrentConfig()` | Validate and clone `balance`. Does not freeze the global |
| `loadConfig(value)` | Validate a body and return a frozen `{ schemaVersion, config }` |
| `cloneConfig(doc)` | Deep writable copy for a draft |
| `serializeConfig` / `deserializeConfig` | Canonical envelope, or a bare body on the way in |
| `configFingerprint(doc)` | `fingerprintBalance(doc.config)` |
| `economySettings` / `worldSettings` / `progressionSettings` | Frozen views over the one stored body |

Two sealed documents do not share objects. Editing a clone does not change the sealed document, another clone, or `balance`.

## Tests

`src/config/config.test.ts` covers the shipped table, canonical equality with `balance`, the envelope round trip, a bare snapshot body, a catalogue with a new unit and without `academy`, missing fields, wrong types, unknown fields, `NaN` and both infinities, range and integer failures, bad unit and building references, repeated and shared upgrade targets, footprint and class contradictions, duplicate JSON keys, and schema 2. It also checks that sealed objects throw on write and that the global `balance` object stays mutable.

## Proposed sequence for E01.2b

Do this in `sim/` without changing results for the default table. The regression reference and `fingerprintBalance(balance)` stay put. Do not delete `breakCost` or `unitSize` in that slice.

1. Validate when a document is loaded, not on every tick.
2. Add an optional config argument that defaults to the live `balance` object. Do not capture a frozen copy at import time. `withBarracksBatch` mutates the global and restores it; a cached copy would hide that mutation or freeze the test.
3. Move one module at a time, and keep a characterization check that default fights do not change:
   - `economy.ts`, `placement.ts`, `upgrade.ts` (reads only).
   - `world.ts`. `NEUTRAL`, `LANE_W`, `LANE_H`, and `ENEMY_CITY_ORIGIN` are computed at import. Recompute them from the passed config inside the functions, and keep the exported constants equal to the default table so existing imports still compile. Two grids in one process cannot share those constants. That has to be true before a lab runs two configs at once.
   - `run.ts`, then `content/rivals.ts`. Leave the fight-gold literals `40` and `0.5`, and the zero-cost move basis `20`, as code constants.
   - `fight.ts` last. `MAP_W`, `MAP_H`, and `MELEE_RANGE` close over the import the same way the lane constants do. Pass the config into `resolveSiege` without changing its result type.
   - `game/` last. Labels, costs, and the scar tooltip still import `balance` directly. The tooltip should read `scarYield` instead of a fixed "−25%" string, still showing the current 0.75 as a 25% cut.
4. Turn `isEcoKind(kind)` and the other predicates into `(config, kind)`, and keep the one-argument functions as delegates to `balance` until the call sites move.
5. `commitSnapshot` must receive the config body that was hashed, not the envelope. The snapshot module already stores that body and refuses a different body under the same fingerprint.
6. A new field, a renamed `keep`, or removal of an unused key is a schema bump. Schema 2 stays rejected until a migrator exists.

Seeds are not part of that sequence. `BattleRecord.seed` stays `null` until the seed slice defines the PRNG and writes the seed that was used.

## Risks and gaps

- Derived constants in `world.ts` and `fight.ts` are the injection hazard. A default parameter on `resolveSiege` alone does not fix them.
- HUD, tooltips, and `linkFamily` still read the global. An injected fight can disagree with the labels on screen until `game/` moves.
- The rival gold floor and the zero-cost move basis are real economy parameters that are not in the document. Moving them is a fingerprint change and needs an explicit decision.
- Schema 1 cannot express food, synergies, levels, or a headquarters id other than `keep`. Those wait for the system that uses them, and for a schema bump.
- This slice does not run a battle. `npm test` and `npm run build` do not show that a second config changes a fight, because no fight reads it yet.
