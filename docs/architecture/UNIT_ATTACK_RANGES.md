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

## Geometry

Helpers live in `src/battlefield/attack/`. Footprints are arrays of occupied cells; single-cell units pass one cell. The resolver does not allocate new footprint buffers per tick.

- Melee: minimum Manhattan pair must admit a cardinal segment with every strictly intermediate tile occupied by a living unit and no hard obstruction tile (buildings, impassable terrain).
- Ranged: minimum squared cell distance must be within `attackRange`, then prepared battles reuse `checkRangedEligibility` from `src/battlefield/ranged/`. Building damage picks a visible footprint cell via `findRangedBuildingTarget`.

## Playback

When replaying a fight under this rules version, each `GridFrame` may include `attacks` with short melee or ranged segment indicators. Visuals are not simulation inputs.

## E02.9 integration

Grid size and footprint scaling are owned by E02.9. After that epic merges, rescale the documented 21×21 target column into `attackRange` only; acquisition, damage, cooldown and HP stay unchanged unless a separate balance pass says otherwise.