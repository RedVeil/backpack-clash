# Backpack Clash — living game design v0.1
Status: agreed target for prototype; numeric examples and content tuning provisional. Territory and land-market rules were approved in E02.1. Supersedes conflicting legacy code and earlier proposals.

## Identity
Spatial city-building autobattler inspired by Backpack Battles (placement and run builds), Clash of Clans (city warfare) and Thronefall (meaningful specialization). The city is the build. Optimize a well-rounded persistent city against hidden opponents; no scouting or combat micromanagement. Same rules for human/AI snapshots; identical starting conditions/catalogue for prototype. No factory tug-of-war crossover.

## Loop and progression
Unlimited build phase: buy/place/rotate/upgrade buildings and parcels, manage economy and food priorities, inspect previews. Commit city and record snapshot before revealing opponent. Autonomous battle, configurable normal duration 60–120 seconds (initial value TBD); pause/speed controls affect playback, not simulation. At timeout both HQs take equal escalating chip damage bypassing mitigation/healing until one or both die. Simultaneous death/draw is a loss for both. Existing 10 wins / 3 losses retained as provisional configurable target. Each round grants base gold and building income; victory also grants guaranteed bonus gold and choice of reward (boons, gold, land; three options proposed). Land rewards are parcels and raise later land prices. Loss no victory reward. City persists; buildings restore automatically except explicit scarring effects, repairable with gold. No generic persistent scars. Boons persist for run, stack across effects; configurable repeatability/caps, no rarity for now. Prefer changes that reward placement, not universal stat inflation.

## Economy
Persistent gold for construction, upgrades, relocation, repairs, clearing and land. Fixed round settlement independent of combat duration; surviving economic buildings grant full income, destroyed ones reduced income (fraction TBD). Guaranteed base income prevents deadlocks. Raid loot only specialized effects, not universal. No mandatory gold upkeep.
Food is continuous allocated capacity, not stockpile or per-second currency. Producers supply within square influence; consumers have demand. Multiple producers can contribute, each capacity conserved; overlapping connections cannot duplicate resources. Fair proportional demand satisfaction subject to reachable supply; no reachable unmet demand while usable supply remains. Example 5 capacity / two 5-demand barracks => 2.5 each, 50% production speed. Define deterministic constrained fair allocation (not merely divide each farm independently). Default automatic; optional high/normal/low building priorities editable in build phase, recalculated dynamically on destruction. Zero allocation stops fully dependent production; support self-sufficient and enhanced modes as configurable variants, exact use TBD. Insufficient capacity slows spawn progress, not batch size. UI bubbles including fractional fills; no gold/food per-second displays. Economic buildings can output both gold and food in different proportions.
Future: gold-consuming combat effects drawing remaining persistent reserves, reserve food/Granary (capacity backup vs consumable reserve semantics TBD), additional resources such as iron. Model extensibly but do not implement speculative systems prematurely.

## Territory and terrain
Status labels used here: **Approved** (owner decision, E02.1), **Proposed** (provisional, may change), **Open** (undecided), **Deferred** (not planned for the prototype). Territory data model and validation are specified in [TERRITORY](../architecture/TERRITORY.md).

**Implementation status (E02.I).** Implemented headlessly and not yet playable: territory ownership in the city and run, seeded starting territory, the land market with price quotes, buying, repositioning new parcels and committing, forest clearing for gold, terrain-aware placement, and snapshots and the Snapshot Explorer carrying territory. The shipped game still plays the legacy 30×30 city with all land owned and no market. Terrain-aware combat (E02.5), the territory and market UI (E02.6), food, rewards and boons, and the procedural rival AI are planned. Provisional implementation choices (none approved): the headquarters placement policy, the market refreshing each build phase with bought offers staying unavailable until then, rerolls disabled by default, forest clearing cost and the starting area size, limits, prices and parcel sizes in the development configuration, the rule that a military output tile must be owned, walkable and unoccupied, and the small-start development values (48–64 tiles, terrain and buildable limits, parcel construction rectangles, and the small-start headquarters). See [TERRITORY](../architecture/TERRITORY.md#integration-e02i-run).

**Implementation status (E02.F).** Building footprints are occupied cells. A rectangle remains shorthand. Rotation is 90°, mirroring of a footprint is not supported, holes are rejected, and a specialization keeps the footprint. An optional authored military output rotates with the building; the shipped catalogue keeps the calculated output. Combat occupancy, destruction and tower centres use the occupied cells, and an empty bounding-box corner is not occupied. The compact catalogue and the 4×4 small-start configuration are provisional development documents; the shipped catalogue is unchanged. Geometry contract: [FOOTPRINTS](../architecture/FOOTPRINTS.md).

**Implementation status (E02.5a).** Headless battlefield assembly projects both territories, their actual terrain and irregular footprints into one envelope. Unowned gaps, the central strip and extra space due to unequal heights start as neutral grass. Centering by territory bounds, rounding odd padding down for the top offset and the example dimensions are provisional. Terrain generation, terrain-aware movement and line of sight, and procedural combat activation are subsequent slices. [BATTLEFIELD](../architecture/BATTLEFIELD.md)

**Implementation status (E02.5e.4).** The procedural development fixture can prepare, record, fight, replay and settle using shared commands. The shipped game remains on the legacy lane. E02.6 supplies the integrated territory and market interface and playtesting. [Procedural combat](../architecture/PROCEDURAL_COMBAT.md)

### Territory (approved)
- Cities occupy irregular, tile-based owned territory. It is not one rectangular grid.
- Starting territories use compact or moderately irregular shapes, never branching shapes. Starting conditions stay identical for every player in the prototype.
- Players can expand in all four directions.
- Land is acquired as randomized, rotatable parcels. A parcel is a set of tiles with a shape, a size and terrain per tile, all visible before purchase.
- A newly acquired parcel stays repositionable (move and rotate) during the current build phase, subject to the building rules below. Committing the city makes it permanent. Previously committed territory is never repositioned.
- Buildings may only occupy owned, buildable land. Units can traverse passable unoccupied land.
- Owned territory must stay orthogonally connected (diagonal contact does not connect).
- When attaching a new parcel, at least three distinct parcel tiles must touch existing owned land orthogonally (configurable; procedural development default 3). Each parcel tile counts once; diagonal contact does not count; the touching tiles need not be contiguous on the parcel.
- The resulting territory must not fully enclose unowned space inside its bounding rectangle. Concave shapes and indentations open to the outside are allowed.
- Starting territories remain compact or moderately irregular per generation; the row-and-column convexity rule applies to starting generation only, not to player expansion.
- Maximum territory width and height are configurable.
- Ownership gaps are never silently filled. A parcel that would create one is rejected.

### Land market
Approved:
- Land offers are randomized, and parcel shape, size and terrain composition are visible before purchase.
- Parcels are also obtainable as progression rewards.
- Price depends on tile count, terrain composition and total acquired territory. Price rises with the tiles owned beyond the starting territory. Free reward parcels count toward that total and so raise later prices. Prices update after each acquisition.
- All balancing values are configurable.

Proposed (initial formula, values undecided):
```
price = baseTilePrice × sumOfTerrainModifiers × (1 + expansionRate × additionalOwnedTiles)
```
`sumOfTerrainModifiers` is the sum of one modifier per parcel tile, by terrain. `additionalOwnedTiles` is current tile count minus starting tile count.

Proposed (not final rules): three offers per round; how offers refresh; terrain price modifiers; parcel size ranges; paid rerolls.

### Terrain categories
Approved categories. Their gameplay effects are specified here and implemented in later slices; E02.1 stores terrain as data only.

| Terrain | Rule |
|---|---|
| Grass | Standard buildable and traversable. |
| Forest | Clearable for gold. Slows movement. Blocks ranged attacks into and through forest. Attacks out of forest are permitted. |
| Rock | Blocks construction, movement and ranged attacks. |
| Water | Blocks construction and movement. Ranged attacks may cross it. |
| Fertile soil | Increases food production proportionally (footprint coverage). |
| Mineral deposit | Enables mine construction. |

Rock and water are permanent. No hills or elevation. Exact line-of-sight endpoints and mine coverage are for the implementation specs.

### Battlefield (approved rules, open numbers)
- Territory ownership must not create artificial movement barriers. Unowned gaps inside a city's bounding rectangle become traversable neutral terrain during combat.
- Both cities must connect to the battlefield across their effective frontage. A minimum effective battlefield height and a minimum separation between opposing cities are enforced.
- Neutral gap-fill tiles never become free owned construction space. Gap filling is a combat-assembly operation, separate from territory validation.
- No-man's-land is generated per battle from grass, forest, rock and water only. Seeded generation guarantees traversable routes between cities and no inaccessible HQs.
- Open: exact starting area, battlefield dimensions, terrain distribution, minimum height and separation values, and how territory fairness between cities is evaluated.

### Buildings on land
Buildings are mostly square or rectangular, occasionally irregular, and rotate. Upgrades preserve footprint. Newly placed buildings move and rotate freely until committed; committed move or rotate costs gold. Spawn direction is coupled to rotation (replacing the independent facing control). Demolish or sell for partial refund; permanent specialization. Preview deployment routes toward no-man's-land; show blocked outputs and inaccessible paths; do not reveal the enemy.

## Influence and synergies
Square range from every occupied footprint tile (Chebyshev distance, including diagonals); configurable per building/effect. One overlapping target tile qualifies; ignores obstacles/terrain. Each source counts once, exclude self. Receiver defines synergy conditions based on influencing types/categories/combinations. Support threshold and scaling bonuses, configurable caps/stacking, multiple independent effects. Direct auras also supported (e.g. heal passing units). Global scope uses city-wide building counts/types/categories/levels/specializations; support thresholds/scaling; distinguish persistent unlocks from live effects. Live effects disappear when contributors destroyed. Food capacity allocation separate from synergy counts. Global effects must not incentivize mindless spam over placement.

## Buildings and combat
All prototype base buildings available via categorized shop; no research or unlock gating for now. Non-branching buildings levels 1–3; branching buildings level 1 base, level 2 permanent specialization, no level 3 by default (architecture supports further levels). Generalist military branch retains/improves base unit. Footprints unchanged. Content below is initial catalogue direction, not finalized numerical data.
Economy: Farm (high food/low gold, fertile soil); Homestead (balanced); Market (high gold/low food, scales with distinct influencing building types); Mine (gold only, deposit required); Granary reserve concept deferred pending reserve rules. Potential hybrid economic/defensive effects (e.g. destruction-triggered damage) and local/global synergies. Exact economic specializations TBD.
Military base produces base unit; each specialization replaces output permanently. Barracks: infantry, heavy infantry, pikemen, militia swarm, berserkers, flail infantry. Archery: archer, crossbow high single-target, fast low-damage skirmisher, longbow, fire archer splash. Stables: cavalry, heavy cavalry, raiding cavalry. Siege workshop: ram/base, ballista single target, catapult area, possible support siege tower. Mercenary camp: base unit TBD, raiders, healers, buffers, slow/area damage specialists, possible defenders; unusual gold inputs future. Exact branches and mechanics subject to playtest.
Production supports interval, batch size (one or multiple), optional max units per battle, food demand, rotation-based output. Seven autonomous behaviors: Smash, Rush, Hunt, Raid, Siege, Defend, Support. Behavior tied to unit type/specialization. Counters primarily emerge from mechanics, terrain, range, speed, health, armor/penetration, attack timing, damage versus buildings and abilities (charge, splash, heal, slow); explicit multipliers optional. Specialization-specific targeting supported.
Defense: one base Tower; branches high single-target damage (Ballista), area (Bombard), durable/shield (Fortress), rapid short range, slow (Frost), healing (Sanctuary). Basic defenses self-sufficient, advanced resource requirements optional. Towers shoot over friendly walls, other buildings block LOS unless explicit exception; can shoot across neutral into enemy territory within range. Walls standard levels 1–3, synergy effects. Traps deferred. Support buildings can be passive enablers or active effects: Smithy, Temple, Training Grounds, Engineering Workshop, Monument; specializations and exact effects TBD. City center specializations future discussion.

## Snapshot library, AI and matchmaking
Capture every pre-combat city from earliest manual tests and AI runs, before opponent reveal; retain all outcomes including losses/draws. Snapshot includes owned parcels/terrain, buildings IDs/levels/specializations/rotation, gold and priorities, boons, round/record, schema/rules/balance version and origin. Recompute derived influence/food. Separate immutable snapshot content from battle records (both IDs, seed, results/metrics); dedupe content without losing occurrences. Archive old/incompatible data; never silently replay under wrong rules; explicitly migrate or reevaluate compatible versions. Local persistence/export first; no online backend required initially.
Opponent selection primarily by round; win/loss record weight starts at zero and rises configurably later. No scouting. Avoid matching own identical occurrence; fallback policy for sparse pools TBD. AI and human snapshots same validation. Heuristic agents play full runs using same legal actions, costs, rewards, terrain and allocation; AI vs AI self-play builds library. Profiles generalist, economy, aggression, defense, synergy, expansion, experimental. Keep diverse builds, not just winners. Later evolutionary tuning; no LLM required. Seeded headless simulation; test side symmetry and runtime before large tournaments.

## UI and balancing
Build: categorized shop, inspector, placement preview of food/synergy deltas, individually toggleable influence/food/deployment overlays, global synergy progress, boon panel, parcel shop. Battle: pause/speed, inspect units/buildings, show active effects and supply changes, overtime warning. Settlement: gold earned/lost, units spawned/efficiency, damage/heal, building outcomes, synergy loss, reward selection; inspect map directly.
Balance Lab tabs: buildings, units, economy/synergies, world, progression, Snapshot Explorer, Simulation Lab. Validated editable/saveable/restorable configs. Single battle, multi-seed repeated battle, tournaments, full AI runs. Metrics per unit/building, damage/heal, resource efficiency, popularity, boons/synergies, investment vs outcomes, duration/overtime; record provenance and sample sizes. UI and tests ship alongside systems.
Deferred: factions/heroes, research/unlocks, additional resources, stockpile combat mechanics, roads, directional influence, rarities, traps, evolutionary optimization, online multiplayer backend. Open tuning: prices, ranges, terrain/parcel distributions, thresholds, reward weights, repair/scar specifics, unit stats, starting footprint, HQ/overtime parameters. No numerical example is a final balance decision.
