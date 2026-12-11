# E02.9 revised discrete grid resolution

Parent issue [#4](https://github.com/RedVeil/backpack-clash/issues/4). The procedural-play route (`/?procedural-play=1`) loads `fullMapDevelopmentConfig()` (E02.9). Historical E02.8 settings remain as `fullMapV1DevelopmentConfig()`.

## Versions

| Artifact | E02.8 (v1) | E02.9 (v2) |
| --- | --- | --- |
| Full-map config | `full-map:v1` | `full-map:v2` |
| Combat rules id | `procedural-combat:full-map-v1` | `procedural-combat:full-map-v2` |
| Battlefield generator | `battlefield:full-map-v1` | `battlefield:full-map-v2` |
| Building catalogue | compact (`compactCatalogue.ts`) | revised (`revisedGridCatalogue.ts`) |

Snapshots and replays keep the version recorded with the run. v1 geometry is not reinterpreted with v2 footprints.

## Map (development defaults)

| Setting | E02.8 | E02.9 |
| --- | ---: | ---: |
| Purchasable area per player | 14×14 | 21×21 |
| Neutral half per player | 4×14 | 6×21 |
| Assembled battlefield | 36×14 | 54×21 |
| Starting owned tiles | 48–64 | 108–144 |
| HQ grass reservation | 4×4 | 6×6 |

Land pricing (v2 provisional): `2 + floor(acquired / 12)` gold per tile; forest clearing cost 15 gold (was 10). Parcel-tier starting configurations for the revised catalogue use 2×3, 3×3 and 3×4 construction rectangles.

Terrain cluster sizes (v2 land / neutral): forest 7–18 / 7–14, rock 5–11 / 5–9, water 5–11 / 5–11, fertile 7–18, mineral 5–11. Neutral grass share stays 70–80%.

## Spatial scaling (~1.5×, v2 development document only)

| Parameter | Shipped / v1 dev | E02.9 dev | Rounding |
| --- | ---: | ---: | --- |
| `fight.engageRange` | 3 | 5 | round(3×1.5) |
| `fight.rangedEngageRange` | 7 | 11 | round(7×1.5) |
| `fight.meleeRange` | 2.5 | 3.75 | exact |
| `fight.towerNeutralReach` | 2 | 3 | round(2×1.5) |
| Unit `speed` | shipped values | ×1.5 each | two decimal places |
| Tower `range` (buildings) | shipped values | ×1.5 each | per-tower `Math.round` |

HP, damage, costs, production, spawn rates and non-range combat fields are unchanged. Unit attack-range behaviour remains E06.1.

## Footprint catalogue (compact → revised)

Occupied-cell counts. Walls stay 1×1. Effects unchanged unless noted (tower range only).

| Kind / family | Compact | Revised | Compact cells | Revised cells |
| --- | --- | --- | ---: | ---: |
| keep | 4×4 | 6×6 | 16 | 36 |
| wall | 1×1 | 1×1 | 1 | 1 |
| farm, market, magic tower, temple families | 2×2 | 3×3 | 4 | 9 |
| smithy family | 1×2 | 2×3 | 2 | 6 |
| archery, stables families | 2×3 | 3×4 | 6 | 12 |
| barracks family (L) | 4 cells + E output | 5 cells + E output | 4 | 5 |
| workshop family (T) | 4 cells + S output | 7 cells + S output | 4 | 7 |
| tower family (cross) | 5 cells | 8 cells | 5 | 8 |
| academy (S) | 4 cells | 8 cells | 4 | 8 |

Balance note: larger footprints add placement pressure and expose more tower surface without a matching HP change; expect more open-lane pressure until economy or HP is retuned.

## Verification

- `src/config/revisedGrid.test.ts` — catalogue validation, rotation anchors, v1 preservation.
- `src/sim/fullMap.test.ts` — 1,000-map sweep, purchases, replay fingerprints, pairing.
- Benchmark: `npm test -- --maxWorkers=1 --mode full-map-bench --silent=false src/sim/fullMap.bench.ts` compares parcel, full-map v1 and v2.