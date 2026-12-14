# E02.9 revised discrete grid resolution

Parent issue [#4](https://github.com/RedVeil/backpack-clash/issues/4). The procedural-play route (`/?procedural-play=1`) loads `sandMovementDevelopmentConfig()` (E02.9 geography plus E06.1d movement). `fullMapDevelopmentConfig()` remains the flow-field comparison document. Historical E02.8 settings remain as `fullMapV1DevelopmentConfig()`.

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

Land pricing (v2 provisional): `2 + floor(acquired / 12)` gold per tile. Forest clearing: **5** gold per cell on v2 (each cell is ~1/2.25 the v1 physical area; v1 stays **10**).

### Land cost at equivalent physical expansion (~2.25× tile count)

Cumulative gold to buy tiles from zero acquired (provisional models):

| Original (v1) cells | Revised (v2) cells | v1 total gold | v2 total gold | v2 / v1 |
| ---: | ---: | ---: | ---: | ---: |
| 5 | 11 | 20 | 22 | 1.10 |
| 10 | 23 | 50 | 57 | 1.14 |
| 20 | 45 | 140 | 153 | 1.09 |
| 40 | 90 | 440 | 474 | 1.08 |
| 80 | 180 | 1520 | 1620 | 1.07 |

v2 is modestly more expensive at every step (~7–14%); finer tiles and a gentler step curve do not fully offset the extra purchases.

Parcel-tier starting configurations for the revised catalogue use 2×3, 3×3 and 3×4 construction rectangles.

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

Occupied-cell counts. Walls stay 1×1. Effects unchanged unless noted (tower range only). Irregular families target ~2.25× compact area.

| Kind / family | Compact | Revised | Compact cells | Revised cells |
| --- | --- | --- | ---: | ---: |
| keep | 4×4 | 6×6 | 16 | 36 |
| wall | 1×1 | 1×1 | 1 | 1 |
| farm, market, magic tower, temple families | 2×2 | 3×3 | 4 | 9 |
| smithy family | 1×2 | 2×3 | 2 | 6 |
| archery, stables families | 2×3 | 3×4 | 6 | 12 |
| barracks family (L + E output) | 4 | 9 | 4 | 9 |
| workshop family (T + S output) | 4 | 9 | 4 | 9 |
| tower family (cross) | 5 | 11 | 5 | 11 |
| academy (S) | 4 | 9 | 4 | 9 |

Balance note: larger footprints add placement pressure and expose more tower surface without a matching HP change; scripted rival `no-legal-layout` failures rise on random starts (see `fullMap.test.ts`).

## Benchmark (measured 2026-12-11, Node 22, Xeon pod)

Command: `npm test -- --maxWorkers=1 --mode full-map-bench --silent=false src/sim/fullMap.bench.ts`

Median p50 / p95 milliseconds per battle sample (15 prepared fights per scenario when available):

| Stage | Metric | Parcel | Full map v1 | Full map v2 |
| --- | --- | ---: | ---: | ---: |
| Early | Preparation | 2.0 / 2.9 | 1.6 / 3.1 | 2.5 / 3.6 |
| Early | Movement topology | 0.08 / 0.18 | 0.06 / 0.12 | 0.11 / 0.16 |
| Early | Flow-field generation | 10.1 / 22.3 | 18.7 / 19.0 | 28.3 / 29.2 |
| Early | Headless combat | 25.2 / 40.4 | 44.3 / 48.8 | 51.6 / 52.7 |
| Early | Replay generation | 40.4 / 56.2 | 69.7 / 71.2 | 76.7 / 79.3 |
| Early | Replay frames (median) | 788–1501 | 1501 | 1287 |
| Mid | Headless combat | 21.4 / 37.7 | 37.8 / 45.6 | 19.2 / 20.6 |
| Mid | Replay generation | 30.1 / 50.1 | 57.0 / 73.8 | 35.5 / 37.5 |
| Late | Headless combat | 33.2 / 64.4 | 62.5 / 72.4 | 72.1 / 74.4 |
| Late | Replay generation | 43.8 / 102.1 | 161.2 / 186.8 | 135.9 / 148.4 |

Per-tick cost scales with replay frame count; v2 early fights run longer in wall-clock time mainly through flow-field work and frame count, while v2 mid shows fewer flow-field rebuilds than v1 late.

Phabricator-style render timing from E02.8 is not re-run here; integration tests cover the procedural-play shell.

## Verification

- `src/sim/fullMapV1.test.ts` — fingerprint, v1 generation, 36×14 preparation, record/replay fixture.
- `src/sim/fullMap.test.ts` — v2 sweep, pricing, symmetry, early farm placement.
- `src/config/revisedGrid.test.ts` — footprints, anchors, forest-clearing split.
- `src/sim/landPricingComparison.test.ts` — cumulative cost table above.