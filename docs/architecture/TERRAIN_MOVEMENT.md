# Terrain movement and pathfinding · E02.5c

The headless movement module lives in `src/battlefield/movement/`. It takes the immutable E02.5a battlefield and the validated terrain table, and builds the four existing building-directed fields in world space. The E02.5e.2 development resolver uses these fields. Opted-in combat and field inspection use this movement module. [Activation](PROCEDURAL_COMBAT.md) [Movement integration](TERRAIN_COMBAT.md) · [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Interface

| API | Contract |
|---|---|
| `createTerrainMovement(battlefield, table, { smashBreakCost, avoidBreakCost })` | One instance per battle. Snapshots terrain travel costs and config, and prepares orthogonal neighbor indices. Construct a new instance when terrain, geometry, or movement costs change. Terrain may come from parcels, gap fill, or E02.5b assignments. |
| `updateTopology(revision, buildings)` | Publishes a complete living-building occupancy snapshot. Each entry gives `side`, `kind`, `alive`, `lootTarget`, and an iterable of world footprint indices. Dead entries are ignored. Advance a caller-owned nonnegative integer revision when the snapshot changes. Repeating the revision performs no work. A stale revision or invalid, empty, or overlapping living footprint throws before replacing the published topology. |
| `flow(kind, side, contactMask?)` | Returns a field for the moving side. The mask has one byte per world tile and a nonzero byte means blocked for contact searches. Supply the appropriate mask for each side. Before publishing buildings, fields have no goals. |
| `canStandAt(index)` | Checks terrain and living-building occupancy. Use it for physical destinations, spawning and attack-slot candidates, then check unit claims separately. Out-of-range indices return false. |
| `stepBudgetCost(index)` / `speedModifierAt(index)` | The base-speed budget to leave a world tile and its reciprocal effective speed modifier. For blocked or out-of-range terrain, these return `undefined` and zero, respectively. They describe terrain independently of buildings. |
| `costScale` / `FLOW_UNREACHABLE` | Divide a finite distance by the instance's scale to convert to normal-speed tile budget. The explicit unreachable sentinel is `1_000_000_000`. |

`FlowField` provides `Int32Array dist` and the four `Int16Array` coordinate arrays `nextX`, `nextY`, `aroundX`, and `aroundY`, in E02.5a row-major index order. Goals have distance zero. Missing hints have coordinates `(-1, -1)`. Arrays are borrowed read-only views, with storage reused on later builds of the same slot. Copy any fields retained for diagnostics or replay. Convert city-local footprints and outputs, including negative coordinates, with the E02.5a transforms before obtaining world indices. [Battlefield assembly and indexing](BATTLEFIELD.md)

## Legacy field audit and terrain rules

| Layer | Goals and building policy | Terrain and congestion |
|---|---|---|
| Rush | Enemy keep footprint. Other buildings are hard blocks. The combat caller switches sealed Rush to Smash for that unit. | Forest carries a travel cost. Permanent obstacles can seal either field. Rush itself uses static terrain and building topology. |
| Smash | Enemy keep footprint. Other enemy buildings can appear on a route at the configured Smash break cost. Friendly buildings block. | The contact mask applies to the directed search, with a clean field for the settled phase. Combat attacks a routed building from an adjacent orthogonal tile. |
| Siege | Every living enemy footprint is a terminal goal. Friendly buildings block. The live caller also uses Siege for eligible Hunt units after enemy units are gone. | Terrain applies up to the selected target. Unit congestion stays with the movement resolver. |
| Loot | Eligible enemy loot footprints are terminal goals. Other enemy buildings use the configured avoid-break cost, and friendly buildings block. The caller supplies the existing loot eligibility based on building role and raid loot. | The field is static while loot targets exist. With no living loot target it directly returns Smash, including the requested contact variant. |

Rock and water are impassable under the approved table, including when an occupancy snapshot claims the same index. Grass and the unowned grass of city gaps have ordinary speed. Forest, fertile soil, and mineral deposits use the terrain adapters and the supplied table. The routable footprint of a target is an attack endpoint. Physical movement always checks `canStandAt` before a unit steps onto a world tile.

### Cost model and step budget

The legacy reverse Dijkstra adds the cost of the predecessor cell that the forward step **leaves**. E02.5c preserves the convention. With scale `S` and configured speed fraction `m`, the departure cost in a free tile is `ceil(S / m)`. Entry has no separate charge. A goal pays zero because the route ends there. For an enemy building used as a through-route, add `S × (configuredBreakCost − 1)` to the terrain departure cost. This preserves the old grass value and keeps the building penalty independent of the terrain speed. The building surcharge represents routing preference and never enters the unit's movement budget.

During an eligible movement tick, add `unit.speed × tick` once in normal-speed budget units. Use `stepBudgetCost(from)` for both the affordability check and the debit on an accepted move. Keep the remainder in the same units when a unit crosses into another terrain type. A step from grass into forest spends grass budget. The next step out of the forest spends forest budget. A rejected move keeps its accrued budget as in the legacy resolver. Use the departure budget for all move sources, including attack-slot steps, engagement steps, congestion fallback and swaps. Multiplying the tick gain by the terrain modifier as well would charge the slowdown twice.

When all traversable tiles have ordinary speed, the scale is 1 and distances have the legacy units. On mixed terrain the scale is at most 1024. It can decrease to fit the Int32 field's sentinel. The effective duration rounds up by less than one fixed-point unit, `1 / S` of a normal tile. The upper bound is conservative. A simple route has at most `cells − 1` paid departures, and each is bounded by the slowest present terrain plus the larger building surcharge. If the combination cannot fit even at scale 1, construction throws a `RangeError`. This can reject an extremely slow modifier that passes terrain table validation or a break cost configured against a smaller legacy lane. Validate the actual assembled geometry before activating a procedural battle.

### Direction, attack slots, and congestion

The search seeds every traversable goal cell. A contact mask excludes non-goal cells from the directed graph. Target footprints remain addressable as attack endpoints even if the same bit is set in the contact mask. The legacy writer could suppress the next hint toward a masked goal while retaining a finite distance from that goal. Keeping the goal eligible in both passes avoids that inconsistent state. `canStandAt` still rejects all occupied goal cells.

For equal distance the player scans east, west, south, north. The opponent scans west, east, south, north. The queue computes distances and never chooses directions. Each eligible outgoing edge from a tile has the same departure cost, so comparing the neighbor distances gives the minimum total. When the next step points at a building, `around` supplies the best unoccupied neighbor with a strictly lower distance, with the same tie order and the current field's reachability.

In the live resolver, `assignAttackSlots` claims free orthogonal perimeter tiles, keyed by building side and ID. It sorts units by flow progress and compares candidates by Chebyshev distance, then smaller y, then side-relative x. `planStepToward` also uses Chebyshev and side-relative ties. E02.5e should retain those choices, filter candidates by terrain, and charge the terrain budget for each accepted step. These local heuristics can still favor a nearby obstructed slot or a locally slower route. Changing slot or engagement assignment to route by travel time would require its own gameplay evidence.

Legacy contact masks mark living friendly units on buildings or whose previous Smash step points at a building. Retain that policy and its previous-field read when generating the masks. Equal-distance unit groups still plan together. Claims for one tile cancel, and a move through an occupied unit tile may succeed when that unit also has an accepted move, including a swap. The movement module takes the mask and supplies hints. The combat resolver continues to own unit claims, tie groups, strikes, and attack legality.

## Cache and E02.5e migration

The prepared terrain and neighbor tables live for one instance. Building revisions lazily invalidate field and overlay slots when queried. Each side keeps its last clean Smash and last nonempty contact Smash independently. An unchanged mask matches by content, including when the caller reuses a scratch buffer. Returning to clean Smash requires neither a field copy nor a new Dijkstra when the topology is current. Changes to contact occupancy keep the same cached Smash edge costs. Other fields share a scratch cost table on misses and read neither the mask nor its cache, except for the Loot alias.

The binary heap uses a reusable index buffer and the distance array as its priority lookup. Because a cell's first discovery through a settled neighbor is already optimal under this departure-cost model, each cell enters the heap at most once. The search reuses all output, occupancy scratch, and heap buffers after the requested variants have been initialized. There is no cross-battle cache.

The steps below record the original migration plan. See the [integration and compatibility status](TERRAIN_COMBAT.md).

1. Assemble the battlefield after neutral terrain is decided. Project living footprints and military outputs once, and calculate loot eligibility using the existing resolver rule. Use one movement instance for the match. Retain the legacy paint revision cadence after building deaths and publish projected footprints on those revisions.
2. Replace the embedded flow builders and their slot caches in `fight.ts` with calls to this module. Use the existing shaped lane through the same adapter for legacy replays only after verifying the locked regressions. Pass the selected fields to marching, progress grouping, attack slots, paths, and the field overlay. Keep both directed/contact and settled/clean phases and supply separate side masks.
3. Centralize the duplicated neighbor construction, reverse search and field writing when adopting the adapter. Move the building policy from `src/sim/flowSearch.ts` into the common movement implementation or keep it as the single shared helper. Remove the superseded embedded heap, flow writers, topology caches, and size-only map cache once all their consumers migrate. The compatibility tests provide the comparison while both paths exist.
4. Connect terrain passability and budget to spawning, engagement, movement and attack slots. Carry the exact battlefield into playback/inspection. Re-run the locked whole-fight and side-swap suites. Confirm masked-goal handling against legacy replay requirements and test variable-geometry replays before enabling procedural combat. [Battlefield integration](BATTLEFIELD.md) · [Legacy symmetry](SYMMETRY.md)

## Verification

The focused suite compares all eight opening fields from five live legacy scenarios, checks the Smash debug coordinate arrays directly, and compares weighted distances against a forward-edge Bellman–Ford reference over 32 deterministic layouts. It also checks shallow and steep forest penalties, allowed break routes, building footprints overlapping permanent terrain, explicit unreachable values, cache transitions and failed publishes, independent instances, integer limits and packed coordinates at the assembly ceiling, and reflected routes and around hints on unequal cities with congestion. The [combat integration suite](TERRAIN_COMBAT.md) adds whole-battle checks. Human playtesting remains pending.

### Field benchmark

```sh
node --expose-gc node_modules/vitest/vitest.mjs run --mode movement-bench --disableConsoleIntercept --reporter=default src/battlefield/movement/movement.bench.ts
```

Node 24.22.3, AMD EPYC 9V74 Cloud host. Each pair is p50 / p95 after 20 warmups and 60 measured samples. Synthetic layouts pair the same unequal cities, keeps, farms, destructible frontage and contact masks. The obstacle version adds forest, rock, and water. Assembly is outside the timers. Setup includes preparing movement buffers and publishing initial topology. Cold measures all eight clean field lookups, with live loot targets on both sides.

| Synthetic fixture | Setup ms | Eight cold fields ms | Eight clean hits µs | Eight hits with two stable masks µs | Two changed-mask builds and six hits ms | Destruction and eight rebuilds ms |
|---|---:|---:|---:|---:|---:|---:|
| 23 × 12 grass | 0.031 / 0.073 | 0.246 / 0.405 | 0.110 / 0.453 | 0.779 / 1.245 | 0.055 / 0.096 | 0.233 / 0.396 |
| 23 × 12 obstacles | 0.035 / 0.044 | 0.242 / 0.345 | 0.110 / 0.136 | 0.778 / 1.217 | 0.053 / 0.103 | 0.236 / 0.345 |
| 68 × 30 grass | 0.230 / 0.679 | 1.910 / 2.938 | 0.114 / 0.404 | 5.321 / 7.953 | 0.470 / 0.652 | 1.856 / 2.333 |
| 68 × 30 obstacles | 0.428 / 0.709 | 2.561 / 4.394 | 0.114 / 0.120 | 5.416 / 7.170 | 0.417 / 0.604 | 1.894 / 2.303 |
| 128 × 64 grass | 0.907 / 1.114 | 7.309 / 9.257 | 0.127 / 0.249 | 20.921 / 24.290 | 1.805 / 2.127 | 7.171 / 8.069 |
| 128 × 64 obstacles | 0.878 / 1.471 | 7.908 / 10.114 | 0.125 / 0.507 | 21.557 / 25.135 | 1.769 / 2.181 | 7.688 / 9.810 |

Each stable phase requests eight cached fields per batch iteration, including two mask comparisons in the masked phase. The contact change recomputes two Smash variants and hits six other slots. Destruction advances the building revision and misses all eight clean slots. These workloads give controlled costs per cache outcome. Actual hit rates depend on the combat caller's masks and destruction cadence.

| World | Prepared typed-array bytes | Bytes with eight clean and two contact fields | Additional buffer bytes after warm rebuilds |
|---|---:|---:|---:|
| 23 × 12 | 11,040 | 46,920 | 0 |
| 68 × 30 | 81,600 | 346,800 | 0 |
| 128 × 64 | 327,680 | 1,392,640 | 0 |

The backing-store measurements use Node's `arrayBuffers` counter and agree with 40 bytes per cell prepared and 170 bytes per cell with all ten slots. There are no per-node heap objects. Topology publication still allocates a small building snapshot, and these figures exclude JS object overhead and the battlefield itself. The 576 × 256 assembly ceiling would retain about 23.9 MiB in movement buffers with all slots populated. That figure is a sizing bound. The 128 × 64 fixture is the largest timed case.

| Matched 68 × 30 opening fields | Live legacy ms | Terrain movement ms |
|---|---:|---:|
| quiet-keeps | 1.201 / 1.897 | 1.436 / 2.125 |
| dense-defense | 1.238 / 1.926 | 1.376 / 1.934 |
| destruction-line | 1.707 / 2.264 | 1.868 / 2.247 |

The paired runs use the same all-grass layouts, buildings and costs, alternating execution order. The legacy column sums the existing flow timers after the grid's arrays have been allocated. The module column times the first lookups after setup, including its lazy field allocations. Both use the same Loot fallback counts for the scenario. The module's cold median was 9–20% higher in this sample. These measurements cover fields. E02.5e still needs end-to-end combat profiles and a playable battlefield budget. [Legacy performance baseline](PERFORMANCE.md)
