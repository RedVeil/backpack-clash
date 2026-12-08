# Baseline validation — E00.2
Status: audit of `main` a7664f1 on 2026-12-07. No gameplay code changed in that audit. Evidence tags: **[run]** executed, **[read]** code inspection, **[assume]** unverified inference. Architecture detail: [SYSTEM_MAP](SYSTEM_MAP.md). Follow-up plan: [MIGRATION_PLAN](../implementation/MIGRATION_PLAN.md). E00.3a locked this behavior, including side asymmetry, in [BENCHMARK](BENCHMARK.md). E00.3d later removed that bias; the audit below is the pre-fix record. The correction is in [SYMMETRY](SYMMETRY.md). E01.2b later replaced the global config read and added a seeded generator that combat does not draw. The table below is the E00.2 record; the current contract is [INJECTION](INJECTION.md).

## 1. Commands and results [run]
Environment: Linux, Node 22.23.5, npm 10.9.9, `npm ci` from lockfile (41 packages, `found 0 vulnerabilities`).

| Command | Result |
|---|---|
| `npm test` | 4 files, **28/28 passed**, 13.0 s wall. 15 fight tests take 0.19–1.94 s each; non-fight tests < 5 ms. |
| `npm run build` (`tsc --noEmit && vite build`) | **Pass**. One warning: JS chunk 1 256 kB (338 kB gzip) > 500 kB, i.e. bundled Phaser. Not a defect. |
| Browser smoke (dev server, headless Chrome via scratch `playwright-core`, not a project dependency) | Bought Barracks + Tower (gold 80 → 26), Ready, fight replay, Skip, result "You took their Keep", Continue → "Round 2 · 1 wins", gold 12. No page errors; one 404 (`/favicon.ico` returns 404 [run]; that this is the logged resource is [assume]). This was an agent smoke check, not a human playtest. |

Existing failures: none in tests or build.

## 2. Headless simulation probes [run]
Temporary probe tests (deleted, not committed) called `resolveSiege` directly using the 10 built-in rival cities.

| Probe | Result |
|---|---|
| Determinism: same inputs twice | Identical results (all fields). No RNG exists, so there is no seed. |
| `replay: true` vs `false` | Same outcome; replay adds ~3–10% time. Frames: 835–1 124 per fight, 2.6–6.6 MB as JSON. |
| Runtime, full fights (42–56 s simulated) | 1.75–2.5 s CPU each (≈2 ms per tick), single thread. A keep-only 20 s fight between two rival-0 copies: 0.9 s. |
| CPU profile | `computeFlow` (Dijkstra flow-field rebuild) **≈89% of CPU**; GC 5%. |
| **Side symmetry: identical city on both sides** | Rivals 0/3/6/9 mirrored: **player side always loses** (`keeps`, player lost 2–3 buildings, enemy lost 0; rival 9 spawned 66 vs 75). One barracks vs one barracks: player loses at 60.4 s. Archery vs archery: draw but 17 vs 21 spawned. |
| Symmetry isolators | One barracks vs empty keep, and barracks vs tower city: same outcome and duration from either side. So marching, flow fields and towers are symmetric; the bias appears in unit-vs-unit interaction. |
| Swapped sides A-vs-B / B-vs-A | Outcome flips correctly in tested pairs, but durations/spawns differ (e.g. 4v7: 38.2 s vs 47.5 s). |
| Keep-only vs keep-only | Ends at t=0 as `draw/armies-gone`. `settleFight` on a draw: 0 wins, 0 losses, round +1. |
| Headless full run (no buildings vs rivals) | `createRun` → `resolveSiege` → `settleFight` loop works without Phaser: 3 losses, `loss-cap`, 4.1 s. |

Asymmetry root cause is **not isolated** [assume candidates]: sequential per-unit resolution with player units earlier in the array; stable sort tie-breaks by array order; `stepTowardTile` candidate tie-break `y` then `x` ascending (favours −x movement); `DIRS` order in flow next-step choice; `unitOcc` index overwrite on shared tiles; tower target tie `<=` picking the last unit.

## 3. GDD comparison
Classification: **Reuse** = fits as is; **Extend** = keep and add; **Replace** = conflicts with an agreed GDD rule; **Missing** = absent.

| System | Current behavior [read unless noted] | Class | Target epic |
|---|---|---|---|
| Sim/UI separation | `sim/` pure, headless, deterministic [run] | Reuse | — |
| Build actions | Pure functions returning new `City` | Extend: shared command + validation layer | E01.3 (proposed) |
| Battle playback | Precomputed frames; fixed 1.25×, Skip; no pause/speed control | Extend (architecture already matches "playback only") | E11 |
| Config | Global mutable `balance`; no schema/version/validation; rival fight gold literal | Extend → validated, versioned, injectable | E01.2 |
| Snapshot capture / persistence | None; run lost on reload | Missing | E01.1 |
| Seeds | No RNG at all | Missing (contract needed before any RNG) | E01.2 |
| Territory | Fixed 30×30 square, keep 8×8 at (6,6), bounds only | Replace bounds with owned cells | E02 |
| Terrain, parcels, no-man's-land | None; 8 empty neutral columns | Missing | E02 |
| Battlefield | Fixed 68×30 lane, enemy x-mirrored | Extend to compose unequal cities | E02 |
| Rotation & spawn | `rot` (footprint) and `facing` (spawn) independent; facing change free even when committed | Replace: spawn direction from rotation | E02/E05 |
| Move/rotate fees | Free before commit, 20% of cost after | Reuse | — |
| Demolish/sell, repair, clearing | None | Missing | E05/E07 |
| Gold income | Eco buildings pulse gold during battle; end-of-fight gold carries over + stipend 12 | Replace with fixed round settlement; keep stipend as base income | E03 |
| Upkeep | Military pays gold per spawn from fight gold | Replace (GDD: no mandatory gold upkeep; food capacity) | E03 |
| Food | None | Missing | E03 |
| Raid loot | Every non-defense building has universal `loot` | Replace (specialized effects only) | E03/E06 |
| Scars | Destroyed building −25% output next fight | Replace (no generic scars) | E07 |
| Synergies/auras | UI-only "connection" highlight, no effect | Missing (remove UI-only rule when replaced) | E04 |
| Catalogue | 12 bases; smithy/temple/academy families are stubs with no effect; magic towers are stat variants; Academy (research) not in GDD; Homestead, Mine, Mercenary camp, GDD tower branches missing | Replace/extend per owner decisions | E05 |
| Levels | One specialization step for 10 bases; no levels 1–3 (walls, non-branching) | Extend | E05 |
| Production | Interval, batch size, blocked-output queue, output tile | Reuse; add max units, food speed | E03/E05 |
| Behaviors | 5 orders: smash, rush, hunt, loot (≈Raid), siege | Extend: Defend, Support, abilities | E06 |
| LOS | Units: any building blocks. Towers: no LOS, reach 2 tiles into neutral | Extend/replace per GDD LOS and range rules | E06 |
| Pathfinding | 4-dir Dijkstra flow fields per behavior | Reuse core; add terrain costs; optimize | E06 |
| Draw outcome | Neither win nor loss | Replace (draw = loss for both) | E07 |
| Timeout | 75 s then draw; no overtime | Replace with escalating HQ chip damage | E07 |
| Win/loss caps | 10 W / 3 L | Reuse (provisional per GDD) | — |
| Rewards, boons, victory bonus | None | Missing | E07 |
| Opponents | 10 scripted layouts chosen by wins | Replace with snapshot library; keep as fallback pool | E08 |
| AI agents, Balance Lab, analytics | None | Missing | E09/E10 |
| Build UI | Flat shop, tooltips, upgrade panel | Extend (categories, inspector, overlays, previews) | E11 |

## 4. Defects and divergences (verified)
1. **Side asymmetry** in unit combat (§2). Biases every AI/tournament metric. E00.3d later corrected it; this row is the pre-fix audit. The correction is in [SYMMETRY](SYMMETRY.md).
2. **Rules only in UI** (keep immovable, valid output, commit sequence): AI calling `sim/` could bypass them [read]. E01.3 put those checks on the shared command layer ([COMMANDS](COMMANDS.md)). The raw placement functions still omit them.
3. **Performance**: ≈2 ms per tick, dominated by recomputing 8 flow fields each tick [run, pre-E00.3b]. That is ≈1 800 fights per core-hour [assume, extrapolated]. E00.3b caches unchanged fields. E00.3c speeds the Dijkstra runs that remain. The measured effect of both is in [BENCHMARK](BENCHMARK.md). This row is the pre-cache audit.
4. **Global mutable config**: two configs cannot run in one process; tests mutate shared state [read].
5. Keep death time is float `ticks × tick` (e.g. `60.400000000000006`) [run]; store tick indices in records.
6. Cross-engine determinism is unverified: `Math.hypot` is not guaranteed identically rounded across JS engines [assume].
7. Rival fight gold `max(40, budget×0.5)` is outside config and outside the player's economy rules [read].

## 5. Risks
- E03's economy replacement removes the in-fight gold that rival scripts and upkeep depend on, so rival budgets will need rework at the same time.
- Larger, variable maps (E02) multiply flow-field cost (cells × fields × ticks). Optimize before or alongside E02/E06.
- Snapshots recorded before E02/E03/E05/E07 use legacy rules (facing, scars, upkeep, draw rule). They must carry rules/balance version and never be replayed silently under new rules.
- Replay frames are megabytes per fight. Persist inputs and summaries and re-simulate, never frames.
- No human playtest evidence exists for current pacing or balance. Build and test success say nothing about fun.
