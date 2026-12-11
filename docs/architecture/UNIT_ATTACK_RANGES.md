# Unit attack ranges · E06.1

Prepared procedural combat can opt into `procedural-combat:unit-attack-ranges-v1` via `territory.battlefield.combatRules`. Legacy lane combat, `procedural-combat:v1` and `procedural-combat:full-map-v1` keep the prior melee gate and acquisition radii.

## Configuration

Each unit entry in the balance document carries:

| Field | Meaning |
|---|---|
| `attackKind` | `melee` or `ranged`. Damage eligibility follows this flag, not role alone. |
| `attackRange` | Logical cells of damage reach. Melee uses cardinal Manhattan reach; ranged uses inclusive squared Euclidean distance between occupied cells. |
| `acquisitionRange` | Independent peel / hunt acquisition radius in tiles. |

Fingerprints include these fields. The shipped `balance.ts` values below are provisional for the current 14×14 purchasable grid (ranged distances are roughly two-thirds of the eventual 21×21 targets, rounded). Ordinary melee stays at range 1.

| Catalogue unit | `attackKind` | `attackRange` | `acquisitionRange` | 21×21 target (integration) |
|---|---:|---:|---:|---:|
| guard, raider, lightCav, heavyCav, ram | melee | 1 | 3 | 1 |
| pikeman | melee | 2 | 3 | 2 |
| skirmisher | ranged | 2 | 3 | 3 |
| archer, horseArcher | ranged | 4 | 7 | 6 |
| crossbow | ranged | 5 | 7 | 8 |
| longbow | ranged | 6 | 7 | 9 |
| ballista | ranged | 8 | 7 | 12 |
| catapult | ranged | 9 | 7 | 14 |

Development entry point: `unitAttackRangesDevelopmentConfig()` in `src/config/proceduralDev.ts`.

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

Measured on the cloud agent VM with `npx vitest run --mode bench src/sim/unitAttackRanges.bench.ts`. Each row resolves a **25s** fight (`tick` 0.05 → **500** ticks) on a grass procedural fixture under `procedural-combat:unit-attack-ranges-v1`, with the same fixture under `procedural-combat:v1` as baseline. Times are wall-clock milliseconds from `performance.now()`.

| Scenario | Headless ms | ms / tick | Targeting ms | Targeting calls | LOS ms | LOS calls | Ranged shots | Replay ms | Baseline headless ms | Baseline ms / tick |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| melee-heavy | 372.3 | 0.745 | 24.8 | 18 980 | 0* | 0* | 0 | 485.8 | 118.1 | 0.236 |
| ranged-heavy | 185.2 | 0.370 | 10.3 | 14 626 | 0* | 0* | 0 | 200.0 | 321.0 | 0.642 |
| mixed | 162.4 | 0.325 | 4.5 | 11 861 | 0* | 0* | 0 | 157.5 | 147.6 | 0.295 |
| forest-heavy | 75.3 | 0.151 | 6.1 | 10 906 | 0* | 0* | 0 | 103.3 | 94.9 | 0.190 |
| siege | 40.7 | 0.081 | 0 | 0 | 0* | 0* | 0 | 71.2 | 36.2 | 0.072 |
| congestion-heavy | 278.4 | 0.557 | 37.1 | 29 564 | 0* | 0* | 0 | 503.3 | 494.6 | 0.989 |

\*LOS milliseconds and call counts come from the ranged audit meter (`observation.meter.ranged`). These short fixtures reported **zero** tower-style ranged shots in the meter, so LOS accounting stayed at 0 even though unit ranged strikes still consult terrain/building LOS. Use longer siege or tower-heavy fixtures for non-zero LOS meter totals.

## Hunt targeting (versioned)

Immediate strikes use `nearestStrikeableFoe`, which applies full ranged/melee damage rules (including procedural LOS). Hunt pursuit prefers visible foes within `acquisitionRange` (also using ranged terrain LOS for ranged units), then falls back to the full-map hunt radius without LOS. A nearer obstructed enemy therefore does not block movement toward a farther visible target or a legal ranged shot when range and LOS allow it.

## E02.9 integration

Grid size and footprint scaling are owned by E02.9. After that epic merges, rescale the documented 21×21 target column into `attackRange` only; acquisition, damage, cooldown and HP stay unchanged unless a separate balance pass says otherwise.