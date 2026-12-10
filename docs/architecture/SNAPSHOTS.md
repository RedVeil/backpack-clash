# Snapshot library

E02.8 adds schema 3 for complete map snapshots. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

Status: E02.I adds schema 2, which stores the territory a city stands on. E01.1c added the Snapshot Explorer on top of E01.1a persistence and E01.1b capture. The explorer reads the library and links to verified reconstruction and playback for supported battle records.

The library records pre-battle cities, separate occurrences of those cities, and battle summaries. It does not store replay frames, and it does not change combat, balance, or the regression reference.

## Modules

| Module | Role |
|---|---|
| `src/snapshot/` | Schema, canonical JSON, fingerprints, capture. No Phaser, no clock, no random ids, no storage. |
| `src/persistence/` | `SnapshotLibrary`: memory and IndexedDB adapters, import/export. |
| `src/recording/` | Battle recording. Mints ids and timestamps, writes through `SnapshotLibrary`, and does not import Phaser or `resolveSiege`. |
| `src/game/snapshotLibrary.ts` | Browser IndexedDB connection and the export download. |

`openMemoryLibrary(database)` is the headless and test adapter. Pass the same `createMemoryDatabase()` to a later `openMemoryLibrary` to see the previous rows.

`openIndexedDbLibrary()` uses the platform `indexedDB` database `backpack-clash.snapshots`. It does not fall back to memory when IndexedDB is missing. Tests pass `{ factory, name }`.

## Schema 1

Schema 1 is historical: records of it stay readable and are never rewritten. See [Schema 2 and versions](#schema-2-and-versions) for what this build writes. The description below is schema 1 as it was; schema 2 adds only the `territory` field. When schema 1 was written, `RULES_VERSION` was `prototype-0.2` (independent facing, generic scars, draw is neither win nor loss, equal-distance combat is symmetric). Records already stored as `prototype-0.1` keep that string; nothing rewrites them. Bump `RULES_VERSION` when those rules change. A balance-only edit is caught by the balance fingerprint, not by this string.

`CitySnapshotContent` is the deduplicated body:

- `schemaVersion`, `rulesVersion`, `balanceFingerprint`
- `round`, `wins`, `losses`, `gold`, `nextId`
- buildings: `id`, `kind`, `x`, `y`, `w`, `h`, `rot`, `facing`, `cells`, `scarred`, `locked`

`kind` is the prototype type string, including an upgrade that replaced its base. There is no level or specialization field. `w`, `h`, and `cells` are the footprint at capture. Later placement rules must not recompute them. Cell order and building array order are the captured order. Both are part of the fingerprint. The simulation's fight order depends on the building array, so capture does not sort it.

Round, wins, losses, and gold are part of the body. The same layout on a later round is a new content row. Two captures of that same body share the content row and keep separate occurrences.

The shop catalogue is not part of the city and is not stored.

These systems are not in schema 1. Adding them requires a new `schemaVersion`. Do not put empty placeholders on schema 1:

- territory, parcels and terrain (schema 2, below)
- building level
- specialization distinct from today's kind swap
- resource allocation priorities
- boons

A positive `schemaVersion` other than 1 or 2 is archived. It is not read as a current city and it is not filled in with today's defaults. A schema 1 object with an unknown field is rejected, not stripped.

## Schema 2 and versions

`SNAPSHOT_SCHEMA_VERSION` is `2` and `RULES_VERSION` is `prototype-0.3`. Schema 2 is schema 1 plus one field, `territory`:

```ts
territory: {
  startingTileCount: number,
  parcels: { id, x, y, rot, status: 'new' | 'committed', runs: { x, y, terrain: string }[] }[]
}
```

- Parcels keep their acquisition order, id, position, rotation and commitment status. Parcels are the only stored record of land. There is no separate owned-tile list.
- `runs` encode a parcel's tiles in row-major order (y, then x). A run starts at `(x, y)` and its `terrain` string has one letter per consecutive tile: `g` grass, `f` forest, `r` rock, `w` water, `e` fertile, `m` mineral. Tile coordinates are in the parcel's own rotation-0 frame, as the territory module stores them, so negative coordinates and rotation survive a round trip. Run length encoding keeps a 900-tile city small and keeps the content id stable. The parser rejects unsorted or overlapping runs, unknown letters, a starting count above the stored tiles, extra keys, and more than 65,536 tiles. Whether the parcels form a legal territory (connected, no holes, within limits) is `validateSnapshotTerritory`, which floods the whole land and is left to readers that draw or simulate.
- Content ids are the SHA-256 of canonical JSON, as before. Schema 1 bodies are unchanged, so a stored schema 1 record keeps its id. Equal cities give equal schema 2 ids, and cities that differ only in land (for example one parcel's status) do not.
- `captureCityContent` always writes schema 2. Schema 1 is never written and never rewritten on import or export. Library export and import (`formatVersion` 1) carry both schemas in one file, dedupe by content id, and re-export byte for byte.

### Reading land from a record

`readCityTerritory(content, legacyGrid)` returns `{ status: 'available', territory, source, approximate }`, or `{ status: 'unavailable', source, reason }` when the land cannot be rebuilt within the technical limits.

| Source | When | Approximate |
|---|---|---|
| `stored` | A schema 2 record | no |
| `legacy-config` | A schema 1 record whose stored balance document names a usable `grid` (integer 1–256) that holds every building. Every schema 1 city stood on that square, so the land is rebuilt exactly. The dimensions come from the stored document, not from the live table and not from 30 | no |
| `legacy-estimate` | A schema 1 record with no stored document, no usable grid, or buildings outside the grid. The smallest rectangle covering the buildings (and the origin) stands in for the land, as grass | yes |

Approximate land is for drawing only. `simulationTerritory` throws for it, so approximate land is never simulated.

**Safety bounds.** Reconstruction is bounded before any tile is allocated, with the existing technical limits (`MAX_TERRITORY_DIMENSION` 256 per axis, `MAX_COORDINATE` 2^30). A building coordinate is any safe integer in a stored record, so an estimate whose covering rectangle (including the origin) is wider or taller than 256, or that has a coordinate beyond ±2^30, is `unavailable`: no ownership is invented. Stored land is read as recorded, with no rule newer than the record applied, and is `unavailable` only when it exceeds 256×256 tiles or spans more than 256 in either axis. Reading never changes a record, so content ids are unchanged. The Explorer then states "Territory unavailable" (`data-territory="unavailable"`), draws no land, and still lists the buildings. When the captured cells themselves span more than 256 tiles the layout is not drawn at all (`data-city-svg="unavailable"`). Land tiles outside the drawn frame are no longer rendered. `readAvailableTerritory` is the throwing variant for callers that cannot continue without land. The Explorer's `legacyGridOf` source is the stored document, and a document that current validation rejects counts as unavailable, so such a record is shown as approximate.

### Recording without a battle

`BattleRecorder.recordCity({ capture, player })` writes one city snapshot (content, occurrence, balance document) without a battle, for build-phase records such as a procedural run, where no battle exists until E02.5. A failed write returns the capture. Passing it back retries the same ids, timestamp, content and configuration copy. The stored configuration document keeps the territory section, so the config identity, territory and seed identity of a record agree after retries. No battle is recorded and none is fabricated. Procedural battle capture requires the opt-in described in [Procedural combat](PROCEDURAL_COMBAT.md).

### How the three versions relate

| Version | Says | Changes when |
|---|---|---|
| Config schema (`CONFIG_SCHEMA_VERSION`, 2) | How to read a configuration document | The document's fields change. Schema 1 documents stay valid |
| Snapshot schema (`SNAPSHOT_SCHEMA_VERSION`, 2) | How to read a stored city body | The stored city's fields change. Schema 1 records stay readable |
| `RULES_VERSION` (`prototype-0.3`) | Which simulation rules produced the record | The rules change. `prototype-0.3` adds territory, terrain, the land market and terrain-aware construction. Combat is unchanged, so a legacy battle under 0.3 is the battle 0.2 would fight |

The balance fingerprint (SHA-256 of the stored configuration body) names the exact configuration. The three change independently. Records already stored as `prototype-0.1` or `prototype-0.2` keep those strings, and are never replayed under 0.3 without an explicit decision.

### Explorer

The city panel draws the stored land first (terrain colours per tile; `data-tile`, `data-terrain`, `data-parcel`), then buildings, then output markers. Cells inside the drawn frame that are not owned are hatched and counted (`data-unowned`), negative coordinates are framed correctly, and approximate land is drawn dashed, translucent and labelled (`data-approximate`, `data-territory="approximate"`). There is no market UI.

## Procedural battle records

An active procedural commitment stores `rulesVersion: "procedural-combat:v1"` and a `battlefield` object alongside the two city occurrence IDs. The object supplies dimensions, the drawn separation, generator and stream identifiers, and a digest of the exact world field. A recording writes both cities before resolving combat, and the Explorer verifies the reconstructed field and combat summary before offering playback. A matching completed recording can recover the live commitment after a lost acknowledgement or controller recreation. The recovery boundary and compatibility details are in [Procedural combat activation](PROCEDURAL_COMBAT.md#completed-recording-recovery).

## Occurrences and battles

`SnapshotOccurrence` is one capture: `occurrenceId`, `contentId`, `runId`, `capturedAt` (UTC `Z` timestamp), `origin`, `appVersion`.

`origin.type` is `human`, `ai`, or `scripted`. `agent` and `profile` are optional on `ai` and `scripted`. Profiles are not an enum. The caller supplies the id and the timestamp. The library does not mint either.

`BattleRecord` stores `playerOccurrenceId` and `enemyOccurrenceId`, plus `rulesVersion`, `balanceFingerprint`, and `seed`. A new battle stores the canonical `mulberry32-1:<uint32>` seed captured when the attempt began. A historical record may still have `seed: null`. Both ids must already exist, they must differ, and both cities must use that same rules version and balance fingerprint. This library does not record a fight under a different rules version. The generator is documented in [INJECTION](INJECTION.md).

The summary copied from `FightResult` is:

- `outcome`, `endReason`
- `duration`, `playerKeepDestroyedAt`, `enemyKeepDestroyedAt` (simulation seconds, not tick indexes)
- `playerSpawned`, `enemySpawned`
- `playerDestroyedIds`, `enemyDestroyedIds`
- `loot`, `playerEndGold` (after in-fight economy, before stipend and loot)

Not stored, because `FightResult` does not have them. The opt-in fight probe has enemy end gold and per-building death ticks, and battle records do not read that probe:

- tick indexes
- enemy end gold
- per-building destruction time
- damage, healing, and spawn efficiency
- replay frames

## Fingerprints

Canonical JSON sorts object keys and preserves array order. `contentId` is the SHA-256 hex of that JSON. Dedup compares the canonical bodies. A matching hash is not treated as equality. If the stored body hashes to its id but differs from the incoming body, the write throws `SnapshotConflictError` and leaves the stored row. If the stored body does not hash to its id, the write throws `SnapshotStorageError` and leaves the row.

`fingerprintBalance(config)` is the SHA-256 of the canonical config object. Pass `balance` in from the caller. The snapshot module does not import the global table. `commitSnapshot` stores that object as an immutable balance document keyed by the fingerprint. A second commit with the same document reuses the row. A different body under that fingerprint is rejected and the stored document is left unchanged. Historical cities keep the fingerprint they were captured with, so a later balance edit does not retarget them.

`src/sim/regression/record.ts` `balanceFingerprint()` is a 32-bit FNV used to notice regression drift. It is not a snapshot id. Do not write it into `balanceFingerprint`.

## Persistence

`SnapshotLibrary` methods are asynchronous and run one at a time on that instance. Validation failures and aborted transactions leave storage unchanged. A caller can also lose the acknowledgement of a completed write. Procedural recovery checks the durable battle ID in that case. `persistFault.failNext = true` aborts the next save once. That hook is for tests.

| Method | Behavior |
|---|---|
| `commitSnapshot(content, occurrence, balanceConfig)` | Validates, dedupes the city and the balance document, inserts the occurrence. Repeating the same pair is a no-op. The config's fingerprint must equal `content.balanceFingerprint`. |
| `commitBattle(battle)` | Requires both occurrences, their balance documents, and matching rules. The same transaction reports `insert` for a new row or `reuse` for an identical stored row. |
| `getContent` / `getOccurrence` / `getBattle` | `null` when the id is absent. Throws `storage` when a stored city or its balance document does not match its id. |
| `getBalance` | The immutable config for a fingerprint, or `null`. |
| `query` | Occurrences joined to cities. Filters are AND: `round`, `wins`, `losses`, `origin`, `schemaVersion`, `rulesVersion`, `balanceFingerprint`, `contentId`, `runId`. |
| `queryBattles` | `rulesVersion`, `balanceFingerprint`, `outcome`, `occurrenceId` (either side). |
| `listArchive` | Unsupported rows. They are not returned by `query`. |
| `exportLibrary` / `importLibrary` | Versioned JSON file. |
| `close` | Releases the IndexedDB connection. Memory data stays in the database object. |

Filtering scans the local library. That is enough for the prototype's thousands of small cities. There is no network store.

A snapshot or battle commit is one readwrite transaction. It gets the keys that commit names and puts only new rows. It does not clear a store and it does not load the rest of the library. Query and export still scan. Fingerprints are computed before the transaction, and the hash of a row just read uses a synchronous SHA-256, because IndexedDB commits if that turn waits on anything else.

The in-memory adapter uses the same rule on a lock stored on the shared database object. Two `openMemoryLibrary` or `openIndexedDbLibrary` connections can commit at the same time. The lock, or IndexedDB's transaction order, makes the second commit see the first. A per-instance queue only orders calls on that one object. A failed validation or `persistFault` aborts before any put, so other rows stay as they were.

Database version is 2. Opening an older database from this branch creates the `balances` store and leaves existing rows in place.

Error `code` values:

- `validation` — the value is not a legal record, or a battle points at a missing occurrence
- `conflict` — the id exists and the body differs
- `storage` — the database failed, the library is closed, or a stored id does not match its body
- `import-rejected` — the file was not imported; `issues` lists every problem found

## Import and export

`LIBRARY_FORMAT_VERSION` is `1`.

```ts
{
  formatVersion: 1,
  appVersion: string,
  exportedAt: string, // UTC Z
  contents: { contentId: string, content: CitySnapshotContent }[],
  occurrences: SnapshotOccurrence[],
  battles: BattleRecord[],
  balances: { fingerprint: string, config: unknown }[],
  archive: ArchivedRecord[]
}
```

`serializeLibraryFile` writes canonical JSON. `parseLibraryJson` rejects text that is not JSON.

Import validates the file, then in one transaction reads the ids that file mentions and inserts only new rows. An identical row is reused. A second import of the same file inserts nothing. The same id with a different body rejects the whole file, including its other new rows, and nothing from that attempt is written. A declared `contentId` or balance fingerprint that is not the body's SHA-256 is a fingerprint mismatch and is not rewritten. Every current city in the file must resolve to a balance document in the file or already in the library, and the two bodies must match when both exist. A file that introduces a city without its balance document is rejected.

`formatVersion` other than 1, when it is a positive integer, archives the whole file under `unsupported-format` and does not read the cities inside it. A schema other than 1 archives that content, its occurrences, and battles that cite those occurrences under `unsupported-schema`. Export writes those payloads only in `archive`. They are not promoted back into `contents`.

`archiveId` is the SHA-256 of the canonical `{ payload, reason, schemaVersion }`. `storedAt` is not part of the id, so importing the same payload again does not create a second archive row and does not change the original timestamp.

## E01.1b recording

`BattleRecorder` is the shared function for the human ready path and for headless runs. `createCommitController` is the ready gate around it. Neither imports Phaser or calls `resolveSiege`. The scene passes `resolveSiege` in. `src/sim/fight.ts` is unchanged.

`BuildScene.ready()` uses that gate. The browser library is one `openIndexedDbLibrary()` connection. Headless runs and tests pass `openMemoryLibrary`.

Sequence for one ready action:

1. `firstOutputIssue` rejects a military building whose output is blocked or out of bounds. Nothing is written.
2. `lockAllBuildings` commits the city.
3. The attempt copies the balance configuration, freezes that copy, and fingerprints the copy. `captureCityContent` and `createOccurrence` build the player row. `commitSnapshot` writes it with that same copy. A later edit to the live configuration does not change this attempt.
4. `scriptedRivalForWins` selects the opponent only after that write resolves.
5. The opponent is written as `origin: { type: 'scripted', agent: 'rivalForWins', profile }` where `profile` is the win count that selected the layout. The battle cites that occurrence id. The layout index is not a participant.
6. The caller resolves the fight. Storage is not inside the simulation.
7. `battleRecordFromFight` and `commitBattle` store the summary. The seed is the attempt's seed. A retry does not replace it or the frozen balance document.
8. Playback and `settleFight` run only after the battle write resolves.

A scripted rival is not a player run. Its content round is the round of this encounter. Its wins and losses stay 0, so the player's career is not copied onto the layout. The same layout encountered on another round is another content row. Gold, `nextId`, building order, cells, facing, scars, and locks are copied from the city that enters the fight.

The same `runId` is kept for every round of the page session. Restart or a new page load mints a new id. The live run is not stored; previous runs remain in the library under their ids.

`origin: 'ai'` is accepted by the same recorder. No AI player calls it yet.

Retries and failures:

- A second Ready click while a save is in flight is ignored.
- The attempt mints the occurrence ids, the battle id, and the timestamps once, and keeps the frozen balance copy. The run id is the one the caller passes for that run. A retry passes the attempt back. `commitSnapshot` and `commitBattle` of the same bodies are no-ops, so a retry does not insert a second city.
- If opening IndexedDB throws before that attempt exists, nothing is written. The next Ready creates a new attempt.
- A failed battle write leaves the cities that were already committed. Closing the page in that state does the same. Nothing deletes those cities.
- `storage`, `validation`, and `conflict` stay on the build screen with the reason and Retry save. The fight does not start.
- Restart drops the in-memory attempt and keeps whatever rows were already written.

The build screen shows "Saving snapshot…", and the fight screen shows "Snapshot saved". Export snapshots downloads the library file from either screen. A failed export says so and leaves the stored rows in place.

Do not load an archived row, or a city whose `rulesVersion` or `balanceFingerprint` differs from the running rules, into `resolveSiege`. There is no migrator in this slice. Read the city's balance document with `getBalance` when a tool needs the original config.

## Tests and limits

`npm test` covers schema round-trip, immutability, building order through capture, storage, and export/import, fingerprints, balance documents, dedupe, origins, battles, import/export, malformed and conflicting files, unsupported versions, reopening an adapter, failed writes, two connections committing at once, and commits that do not rewrite unrelated keys. The same contract runs on the memory adapter and on `fake-indexeddb` 6.2.8 (dev dependency only; the game bundle does not import it).

`src/persistence/scale.test.ts` commits 100, 1,000, and 10,000 distinct cities that share one balance document, then reads one city and queries the run. One Vitest run on this revision, Node, with `fake-indexeddb` 6.2.8 for the IndexedDB column:

| Adapter | Snapshots | Commit all | Read one | Query the run |
|---|---:|---:|---:|---:|
| Memory | 100 | 25.0 ms | 0.2 ms | 3.9 ms |
| IndexedDB | 100 | 19.3 ms | 0.2 ms | 3.7 ms |
| Memory | 1,000 | 68.3 ms | <0.1 ms | 28.0 ms |
| IndexedDB | 1,000 | 119.1 ms | 0.1 ms | 31.8 ms |
| Memory | 10,000 | 580.8 ms | <0.1 ms | 253.5 ms |
| IndexedDB | 10,000 | 931.1 ms | 0.1 ms | 278.6 ms |

These are single-run figures from the test process, not a browser profile. Query time includes checking each city fingerprint. At 10,000 snapshots the IndexedDB commits averaged about 0.09 ms each.

`fake-indexeddb` does not cover quota eviction or private-mode partitioning. Those remain browser limits. The concurrency test uses two connections in one process; it does not open two browser profiles. Node has no platform IndexedDB, so the default `openIndexedDbLibrary()` call is covered only by the "missing IndexedDB" test.

Canonical JSON of ordinary numbers is engine-local. Integer fields are stable. A fractional gold or duration can theoretically differ across JS engines; this slice does not round those values.

`src/recording/recorder.test.ts` covers capture before opponent selection, both participants, wins, losses, draws, several rounds in one run, separate runs, a repeated Ready click, failed writes and retries, an interrupted battle that survives reopening the database, building order through export, and a direct `resolveSiege` comparison. The browser check is build, battle, settlement, reload, and export.

## E01.1c Snapshot Explorer

`src/explorer` is a DOM view. It does not import Phaser, `src/sim/fight.ts`, pathfinding, or the live `balance` table. The build and fight scenes stay as they are. The HUD button "Snapshot Explorer" and the `#explorer` hash open it. `?explorer=1` opens it on load.

`mountSnapshotExplorer({ root, library, appVersion })` fills whatever element it is given. A later Balance Lab tab can pass its panel and the same library. The game entry in `src/explorer/gameEntry.ts` is the only piece that knows about the page shell.

### Read path

One refresh calls `exportLibrary` once. That is the existing full read: it still scans and checks each stored city and balance fingerprint. Overview, filters, sorting, pagination, city inspection, and run grouping then use that in-memory catalog. Changing a filter does not export or hash again.

The browser defaults to human origin and newest capture first. Page size is 50 (25 and 100 are also offered). A page renders only its rows. The run list uses the same page size and its own page index. The hidden tab is left empty, so a large run list is not built while the snapshot table is on screen.

Selecting a snapshot that is already on the current page keeps the filters, sort, and page. Opening a snapshot from a battle or a run clears only the filters that exclude it, then moves to the page that contains it.

Unique runs are distinct run ids that have a human or AI occurrence. A scripted opponent does not add a run, including when it shares the player's run id or when its run id is only scripted. The run tab lists human captures only. Scripted cities are opened from the battle they fought.

### City and battle display

Footprints are the captured `cells`. Stored `w` and `h` are shown as recorded and are not used to redraw the tiles. A well-formed capture has `x`, `y`, `w` and `h` equal to the bounding box of `cells`, with no repeated cell; `buildingFootprintIssue` reports a disagreement and the parser still accepts the record, because older fixtures and a hand-edited box must remain drawable from the cells. Labels and the military/non-military split come from `validateConfig` on the balance document stored for that fingerprint. A document that fails validation, or a missing document, leaves labels and military output as unavailable. The live catalogue is not substituted.

Schema 1 facing numbers are shown as east, south, west, north (0, 1, 2, 3). That is the meaning of the stored field, not a lookup in the live balance module. A military arrow is drawn only when the stored document gives that kind a spawn id. If that document also authors an `output`, the arrow is that anchor rotated by the stored `rot` and translated by the stored origin. Otherwise the output tile uses the captured cells and the same midpoint rule as the prototype. Placement is not imported. The rotation helper is the pure geometry module, which does not read the live catalogue.

Battle fields that the record does not have are the word "unavailable". That includes a null seed, a null keep-destruction time, enemy end gold, and per-building destruction time. A stored zero, such as a spawn count or player end gold, stays zero. An empty destroyed-building list is "none".

The outcome stored on a battle is the player's result. The browser, the outcome filter, and each city's battle link use that city's own result: the enemy in a player win is shown as a loss, and a draw stays a draw for both. The battle inspector keeps the stored value and labels it "Recorded outcome (player)". The enemy outcome next to it is that same record flipped, not a second stored field.

`mountSnapshotExplorer` returns `unmount`. Unmount removes the listeners and ignores a read, export, or import that finishes afterwards. Mounting the same element again unmounts the previous controller first. `close` only asks the host to hide the explorer, so a Balance Lab tab can keep the mount and call `unmount` when the tab is removed.

If IndexedDB cannot be opened, the game entry shows Retry and Back to game. A failed open does not keep a controller, and the shared library promise is cleared by `openGameLibrary`, so the next attempt opens the database again. Leaving the explorer before that attempt finishes does not leave the failure on screen.

### Measurements

One Vitest run on this revision, Node, memory adapter. Not a browser profile.

| Case | What was timed | Time |
|---|---|---:|
| 10,000 occurrence view, 100 city bodies, constructed in memory | Build the catalog | 39.4 ms |
| Same view | Browse one page | 3.2 ms |
| 10,000 occurrences of one stored city | Commit all | 675.1 ms |
| Same store | `exportLibrary` (the explorer's scan) | 45.3 ms |

The shared-body export is cheap because one city is hashed. Distinct cities still pay a hash per body inside `exportLibrary` and `query`. The E01.1a table above is that cost: a query of 10,000 distinct cities was about 250 ms. This slice does not add indexes. Pagination keeps the DOM to one page, which is the part that stays small when the scan does not.
