# Godot migration reference

Status: G00 preparation. This document freezes the TypeScript reference for a Godot 4 / C# port. It does not change gameplay, balance, snapshots, or replay.

The playable procedural route is `/?procedural-play=1`. Its simulation is headless, seed-driven, and independent of Phaser.

## Approved source

| Item | Value |
|---|---|
| Approved `main` commit | `e9cb7a8bab76964f2cf26c85a78c2a52d0e1ceb2` |
| Last approved sand-movement implementation | `845f1648ef2724e182446972fd31b152fc99ebb8` (E06.1e.1, PR #56) |
| Procedural-play combat rules | `procedural-combat:full-map-v2-sand-movement-v2` |
| Full-map generator | `full-map:v2` |
| Battlefield assembly | `battlefield:full-map-v2` |
| Snapshot schema written for full maps | `3` |
| Readable historical snapshot schemas | `1`, `2`, `3` |
| Legacy rules version string | `prototype-0.3` |
| Config schema | `2` |
| RNG | `mulberry32-1` |
| Development config | `sandMovementDevelopmentConfig()` |
| Map | 21×21 purchasable + 6-column neutral half; 54×21 battlefield |
| Catalogue | revised grid (`revisedGridCatalogue.ts`) |

`RULES_VERSION` (`prototype-0.3`) still tags the legacy square route. Procedural battles record the combat rules id from the configuration, not that legacy string.

### Final sand-movement corrections on the approved tree

E06.1e.1 is the latest approved correction:

- Local building fallback. A living enemy elsewhere does not block a nearby eligible building.
- HQ-band advancement. Each army takes a preferred row band from the opposing keep at battle start.
- Outside the band, about one ordinary step in three may move centerward (`SAND_HQ_CENTERWARD_INTERVAL = 3`).
- v2 bypass ties use opening distance, congestion, HQ-row distance, then `(unit id + tick) & 1`.

Recorded `sand-movement-v1` battles keep the earlier hunt gate, downward bypass tie, and building-cell sight rule.

### Unmerged candidate, not the port source

Branch `e06.1e.2/preserve-deployment-lanes` at `d84446fabb5cda6b9bdaa5e7d9869bba119ed322` adds `procedural-combat:full-map-v2-sand-movement-v3`: delay HQ attraction until the enemy town, and keep deployment rows through own city and neutral space. That branch has no pull request and is not on `main`. G00 fixtures lock the approved v2 behavior. Do not treat v3 as approved until it is merged.

## What to port

Port the current procedural simulation and its validated configuration. Keep historical readers only where replay of stored records requires them.

Do not port as the new default:

- The shipped Phaser square-city route and its flow-field lane combat.
- Historical parcel offers, rerolls, and variable battlefield assembly, except as replay adapters.
- Flow-field procedural combat (`/?procedural-play=1&movement=flow`), except as a comparison path.
- Sand-movement v1, except as a replay adapter for stored battles.
- Presentation, camera, HUD, and debug overlays.

Food capacity allocation, synergies, boons, and reward selection are GDD targets. They are not implemented as simulation systems in this reference. Terrain `foodBonus` is stored on the terrain table and is not a live allocation loop.

## Migration order

1. Canonical JSON, SHA-256 fingerprints, `mulberry32-1`, and config schema 2 validation.
2. Footprints, rotation, and the revised catalogue.
3. Terrain table, construction checks, and forest clearing.
4. Full-map generation, ownership, and `buyTile`.
5. Shared build commands and placement validation.
6. Full-map battlefield assembly and `prepareBattle`.
7. Directional navigation masks.
8. Simultaneous sand movement resolver.
9. Sand aggro, targeting, attack geometry, and ranged line of sight.
10. Economy pulses, military production, towers, destruction, and mask regeneration.
11. Complete seeded battles, snapshot schema 3, and replay reconstruction.
12. Godot presentation after the C# simulation matches the fixtures.

Each step should consume the previous fixtures before the next subsystem is wired.

## Subsystem boundaries

| Subsystem | Owns | Does not own |
|---|---|---|
| Config | Validated numbers, catalogue, terrain table, combat rules id | Scene state |
| RNG | `mulberry32-1` streams and derived labels | Combat draws today; combat is deterministic without consuming the battle seed |
| Territory | Full-map terrain/ownership strings, generation, connectivity | Rendering |
| Land | Tile price, frontier purchase, free unlock credits | Parcel market offers |
| Footprints | Occupied cells, 90° rotation, authored outputs | Placement gold |
| Commands | Legal human/AI actions, rejection codes, gold costs | UI widgets |
| Battlefield | Projection, reflection, regions, preparation failures | Combat ticks |
| Navigation | Terrain and building masks; units never participate | Aggro |
| Sand resolver | Simultaneous claims, contests, swaps, cycles | Target choice |
| Sand combat | Aggro, candidates, HQ band, strikes | Presentation frames |
| Fight loop | Spawn, pulses, towers, movement, damage, cleanup | Snapshot storage |
| Snapshots | Schema 1–3 content, fingerprints, battle records | Live mutation of historical bodies |

Human and AI actions must keep using the same command validation. The C# port should preserve that split.

## Source file mapping

### Config, seeds, fingerprints

| Concern | Source |
|---|---|
| Development procedural config | `src/config/proceduralDev.ts` (`sandMovementDevelopmentConfig`) |
| Revised catalogue and footprints | `src/config/revisedGridCatalogue.ts` |
| Combat rules ids | `src/config/battlefieldRules.ts` |
| Schema load, serialize, fingerprint | `src/config/document.ts`, `src/config/validate.ts`, `src/config/json.ts` |
| Schema versions | `src/config/version.ts`, `src/snapshot/version.ts` |
| RNG | `src/sim/rng.ts` |
| Canonical JSON / SHA-256 | `src/snapshot/canonical.ts`, `src/snapshot/hash.ts` |
| Injected rules | `src/sim/rules.ts` |

### Terrain and map generation

| Concern | Source |
|---|---|
| Full-map model | `src/territory/fullMap.ts` |
| Generator | `src/territory/generate/fullMap.ts` and `src/territory/generate/` |
| Terrain table and construction | `src/terrain/table.ts`, `src/terrain/construction.ts`, `src/terrain/movement.ts`, `src/terrain/ranged.ts`, `src/terrain/clearing.ts` |
| Approved terrain notes | `src/terrain/approved.ts` |

Config inputs: `territory.fullMap`, starting-territory constraints, terrain table. Tests: `src/sim/fullMap.test.ts`, `src/territory/generate/generate.test.ts`.

### Land acquisition and placement

| Concern | Source |
|---|---|
| Tile purchase and price | `src/sim/tileLand.ts` |
| Land commands | `src/sim/landCommands.ts` |
| Construction on owned land | `src/sim/landCheck.ts` |
| Shared commands | `src/sim/commands.ts` |
| Placement and rotation | `src/sim/placement.ts`, `src/sim/facing.ts` |
| Run creation | `src/sim/run.ts`, `src/sim/land.ts` |

Historical parcel market (`src/market/`) is not the procedural-play land rule.

### Footprints

| Concern | Source |
|---|---|
| Geometry | `src/geometry/footprint.ts` |
| Contract | `docs/architecture/FOOTPRINTS.md` |

### Battlefield and preparation

| Concern | Source |
|---|---|
| Assembly and reflection | `src/battlefield/assembly.ts`, `src/battlefield/geometry.ts` |
| Neutral terrain (historical variable fields) | `src/battlefield/neutral/` |
| Preparation | `src/sim/battlePreparation.ts`, `src/sim/battlePreparationRoutes.ts` |
| Combat mode guard | `src/sim/battleMode.ts` |

Full-map battles assemble both complete maps. Neutral halves are already painted on those maps.

### Navigation masks

| Concern | Source |
|---|---|
| Generation | `src/battlefield/navigation/generate.ts` |
| Manager | `src/battlefield/navigation/index.ts` |
| Types | `src/battlefield/navigation/types.ts` |
| Contract | `docs/architecture/NAVIGATION_MASKS.md` |

Masks regenerate after building destruction. Unit movement does not regenerate them.

### Movement, targeting, combat

| Concern | Source |
|---|---|
| Simultaneous resolver | `src/sim/sandMovement/` |
| Sand tick, candidates, targets, HQ band | `src/sim/sandCombat/` |
| Attack geometry | `src/battlefield/attack/geometry.ts` |
| Ranged LOS | `src/battlefield/ranged/` |
| Terrain movement costs | `src/battlefield/movement/` |
| Fight loop | `src/sim/fight.ts` |
| Economy pulses | `src/sim/economy.ts` |
| Observation | `src/sim/observe.ts` |
| Contracts | `docs/architecture/SAND_COMBAT.md`, `docs/architecture/SAND_MOVEMENT_RESOLVER.md`, `docs/architecture/UNIT_ATTACK_RANGES.md`, `docs/architecture/TERRAIN_LOS.md` |

Flow-field search in `src/sim/flowSearch.ts` and `src/sim/fight.ts` remains for legacy and historical procedural rules.

### Snapshots and replay

| Concern | Source |
|---|---|
| Schema and validation | `src/snapshot/` |
| Recording and replay | `src/recording/` |
| Persistence adapters | `src/persistence/` |
| Contract | `docs/architecture/SNAPSHOTS.md` |

Do not rewrite stored schema 1 or 2 bodies, historical null battle seeds, or sand-movement v1 records.

### Fixtures and rivals

| Concern | Source |
|---|---|
| Scripted procedural rivals | `src/content/proceduralRivals.ts` |
| Exporter | `src/migration/exportFixtures.ts` |
| Portable JSON | `src/migration/portableJson.ts` |
| Committed fixtures | `fixtures/godot/` |

## Fixture format

Each file is UTF-8 JSON with sorted object keys and a trailing newline. Typed arrays are number arrays. `Map` values are arrays of `[key, value]` pairs. Wall-clock timings are omitted.

Common envelope:

```json
{
  "fixtureFormatVersion": 1,
  "id": "full-map-seed-1",
  "category": "terrain",
  "source": {
    "sourceCommit": "e9cb7a8bab76964f2cf26c85a78c2a52d0e1ceb2",
    "implementationCommit": "845f1648ef2724e182446972fd31b152fc99ebb8",
    "rulesVersion": "prototype-0.3",
    "combatRules": "procedural-combat:full-map-v2-sand-movement-v2",
    "fullMapVersion": "full-map:v2",
    "configSchemaVersion": 2,
    "snapshotSchemaVersion": 3,
    "rng": "mulberry32-1",
    "fixtureFormatVersion": 1
  },
  "input": {},
  "expected": {}
}
```

`fixtures/godot/manifest.json` also stores the approved config document and fingerprint.

| Category | Files |
|---|---|
| Terrain and map generation | `terrain/full-map-seed-1.json`, `terrain/full-map-seed-17.json` |
| Land acquisition and placement | `land/acquire-and-place-seed-1.json` |
| Footprints and rotation | `footprints/revised-catalogue-rotations.json` |
| Economy and unit production | `economy/production-seed-13.json` |
| Navigation masks | `navigation/prepared-masks-seed-23.json` |
| Simultaneous movement and contested tiles | `movement/contested-tile.json`, `movement/forward-chain.json` |
| Aggro, targeting, line of sight | `targeting/los-and-building-fallback.json` |
| Building destruction and mask regeneration | `destruction/mask-regeneration-seed-33.json` |
| Lane preservation and HQ attraction | `lanes/hq-band-v2.json` |
| Complete seeded battles | `battles/mixed-vs-military-seed-43.json`, `battles/ranged-vs-defensive-seed-53.json` |

Complete battles store the input cities, battle seed, duration, final outcome, death ticks, a digest of every sampled replay frame, and selected intermediate frames (opening, early ticks, death ticks, final frame).

The lane fixture records approved v2 behavior: a unit inside the HQ band keeps its row; a unit outside the band steps centerward. Late enemy-town gating is the unmerged v3 candidate.

## Regenerating fixtures

```bash
npm run fixtures:export
npm test
```

`npm test` re-exports in memory and compares the committed files. Two exports with the same inputs must match byte for byte.

## Compatibility

- Keep reading snapshot schemas 1, 2, and 3.
- Keep replaying stored combat rules ids, including flow-field and sand-movement v1.
- Do not reinterpret `full-map:v1` recordings with v2 footprints.
- A C# simulation that matches these fixtures is the procedural-play reference. Legacy square-city parity is a separate historical target.
