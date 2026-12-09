# System map — baseline v0.1 prototype
Status: describes code at `main` a7664f1 (E00.2 audit). Describes what exists, not target design; see [GDD](../design/GDD.md). Evidence tags: **[run]** observed by executing code, **[read]** code inspection, **[assume]** inference not verified. E01.1a added the snapshot library after this audit; see [SNAPSHOTS](SNAPSHOTS.md). E01.1c adds `src/explorer`, a DOM inspector over that library. It is not a Phaser scene. The paragraphs below describe the audited tree.

Building footprints (E02.F): `src/geometry/footprint.ts` is the occupied-cell model. Placement, commands, combat occupancy, drawing and the explorer read it. The shipped catalogue stays rectangular. The compact catalogue and the 4×4 small-start configuration are development documents. See [FOOTPRINTS](FOOTPRINTS.md).

Territory (E02.I): `src/territory/` (model and generators), `src/market/` (land market) and `src/terrain/` (terrain rules) are pure modules. `src/sim/land.ts`, `landCheck.ts`, `landCommands.ts` and `battleMode.ts` integrate them into `RunState`, the shared commands and the combat guard. `City.territory` is the only owned-land field and `RunState.market` the market. The playable game runs the legacy square (all land owned, no market); procedural mode is headless and dev-config only, and its combat is refused until E02.5. Config and snapshot schemas are 2, `RULES_VERSION` is `prototype-0.3`. See [TERRITORY](TERRITORY.md), [CONFIG](CONFIG.md), [SNAPSHOTS](SNAPSHOTS.md) and [COMMANDS](COMMANDS.md).

## Layers and dependencies
```
main.ts ──► game/ (Phaser + DOM) ──► sim/ (pure TS) ──► balance.ts (global config)
                     │                  ▲
                     └──► content/rivals.ts ──┘
```
- `sim/` and `content/` import no Phaser, DOM or timers; they run under Vitest's `node` environment **[read][run]**.
- `game/` reads `balance` directly for labels/costs and holds some rules itself (below) **[read]**.
- No `Math.random`, `Date.now`, `performance.now` or storage APIs anywhere in `src/` **[read]**.
- Runtime dependency: `phaser` 3.90.0. Dev: `typescript` 7.0.2, `vite` 8.3.7, `vitest` 5.1.0. All pinned exact; `.npmrc` sets `ignore-scripts` and `save-exact` **[read]**.

## Modules
| File | Lines | Responsibility |
|---|---|---|
| `balance.ts` | 930 | Single `as const` object: grid 30, start gold 80, stipend 12, scar yield 0.75, 10W/3L caps, keep origin, move fee 20%, fight params (tick 0.05 s, duration 75 s, neutral 8 tiles, ranges), 13 units, 43 building kinds (12 purchasable bases + keep, 30 specializations), upgrade table. Type helpers `isEcoKind/isMilitaryKind/isTowerKind`, `SHOP_KINDS` (kinds with `base: true`). |
| `sim/types.ts` | 97 | `PlacedBuilding`, `City`, `RunState`, `FightResult`, replay frame types. |
| `sim/placement.ts` | 228 | Footprints, rotation (`rot` 0/1 only matters for non-square), bounds/overlap, `placeBuilding`, `moveBuilding` (fee if `locked`), `setFacing`, `lockAllBuildings`, `makeBuilding`. |
| `sim/facing.ts` | 60 | Output (spawn) tile from `facing`; `facingIssue` (bounds/occupied); spawn-preserving rotation origin. |
| `sim/upgrade.ts` | 38 | One-step permanent specialization by swapping `kind`; same footprint and id. |
| `sim/shop.ts` | 10 | Full catalogue, no rolling/gating. |
| `sim/economy.ts` | 71 | Per-kind derived values: eco pulse gold, military upkeep, scar penalties, tower stats, loot. |
| `sim/world.ts` | 59 | Lane = player city 30 + neutral 8 + mirrored enemy city 30 (68×30 tiles); x-mirroring helpers. |
| `sim/fight.ts` | 1269 | `resolveSiege(player, enemy, {duration, replay})` — full battle, optional per-tick frames; `computeKeepFlowFields` for the debug overlay. |
| `sim/run.ts` | 74 | `createRun`, `beginBuildPhase` (lock buildings), `settleFight` (scars, W/L, gold carry + stipend + loot, caps). |
| `content/rivals.ts` | 203 | 10 hand-authored rival layouts indexed by current wins; budget `startGold + wins×stipend`; fight gold `max(40, budget×0.5)` (literal, not in `balance`). |
| `game/buildScene.ts` | 510 | Build input, ghost placement, facing/rotate keys, Ready → resolves fight → `fight` scene. |
| `game/fightScene.ts` | 320 | Replays precomputed frames at fixed 1.25×, Skip, overlays (paths/flow fields), Continue → `settleFight` → `build` scene. |
| `game/draw.ts` | 657 | Phaser Graphics drawing (full clear+redraw each frame), labels as Phaser Text, overlays, UI-only "connection" highlight. |
| `game/hud.ts` | 243 | DOM HUD (shop buttons, upgrade panel, result panel); module-level handler state. |
| `game/buildingInfo.ts` | 117 | Tooltips; `linkFamily` grouping used only for placement highlight. |

## State flow (one round)
1. `BuildScene.init` → `beginBuildPhase(run)` locks all buildings (later moves cost a fee) **[read]**.
2. Player actions call pure sim functions that return a new `City`; UI keeps `this.run` in scene memory only **[read]**.
3. `BuildScene.ready()` (UI): blocks if any military output is invalid → `lockAllBuildings` → `rivalForWins(wins)` → `resolveSiege(..., {replay: true})` → scene data `{run, enemy, fight}` **[read]**. **This is the pre-battle commit point; nothing is recorded or persisted.**
4. `FightScene` plays frames; result is already decided before playback **[read]**.
5. `Continue` → `settleFight(run, fight)` → new `BuildScene`. Reload loses the run (no persistence) **[read]**.

## Fight simulation (per 0.05 s tick) [read]
1. Buildings in array order (player first, then enemy): cooldowns; towers hit nearest enemy unit in range (no LOS, limited to `towerNeutralReach` 2 tiles past own border); eco buildings add gold; military pays upkeep from fight gold and spawns at the facing output tile (batch remainder queued; blocked tile = no spend).
2. Remove dead units. Reuse per-battle flow fields (E00.3b). Rush, siege, and loot-with-goals rebuild only when a topology revision changes. That revision increments when building occupancy is repainted, which is the opening and each tick that destroys one or more buildings. Smash also rebuilds when its contact mask changes. The mask is filled from the smash field already stored, then compared to the mask that built it. An empty mask reuses the unblocked field. A side with no loot goals aliases smash instead of keeping its own arrays. Flow fields, contact masks, and step costs are not shared between battles. Neighbor indexes for a lane size are shared (`mapGeometry`, keyed by width and height) and hold no traversal cost (E00.3c). Each Dijkstra reads those indexes and a step-cost table cached on that battle's revision. The contact mask is applied during the search and is not part of the cost table. The queue is still an object heap.
3. Assign building-attack perimeter slots; units sorted by flow distance act sequentially: engage foe (Euclidean aggro, Bresenham LOS blocked by any building) else step/strike via flow field.
4. Kill buildings. If any died, repaint occupancy once and rebuild fields whose inputs changed, without contact blocking. Loot with no remaining goals aliases that smash field instead of copying it. Record frame if `replay`.
5. End: any keep dead (`keeps`), nothing left that can act (`armies-gone`), or tick cap (`timeout`). `judge`: earlier keep death loses; same tick or no keep death = `draw`.

Unit orders: `smash` (keep, break through), `rush` (keep, avoid buildings, falls back to smash), `hunt` (units first, then any building), `loot` (eco/loot buildings, skirt others), `siege` (any building).

## Configuration
- E01.2b passes a `SimRules` value through the fight and the current UI. `prepareRules` and `createRun` validate once and keep a frozen copy. `shippedRules()` reads the live `balance` object when a public call omits rules. There is no active-config singleton. See [CONFIG](CONFIG.md) and [INJECTION](INJECTION.md).
- E01.2a adds `src/config`: schema 1 validation, frozen copies, and the snapshot balance fingerprint. E02.I adds schema 2 with the `territory` section; schema 1 stays valid with unchanged fingerprints.
- Content (kinds, labels) and tuning (numbers) are still mixed in `balance.ts` **[read]**.
- Unused/deprecated keys: `fight.breakCost` (deprecated alias of `smashBreakCost`), `fight.unitSize` only re-exported as unused `UNIT_SPACING` **[read]**.
- `mulberry32-1` seeds a run and each battle. Combat does not draw from the seed. New records store it. Historical records keep `null`.

## Rules that live only in the UI [read]
E01.3 moved the keep, military-output, and commit checks into `src/sim/commands.ts`. The build scene calls that layer. The list below is the E00.2 audit. The current contract is [COMMANDS](COMMANDS.md).

These bypass any future AI that calls the raw `sim/` functions instead of `executeCommand`:
- Keep cannot be selected/moved (`BuildScene.onDown`); `moveBuilding` itself accepts the keep.
- Military output must be free/in bounds to place or Ready (`facingIssue` checks in `BuildScene`); `placeBuilding` does not check.
- Commit sequence (lock → pick rival → resolve) is inside `BuildScene.ready()`.
- "Buff connection" highlight (`linkFamily`) has no simulation effect. The highlight is still presentation only.

## Tests (28 at E00.2, all in `src/sim/*.test.ts`)
Covered: placement purchase/overlap, rotation spawn preservation, shop catalogue, scar yield, settlement arithmetic, spawn/upkeep/batch/blocked output, unit engagement, wall pathing, intent traces, mirroring, rival existence. Not covered at E00.2: determinism, side symmetry, draw/timeout settlement, run caps, move fees, UI rules above, rival layout validity (overlaps), runtime budget. No UI or browser tests.

E00.3a adds opt-in observation inside `resolveSiege` (`observeSiege`). Clocks run only when a probe is passed. The public `resolveSiege` result is unchanged. New modules: `sim/observe.ts` (meter and digests), `sim/bench/` (scenarios and the benchmark runner), `sim/regression/` (reference record). `npm test` compares battles to `src/sim/regression/reference.ts`. `npm run bench` writes timings to `bench-report.md` and is skipped by `npm test`. See [BENCHMARK](BENCHMARK.md).

E00.3b keeps that reference and skips Dijkstra when the inputs above are unchanged. The meter now counts computations, cache hits, invalidation reasons (`cold`, `topology`, `contact-mask`, `loot-targets`), and time spent checking revisions and contact masks. `src/sim/flowCache.test.ts` covers those cases. The cache lives on the fight grid. A future terrain or traversal-cost edit should bump the same topology revision rather than hashing the map.
