# Implementation roadmap
Status: planned; issue IDs are stable epic identifiers, not GitHub numbers. Each epic must be sliced into small agent PRs before implementation. No gameplay changes in E00 setup. Dependencies are minimum gates; UI/tests accompany every slice.

| Epic | Scope | Depends on |
|---|---|---|
| E00 | GDD, agent contract, baseline audit and validation | — |
| E01 | Early snapshot capture, versioned data/config, shared build commands, side-symmetry/runtime harness | E00 |
| E02 | Terrain, persistent full-map territory, land unlocking and terrain-aware battle | E01 |
| E03 | Gold settlement, local food capacity and priorities | E01,E02 |
| E04 | Local/global synergies, direct auras | E03 |
| E05 | Catalogue, upgrades, specializations, management | E02–E04 |
| E06 | Combat behaviors, abilities, terrain LOS, routes | E02–E05 |
| E07 | Overtime, run outcomes, rewards and boons | E03–E06 |
| E08 | Snapshot library and matchmaking | E01,E07 |
| E09 | Heuristic AI build agents and self-play | E05–E08 |
| E10 | Balance Lab, simulation and analytics | E01; incremental through E09 |
| E11 | Integrated player UX and feedback | E02–E08; incremental |
| E12 | Playtesting and refinement | E09–E11 |

First tasks: E00.1 documentation/setup (this PR); E00.2 baseline validation and architecture map (run npm test/build, document existing rules, identify migration seams, no redesign). E01.1 capture current pre-battle snapshots immediately with durable local export/import and version metadata; E01.1a is the schema and persistence library ([SNAPSHOTS](../architecture/SNAPSHOTS.md)), E01.1b wires capture into the pre-battle commit, and E01.1c is the Snapshot Explorer over that library. E01.2 is validated configuration and deterministic seed contracts. E01.2a is the schema and validators ([CONFIG](../architecture/CONFIG.md)); E01.2b injects that config and adds the `mulberry32-1` seed ([INJECTION](../architecture/INJECTION.md)). Preserve recordings across later schema changes. A historical battle seed stays null.
E02 slices: E02.1 territory foundation and design spec ([TERRITORY](../architecture/TERRITORY.md); pure model and validation, no gameplay change); E02.2 seeded starting territory and parcel generation; E02.3 land market, pricing and acquisition commands; E02.4 terrain properties and construction validation; E02.5 battlefield assembly and terrain-aware combat; E02.6 integrated territory UI and playtesting. E02.2 to E02.4 are parallel, each in its own new directory. An integration slice (unnumbered, E02.I) between E02.4 and E02.5 changes `RunState`, the configuration schema, the snapshot schema and the commands in one reviewed PR. **E02.I is implemented**: territory, the land market, terrain-aware construction and snapshot schema 2 are integrated headlessly, the playable game stays legacy, and procedural combat is guarded off. **E02.F is implemented**: building footprints are occupied cells, with rectangular shorthand, 90° rotation, authored military output and a compact development catalogue ([FOOTPRINTS](../architecture/FOOTPRINTS.md)). **E02.6e** adds the dev-only playable procedural loop at `/?procedural-play=1` ([TERRITORY_UI](../architecture/TERRITORY_UI.md)). Parent issue: #4.


### E02.5 battlefield slices

| Slice | Status and scope | Depends on |
|---|---|---|
| E02.5a | Implemented. Pure battlefield assembly, neutral gap fill, transforms and the [shared contract](../architecture/BATTLEFIELD.md). | E02.I, E02.F |
| E02.5b | Implemented. Seeded neutral terrain with frontage and route guarantees. | E02.5a |
| E02.5c | Implemented headlessly. Terrain-aware movement and pathfinding. | E02.5a |
| E02.5d | Implemented headlessly. Terrain-aware ranged line of sight. | E02.5a |
| E02.5e.1 | Implemented headlessly. [Battlefield and deployment preparation](../architecture/BATTLE_PREPARATION.md), settings, permanent-terrain route guarantees and procedural opponent fixtures. | E02.5a, E02.5b |
| E02.5e.2 | Implemented headlessly. [Prepared combat movement](../architecture/TERRAIN_COMBAT.md), variable-size topology, costs, demolition routes, side swaps and legacy regressions. | E02.5e.1, E02.5c |
| E02.5e.3 | Implemented headlessly. [Prepared tower LOS](../architecture/TERRAIN_LOS.md), occupied endpoints, live cover, side swaps and combat benchmarks. Dedicated ranged unit strikes belong to E06. | E02.5d, E02.5e.2 |
| E02.5e.4 | Implemented for development. [Procedural Ready, recording and replay](../architecture/PROCEDURAL_COMBAT.md), whole-fight symmetry, benchmark and browser fixture. E02.6 owns the territory build interface. | E02.5e.1–3 |

E02.5b, E02.5c and E02.5d own different directories and can proceed in parallel against the E02.5a contract.

### E02.6 territory UI slices

| Slice | Status and scope | Depends on |
|---|---|---|
| E02.6a | Implemented for development. Procedural territory renderer, camera, previews, generated fixtures and a shared interaction host. [Territory UI contract](../architecture/TERRITORY_UI.md) | E02.F, E02.5e.4 |
| E02.6b | Building shop, placement, rotation, inspection, repositioning, management and military output interaction. Owns `src/game/territory/buildings/`. | E02.6a |
| E02.6c | Land offers, parcel preview, purchase, repositioning, refresh and supported rerolls. Owns `src/game/territory/market/`. | E02.6a |
| E02.6d | Terrain inspection, clearing, legend and suitability overlays. Owns `src/game/territory/terrain/`. | E02.6a |
| E02.6e | In review (PR #47): playable integration at `/?procedural-play=1`, lifecycle gates, edit guard, opponent fallback including preparation failures, headless integration tests. Interactive multi-round smoke still owner-verified. Owns `src/game/territory/play/`. | E02.6b–d, E02.5e.4 |

E02.6 is implemented for development at the code level; E02.6e is not marked fully validated until owner interactive verification of procedural play completes. Remaining: persistent run saves, full AI rivals, touch gestures, and production UX polish.

### E02.9 revised discrete grid resolution

Implemented on the procedural-play route: 21×21 purchasable maps, 6×21 neutral halves, 54×21 battlefield, revised building catalogue (~1.5× compact footprints), scaled spatial fight parameters, v2 map/combat version ids, and preserved `full-map:v1` for historical fixtures. [REVISED_GRID](../architecture/REVISED_GRID.md)

### E02.8 persistent full-map territory

Implemented on the development procedural-play route after the E02.7 playtest correction. The route generates each player's full terrain once per run and switches the Land category to permanent individual tile unlocks. Battles combine the two complete maps and use the existing terrain-aware combat system. Snapshot schema 3 captures the full geography and ownership. E02.2–E02.6 parcel generation, offers, UI and variable terrain assembly are historical paths retained for fixtures and replay. The shipped legacy route remains available. Reward selection and durable in-progress run saves remain future work. [Architecture and verification](../architecture/FULL_MAP_TERRITORY.md)

E00.2 audit additions (see [BASELINE](../architecture/BASELINE.md), [MIGRATION_PLAN](MIGRATION_PLAN.md)): E01.3 shared build commands are in [COMMANDS](../architecture/COMMANDS.md) (required before E02 placement changes and E09 AI); E01.4 mirrored-city symmetry regression test and runtime benchmark (required before E08–E10 metrics). E00.3a is the harness for that gate: [BENCHMARK](../architecture/BENCHMARK.md) records timings, and `src/sim/regression/reference.ts` locks battle results. E00.3d corrects the side bias those locks were holding; the contract and the outcome diffs are in [SYMMETRY](../architecture/SYMMETRY.md). E03 includes rival budget rework, since rivals depend on in-fight gold. Flow-field performance gates E02/E06 map growth. Before each subsequent epic, write concrete acceptance cases and resolve open design choices rather than asking an agent to implement the entire epic.

### E06.1 combat movement

| Slice | Status and scope | Depends on |
|---|---|---|
| E06.1 | Implemented. Per-unit attack kind, range, and acquisition range. [UNIT_ATTACK_RANGES](../architecture/UNIT_ATTACK_RANGES.md). | E02.5e |
| E06.1b | Implemented. Shared directional navigation masks. [NAVIGATION_MASKS](../architecture/NAVIGATION_MASKS.md). | E06.1 |
| E06.1c | Implemented. Simultaneous movement resolver. [SAND_MOVEMENT_RESOLVER](../architecture/SAND_MOVEMENT_RESOLVER.md). | E06.1b |
| E06.1d | Implemented. Sand-inspired combat on `procedural-combat:full-map-v2-sand-movement-v1`. Flow-field combat remains at `/?procedural-play=1&movement=flow`. [SAND_COMBAT](../architecture/SAND_COMBAT.md). | E06.1b, E06.1c |
| E06.1e.1 | Implemented. Local building fallback and HQ-band advancement. Recorded battles keep `procedural-combat:full-map-v2-sand-movement-v2`. | E06.1d |
| E06.1e.2 | Implemented. Conditional HQ attraction in the enemy town and open-field lane preservation. Procedural-play default is `procedural-combat:full-map-v2-sand-movement-v3`. v1 and v2 stay available for recorded battles. | E06.1e.1 |
| E06.1e | Not started. Balance and performance of the sand movement system. | E06.1d |
