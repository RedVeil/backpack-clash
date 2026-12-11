# E02.8 persistent full-map territory

The development route `/?procedural-play=1` uses E02.9 full-map rules (`full-map:v2`). E02.8 (`full-map:v1`) remains in `fullMapV1DevelopmentConfig()` for benchmarks and historical compatibility. See [REVISED_GRID](REVISED_GRID.md). The parcel generators, market, variable field assembly, fixture routes and historical combat remain available under their original rules. The shipped square-city route retains its original configuration and simulation. Parent issue [#4](https://github.com/RedVeil/backpack-clash/issues/4).

## Generation and coordinates

Each local map starts at `(0, 0)`. East faces the opponent. The purchasable rectangle occupies the first `width` columns and the neutral half occupies the next `neutralWidth` columns. Each coordinate maps to one row-major terrain code. A second row-major string covers the purchasable rectangle with codes for locked, initially owned and acquired tiles. Acquisitions can change only that second string and the acquired count. Forest clearing updates terrain at an owned coordinate under the existing terrain table.

The generator uses the existing compact shape carve, starting-area composition and construction checks, integer terrain allocator and seeded orthogonal cluster growth. It carves a starting shape near the home edge, centres it vertically and reserves its central buildable rectangle as grass. It paints the full purchasable rectangle in one pass. Clusters can cross the ownership boundary. Each allocated non-grass group has a feasible integer size and grows orthogonally without merging into an existing group of the same kind within that region. Grass fills the remaining cells. The neutral half uses its own derived random stream, composition and cluster bounds.

A valid map has a connected traversable area that reaches a majority of seam rows. Any two equal-height generated halves therefore share at least one open crossing. The generator spends a bounded attempt on any failed constraint and returns a typed generation error when it exhausts the budget. There are no painted corridors. A battle also tests route redundancy, deployment endpoints and routes to headquarters, so a connected seam alone does not guarantee a compatible pairing.

## Development configuration

The schema 2 configuration accepts a `territory.fullMap` section with version `full-map:v1`. It participates in the normal configuration fingerprint. The corresponding combat rules id is `procedural-combat:full-map-v1`. Dimensions, composition weights and bounds, component sizes, attempt budget, price steps and free unlocks per reward are configurable. The existing small-start configuration supplies the 48–64 tile range, 4×4 headquarters and at least 65% buildable starting land. The same composition bounds and 65% buildability floor apply across the full purchasable rectangle.

| Setting | Development default |
| --- | --- |
| Purchasable area | 14×14 per side |
| Neutral half | 4×14 per side |
| Assembled battlefield | 36×14 |
| Full-region terrain share | Grass 45–80%, forest 5–25%, rock and water each 0–10% and jointly 0–15%, fertile 0–20%, mineral 0–10% |
| Full-region component size | Forest 3–8, rock 2–5, water 2–5, fertile 3–8, mineral 2–5 |
| Neutral terrain share | Grass 70–80%, forest 10–20%, rock and water each 0–10% |
| Neutral component size | Forest 3–6, rock 2–4, water 2–5 |
| Map attempts | 128 |
| Disjoint battle routes | 2, using existing battlefield route settings |
| Tile price | `4 + floor(acquired / 5) × 2` gold |
| Land reward credits | 0 per grant until reward selection is available |

## Buying and building

`buyTile` accepts a coordinate and the price the caller expects. The shared command verifies the editable phase, map bounds, region, ownership, orthogonal adjacency, current price and gold. Acquisition is permanent and accepts obstructed terrain. A trusted reward hook can grant a configurable number of free selections. The player chooses each tile through the same command, and a free selection increments the acquired count. The E07 reward selection flow and durable in-progress run saves are deferred.

Building footprints and military outputs continue through existing validation. Construction and forest clearing require owned tiles. Military buildings deploy from their actual outputs, and deployed units can enter passable locked or neutral terrain. Scripted rivals use the same map generator, recipes, command prices and placement rules. When a recipe needs space, the rival can unlock frontier tiles while reserving enough gold for its recipe.

The bottom Land category exposes the price, acquired count and purchases until the next increase. The purchase tool highlights frontier tiles and previews terrain and price. The build camera starts around owned land and nearby expansion. **Fit full map** frames the complete map. Purchases preserve camera zoom and centre. The existing terrain sidebar describes ownership and the terrain interactions.

## Battle and persistence

The battlefield projects both entire maps, including locked terrain and each side's neutral half. It reflects opponent coordinates and facing using the existing projection. The terrain and ownership layers are independent. The movement topology and ranged traversal read terrain and actual building occupancy. Ownership is irrelevant to path costs. Route validation distinguishes permanent terrain from tactical obstruction. Failed preparations leave both maps untouched and opponent selection can try another candidate.

City snapshot schema 3 records terrain and ownership strings, dimensions, starting and acquired counts, map seed and version, and exact buildings. It participates in canonical content hashing. The battle record stores the fixed-map assembly version, dimensions and projected field digest. Replay reconstructs from both stored maps and verifies the exact projected geometry and recorded outcome. Snapshot Explorer draws owned, locked and neutral tiles for both recorded participants. Schema 1 and schema 2 content and historical battle versions retain their original interpretation.

## Verification

The generation sweep used 1,000 seeds and checked starting size and connectivity, ordinary grass under the headquarters, full and neutral composition, and every non-grass component against its configured range. All 1,000 generated successfully. 469 passed on their first attempt, the mean was 2.14 attempts and the maximum was 11. Neutral grass ranged from 71.4% to 78.6%. A non-grass group crossed the ownership boundary on 993 maps. The sweep recorded 7.8 ms mean and 40.7 ms p95 for a map under concurrent verification load.

All 500 independent headquarters-only pairings passed preparation. In 100 independent pairing attempts using the mixed and military recipes, 94 produced two legal cities and passed preparation. Six attempts could not fit the requested rival recipe under its build budget. No prepared pair was rejected for natural terrain in either sample. Four built matchups exercised side swaps and replay-frame symmetry with units entering locked territory. A deliberately blocked seam returned a permanent-terrain failure without modifying the maps.

Chromium used the actual development route with seed `mulberry32-1:2`. It exercised New run, terrain legend and full-map fit, five adjacent purchases, the 4-to-6 gold price step, a wall on acquired land, rejected placements and purchases, Ready and Continue. Ten player units spawned and replay frames showed them traversing locked terrain. The next build held the exact map and ownership. Snapshot Explorer displayed both cities and reconstructed the 36×14 replay. The browser reported no console errors.

[Land tool](media/e02-8-land.png) · [Combat](media/e02-8-battle.png) · [Snapshot Explorer](media/e02-8-explorer.png)

## Performance comparison

Run `npm test -- --maxWorkers=1 --mode full-map-bench --silent=false src/sim/fullMap.bench.ts` to measure the historical E02.7 parcel path and the E02.8 full-map path. The sample used 15 prepared fights per scenario on Node 24.22.3 and AMD EPYC 7763. Both versions used the compact catalogue and the same recipes with 3, 5, or 8 buildings per side. Early and mid used city seeds 1 and 2. The full-map late fixture used seeds 3 and 4 to fit both legal recipes. Late acquisitions were 43/44 for E02.7 and 38/38 for E02.8. The results include work from the maps, the fight trajectories and concurrent verification load.

| Median per battle, milliseconds | Early parcel → full | Mid parcel → full | Late parcel → full |
| --- | ---: | ---: | ---: |
| Battlefield preparation | 13.04 → 7.55 | 7.04 → 3.73 | 8.54 → 6.32 |
| Movement topology setup | 0.12 → 0.16 | 0.13 → 0.13 | 0.20 → 0.15 |
| Flow-field generation | 62.23 → 127.12 | 60.91 → 63.08 | 146.93 → 2.04 |
| Headless combat | 199.78 → 319.44 | 114.72 → 176.69 | 248.91 → 346.84 |
| Combat with replay generation | 385.07 → 472.57 | 166.99 → 252.36 | 300.54 → 952.41 |

Parcel battlefields were 23–27×12, 24–28×13 and 30–34×18 by stage. The full battlefield was 36×14 at every stage. Median replay frame counts were 788→1,501, 724→848 and 575→1,501. In the full-map late fixture, fewer flow fields were rebuilt while the longer fight produced more replay frames. Early and late timings include that difference in fight lifetime.

| City snapshot bytes per participant | E02.7 parcel | E02.8 full map |
| --- | ---: | ---: |
| Early | 1,249 / 1,316 | 1,526 / 1,526 |
| Mid | 1,835 / 1,811 | 1,828 / 1,826 |
| Late | 2,982 / 2,770 | 2,343 / 2,333 |

Chromium render timing measured CPU work in `TerritoryRenderer.render`, with 40 warmups and 40 batches of 20 redraws. It covers composing Phaser draw commands and labels. GPU presentation is outside this measurement.

| Build map redraw, milliseconds p50 / p95 | E02.7 parcel | E02.8 full map |
| --- | ---: | ---: |
| Early | 0.66 / 2.83 | 1.48 / 3.96 |
| Mid | 1.01 / 4.01 | 1.16 / 4.16 |
| Late | 3.44 / 8.28 | 2.93 / 5.43 |
