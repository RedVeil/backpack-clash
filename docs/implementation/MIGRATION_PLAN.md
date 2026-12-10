# Migration plan — from v0.1 prototype to GDD
Status: recommendations from E00.2 audit ([BASELINE](../architecture/BASELINE.md), [SYSTEM_MAP](../architecture/SYSTEM_MAP.md)). E00.3a implemented the regression harness and benchmark in items 4–6 below. E00.3b caches flow fields inside a battle. E00.3c speeds each Dijkstra that still runs, using neighbor indices and a step-cost table on the same topology revision. Neither of those two changes distances, tie-breaks, or the symmetry defect. E00.3d changes the equal-distance tie; see [SYMMETRY](../architecture/SYMMETRY.md). Items marked **owner decision** change gameplay or scope and need approval. Agreed GDD rules are not reinterpreted here.

## Principles
- Keep the game playable after every PR. Add new paths beside old ones and switch call sites behind compatible defaults, e.g. `resolveSiege(p, e, opts, rules = balance)`.
- Every rule lives in `sim/`. UI only renders and calls commands.
- Persist inputs and summaries, never replay frames. Records are immutable and versioned; schema changes add migrators instead of editing old data.

## 1. Pre-battle snapshot capture (E01.1) — simplest architecture
**Capture point:** `BuildScene.ready()`, after the output validation and `lockAllBuildings`, **before** `rivalForWins` / `resolveSiege` [read]. Move that sequence into a pure `sim` function so human UI and headless runs share it:
```ts
// sim/run.ts (proposed)
commitRound(run): { run: RunState /* locked */, city: CitySnapshotContent }
```
**Pure module `sim/snapshot.ts`** (no DOM, no clock, no randomness):
- `CitySnapshotContent` (immutable, deduped): `schemaVersion: 1`, `rulesVersion`, `balanceHash`, `round`, `wins`, `losses`, `gold`, `nextId`, `buildings[{id, kind, x, y, rot, facing, scarred}]`. Store `rot` and `facing` separately; the rotation-coupled spawn migration (E02/E05) will need both. Parcels, terrain, priorities and boons are added as schema versions when those systems exist.
- `contentKey` = canonical JSON (sorted keys, buildings sorted by id). Dedupe compares keys; a short hash is only a display id.
- `SnapshotOccurrence` (one per commit, never deduped): `occurrenceId`, `contentKey`, `runId`, `origin {type: 'human'|'ai'|'scripted', agent?, profile?}`, `capturedAt` (ISO UTC), `appVersion`.
- `BattleRecord` (separate): `battleId`, player occurrence id, enemy content key (scripted rivals are recorded as `origin: 'scripted'` content so battles stay reproducible after layouts change), `seed` (`mulberry32-1:<uint32>` for a new battle, `null` on a historical record), `rulesVersion`, result summary (`outcome`, `endReason`, duration and keep deaths **in ticks**, spawned, destroyed ids, loot, end gold).
- `balanceHash`: hash of canonical `balance` JSON, computed at startup. `rulesVersion`: hand-maintained string bumped when rules change; hash catches untracked tuning edits.

**Storage (outside `sim/`)**: `src/persistence/` with one interface `RecordSink { put(record) }`.
- Browser: append-only `localStorage` key per schema version, plus Export (JSON download) and Import (validate `schemaVersion`, merge with dedupe). Sizes are small: a 15-building city is about 1–2 kB [assume], so thousands fit in a typical 5 MB quota [assume]. Move to IndexedDB only if quota is hit.
- Headless: in-memory sink for tests; NDJSON file sink for runner scripts.

**Acceptance tests (E01.1):** capture happens before opponent selection; identical cities dedupe content but keep both occurrences; losses and draws are recorded; export→import round-trips; unknown `schemaVersion` is archived, not loaded; capture does not change `resolveSiege` results.

**E01.1a implemented the schema and the library, not the capture wiring.** See [SNAPSHOTS](../architecture/SNAPSHOTS.md). Decisions that differ from the sketch above:

- Browser storage is IndexedDB. Tests and headless runs use the in-memory adapter. JSON is the interchange file. `localStorage` is not used.
- `contentId` is the SHA-256 of the canonical city. Dedup still compares the canonical bodies. The 32-bit regression fingerprint is a different value and is not a snapshot id.
- Building array order is kept. The sketch above sorted buildings by id; that sort is not implemented, because fight order depends on the array.
- The balance document is stored under its SHA-256 fingerprint, deduplicated, and included in the library file. A city keeps the fingerprint it was captured with.
- Commits write the keys they name. They do not clear and rewrite the database. Two connections share IndexedDB transaction order, or a lock on the in-memory database.
- A battle references two snapshot occurrence ids. It does not point at an enemy content key or a rival layout index. Scripted rivals are recorded as `origin: 'scripted'` occurrences and cited by those ids.
- Duration and keep-destruction times are copied from `FightResult` in seconds. That result has no tick index, enemy end gold, or per-building death time. Battle records do not read the benchmark probe.
- E01.1b wires `BuildScene.ready()` through `src/recording`. The player snapshot is written before the scripted rival is chosen. `resolveSiege` is unchanged. See [SNAPSHOTS](../architecture/SNAPSHOTS.md).

## 2. Headless simulation for automated playtesting
Usable today [run]: `createRun` → build functions → `resolveSiege` → `settleFight` loops run in Node without Phaser and are deterministic. Gaps, in dependency order:
1. **Legal commands.** Done in E01.3. `executeCommand` / `evaluateCommand` in `src/sim/commands.ts` are the player and AI entry. The build and fight scenes call them. Rejection codes, phases, and the three rules that used to live only in the scene are in [COMMANDS](../architecture/COMMANDS.md). `placeBuilding`, `moveBuilding`, and `setFacing` are unchanged and still omit those three rules.
2. **Injectable, validated config** (E01.2). Pass `rules` explicitly. The live `balance` object is read only when a public entry point omits rules. Validate with plain TS checks, no new dependency. E01.2a adds the schema, validators, and frozen copies in `src/config` ([CONFIG](../architecture/CONFIG.md)). E01.2b threads that object through `sim/` and the current game ([INJECTION](../architecture/INJECTION.md)).
3. **Seed contract** (E01.2). `src/sim/rng.ts` is `mulberry32-1`. A run and each battle have a seed. Combat does not draw from it. New battle records store the seed. Historical records keep `null`. Future terrain, parcels, and AI draw from a generator passed in, not from `Math.random`.
4. **Side symmetry.** E00.3a locked the biased results: `symmetry-barracks` was a player loss and `congestion-gate` was a player win. E00.3d corrects that. Both draw, and `src/sim/symmetry.test.ts` checks the frames. The rule change and the other scenario diffs are in [SYMMETRY](../architecture/SYMMETRY.md). `RULES_VERSION` is `prototype-0.2`. Older snapshots keep the version they were recorded with.
5. **Runner.** Start with Vitest-based lab files under a separate include, which needs no new dependency and works now [run]. E00.3a uses that approach: `npm test` for the regression and `npm run bench` (`vitest --mode bench`, cross-platform) for timings. A standalone CLI needs a TS runner (`tsx`, a new dependency) or Node type stripping (needs `.ts` import extensions repo-wide); whether Vite 8's module runner can replace this is unverified [assume].
6. **Runtime.** ≈2 s CPU per full fight on the E00.2 machine, before caching [run]. E00.3b rebuilds rush, siege, and loot-with-goals only when occupancy changes, and rebuilds smash when that occupancy or the contact mask changes. Measured before/after numbers are in [BENCHMARK](../architecture/BENCHMARK.md). Still open: parallel workers (pure functions; not done, fights must stay free of shared mutable caches) and a typed-array heap instead of object nodes in `computeFlow`. Benchmark replay off as the default for analytics. The regression reference hashes every replay frame, so a faster field that changes a path, a spawn, or a death tick fails `npm test` even when the winner stays the same.
7. **Metrics.** `FightResult` lacks per-unit/building damage and spawn efficiency. Extend summaries for E10; do not mine frames.

## 3. Migration sequence and seams
| Step | Seam in current code | Compatibility approach | Main risk |
|---|---|---|---|
| E01.1 capture | `BuildScene.ready()` → `commitRound` | Additive; no rule change | Forgetting AI/headless path; keep one function |
| E01.2 config/seeds | `balance` imports everywhere | `SimRules` passed through the fight and the current UI. Public helpers still default to `shippedRules()`. See [INJECTION](../architecture/INJECTION.md) | A helper that omits rules silently uses the shipped table |
| E01.3 commands | `executeCommand` wraps `placeBuilding`, `moveBuilding`, `setFacing`, `upgradeBuilding`, and settlement. The commit controller records only a committed run and stamps the battle id | UI and the headless sample call the same functions. See [COMMANDS](../architecture/COMMANDS.md) | A caller that still uses the raw functions can move the keep, place a blocked door, or settle twice. A command caller still has to keep the returned run: applying a fight to the pre-settlement object is a second battle |
| E01.4 symmetry + benchmark | `resolveSiege` tick order, tie-breaks | E00.3a locked results; E00.3d corrected the tie. `RULES_VERSION` is `prototype-0.2`; older records keep `prototype-0.1` | Matchups are not comparable across the two rules versions |
| E02 territory/terrain | `inBoundsCells`, `world.ts` mirror, `GRID`, `LANE_*` constants | Owned-cell set replaces square bounds; world composed from two city footprints + generated neutral. E02.1 added the pure model in `src/territory/`; the integration steps (`RunState`/`City`, config schema 2, snapshot schema 2, commands, explorer, combat geometry) are in [TERRITORY](../architecture/TERRITORY.md) | Map growth multiplies flow-field cost; legacy snapshots map to a square owned territory sized from their stored configuration's `grid` (not an assumed 30×30; fallback in TERRITORY) through a read-time adapter, not by rewriting records |
| E02/E05 rotation-coupled spawn | `facing` field, `setFacing`, `F` key | Derive output from `rot`; migrator maps v1 `facing` → rotation | `rot` has 2 states for non-square footprints and 1 for square ones; four spawn directions need 4 |
| E03 settlement/food | `pulseEco`, `tryPulse` upkeep, `settleFight` gold carry, rival fight gold | New settlement function; remove in-fight gold last | Rivals rely on fight gold; rework rival budgets at the same time |
| E04 synergies | UI-only `linkFamily` highlight | Sim-owned influence map; delete UI rule | Preview/sim divergence if UI keeps its own logic |
| E05 catalogue/levels | `balance.buildings/upgrades`, stub families | Add `level` field; map retired kinds via migrator | Owner decisions on catalogue; snapshot kinds that disappear |
| E06 combat/LOS/routes | `computeFlow`, `hasLineOfSight`, `nearestEnemyUnit` | Extend step costs and LOS with terrain; add Defend/Support | Performance; symmetry regressions |
| E07 outcomes/overtime | `judge`, `settleFight`, scars | Draw = loss for both; overtime chip damage; remove generic scars | Records before E07 use old draw rule; tag by `rulesVersion` |
| E08 matchmaking | `rivalForWins` | Snapshot pool by round; rivals as sparse-pool fallback | Sparse pool policy TBD (open in GDD) |

## 4. Roadmap corrections (applied in [ROADMAP](ROADMAP.md), owner review requested)
1. **Add E01.3 shared build commands/validation before E02 and E09.** AGENTS.md requires AI to use the same commands, and E02 rewrites placement validity. Today some rules exist only in the UI.
2. **Add E01.4 side-symmetry regression and runtime benchmark before E08–E10 analytics.** The GDD already requires symmetry/runtime tests before large tournaments. E00.3a added the harness. E00.3d corrected the player-side loss on identical cities.
3. **Couple E03 with rival budget rework.** Rivals depend on in-fight gold and upkeep that E03 removes.
4. **Treat flow-field performance as an E02/E06 gate**, since larger variable maps multiply cost.

## Resolved for E00.3d
- Side asymmetry is corrected. Mirrored cities draw. Outcomes that moved are listed in [SYMMETRY](../architecture/SYMMETRY.md). New snapshots use `prototype-0.2`. Records stored as `prototype-0.1` are left as they were.

## Resolved for E02.I (territory integration)
- **Config schema 2.** The `territory` section is optional and selects `legacy` (default, the shipped game) or `procedural` (headless and dev configs). Schema 1 documents stay valid with unchanged fingerprints; `upgradeToSchema2` is the explicit, fingerprint-changing conversion. See [CONFIG](../architecture/CONFIG.md).
- **Run state.** `City.territory` is the only owned-land field, `RunState.market` holds the market. All creation paths supply a territory. The legacy square is shared and frozen.
- **Commands.** `buyParcel`, `repositionParcel`, `clearTerrain` and `rerollLandMarket` are shared commands; reward parcels are a trusted lifecycle operation. Terrain-aware placement applies in procedural mode only. See [COMMANDS](../architecture/COMMANDS.md).
- **Snapshot schema 2** stores parcels in run-length form. Schema 1 records are read through an adapter that takes the grid from the stored balance document, and marks the land approximate (never simulated) when none is usable. `RULES_VERSION` is `prototype-0.3`; combat results under it are unchanged for legacy cities. See [SNAPSHOTS](../architecture/SNAPSHOTS.md).
- **E02.2b constraints in configuration.** `tileRange`, minimum buildable fractions, hard composition and group limits, parcel construction rectangles and attempt bounds are configurable and validated at load, with buildable terrain derived from the terrain table for starting land and parcels. `smallStartDevelopmentConfig` is the representative 48–64 tile document. Its shipped 8×8 keep is infeasible there. E02.F gives it the compact catalogue and a provisional 4×4 keep (see [CONFIG](../architecture/CONFIG.md) and [FOOTPRINTS](../architecture/FOOTPRINTS.md)). Fingerprints of existing documents are unchanged.
- **Historical reconstruction safety.** Approximate and stored land is bounded by the technical limits before allocation, and an unreconstructable territory is reported as `unavailable`, never invented. Content ids are untouched.
- **Combat guard.** `src/sim/battleMode.ts` refuses procedural combat at every simulation entry point. E02.5e replaces the restriction after integrating the [assembled battlefield and combat adapters](../architecture/BATTLEFIELD.md#legacy-audit-and-e025e-integration). Legacy regression references continue to verify the shipped lane.
- **Open from the integration:** all provisional values listed in the [GDD](../design/GDD.md) implementation status are still awaiting owner decisions.

## Resolved for E02.5e.1

- `prepareBattle` assembles and freezes the geometry, deployment and neutral field for a matchup. Its terrain route guarantees evaluate permanent terrain. Destructible building obstruction and reduced redundancy are deployment diagnostics. See [BATTLE_PREPARATION](../architecture/BATTLE_PREPARATION.md).
- `territory.battlefield` is optional for procedural schema 2 documents. Runtime defaults are resolved in `SimRules`. Stored documents, fingerprints, historical null battle seeds, and config, snapshot and rules versions are preserved.
- The resolver, Ready flow, recording gate and replay still consume the legacy lane. E02.5e.2 adopts the prepared world for terrain movement and inspection. Ranged eligibility, recording provenance and replay remain activation gates.

## Resolved for E02.5e.2

- The development harness resolves movement from an immutable procedural `PreparedBattle`. Ready, production recording and playback still use the guarded legacy path.
- Keep the legacy flow builder for historical battles. Its handling of masked goals differs from the terrain module's terminal attack hints. Use a verified compatibility adapter or an explicitly versioned transition before retiring it.
- E02.5e.3 integrates tower ranged eligibility with the prepared world. Recording, retry and replay must reconstruct the same battlefield before activation. Development frames rely on the prepared context supplied by the caller. [TERRAIN_COMBAT](../architecture/TERRAIN_COMBAT.md) · [TERRAIN_LOS](../architecture/TERRAIN_LOS.md)

## Resolved for E02.5e.4

- Development combat is active with the explicit `procedural-combat:v1` marker. The Ready controller prepares once, persists both participants and binds the verified fight to settlement. Configuration identity and legacy records are preserved.
- Snapshot Explorer can reconstruct the exact recorded field and replay the battle. The development fixture exercises this in Chromium. [Activation and compatibility](../architecture/PROCEDURAL_COMBAT.md) · [Performance](../architecture/PROCEDURAL_COMBAT_PERFORMANCE.md)
- E02.6 brings the real territory editor to the shared Ready path. Use the measured compact field budget for initial playtests and carry forward the legacy simulation until an adapter passes locked replay equivalence.

## Resolved for E01.1
- Scripted rival cities are recorded as `origin: 'scripted'` snapshots. Battle records cite those occurrence ids. A layout index is not a participant.
- E01.1 browser storage is IndexedDB plus JSON import/export. See [SNAPSHOTS](../architecture/SNAPSHOTS.md).
