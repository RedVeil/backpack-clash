# Shared gameplay commands — E01.3

E02.8 adds the shared single-tile purchase command and retains parcel commands for historical fixtures. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

Status: the build scene, the fight scene, and headless runs use one command layer. Combat, balance numbers, the snapshot schema, and the regression reference are unchanged. Evidence tags: **[read]** code inspection, **[run]** executed in this slice.

Roles for this slice: design lead scoped the audit below; systems design wrote the command contract; economy design was skipped because no cost, refund, or settlement formula changed; prototype development implemented it. Playtest review is the browser smoke in the PR, not a separate reviewer.

## Audit of existing actions

Checked against `src/sim/placement.ts`, `src/sim/upgrade.ts`, `src/sim/facing.ts`, `src/sim/run.ts`, `src/recording/commit.ts`, and `src/game/buildScene.ts` on `main` after PR #26.

| Action | Supported today | Where the rule lived | Presentational only |
|---|---|---|---|
| Buy and place a shop building | Yes. `placeBuilding` | Gold, bounds, and overlap are in `placeBuilding`. A free military output was checked only by the scene before that call | Shop highlight, ghost offset, wall staying armed after a place, connection tint |
| Move a building | Yes. `moveBuilding` | Bounds, overlap, and the locked move fee are in `moveBuilding`. The scene never starts a move on the keep | Ghost follow, grab bias, rotation of the ghost before the click |
| Rotate a footprint | Only as `rot` on place and move. `nextRot` leaves a one-orientation footprint unchanged, toggles a two-orientation footprint between 0 and 1, and steps any other footprint through all four. There is no rotate-in-place command | `placeBuilding` / `moveBuilding` store the passed `rot` and the cells of that orientation. A rectangle still follows the old 0/1 rule | `R` turns the ghost. `originKeepingSpawn` keeps the cursor anchor for a calculated output. An authored output turns with the building |
| Military output direction | Yes. `setFacing` writes the field and does not check it | The scene refused a non-military building and a blocked or out-of-bounds output. Facing stays free after lock | `F` on an unplaced ghost edits the ghost, not the city |
| Upgrade | Yes. `upgradeBuilding` swaps `kind`, keeps the footprint and id, and spends the catalogue cost | The function. The scene only listed the options and disabled the button | Upgrade panel |
| Sell or remove | No | — | — |
| Repair | No | — | — |
| Commit the city | Yes. `createCommitController` | Output check and `lockAllBuildings` are in the controller. The scene also refused Ready while a ghost was up or the run was over | "Saving snapshot…", Retry save |
| Resolve combat | Yes. `resolveSiege`, called by the controller or a headless caller | The fight. The command layer does not call it | Playback, skip, path and field overlays |
| Apply the battle result | Yes. `settleFight` did settlement and opened the next build together | The function. It could be applied twice | Result panel |
| Begin the next build | Yes. `beginBuildPhase` locks every building | The function. The scene called it on every entry | — |
| Start a new run | Yes. `createRun` | Scene init, plus `freshRunSeed()` for the browser seed | New-run button, run id |

Presentational actions that are not commands: selecting a building, hovering a tooltip, panning and zooming, cancelling a ghost, the connection highlight (`linkFamily`), snapshot export, and the Snapshot Explorer.

Rules that were enforced only in the scene, and what the command does with them:

1. **The keep cannot be moved.** `moveBuilding('keep-1', …)` succeeds when the destination fits. The scene never selected the keep. The command rejects `immovable`. `moveBuilding` is unchanged, so a direct caller still can.
2. **A new military building needs a free output.** The scene checked `facingIssue` and then called `placeBuilding`, which does not check the door. A blocked door could be placed by a direct caller and was rejected later by Ready. The command rejects `output-blocked` or `output-out-of-bounds` on place and on `setOutputDirection`, in the same order the click used: the door before gold and the footprint. `placeBuilding` and `setFacing` are unchanged.
3. **The placement ghost did not use that door check.** `placeValid` called `placeBuilding`, so a footprint that fit was drawn green even when the click would refuse the door. The ghost now uses `evaluateCommand`, so the tint and the click agree. A legal hover no longer allocates a replacement city.
4. **Moving does not check the door.** The scene allowed a move that left a blocked output, and Ready refused the city. The command keeps that. Commit is the check. A move preview still reports the output cell.
5. **`settleFight` could be applied twice.** The command requires phase `battle` and moves to `settled`, so a second apply is `already-settled`. `settleFight` itself is still `beginBuildPhase(applyFightResult(run, fight))` and does not check phase. Existing callers keep that behavior.

No gold formula, footprint rule, move fee, upgrade cost, or combat result changed. There is still no sell and no repair, so no command refunds gold.

## Execution contract

```ts
evaluateCommand(run, command) => CommandPreview
executeCommand(run, command) => { ok: true, run, preview } | { ok: false, run, code, message, preview }
```

- The run carries its own frozen `rules`. Commands do not read a global configuration and do not call `prepareRules`.
- No Phaser, DOM, clock, or random source. The browser mints a seed with `freshRunSeed()` and passes it in.
- A rejection returns the same `run` reference. Gold, `nextId`, and the buildings array stay as they were.
- A success returns a new run. `rules` and `seed` are the same references. The city is a new object only when the action edits it.
- `evaluateCommand` does not place a building, spend gold, or copy the run. A legal preview does not authorize a later `executeCommand`; execution checks the run it is given.
- `startRun` uses the same `validateConfig` and seed parse as `createRun`. An illegal document or seed is `invalid-config` or `invalid-seed` on both the preview and the execution. Execution does not throw after a legal preview. Placement previews do not validate the configuration document.
- Parameter shape is checked before phase and gold. A fractional, `NaN`, infinite, or non-integer coordinate is `invalid-coordinate`. A rotation or facing outside `0..3` is `invalid-rotation` or `invalid-facing`. TypeScript types are not the only check.

`goldDelta` is negative when the action spends gold, `0` when it is free, and `null` when there is no quote. `buildingId` on a purchase is the id execution would assign (`${kind}-${nextId}`). It is not reserved. `footprint` and `output` are the proposed cells and the military door, including on many illegal quotes.

### Commands

| `type` | Parameters | Success |
|---|---|---|
| `placeBuilding` | `kind`, `x`, `y`, optional `rot` (default 0), optional `facing` (default 0) | New unlocked building, gold and `nextId` updated |
| `moveBuilding` | `buildingId`, `x`, `y`, `rot` | Same building, new footprint. Facing is unchanged. Fee is `moveFee` after lock and 0 before it |
| `setOutputDirection` | `buildingId`, `facing` | Facing changes. Gold does not, including after lock |
| `upgradeBuilding` | `buildingId`, `into` | Kind swaps. Footprint and id stay. Gold decreases by the catalogue cost |
| `commitCity` | — | Every building locked, phase `committed`, and a `commitment` id for this run key, seed, and round. No gold change |
| `beginBattle` | optional `recordId` | Phase `battle`. The city is unchanged. Combat is not run. `recordId` must match the commitment, including `null` when nothing was recorded |
| `applyBattleResult` | `fight`, `battleId` | Scars, gold, wins, losses, round, and `over`, via `applyFightResult`. Phase `settled`. `battleId` must be this commitment |
| `beginBuildPhase` | — | Phase `build`, buildings locked, shop refreshed, commitment cleared |
| `startRun` | optional `config`, optional `seed`, optional `runKey` | A new run. The previous run object is left as it was. A configuration whose land cannot be generated is `run-creation-failed` |
| `buyParcel` | `offerId`, `x`, `y`, `rot`, `expectedPrice` | Procedural only. The parcel joins the territory as `new` under the offer's id, the offer is `purchased`, gold falls by the price |
| `repositionParcel` | `parcelId`, `x`, `y`, `rot` | Procedural only. A `new` parcel moves. Free. No building moves |
| `clearTerrain` | `x`, `y` | Procedural only. One owned forest tile becomes grass for the configured cost |
| `rerollLandMarket` | — | Procedural only, and only when the configuration sets a reroll cost. Offers are replaced, gold falls by the cost |

The four land commands are in [LAND_MARKET](LAND_MARKET.md), [TERRITORY](TERRITORY.md) and [TERRAIN](TERRAIN.md) in detail. They are legal only in `build`, only on a run whose rules are procedural, and a rejection returns the run you passed in, with gold, territory, market, ids and random streams as they were. `commitCity` also commits every parcel in a procedural run, so a committed parcel never moves again.

Omitted `rot` and `facing` match `placeBuilding`'s defaults. A square building can store `rot` 1; the footprint does not change. A non-square building uses `rot % 2` for the footprint and stores the value it was given. The scene only produces 0 and 1, through `nextRot`.

Check order, first match wins:

- Coordinates, rotation, and facing are checked before the phase. `startRun` checks the document, seed, and run key and does not look at the current phase.
- Build edits (`place`, `move`, `setOutputDirection`, `upgrade`): `run-complete` if `over`, then `wrong-phase` unless phase is `build`, then the action's own checks.
- Place, after that gate: shop kind, military door, gold, bounds, overlap. Overlap follows building-array order, the same order as `footprintIssue`.
- Move: the building exists, headquarters, bounds, overlap, gold.
- Output direction: the building exists, military kind, occupied door, out-of-bounds door.
- Upgrade: the building exists, the specialization is offered, gold.
- Commit: `run-complete`, `wrong-phase` unless `build`, then the first military door in building-array order.
- Begin battle: `run-complete`, then phase must be `committed` with a commitment, then `recordId` must equal `commitment.recordId`.
- Apply result: `already-settled` if phase is `settled`, then `run-complete`, then phase must be `battle`, then `battleId` must be this commitment and the round and seed must still match, then the fight payload must have an outcome and finite gold, loot, and duration.
- Begin build: `wrong-phase` during `committed` or `battle`. Legal during `build` (locks again) and `settled`. Also legal when `over`, which is how the ended run reaches the build screen.
- Start run: always legal.
- Land commands: parameter shape first (`invalid-coordinate`, `invalid-rotation`, `invalid-price`, an offer or parcel id that is not a string), then `run-complete`, then `wrong-phase` unless `build`, then `not-procedural`, then the command's own checks. Buy: offer exists, offer available, placement legal (rotation, overlap, connectivity, size limit), price equals `expectedPrice`, gold, then every building still legal. Reposition: parcel exists, parcel is `new`, placement legal, every building still legal. Clear: tile owned, tile is clearable forest, gold, no building needs the tile as forest. Reroll: reroll configured, gold, at least one legal offer.
- For procedural documents without the combat opt-in, `beginBattle` (after `run-complete` and the `committed` phase check) and `applyBattleResult` (after `already-settled` and `run-complete`) return `unsupported-mode` before the commitment checks. See [Combat guard](#combat-guard).

### Rejection codes

| Code | Meaning |
|---|---|
| `run-complete` | `run.over`. Build edits and commit are closed. Start run is still legal |
| `wrong-phase` | The phase does not allow this command. The message names the phase |
| `not-shop-kind` | The kind is not a base in this run's shop. The keep and specializations are not bases |
| `insufficient-gold` | Purchase, locked move, or upgrade costs more than `city.gold` |
| `out-of-bounds` | A footprint cell is outside the run's grid |
| `overlap` | A footprint cell is already occupied. A move ignores its own id |
| `unknown-building` | No building has that id |
| `immovable` | The headquarters cannot be moved |
| `not-military` | Only a building that spawns a unit has an output direction |
| `output-blocked` | The output tile is on another building |
| `output-out-of-bounds` | The output tile is outside the grid, or the footprint has no output cell |
| `output-direction-fixed` | The kind authors its output, so facing is the rotation of that anchor. Rotate the building instead |
| `footprint-changed` | The specialization's occupied cells or facing at this origin and rotation are not the building's |
| `unknown-upgrade` | That building has no specialization into `into` |
| `already-settled` | `applyBattleResult` already ran for this battle |
| `invalid-coordinate` | `x` or `y` is not a safe integer. `NaN` and infinities are included |
| `invalid-rotation` | `rot` was supplied and is not 0, 1, 2, or 3. An omitted place rotation means 0 |
| `invalid-facing` | `facing` was supplied and is not 0, 1, 2, or 3. An omitted place facing means east |
| `invalid-config` | `startRun` was given a document `validateConfig` rejects |
| `invalid-seed` | `startRun` was given a seed `parseSeedState` rejects |
| `invalid-run-key` | `startRun` was given an empty run key or one with a control character |
| `stale-battle` | The battle id or recording id is not the commitment on this run |
| `invalid-battle` | The fight payload is not a result with finite gold, loot, and duration |
| `output-impassable` | Procedural only. The output tile is on owned land that units cannot walk on (rock or water) |
| `not-owned` | Procedural only. A footprint cell, or the cleared tile, is not owned land |
| `terrain-blocked` | Procedural only. A footprint cell is rock or water |
| `needs-clearing` | Procedural only. A footprint cell is forest. Clear it first |
| `terrain-not-allowed` | Procedural only. The building's configured terrain rule does not list a footprint cell's terrain |
| `not-procedural` | A land command on a legacy run |
| `unknown-offer` / `offer-unavailable` | The offer id is not in the market, or the offer was already bought |
| `stale-price` | `expectedPrice` is not the price now. Nothing is charged |
| `invalid-price` | `expectedPrice` is not a non-negative integer |
| `parcel-overlap` / `territory-disconnected` / `territory-limit` / `invalid-parcel` | The placement overlaps owned land, leaves the territory in more than one piece (or with a hole), exceeds the configured width or height, or is otherwise not a legal parcel |
| `building-conflict` | The change would leave a building off owned buildable land, or a military output off owned walkable land |
| `unknown-parcel` / `committed-parcel` | No parcel has that id, or the parcel is committed |
| `not-clearable` | The tile is not forest (including a tile already cleared) |
| `reroll-disabled` / `no-legal-offers` | The configuration offers no reroll, or a reroll could produce no offer. Nothing is charged |
| `unsupported-mode` | The simulation cannot run combat on this run's territory. See [Combat guard](#combat-guard) |
| `run-creation-failed` | `startRun` could not build a playable start from a valid document (land generation exhausted its attempts, or no headquarters site) |

Messages are for humans and agents. Branch on `code`.

## Phases

`RunState.phase` is `build`, `committed`, `battle`, or `settled`. `over` stays a separate flag. A finished run sits in `build` with `over` true; build commands return `run-complete`.

`commitCity` stores `commitment`. Its id is `JSON.stringify([runKey, seed, round])`. Two runs that share a seed stay distinct when their run keys differ. The scene passes its run id as `runKey`.

The commit controller handles persistence. Legacy Ready supplies a committed run. Procedural Ready can also supply an editable run so the controller validates and prepares the matchup before locking it. A failed save keeps the attempt for the same city, rules, seed, and round. On `recorded` or `recovered` the controller returns a commitment with the verified recording ID for `beginBattle`. A repeat after the controller already delivered that result returns `duplicate`. Headless legacy play can start with a null recording ID. [Procedural recovery](PROCEDURAL_COMBAT.md#completed-recording-recovery)

Continue calls `pressContinue`, which writes the settled run and then the next build run onto the session before the fight scene starts the build scene. A second Continue sees that stored run.

### Player commands and lifecycle operations

Player commands are `placeBuilding`, `moveBuilding`, `setOutputDirection`, `upgradeBuilding`, `commitCity`, and `startRun`. An AI uses these, plus `evaluateCommand`, to change a city.

Lifecycle operations are `beginBattle`, `applyBattleResult`, and `beginBuildPhase`. The fight scene and the headless sample call them after a battle exists. They still reject the wrong phase and a stale id. They do not re-check the configuration document. Recording stays in the commit controller.

Ready in the scene:

1. A ghost or `over` returns without a command. Cancelling the ghost is input, not a rule.
2. In `build`, `commitCity` locks the city. An illegal door does not lock and does not call the recorder.
3. The scene then calls the existing `createCommitController`. The controller checks the door again and locks again. A retry passes the same attempt and does not take a new lock from the command: `commitCity` during `committed` is `wrong-phase`.
4. On a recorded or recovered battle the scene calls `beginBattle` and starts playback. Resolve stays inside the controller, which still writes the player snapshot before it selects the opponent and the opponent snapshot before `resolveSiege`.
5. If the controller returns `invalid` after the command locked the city, the scene restores the pre-commit run. That is the disagreement path. The two checks use `firstOutputIssue`.
6. Continue calls `applyBattleResult` once, then `beginBuildPhase`. A second apply is rejected.

The command module does not import the recorder, Phaser, or IndexedDB. Asynchronous persistence stays in `src/recording` and `src/persistence`.

## Who calls what

| Layer | Responsibility |
|---|---|
| UI | Pointer, keys, selection, ghost, camera, tooltips, button enabled state from quotes, the words under a rejection, calling the command, drawing the returned run |
| Commands | Legality, gold, ids, phase, the updated run |
| `placeBuilding` and the other raw functions | Footprints, fees, and settlement math. They do not know the phase |
| `resolveSiege` | The fight. A command does not start it |
| Commit controller | One recording attempt, ids, timestamps, retry, the order of the two snapshots and the resolve |

Shop buttons ask `canAffordShopPrice`. That is the gold comparison only. Whether a tile fits is the place command. Upgrade buttons use `evaluateCommand` on the upgrade. The connection highlight is still `linkFamily` and still has no simulation effect.

Future AI should call `evaluateCommand` to rank legal actions and `executeCommand` to apply one. It should not call `placeBuilding`, `moveBuilding`, `setFacing`, `upgradeBuilding`, or `settleFight` directly: those skip the phase and the three scene rules above. It should not write `city.gold` or `phase`. Combat goes through `resolveSiege` with `run.rules` and `battleSeed(run.seed, run.round)`. Recording goes through the existing controller after `commitCity`, with `origin: { type: 'ai' }`. No AI player is implemented here.

`src/sim/headlessRun.ts` `playHeadlessSample` is a full round without Phaser or the DOM: create a run from an explicit config and seed, place, reject illegal commands, turn a barracks, upgrade a farm, move a wall, commit, resolve one simulated second, apply, and open the next build.

## Extending the layer

A new action is a new member of `GameplayCommand` plus a branch in `evaluateCommand` and `applyCommand`. Food priorities, specializations beyond today's kind swap, and boons are not given types or empty commands. The land commands arrived with E02.I.

## What still mutates state outside the commands

- The raw functions above. They remain so the commands and the older tests do not reimplement footprint math. Direct use bypasses phase, the keep, and the door.
- `createCommitController` locks and rechecks the door. It is the persistence gate. It does not choose a different placement rule.
- The scene's ghost, selection, camera, alerts, run id, and the in-flight recording flag.
- `freshRunSeed()` and the snapshot clock. Both stay outside `sim/`.
- `resolveSiege` and `rivalForWins`. They are not build commands.

## Tests and performance

`src/sim/commands.test.ts` covers every command, the rejection codes, gold and id identity after a rejection, malformed coordinates, rotation, facing, documents, and seeds, locked and unlocked moves, doors, phases, a second settlement, a stale battle id, two sealed configurations, two identical headless sequences, recording refused outside `committed`, a duplicate successful recording, and a failed snapshot retried through the existing controller. `src/game/fightContinue.test.ts` presses Continue twice.

The fight loop was not edited. `npm run bench` was not run. Placement preview no longer copies a legal city on hover; it does not hash, serialize, or validate configuration.

## Land commands and territory runs (E02.I)

`RunState` carries `city.territory` (the only authoritative record of owned land) and `market` (offers, counters, and the round of the last refresh). Legacy runs hold the shared, frozen square from the configured grid and an empty market, and every legacy rule above is unchanged.

Procedural runs add three things to the build rules. First, construction (place, move, upgrade) is terrain-aware: every footprint cell must be owned and buildable, forest must be cleared first, and rock and water are never buildable. Which terrains a building accepts comes from the terrain table, optionally overridden per building by `territory.constructionRules`. Second, the output tile of a military building must be owned, walkable and unoccupied. This is provisional. Third, a territory change (reposition, clearing, reward parcel) is refused when it would leave a building or an output illegal.

`grantRewardParcel(run, { tiles, x, y, rot })` in `src/sim/landCommands.ts` is a trusted lifecycle operation, not a player command. It attaches a free `new` parcel with the id `reward-<n>` in `build` or `settled`, returns a structured rejection instead of a run when it cannot, and runs the same building check. Nothing calls it yet. It exists so the reward system of a later epic does not have to reach into territory internals.

### Combat guard

The shared combat check in `src/sim/battleMode.ts` accepts legacy square cities and procedural documents that explicitly set the supported combat rules. Activated procedural matchups also pass `prepareBattle`. The authored rival roster and legacy-only field and ray diagnostics retain their square interfaces. Use the prepared field inspection API for procedural battles.

### Prepared procedural battles

Use the Ready controller with the editable run. It calls `commitCity` on a tentative copy, prepares the field, and records the matchup before publishing a usable commitment. An active procedural `beginBattle` requires the current recording ID, its matching prepared context, and the current run commitment and seed. `applyBattleResult` accepts the stored fight for that commitment and releases the prepared state on success. See [Procedural combat](PROCEDURAL_COMBAT.md#ready-and-settlement).
