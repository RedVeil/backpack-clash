# Unit attack ranges · E06.1

Prepared procedural combat opts into unit attack ranges through:

| Rules id | Use |
|---|---|
| `procedural-combat:unit-attack-ranges-v1` | Isolated E06.1 regression on historical E02.8 full-map v1 (`unitAttackRangesDevelopmentConfig()`). |
| `procedural-combat:full-map-v2-attack-ranges-v1` | E02.9 revised grid **plus** E06.1 (`fullMapDevelopmentConfig()`, procedural-play route). |

Legacy lane combat, `procedural-combat:v1`, `procedural-combat:full-map-v1`, and `procedural-combat:full-map-v2` keep the prior melee gate and acquisition radii (`fullMapV2CombatDevelopmentConfig()` for v2-only historical benchmarks).

## Configuration

Each unit entry in the balance document carries:

| Field | Meaning |
|---|---|
| `attackKind` | `melee` or `ranged`. Damage eligibility follows this flag, not role alone. |
| `attackRange` | Logical cells of damage reach. Melee uses cardinal Manhattan reach; ranged uses inclusive squared Euclidean distance between occupied cells. |
| `acquisitionRange` | Independent peel / hunt acquisition radius in tiles. |

Fingerprints include these fields. The shipped `balance.ts` values below are provisional for the current 14×14 purchasable grid (ranged distances are roughly two-thirds of the eventual 21×21 targets, rounded). Ordinary melee stays at range 1.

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

Measured on the cloud agent VM with `MODE=bench npx vitest run --mode bench src/sim/unitAttackRanges.bench.ts`. Each row resolves a **25s** fight (`tick` 0.05 → **500** ticks) on a grass procedural fixture under `procedural-combat:unit-attack-ranges-v1`, with the same fixture under `procedural-combat:v1` as baseline. One warmup resolve plus **three** measured runs; table values are medians.

| Scenario | Headless ms | ms / tick | Targeting ms | Targeting calls | LOS ms | LOS calls | Unit ranged shots | Replay ms | Baseline headless ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| melee-heavy | 438.2 | 0.876 | 77.6 | 18 980 | 0 | 0 | 0 | 869.2 | 65.8 |
| ranged-heavy | 468.2 | 0.936 | 128.2 | 14 626 | 85.6 | 78 734 | 318 | 906.2 | 78.4 |
| mixed | 60.1 | 0.120 | 15.9 | 10 244 | 2.1 | 3 081 | 12 | 96.2 | 84.3 |
| forest-heavy | 212.2 | 0.424 | 69.0 | 10 906 | 52.8 | 60 616 | 386 | 381.3 | 56.8 |
| siege | 42.2 | 0.084 | 0 | 0 | 0 | 0 | 0 | 69.2 | 18.9 |
| congestion-heavy | 931.9 | 1.864 | 326.8 | 30 474 | 111.5 | 95 862 | 386 | 1 893.0 | 173.0 |

**Remaining limits.** Melee-heavy and congestion-heavy regressions versus `procedural-combat:v1` are dominated by extra per-tick targeting (`nearestStrikeableFoe`, acquisition scans, and strike revalidation) on top of the same movement topology; no additional movement-cost allocation was isolated in this pass. Ranged LOS metering now includes unit strikes (not only towers). Replay median cost scales with `attackFlashes` emission under the versioned rules.

## Hunt targeting (versioned)

Immediate strikes use `nearestStrikeableFoe`, which applies full ranged/melee damage rules (including procedural LOS). Hunt pursuit prefers visible foes within `acquisitionRange` (also using ranged terrain LOS for ranged units), then falls back to the full-map hunt radius without LOS. A nearer obstructed enemy therefore does not block movement toward a farther visible target or a legal ranged shot when range and LOS allow it.

## E02.9 integration

Grid size and footprint scaling are owned by E02.9. After that epic merges, rescale the documented 21×21 target column into `attackRange` only; acquisition, damage, cooldown and HP stay unchanged unless a separate balance pass says otherwise.