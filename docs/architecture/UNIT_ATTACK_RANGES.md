# Unit attack ranges · E06.1

Prepared procedural combat opts into unit attack ranges through:

| Rules id | Use |
|---|---|
| `procedural-combat:unit-attack-ranges-v1` | Isolated E06.1 regression on historical E02.8 full-map v1 (`unitAttackRangesDevelopmentConfig()`). |
| `procedural-combat:full-map-v2-attack-ranges-v1` | E02.9 revised grid **plus** E06.1 flow-field movement (`fullMapDevelopmentConfig()`, `/?procedural-play=1&movement=flow`). |
| `procedural-combat:full-map-v2-sand-movement-v1` | E06.1d sand-inspired movement. Recorded battles keep this id. See [SAND_COMBAT](SAND_COMBAT.md). |
| `procedural-combat:full-map-v2-sand-movement-v3` | Same attack geometry. E06.1e.2 lane preservation and conditional HQ attraction (`sandMovementDevelopmentConfig()`, procedural-play default). |
| `procedural-combat:full-map-v2-sand-movement-v2` | Same attack geometry. E06.1e.1 local building fallback and HQ-band movement on neutral and own-city tiles. |

Legacy lane combat, `procedural-combat:v1`, `procedural-combat:full-map-v1`, and `procedural-combat:full-map-v2` keep the prior melee gate and acquisition radii (`fullMapV2CombatDevelopmentConfig()` for v2-only historical benchmarks).

## Configuration

Each unit entry in the balance document carries:

| Field | Meaning |
|---|---|
| `attackKind` | `melee` or `ranged`. Damage eligibility follows this flag, not role alone. |
| `attackRange` | Logical cells of damage reach. Melee uses cardinal Manhattan reach; ranged uses inclusive squared Euclidean distance between occupied cells. |
| `acquisitionRange` | Independent peel / hunt acquisition radius in tiles. |

Fingerprints include these fields when they are present in the stored document. Historical development factories (`withTerritory`, `fullMapV1DevelopmentConfig()`, `fullMapV2CombatDevelopmentConfig()`) strip them via `stripUnitAttackFields()` so E02.8/E02.9 configuration hashes stay replay-compatible; only `applyCompactUnitAttackRanges()`, `applyFineGridUnitAttackRanges()`, and `unitAttackRangesDevelopmentConfig()` inject them.

The shipped `balance.ts` values below are provisional for the current 14×14 purchasable grid (ranged distances are roughly two-thirds of the eventual 21×21 targets, rounded). Ordinary melee stays at range 1.

| Catalogue unit | `attackKind` | Compact `attackRange` (v1 dev) | Compact `acquisitionRange` | Fine grid (E02.9 + E06.1) |
|---|---:|---:|---:|---|
| guard, raider, lightCav, heavyCav, ram | melee | 1 | 3 | 1 / 5 |
| pikeman | melee | 2 | 3 | 2 / 5 |
| skirmisher | ranged | 2 | 3 | 3 / 5 |
| archer, horseArcher | ranged | 4 | 7 | 6 / 11 |
| crossbow | ranged | 5 | 7 | 8 / 12 |
| longbow | ranged | 6 | 7 | 9 / 13 |
| ballista | ranged | 8 | 7 | 12 / 15 |
| catapult | ranged | 9 | 7 | 14 / 17 |

Fine-grid values are applied in `fullMapDevelopmentConfig()` via `applyFineGridUnitAttackRanges()`. Compact values remain in `balance.ts` for parcel fixtures and `unitAttackRangesDevelopmentConfig()`.

## Historical configuration

Documents without `attackKind`, `attackRange` and `acquisitionRange` remain valid unless `combatRules` is `procedural-combat:unit-attack-ranges-v1`. The three fields must appear together or not at all. Serialization never injects defaults into stored bodies.

When those fields are omitted and the versioned rules are not active, the resolver uses legacy defaults at runtime only: melee reach 1 and peel radius from `engageRange` / `rangedEngageRange` by role. Fingerprints of historical bodies are unchanged.

## Hunt versus acquisition

| Layer | Radius | LOS |
|---|---|---|
| Hunt strategic target | Full battlefield diagonal | Optional (hunt ignores building LOS for pursuit) |
| Local acquisition / peel | `acquisitionRange` | Required for non-hunt peel; hunt uses acquisition for strikes and peel checks |

Hunt units march toward globally visible foes when they cannot strike yet. Immediate attacks use strike eligibility, not acquisition radius alone. Slot/peel checks still use local `acquisitionRange`.

## Geometry

Helpers live in `src/battlefield/attack/`. Footprints are arrays of occupied cells; single-cell units pass one cell. The battle grid reuses a single occupancy view object in combat hot paths.

- Melee range 1: orthogonal adjacency only.
- Extended melee: cardinal line across vacant intermediates; hard tiles and intervening **enemy** units block; friendly units do not block (pikemen may strike from behind allied infantry).
- Ranged: each candidate **occupied** footprint cell must satisfy both squared distance within `attackRange` and `checkRangedEligibility`. `findRangedBuildingTargetInRange` enforces both during planning and resolution. Siege-role units prefer buildings with lower siege-flow distance before breaking distance ties.

## Playback

When replaying a fight under this rules version, each `GridFrame` may include `attacks` with short melee or ranged segment indicators. Visuals are not simulation inputs.

## Benchmarks

Command: `npm test -- --maxWorkers=1 --mode bench --silent=false src/sim/unitAttackRanges.bench.ts`

Each row resolves a **25s** fight (`tick` 0.05 → **500** ticks) on a **54×21** full-map field (`21 + 12 + 21`, `minHeight` 21, neutral gap 12). Attack-range rows use `fullMapDevelopmentConfig()` / `procedural-combat:full-map-v2-attack-ranges-v1`. The baseline is the same geometry, production intervals, terrain mix, seeds, and duration with `fullMapV2CombatDevelopmentConfig()` / `procedural-combat:full-map-v2` (only combat rules differ). Cities come from reproducible procedural-rival profiles per scenario. **Two** warmup resolves plus **five** measured runs; table values are medians (cloud agent VM, Dec 2026).

| Scenario | Headless ms | ms / tick | Targeting ms | Targeting calls | Replay ms | Baseline headless ms | Baseline targeting ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| melee-heavy | 28.4 | 0.057 | 2.0 | 3 529 | 53.7 | 32.4 | 1.4 |
| ranged-heavy | 3.3 | 0.007 | 0.01 | 40 | 5.4 | 2.3 | 0.01 |
| mixed | 42.3 | 0.085 | 5.8 | 11 183 | 75.6 | 72.8 | 3.0 |
| forest-heavy | 121.4 | 0.243 | 11.7 | 12 318 | 218.6 | 107.0 | 9.2 |
| siege | 27.9 | 0.056 | 1.1 | 2 640 | 37.1 | 24.2 | 0.4 |
| congestion-heavy | 94.8 | 0.190 | 5.3 | 9 993 | 153.1 | 56.7 | 3.2 |

Unit ranged LOS meters read **0** in this pass because these short rival fixtures did not emit recorded unit ranged strikes within 25s (tower-only LOS may still run). An earlier grass `12×14` bench (pre-optimization) reported congestion-heavy **931.9** ms headless with **326.8** ms targeting and **95 862** LOS checks; the targeted hot-path work below removed most of that overhead on comparable stress.

### Targeting optimizations (effective)

- Squared cell-distance prefilter before full strike eligibility in `nearestStrikeableFoe`.
- Per-planning-group strikeability cache on the procedural grid, reset when movement distance groups advance or before `assignAttackSlots`.
- Skip redundant `canStrikeEnemyUnit` in `planEngage` when the strike came from `nearestStrikeableFoe` under versioned rules.
- Read `attackRange` / `attackKind` from the live unit in strike checks instead of repeated `unitCombatStats` lookups.
- Skip `attackFlashes` recording on procedural grids during headless resolves (`grid.replay` only).

Determinism: `unitAttackRanges.test.ts` repeats headless resolves and the hunt geometry fixture asserts distance, LOS, target identity, and damage.

## Hunt targeting (versioned)

Immediate strikes use `nearestStrikeableFoe`, which applies full ranged/melee damage rules (including procedural LOS). Hunt pursuit prefers visible foes within `acquisitionRange` (also using ranged terrain LOS for ranged units), then falls back to the full-map hunt radius without LOS. A nearer obstructed enemy therefore does not block movement toward a farther visible target or a legal ranged shot when range and LOS allow it.

## E02.9 integration

Grid size and footprint scaling are owned by E02.9. After that epic merges, rescale the documented 21×21 target column into `attackRange` only; acquisition, damage, cooldown and HP stay unchanged unless a separate balance pass says otherwise.