# Procedural territory UI · E02.6

E02.8 shows complete ownership and terrain and uses the Land category for tile purchasing. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

## Playable procedural loop (E02.6e)

Run `npm run dev` and open `/?procedural-play=1`. This starts a **new** run under `proceduralCombatDevelopmentConfig()`: seeded starting territory and headquarters, shop and land market, without the development fixture buildings. Round, gold, wins and losses stay in the shared `RunState` owned by `ProceduralPlayScene` across build, `FightScene` and settlement return.

**Build-phase HUD (procedural play):** A unified bottom shop bar (Economy · Military · Defense · Support · Land) replaces separate Buildings / Land / Terrain tabs. One category row expands at a time; Land reuses market offers and placement commands. A collapsible terrain sidebar on the right keeps legend, overlays, inspection and forest clearing available while shopping or placing. Map clicks in inspect mode show building details when a footprint is hit, otherwise terrain facts from the sidebar.

- **Modules:** `territoryDevModules(null)` mounts buildings, market and terrain together. Tab buttons show one module’s tools and panel at a time; the shared host still enforces exclusive map input per mode.
- **Ready / Retry save / New run:** UI gates live in `derivePlayUiState` (`src/game/territory/play/lifecycle.ts`). Ready is enabled in build (no pending attempt) and Retry save when a commitment exists but storage failed (`controller.pending` and `phase === 'committed'`). New run stays enabled after `run.over` whenever recording is not in flight. HUD buttons use real `disabled` state; module panel controls follow `editingAllowed`.
- **Edit guard:** `ProceduralPlayScene` owns the authoritative `RunState`. `createTerritoryHost` receives `canEdit` and rejects every build edit at `execute`, map click and keyboard paths. `replaceRun` keeps the host in sync after commit, recovery, settlement return and preparation rollback. `runEpoch` drops stale commit callbacks after **New run** or scene dispose. Map input uses `editsEnabled`; camera pan, zoom and fit stay available while editing is locked.
- **Ready pipeline:** Uses `createCommitController`, `proceduralOpponentSelector` (profiles, `prepareBattle` failures, minimal headquarters fallback), and the same recording path as procedural combat. `resolveFailedCommitOutcome` keys rollback on `controller.pending`: preparation failures restore the pre-Ready build; recorder-open and storage failures keep the committed run and prepared matchup. Recording retries reuse the prepared opponent and field without re-picking. Edits stay locked while committed or while `controller.busy`.
- **HUD locking:** Module tools and panels use the `inert` attribute while editing is disallowed so module-owned `disabled` states (affordability, illegality) are not overwritten. **Fit territory** and **Pan mode** live in `territory-play-camera` and stay available during recovery and after run completion.
- **Combat return:** `FightScene` continues with `returnScene: 'procedural-play'`. `pressContinue` already calls `beginBuildPhase`; scene `init` opens build only when `phase !== 'build'` so the round is not advanced twice.
- **Dev fixtures:** `/?procedural-territory=small|expanded` and `&territory-module=` remain for isolated module work. `/?procedural-combat=1` and Snapshot Explorer are unchanged. Shipped legacy play stays the default `/` entry.

Headless coverage lives in `src/game/territory/play/lifecycle.test.ts`, `opponent.test.ts`, and `integration.test.ts` (UI gates, edit guard, storage retry, land buy, terrain clear, multi-round library + Snapshot Explorer replay, module switching).

**Interactive verification:** Cloud agent headless Chromium renders the procedural-play HUD and territory with `--enable-unsafe-swiftshader` (see artifacts on PR #47). Full Ready → fight → settlement → multi-round smoke is still owner-verified locally (`npm run dev`, `/?procedural-play=1`). E02 is not marked fully validated until that pass is recorded.

## Development fixtures (E02.6a)

Run `npm run dev` and open `/?procedural-territory=small` (also `=1`) or `/?procedural-territory=expanded`. The fixture links switch between deterministic cities from the compact procedural combat configuration. The small fixture uses seed 1 and has 48 starting tiles. The expanded fixture uses seed 8 and buys two generated offers through `buyParcel`. It has 69 owned tiles, all six terrain types and a bounding origin of (−5, −3). Both cities include a headquarters, an irregular rotated barracks with an authored output, and a farm. The placements and visual styling are provisional development choices. [Parent issue #4](https://github.com/RedVeil/backpack-clash/issues/4)

## Existing build and combat UI

| Area | Existing behavior and reuse |
|---|---|
| Build scene | `buildScene.ts` uses the rules' square `geometry.grid`, an approach strip and fixed camera bounds. Its shop, ghost, selection, rotation, tooltips and Ready controller share scene-local state. Keep this entry point for shipped play and historical compact legacy fixtures. |
| Rendering | `drawCityGrid` fills the square-lane role. `drawBuildingShell`, `outlineSegments`, `BuildingLabels` and `drawSpawnTriangle` already support actual occupied cells. Territory rendering reuses those primitives and the prepared combat terrain palette. |
| Coordinates and input | Legacy build uses Phaser's `getWorldPoint` followed by division by `TILE`. Mouse, keyboard and DOM buttons mutate scene-local tools. The procedural host centralizes input-to-tile conversion, dispatch and cleanup for its own scene. |
| HUD | The legacy DOM HUD contains shop and battle lifecycle handlers. The territory HUD uses the existing DOM styling and lends each module its own toolbar and panel roots. It stays fixed while the map moves. |
| Procedural combat | `/?procedural-combat=1` generates a compact city headlessly and exposes Ready, playback and recording. It remains independently accessible. The territory scene displays city-local ownership. Prepared combat separately projects both cities to a shared battlefield with traversable neutral terrain in the gaps. [Combat activation](PROCEDURAL_COMBAT.md) · [Battlefield preparation](BATTLE_PREPARATION.md) |

## Coordinates and camera

The public module imports live at `src/game/territory/index.ts`. Coordinates in the project grow right and down.

| Space | Convention |
|---|---|
| Browser client | CSS pixels in the browser viewport. `clientToScreen` accounts for the canvas position and CSS scale. |
| Screen | Logical pixels from the top-left of the game canvas. `CameraView.viewport` is the map's rectangle in screen pixels and can be inset below the HUD. |
| World | Unzoomed Phaser pixels. `screenToWorld` and `worldToScreen` use the same pixel-rounded viewport center as Phaser, including at odd dimensions. `viewportBounds` returns the visible world rectangle. |
| City tile | Signed integer grid coordinates, independent of territory bounds and camera. `tileToWorld` returns the upper-left corner at `tile × tileSize`. `tileCenter` returns the center and `tileBounds` returns the half-open pixel rectangle. `worldToTile` floors each axis, so values just left of zero belong to tile −1. |
| Parcel and footprint | Use `parcelTiles` for a rotated and translated parcel. Use a command preview's occupied cells or the placed building's authoritative `cells`. Use `parcelAt` and `footprintAt` with a city tile. Empty corners miss, even inside a shape's bounding rectangle. Reuse a `buildOccupancyIndex` for repeated parcel hits and rebuild it after a territory edit. |

Use the delivered `WorldPointer` for map events. Custom interactions that start from another screen position must use the shared helpers and the current `camera.view`. The build scene uses a 16-pixel tile inherited from the prototype.

`TerritoryCamera` supports configurable `minZoom`, `maxZoom` and `fitPadding`. The development defaults are 0.12× to 4× with 28 screen pixels of padding. It fits current parcel bounds at startup and when **Fit territory** is pressed. Accepted commands and window resize preserve the zoom and world center. Scroll zoom anchors on the pointer. Right mouse, middle mouse, Space + drag and **Pan mode** all move the camera. Sticky Pan mode takes over primary drags until toggled off or cancelled with Escape. There are no camera bounds tied to the initial city, so new land in any direction stays reachable.

## Rendering and previews

`TerritoryRenderer.render(run)` draws the owned cells derived from `city.territory.parcels`, then draws building shells from `city.buildings[*].cells`. Signed tiles retain the same world positions as parcels are added or repositioned. Unowned cells show the scene background. A muted outside line marks ownership, with restrained interior parcel seams and gold dashes for parcels that are still movable. Military markers use the resolved output tile and direction. Label widths follow the footprint at development zoom.

Each module gets a `PreviewLayer`. Call `replace(overlays)` to publish a complete ordered list for that module or `clear()` to remove its list. Each list has its own lifetime. The shared renderer draws these world-space descriptions above the city and leaves the run untouched.

| Overlay `type` | Inputs |
|---|---|
| `tiles` | `cells`, optional color and alpha |
| `placement` | Actual `cells`, a command quote's `valid` state, and `shape: 'building' \| 'parcel'` |
| `building-outline`, `parcel-outline`, `selection` | Occupied `cells`, optional color |
| `output` | Output `tile` and resolved `facing`, optional color |
| `terrain` | City-positioned `tiles` carrying terrain, optional alpha |
| `rejection` | Known offending `tiles` for an optional cross marker. Commands provide a message even when no specific offending tile is available. |

[Small start](media/territory-small.png) · [Expanded](media/territory-expanded.png) · [Expanded after resize and fit](media/territory-expanded-resized.png)

## Module and input lifecycle

Export a default `InteractionModule<'buildings' | 'market' | 'terrain'>` with the concrete owner as its type argument and `id`. The development registry discovers each package's `module.ts` independently. Keep the entry module free of side effects until `mount(context)`.

- **Mount.** Read `context.run` as a deep read-only view. `mountHud('tools' | 'panel')` returns your package's own stable element per slot. Attach DOM listeners with `{ signal: context.signal }`. `onRunChange(run)` is called during startup and after each accepted command, even for an inactive package. Reconcile IDs and cached queries against the new run there.
- **Activate.** Call `activate(mode)` from your toolbar, panel or active tool. Only one package receives `onPointer`, `onClick` and `onKey` for the current mode. `inspect` is the initial mode. Clicks are primary-button releases within the viewport and are dropped when the mode changed during the press. `onPointer(null)` hides hover or placement previews when the pointer leaves or a camera gesture takes over. Keyboard callbacks are map-scoped. Return `true` to consume a key.
- **Evaluate and execute.** Call `evaluate(edit)` to quote and render preview feedback. Call `execute(edit)` from an input or HUD action. The host uses the shared command system, replaces the run only on acceptance, redraws the city, and then calls all run listeners. Rejections display the command message in the HUD. `status(message)` is available for tool-specific feedback. Keep run-change and pointer callbacks for rendering and queries. [Commands](COMMANDS.md)
- **Select and cancel.** The active owner can use `select()` for a building ID, parcel ID or city tile. Render any selection treatment through your preview layer. A mode change calls the old tool's `onExit`, clears its selection and overlays and calls the new tool's `onEnter`. Escape or `cancel()` returns to `inspect` and resets the tool without issuing an edit. A temporary camera gesture suspends world input and restores the same mode when it ends.
- **Dispose.** Shutdown and destruction detach pointer, wheel, keyboard and resize handlers, stop any pointer capture, abort module signals, run each module's `dispose` hook, and remove its HUD and graphics. Clean up resources that use neither the signal nor the supplied roots in `dispose`.

## Exclusive package ownership

Each slice edits and tests only its own directory and adds a default-exporting `module.ts` there. Each package imports the common contract from `../index` and shared pure domain helpers as needed. The scene, renderer, camera, registry and peer packages require no edits for integration into the development host.

| Slice | Directory and modes | Integration requirements |
|---|---|---|
| E02.6b · Buildings | `src/game/territory/buildings/` · `inspect`, `building-placement` | Mount the shop and inspector. Read shop/catalogue and building data from the run. Select with `footprintAt`. Use `placeBuilding`, `moveBuilding`, `upgradeBuilding` and `setOutputDirection` where supported. Resolve rotation with the shared footprint geometry (for example `nextRotation(resolveFootprint(spec), rot)`). Use the preview's actual footprint and output cell and the rotated authored facing, when present. Use `placement`, `selection`, `output` and known rejection tiles for feedback. Existing commands set costs and authored-output rules. [Footprints](FOOTPRINTS.md) |
| E02.6c · Land market | `src/game/territory/market/` · `parcel-placement` | Mount offers and market controls. Read offers and status from `run.market`. Derive prices using `priceForTerritory` and the current rules. Rotate and place masks with `parcelTiles`. Use terrain and parcel overlays. Send the displayed price as `expectedPrice` on `buyParcel`. Refresh quotes after any accepted edit. Hit-test acquired parcels with `parcelAt` and use `repositionParcel` for `new` parcels. Read refresh policy and reroll configuration. Use `rerollLandMarket` when enabled. Automatic refresh belongs to the build-phase lifecycle. [Land market](LAND_MARKET.md) |
| E02.6d · Terrain | `src/game/territory/terrain/` · `terrain-inspection`, `terrain-clearing` | Mount terrain legend, inspection and visualization controls. Derive terrain data from owned tiles and `run.rules.territory`. Keep suitability hints in the module's overlay layer and reuse shared construction queries. Evaluate `clearTerrain` for cost and legality before executing it. Consume the updated authoritative terrain on run change. [Terrain](TERRAIN.md) |

## Verification and boundaries

- Use `createTerritoryHost(options, [module])` with a fixture run, a `TerritoryCamera`, and fake rendering and mounting callbacks for headless tests. Drive `move`, `click` (pass the press's `inputVersion`), `key`, camera gestures and `dispose` directly. See `interaction.test.ts` and `coordinates.test.ts` for examples with real commands and data.
- For Chromium development, append `&territory-module=buildings`, `market` or `terrain` to a fixture route to mount only that entry. Omit the parameter to mount all present packages. Both fixtures are available within the same view. Reload after adding a new `module.ts` or restart Vite if its file discovery has not picked it up.
- The foundation covers map rendering, camera and the development host. The three UI packages, Ready from this view, procedural rival selection in shipped play, touch gestures and human playtesting belong to follow-up work. Fixture links create fresh development runs. Visuals remain prototype styling.
