# Configuration injection — E01.2b

Status: the simulation and the current game read an explicit `SimRules` value. The shipped table is unchanged. `RULES_VERSION` stayed `prototype-0.2` for this slice; E02.I moved it to `prototype-0.3` (see [SNAPSHOTS](SNAPSHOTS.md#schema-2-and-versions)). Evidence tags: **[read]** code inspection, **[run]** executed in this slice. The before/after benchmark is in this file. It is not in [BENCHMARK](BENCHMARK.md); that file stays the pre-injection baseline.

Parent: [CONFIG](CONFIG.md). Snapshot seed field: [SNAPSHOTS](SNAPSHOTS.md).

## What a battle receives

`prepareRules(config)` calls `loadConfig` once. That validates, deep-copies, and freezes the document. The returned `SimRules` and its `LaneGeometry` are frozen too. The caller's object is not retained. Scalars are copied from the frozen document, so a later edit of the source cannot change either the scalars or the nested building and unit definitions. `createRun` uses that same call, including when no config is passed: the live shipped table is copied at that moment. A second `createRun` after an edit of the source sees the edit. The tick loop does not validate, hash, or clone.

`resolveSiege` and `observeSiege` take `options.rules`. When it is omitted they call `shippedRules()` once and pass that object into `runSiege`. `runSiege` has no default and does not read `balance`. The same is true of the tick helpers: economy, placement, facing, upgrades, the shop list, rival layout, and the flow-field step costs all receive the rules the battle already holds.

`resolveSiege` and `observeSiege` take `options.rules`. When it is omitted they call `shippedRules()` once and pass that object into `runSiege`. `runSiege` has no default and does not read `balance`. The same is true of the tick helpers: economy, placement, facing, upgrades, the shop list, rival layout, and the flow-field step costs all receive the rules the battle already holds.

`options.seed` is accepted and not read. Combat does not draw random numbers. Two seeds on the same cities and the same rules produce the same `FightResult`. The seed is stored so a later mechanic can consume it without changing records that already exist.

A battle must not write the document. The owned copy is frozen, so a write throws. Tests edit the source after `prepareRules` and `createRun` and check that placement, economy, combat, progression, and the snapshot fingerprint stay on the owned copy.

## Geometry

`laneGeometry(config)` derives `laneW = grid + neutralTiles + grid`, `laneH = grid`, the enemy-city origin, and the two tower-reach columns. `makeGrid` sizes occupancy, flow fields, and `mapIndex` from that geometry. `mapIndex` uses `grid.geometry.width`, not a module-level width.

`mapGeometry(width, height)` in `flowSearch.ts` is the neighbor table from E00.3c. Its key is `${width}x${height}`. It stores coordinates and neighbor indexes only. Two battles with the same lane size share that table. They do not share step costs, contact masks, or flow fields. Those live on the fight's `Grid`. A second battle with a different `smashBreakCost` and the same cities gets a different opening smash checksum, and a third battle that repeats the first cost matches the first checksum.

`NEUTRAL`, `LANE_W`, `LANE_H`, `ENEMY_CITY_ORIGIN`, `MAP_W`, and `MAP_H` remain the shipped 68×30 lane, computed once at import. They are names for that lane. Simulation functions take a `LaneGeometry`. The symmetry regression mirrors with `MAP_W` because every pair in that suite uses the shipped table.

`UNIT_SPACING` is `shippedRules().unitSize` at import. Combat still does not read it. Starting to read it would change movement, so it stays unused.

## RNG

`src/sim/rng.ts` exports `RNG_ALGORITHM = 'mulberry32-1'`.

A seed is the string `mulberry32-1:<uint32>`. The integer is the generator state before the first draw. `nextUint32` is Tommy Ettinger's Mulberry32. `nextFloat` is that output divided by 2^32, in `[0, 1)`. `derive(label)` mixes the parent seed with the label and does not draw from the parent. `battleSeed(runSeed, round)` is `deriveSeed(runSeed, 'battle:<round>')`.

The algorithm id is the prefix of the stored seed. `RULES_VERSION` does not carry it. A new algorithm uses a new prefix. `parseSeedState` accepts only `mulberry32-1`. A historical battle record with `seed: null` has no algorithm and stays null. An empty string is rejected.

`createRun` stores a canonical seed. A missing seed becomes `mulberry32-1:1` (`DEFAULT_RUN_SEED`) so a headless caller is deterministic. The browser passes `freshRunSeed()` from `crypto.getRandomValues` in `src/game/runSeed.ts`. Simulation modules do not call that function. There is no `Math.random` under `src/`.

The commit controller derives `battleSeed(run.seed, run.round)` when an attempt starts. `BattleRecorder` stores that seed and does not replace it on retry. The retry also keeps the frozen balance document captured at `begin`, even if a later recorder was constructed with a different document.

## Game

`BuildScene` and `FightScene` read `run.rules` for placement, facing, upgrades, labels, the scar percentage, the HUD, the camera, and the lane drawing. A new human run gets `freshRunSeed()`. Ready builds the rival and resolves the fight with that same `run.rules` object, and the recorder stores `run.rules.config`. The fight ignores `battle.seed`. A retry keeps the attempt's copy of that document.

`asGameConfig` checks that a stored body has plain `buildings`, `fight`, and `units` objects. It is not a second validation. The document was validated when the run was created.

## Parameters that stay code

These are real rules and they are not schema 1 fields. Putting them in the document would change `fingerprintBalance`. Shipped behavior is unchanged.

| Name | Value | Where |
|---|---|---|
| `RIVAL_FIGHT_GOLD_FLOOR` | 40 | `sim/rules.ts`, used by `rivalForWins` |
| `RIVAL_FIGHT_GOLD_FRACTION` | 0.5 | same |
| `ZERO_COST_MOVE_BASIS` | 20 | `sim/rules.ts`, used by the move fee |
| Open-tile step | 1 | `flowSearch.ts`, the empty-tile return. `OPEN_TILE_COST` in `config/limits.ts` documents it |
| `STEP_COST` | 1 | Travel seconds per tile at speed 1 |
| `INF` | 1_000_000_000 | Unreachable flow distance |
| Headquarters id | `keep` | `isHeadquartersKind` |
| Wall id | `wall` | `isWallKind` |
| `breakCost` | equal to `smashBreakCost`, unread | Kept so the fingerprint stays stable |
| `unitSize` | unread by combat | Same |

Rival coordinates are the authored 30-column spots. When the grid, keep origin, gold, stipend, and the keep, barracks, tower, farm, and wall sizes and costs match that layout, `rivalForWins` uses the historical builder and the cities stay exact. That includes tiers 5–9, where `rival-barracks-4` has its east door covered by the next barracks. Moving that building would change the shipped fights. Any other grid or footprint uses a legal builder: the authored tile when it fits, otherwise the first row-major tile with the same rotation and facing, otherwise the building is omitted. Walls skip a blocked slot instead of jumping to a new search. Every placed building is in bounds, does not overlap, is affordable in order, and a military door is free. This is not an AI city builder.

`ShopKind` is still the shipped union. `catalogueShop` reads `base === true` from the rules, then casts the ids to `ShopKind[]`. A document that adds a shop id the union does not name is outside this slice.

Support-building `interval` values are still stored and still ignored by the fight, which classifies a building as eco, military, or tower before it would use a support interval.

## Remaining global reads

Intentional boundary, not an internal fallback:

- `shippedRules()` reads the live `balance` object. Public functions call it only when the caller omits rules: `resolveSiege`, `observeSiege`, `computeKeepFlowFields`, `mirroredSightMismatch`, `createRun` without a config, and the optional last argument of economy, placement, facing, upgrade, shop, and rival helpers. `runSiege` and the tick loop do not.
- `src/balance.ts` still exports `isTowerKind`, `isEcoKind`, `isMilitaryKind`, `buildingLabel`, `SHOP_KINDS`, and `GRID`. The simulation and the game use `sim/catalog.ts` instead. `shop.test.ts` compares the shipped shop to `SHOP_KINDS`. `regression.test.ts` still calls the global `isMilitaryKind` when it classifies a shipped bench scenario. `buildingLabel` has no caller.
- `world.ts` import-time lane constants, and `MAP_W` / `MAP_H`, name the shipped lane. The symmetry suite and the presentation aliases `APPROACH` and `LANE_TILES_W` use them. A non-shipped fight does not.
- `regression/record.ts` hashes the global `balance` object for the behavioral lock. Tick conversion uses `shippedRules().tick`. The reference file was not regenerated.
- `config/current.ts` and `loadCurrentConfig` still describe the shipped table.
- `FACE_DELTA` is the four facing offsets. It is not a tunable.

Incomplete only in the sense that a caller who forgets the optional argument on an economy or placement helper gets the shipped table. The fight and both scenes pass the run or battle rules explicitly. There is no process-wide active configuration and no temporary swap of the global object.

## Tests

`src/sim/injection.test.ts` covers the generator, an explicit shipped rules object against the default path, configuration A then B then A, a 24-column grid with a 2-column gap, flow-cost isolation, placement, scars, upgrades, progression, rival gold, an invalid document, an unmodified config after a fight, a source edited after `prepareRules` and `createRun`, snapshot fingerprint and seed on a retry that uses a second recorder, a source edited while a save is waiting and again on the retry, a historical null seed, and the absence of `Math.random` under `src/`. `src/content/rivals.test.ts` checks every scripted tier against the shipped cities and against other grids and footprints.

`npm test` includes the existing regression reference and the symmetry suite. Those were not retargeted.

## Benchmark

`BENCH_OUT=/tmp/bench-before.md npm run bench` before the injection, and the same command with `/tmp/bench-after.md` after. One warm-up and three measured runs. Both reports stay outside the repo. [BENCHMARK](BENCHMARK.md) is unchanged.

Before: Tuesday, 8 December 2026 at 16:31:37 GMT+5:30 (Asia/Calcutta); `2026-12-08T11:01:37.697Z`. After: Tuesday, 8 December 2026 at 16:50:12 GMT+5:30 (Asia/Calcutta); `2026-12-08T11:20:12.768Z`. Both: Node v22.23.5, 4 logical CPUs, 16004 MiB.

Tick counts match. Smash, rush, loot, and siege call counts and hit counts match. Cache invalidation counts match (cold, topology, contact-mask, loot-targets, loot fallbacks, empty-mask restores). A path change would have moved those counts.

A third capture, `BENCH_OUT=/tmp/bench-owned.md npm run bench`, was taken after `prepareRules` started sealing a copy. Tuesday, 8 December 2026 at 18:06:49 GMT+5:30 (Asia/Calcutta); `2026-12-08T12:36:49.063Z`. Same Node, CPU, and memory. Tick counts, flow call and hit counts, and cache invalidation counts still match the first two reports.

Replay-off means stay noisy. The owned-copy means sit in the same band (`late-rival` 421.08, `congestion-gate` 609.34, `target-rush` 221.90). The default path now validates and deep-copies once per `resolveSiege` or `observeSiege` when the caller omits `rules`. That copy is not repeated inside the tick loop. A run created with `createRun` pays it once, and the build scene reuses that object.

| Scenario | Ticks | Off mean before | Off mean after | Smash calls |
|---|---:|---:|---:|---:|
| early-small | 634 | 146.09 | 156.89 | 531 |
| mid-rival | 807 | 140.38 | 140.13 | 429 |
| late-rival | 1424 | 444.59 | 378.47 | 319 |
| congestion-gate | 1500 | 622.77 | 497.50 | 2 |
| dense-defense | 1403 | 198.45 | 166.84 | 828 |
| destruction-line | 834 | 116.71 | 81.73 | 219 |
| target-smash | 1072 | 173.77 | 161.16 | 799 |
| target-hunt | 747 | 82.38 | 78.64 | 363 |
| target-rush | 1039 | 183.39 | 216.10 | 826 |
| target-loot | 892 | 122.86 | 141.47 | 542 |
| target-siege | 716 | 107.74 | 103.24 | 463 |
| economy-only | 1500 | 14.76 | 20.77 | 2 |
| quiet-keeps | 0 | 1.50 | 1.13 | 2 |
| symmetry-barracks | 1500 | 20.99 | 19.59 | 2 |
