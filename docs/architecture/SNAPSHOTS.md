# Snapshot library

Status: E01.1a persistence foundation. Capture is not wired into a battle. That is E01.1b.

The library records pre-battle cities, separate occurrences of those cities, and battle summaries. It does not store replay frames, and it does not change combat, balance, or the regression reference.

## Modules

| Module | Role |
|---|---|
| `src/snapshot/` | Schema, canonical JSON, fingerprints, capture. No Phaser, no clock, no random ids, no storage. |
| `src/persistence/` | `SnapshotLibrary`: memory and IndexedDB adapters, import/export. |

`openMemoryLibrary(database)` is the headless and test adapter. Pass the same `createMemoryDatabase()` to a later `openMemoryLibrary` to see the previous rows.

`openIndexedDbLibrary()` uses the platform `indexedDB` database `backpack-clash.snapshots`. It does not fall back to memory when IndexedDB is missing. Tests pass `{ factory, name }`.

## Schema 1

`SNAPSHOT_SCHEMA_VERSION` is `1`. `RULES_VERSION` is `prototype-0.1` (independent facing, generic scars, draw is neither win nor loss). Bump `RULES_VERSION` when those rules change. A balance-only edit is caught by the balance fingerprint, not by this string.

`CitySnapshotContent` is the deduplicated body:

- `schemaVersion`, `rulesVersion`, `balanceFingerprint`
- `round`, `wins`, `losses`, `gold`, `nextId`
- buildings: `id`, `kind`, `x`, `y`, `w`, `h`, `rot`, `facing`, `cells`, `scarred`, `locked`

`kind` is the prototype type string, including an upgrade that replaced its base. There is no level or specialization field. `w`, `h`, and `cells` are the footprint at capture. Later placement rules must not recompute them. Cell order is the captured order. Buildings are stored sorted by id so the fingerprint does not depend on array order. Building array order can affect a fight, so a future replay must not assume this sort matches the live city array.

Round, wins, losses, and gold are part of the body. The same layout on a later round is a new content row. Two captures of that same body share the content row and keep separate occurrences.

The shop catalogue is not part of the city and is not stored.

These systems are not in schema 1. Adding them requires a new `schemaVersion`. Do not put empty placeholders on schema 1:

- territory and parcels
- terrain
- building level
- specialization distinct from today's kind swap
- resource allocation priorities
- boons

A positive `schemaVersion` other than 1 is archived. It is not read as a current city and it is not filled in with today's defaults. A schema 1 object with an unknown field is rejected, not stripped.

## Occurrences and battles

`SnapshotOccurrence` is one capture: `occurrenceId`, `contentId`, `runId`, `capturedAt` (UTC `Z` timestamp), `origin`, `appVersion`.

`origin.type` is `human`, `ai`, or `scripted`. `agent` and `profile` are optional on `ai` and `scripted`. Profiles are not an enum. The caller supplies the id and the timestamp. The library does not mint either.

`BattleRecord` stores `playerOccurrenceId` and `enemyOccurrenceId`, plus `rulesVersion`, `balanceFingerprint`, and `seed` (`null` until E01.2). Both ids must already exist, they must differ, and both cities must use that same rules version and balance fingerprint. This library does not record a fight under a different rules version.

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

`fingerprintBalance(config)` is the SHA-256 of the canonical config object. Pass `balance` in from the caller. The snapshot module does not import the global table. The balance document itself is not stored, so a city cannot be reconstructed against a config that was not kept elsewhere.

`src/sim/regression/record.ts` `balanceFingerprint()` is a 32-bit FNV used to notice regression drift. It is not a snapshot id. Do not write it into `balanceFingerprint`.

## Persistence

`SnapshotLibrary` methods are asynchronous and run one at a time on that instance. A failed validation or storage error rejects the promise and does not commit that attempt. `persistFault.failNext = true` aborts the next save once. That hook is for tests.

| Method | Behavior |
|---|---|
| `commitSnapshot(content, occurrence)` | Validates, dedupes content, inserts the occurrence. Repeating the same pair is a no-op. |
| `commitBattle(battle)` | Requires both occurrences and matching rules. |
| `getContent` / `getOccurrence` / `getBattle` | `null` when the id is absent. Throws `storage` when a stored city does not match its id. |
| `query` | Occurrences joined to cities. Filters are AND: `round`, `wins`, `losses`, `origin`, `schemaVersion`, `rulesVersion`, `balanceFingerprint`, `contentId`, `runId`. |
| `queryBattles` | `rulesVersion`, `balanceFingerprint`, `outcome`, `occurrenceId` (either side). |
| `listArchive` | Unsupported rows. They are not returned by `query`. |
| `exportLibrary` / `importLibrary` | Versioned JSON file. |
| `close` | Releases the IndexedDB connection. Memory data stays in the database object. |

Filtering scans the local library. That is enough for the prototype's thousands of small cities. There is no network store.

IndexedDB writes use one readwrite transaction (`clear` then `put`). A thrown error aborts the transaction. The adapter does not wait on non-database work inside the transaction, because IndexedDB would commit early. Two browser tabs can still interleave between the read and the write. The in-page queue only serializes one library instance.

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
  archive: ArchivedRecord[]
}
```

`serializeLibraryFile` writes canonical JSON. `parseLibraryJson` rejects text that is not JSON.

Import validates the file before it becomes the saved library. An identical row is reused. A second import of the same file inserts nothing. The same id with a different body rejects the whole file, including its other new rows. A declared `contentId` that is not the body's SHA-256 is a fingerprint mismatch and is not rewritten.

`formatVersion` other than 1, when it is a positive integer, archives the whole file under `unsupported-format` and does not read the cities inside it. A schema other than 1 archives that content, its occurrences, and battles that cite those occurrences under `unsupported-schema`. Export writes those payloads only in `archive`. They are not promoted back into `contents`.

`archiveId` is the SHA-256 of the canonical `{ payload, reason, schemaVersion }`. `storedAt` is not part of the id, so importing the same payload again does not create a second archive row and does not change the original timestamp.

## E01.1b integration

Wire one function used by the human ready path and by headless runs. Do it after the city is locked and before the opponent is chosen. Do not call it from `resolveSiege`, and do not change `src/sim/fight.ts`.

1. `const balanceFingerprint = await fingerprintBalance(balance)`.
2. `const content = captureCityContent({ city, round, wins, losses, rulesVersion: RULES_VERSION, balanceFingerprint })`.
3. `const occurrence = createOccurrence({ occurrenceId, contentId: await contentFingerprint(content), runId, capturedAt, origin, appVersion })`. Use `crypto.randomUUID()` and `new Date().toISOString()` at that edge. `capturedAt` must end in `Z`.
4. `await library.commitSnapshot(content, occurrence)`.
5. After the fight, `battleRecordFromFight({ ..., seed: null, fight })` and `await library.commitBattle(record)`. Copy the `FightResult` summary only.
6. Scripted rivals need their own occurrence (`origin: { type: 'scripted', agent }`) if a battle is going to cite them. A layout index is not a battle participant. Whether every rival is captured is still an open product choice; the schema cannot point at an index.
7. On `storage`, `validation`, or `conflict`, show the error. Do not continue as though the snapshot was saved.
8. Do not load an archived row, or a city whose `rulesVersion` or `balanceFingerprint` differs from the running rules, into `resolveSiege`. There is no migrator in this slice.

Browser code uses `openIndexedDbLibrary()`. Headless code uses `openMemoryLibrary`.

## Tests and limits

`npm test` covers schema round-trip, immutability, fingerprints, dedupe, origins, battles, import/export, malformed and conflicting files, unsupported versions, reopening an adapter, and failed writes. The same contract runs on the memory adapter and on `fake-indexeddb` 6.2.8 (dev dependency only; the game bundle does not import it).

`fake-indexeddb` does not cover quota eviction, private-mode partitioning, or two browser tabs. Those remain browser limits. Node has no platform IndexedDB, so the default `openIndexedDbLibrary()` call is covered only by the "missing IndexedDB" test.

Canonical JSON of ordinary numbers is engine-local. Integer fields are stable. A fractional gold or duration can theoretically differ across JS engines; this slice does not round those values.

Gameplay checks that belong to E01.1b are not in this slice: capture before opponent selection, and capture leaving `resolveSiege` results unchanged.
