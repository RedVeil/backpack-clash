# Godot migration reference

Status: G00 freeze. This document locks the TypeScript reference for a Godot 4 / C# port. It does not change gameplay, balance, snapshots, or replay.

The playable procedural route is `/?procedural-play=1`. Its simulation is headless, seed-driven, and independent of Phaser.

## Approved source

| Item | Value |
|---|---|
| Approved `main` commit | `1fa0a0aecaf0298cac29ca2117be360e8c7ac3ec` |
| Sand-movement implementation | `d84446fabb5cda6b9bdaa5e7d9869bba119ed322` (E06.1e.2, PR #58) |
| Procedural-play combat rules | `procedural-combat:full-map-v2-sand-movement-v3` |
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

### Definitive sand-movement behavior (v3)

E06.1e.2 on `main` is the procedural-play default:

- Open-field lane preservation through own city and neutral territory; deployment rows stay stable on open terrain.
- HQ-band advancement from the opposing keep footprint at battle start (`opposingHqBands`).
- Centerward correction and HQ-aware bypass ties apply only in the **enemy town**, when no eligible lane objective remains ahead, and when other v3 gates pass (`SAND_HQ_CENTERWARD_INTERVAL = 3`, `SAND_LANE_HALF_WIDTH = 2`).
- Lane objectives use footprint cells; targets behind the unit or non-attackable targets do not suppress HQ attraction.
- E06.1e.1 local building fallback and E06.1 attack geometry are unchanged.

Recorded `sand-movement-v1` and `sand-movement-v2` battles keep their stored rule ids and behavior via replay adapters.

## What to port

Port the current procedural simulation and its validated configuration. Keep historical readers only where replay of stored records requires them.

Do not port as the new default:

- The shipped Phaser square-city route and its flow-field lane combat.
- Historical parcel offers, rerolls, and variable battlefield assembly, except as replay adapters.
- Flow-field procedural combat (`/?procedural-play=1&movement=flow`), except as a comparison path.
- Sand-movement v1 and v2, except as replay adapters for stored battles.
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
| Exporter | `src/migration/exportFixtures.ts`, `src/migration/sandFixtureKit.ts` |
| Portable JSON | `src/migration/portableJson.ts`, `src/migration/reference.ts` |
| Committed fixtures | `fixtures/godot/` |

## Fixture format

Each file is UTF-8 JSON with sorted object keys and a trailing newline. Typed arrays are number arrays. `Map` values are arrays of `[key, value]` pairs. Wall-clock timings are omitted.

Self-contained sand scenarios include, in `input`, painted layout parameters (when synthetic), the full battlefield cell grid with terrain and regions, navigation mask arrays, HQ bands, combat revision, tick and duration, resolved unit and building instances, serialized movement memory, and pre-step ranked movement candidates. Shared catalogue numbers live in `manifest.json` only; fixtures reference them through `configRef` keys.

Common envelope (`fixtureFormatVersion` **2**):

```json
{
  "fixtureFormatVersion": 2,
  "id": "full-map-seed-1",
  "category": "terrain",
  "source": {
    "sourceCommit": "1fa0a0aecaf0298cac29ca2117be360e8c7ac3ec",
    "implementationCommit": "d84446fabb5cda6b9bdaa5e7d9869bba119ed322",
    "rulesVersion": "prototype-0.3",
    "combatRules": "procedural-combat:full-map-v2-sand-movement-v3",
    "fullMapVersion": "full-map:v2",
    "configSchemaVersion": 2,
    "snapshotSchemaVersion": 3,
    "rng": "mulberry32-1",
    "fixtureFormatVersion": 2
  },
  "input": {},
  "expected": {}
}
```

`fixtures/godot/manifest.json` stores the approved config document, fingerprint, map dimensions, fight tick/duration, and sand constants (`laneHalfWidth`, `hqCenterwardInterval`, and related thresholds).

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
| Lane preservation and HQ attraction (v3) | `lanes/deployment-lanes-preserve-rows.json`, `lanes/hq-attraction-blocked-own-neutral.json`, `lanes/lane-objective-wall-holds-row.json`, `lanes/lane-objective-wall-cleared.json`, `lanes/multi-cell-footprint-holds-lane.json`, `lanes/rear-objective-no-suppression.json`, `lanes/enemy-ahead-suppresses-hq.json`, `lanes/enemy-behind-no-suppression.json`, `lanes/aggro-overrides-hq-attraction.json`, `lanes/both-armies-open-bypass.json`, `lanes/hq-bands-from-keep-footprints.json` |
| Complete seeded battles | `battles/mixed-vs-military-seed-43.json`, `battles/ranged-vs-defensive-seed-53.json` |

Complete battles store the input cities, battle seed, duration, final outcome, death ticks, a digest of every sampled replay frame, and selected intermediate frames (opening, early ticks, death ticks, final frame).

Lane fixtures mirror `src/sim/sandCombat/sandCombat.test.ts` deployment-lane and conditional-HQ cases: friendly and neutral lane preservation, HQ gating in the enemy town, lane-objective suppression and recovery, multi-cell footprints, rear objectives, both armies, and upper/lower deployment rows.

## Regenerating fixtures

```bash
npm run fixtures:export
npm test
```

`npm test` re-exports in memory and compares the committed files. Two exports with the same inputs must match byte for byte.

## Compatibility

- Keep reading snapshot schemas 1, 2, and 3.
- Keep replaying stored combat rules ids, including flow-field and sand-movement v1/v2.
- Do not reinterpret `full-map:v1` recordings with v2 footprints.
- A C# simulation that matches these fixtures is the procedural-play reference. Legacy square-city parity is a separate historical target.
