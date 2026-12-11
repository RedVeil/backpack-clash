# Backpack Clash — living game design v0.1
Status: agreed target for prototype; numeric examples and content tuning provisional. E02.8 supersedes the E02.1 procedural parcel rules. Development values remain provisional.

## Identity
Spatial city-building autobattler inspired by Backpack Battles (placement and run builds), Clash of Clans (city warfare) and Thronefall (meaningful specialization). The city is the build. Optimize a well-rounded persistent city against hidden opponents; no scouting or combat micromanagement. Same rules for human/AI snapshots; identical starting conditions/catalogue for prototype. No factory tug-of-war crossover.

## Loop and progression
Unlimited build phase: buy/place/rotate/upgrade buildings and unlock adjacent map tiles, manage economy and food priorities, inspect previews. Commit city and record snapshot before revealing opponent. Autonomous battle, configurable normal duration 60–120 seconds (initial value TBD); pause/speed controls affect playback, not simulation. At timeout both HQs take equal escalating chip damage bypassing mitigation/healing until one or both die. Simultaneous death/draw is a loss for both. Existing 10 wins / 3 losses retained as provisional configurable target. Each round grants base gold and building income; victory also grants guaranteed bonus gold and choice of reward (boons, gold, land; three options proposed). Land rewards grant free tile unlocks chosen by the player. Free unlocks raise later land prices. Reward selection remains planned. Loss no victory reward. City persists; buildings restore automatically except explicit scarring effects, repairable with gold. No generic persistent scars. Boons persist for run, stack across effects; configurable repeatability/caps, no rarity for now. Prefer changes that reward placement, not universal stat inflation.

## Economy
Persistent gold for construction, upgrades, relocation, repairs, clearing and land. Fixed round settlement independent of combat duration; surviving economic buildings grant full income, destroyed ones reduced income (fraction TBD). Guaranteed base income prevents deadlocks. Raid loot only specialized effects, not universal. No mandatory gold upkeep.
Food is continuous allocated capacity, not stockpile or per-second currency. Producers supply within square influence; consumers have demand. Multiple producers can contribute, each capacity conserved; overlapping connections cannot duplicate resources. Fair proportional demand satisfaction subject to reachable supply; no reachable unmet demand while usable supply remains. Example 5 capacity / two 5-demand barracks => 2.5 each, 50% production speed. Define deterministic constrained fair allocation (not merely divide each farm independently). Default automatic; optional high/normal/low building priorities editable in build phase, recalculated dynamically on destruction. Zero allocation stops fully dependent production; support self-sufficient and enhanced modes as configurable variants, exact use TBD. Insufficient capacity slows spawn progress, not batch size. UI bubbles including fractional fills; no gold/food per-second displays. Economic buildings can output both gold and food in different proportions.
Future: gold-consuming combat effects drawing remaining persistent reserves, reserve food/Granary (capacity backup vs consumable reserve semantics TBD), additional resources such as iron. Model extensibly but do not implement speculative systems prematurely.

## Territory and terrain
Procedural play starts with a fully generated, fixed player map. Its purchasable rectangle contains a compact, orthogonally connected starting territory and visible locked tiles. An independently configured neutral half extends toward the opponent. Terrain, region and ownership are independent. The active development defaults (E02.9) give each player a 21×21 purchasable region, 108–144 starting tiles, a 6×6 headquarters on ordinary grass and a six-column neutral half, for a 54×21 combined battlefield. The prior 14×14 / 48–64 / 4×4 / 36×14 package remains available for historical fixtures ([REVISED_GRID](../architecture/REVISED_GRID.md)).

### Land unlocking

- During build, a player can buy one locked tile that shares an edge with owned territory. Every terrain type is eligible under the same rule, and a purchase changes ownership permanently.
- Price starts at 4 gold, increasing by 2 gold after every five acquisitions. Initially owned tiles are excluded. Free unlocks count as acquisitions.
- Buildings occupy owned, suitable tiles, and terrain clearing is restricted to owned tiles. Permanent neutral tiles cannot be unlocked or modified.
- Parcel offers, rerolls, parcel movement and ownership-dependent battle dimensions belong to the historical procedural rules.
- The Land category shows price and progression, highlights the purchase frontier and uses the same single-tile command as procedural rivals.

Generation, persistence, and configurable values are specified in [Persistent full-map territory](../architecture/FULL_MAP_TERRITORY.md). The legacy square and historical procedural parcel recordings keep their original rules.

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

### Battlefield

- Combat assembles both complete maps, with the opposing half reflected so the neutral halves meet at the centre. The active development field is 54×21 (E02.9); E02.8 remains 36×14 in historical recordings.
- Locked and owned tiles of the same terrain have identical movement and ranged behavior. Combat deploys units from actual military buildings.
- Unit damage reach is configured per catalogue unit (`attackKind`, `attackRange`, `acquisitionRange`), independent of peel role defaults. The procedural-play route uses the combined E02.9 + E06.1 rules id `procedural-combat:full-map-v2-attack-ranges-v1`; isolated regression and historical full-map v1/v2 combat keep their own rules identifiers. Legacy and earlier procedural rules without those ids keep the prior melee gate. Provisional range tables are in [UNIT_ATTACK_RANGES](../architecture/UNIT_ATTACK_RANGES.md).
- Permanent geography is checked for routes, including headquarters and military deployment reachability. Buildings can create tactical obstructions. Incompatible geography is a preparation failure and opponent selection can try another opponent.

### Buildings on land
Buildings are mostly square or rectangular, occasionally irregular, and rotate in 90° steps. The [footprint contract](../architecture/FOOTPRINTS.md) describes occupied cells and military outputs. Upgrades preserve footprint. Newly placed buildings move and rotate freely until committed; committed move or rotate costs gold. Spawn direction is coupled to rotation (replacing the independent facing control). Demolish or sell for partial refund; permanent specialization. Preview deployment routes toward no-man's-land; show blocked outputs and inaccessible paths; do not reveal the enemy.

## Influence and synergies
Square range from every occupied footprint tile (Chebyshev distance, including diagonals); configurable per building/effect. One overlapping target tile qualifies; ignores obstacles/terrain. Each source counts once, exclude self. Receiver defines synergy conditions based on influencing types/categories/combinations. Support threshold and scaling bonuses, configurable caps/stacking, multiple independent effects. Direct auras also supported (e.g. heal passing units). Global scope uses city-wide building counts/types/categories/levels/specializations; support thresholds/scaling; distinguish persistent unlocks from live effects. Live effects disappear when contributors destroyed. Food capacity allocation separate from synergy counts. Global effects must not incentivize mindless spam over placement.

## Buildings and combat
All prototype base buildings available via categorized shop; no research or unlock gating for now. Non-branching buildings levels 1–3; branching buildings level 1 base, level 2 permanent specialization, no level 3 by default (architecture supports further levels). Generalist military branch retains/improves base unit. Footprints unchanged. Content below is initial catalogue direction, not finalized numerical data.
Economy: Farm (high food/low gold, fertile soil); Homestead (balanced); Market (high gold/low food, scales with distinct influencing building types); Mine (gold only, deposit required); Granary reserve concept deferred pending reserve rules. Potential hybrid economic/defensive effects (e.g. destruction-triggered damage) and local/global synergies. Exact economic specializations TBD.
Military base produces base unit; each specialization replaces output permanently. Barracks: infantry, heavy infantry, pikemen, militia swarm, berserkers, flail infantry. Archery: archer, crossbow high single-target, fast low-damage skirmisher, longbow, fire archer splash. Stables: cavalry, heavy cavalry, raiding cavalry. Siege workshop: ram/base, ballista single target, catapult area, possible support siege tower. Mercenary camp: base unit TBD, raiders, healers, buffers, slow/area damage specialists, possible defenders; unusual gold inputs future. Exact branches and mechanics subject to playtest.
Production supports interval, batch size (one or multiple), optional max units per battle, food demand, rotation-based output. Seven autonomous behaviors: Smash, Rush, Hunt, Raid, Siege, Defend, Support. Behavior tied to unit type/specialization. Counters primarily emerge from mechanics, terrain, range, speed, health, armor/penetration, attack timing, damage versus buildings and abilities (charge, splash, heal, slow); explicit multipliers optional. Specialization-specific targeting supported.
Defense: one base Tower; branches high single-target damage (Ballista), area (Bombard), durable/shield (Fortress), rapid short range, slow (Frost), healing (Sanctuary). Basic defenses self-sufficient, advanced resource requirements optional. Towers shoot over friendly walls, other buildings block LOS unless explicit exception; can shoot across neutral into enemy territory within range. Walls standard levels 1–3, synergy effects. Traps deferred. Support buildings can be passive enablers or active effects: Smithy, Temple, Training Grounds, Engineering Workshop, Monument; specializations and exact effects TBD. City center specializations future discussion.

## Snapshot library, AI and matchmaking
Capture every pre-combat city from earliest manual tests and AI runs, before opponent reveal; retain all outcomes including losses/draws. Snapshot includes complete terrain and ownership, map generation information, buildings IDs/levels/specializations/rotation, gold and priorities, boons, round/record, schema/rules/balance version and origin. Recompute derived influence/food. Separate immutable snapshot content from battle records (both IDs, seed, results/metrics); dedupe content without losing occurrences. Archive old/incompatible data; never silently replay under wrong rules; explicitly migrate or reevaluate compatible versions. Local persistence/export first; no online backend required initially.
Opponent selection primarily by round; win/loss record weight starts at zero and rises configurably later. No scouting. Avoid matching own identical occurrence; fallback policy for sparse pools TBD. AI and human snapshots same validation. Heuristic agents play full runs using same legal actions, costs, rewards, terrain and allocation; AI vs AI self-play builds library. Profiles generalist, economy, aggression, defense, synergy, expansion, experimental. Keep diverse builds, not just winners. Later evolutionary tuning; no LLM required. Seeded headless simulation; test side symmetry and runtime before large tournaments.

## UI and balancing
Build: categorized shop, inspector, placement preview of food/synergy deltas, individually toggleable influence/food/deployment overlays, global synergy progress, boon panel, land purchasing tool. Battle: pause/speed, inspect units/buildings, show active effects and supply changes, overtime warning. Settlement: gold earned/lost, units spawned/efficiency, damage/heal, building outcomes, synergy loss, reward selection; inspect map directly.
Balance Lab tabs: buildings, units, economy/synergies, world, progression, Snapshot Explorer, Simulation Lab. Validated editable/saveable/restorable configs. Single battle, multi-seed repeated battle, tournaments, full AI runs. Metrics per unit/building, damage/heal, resource efficiency, popularity, boons/synergies, investment vs outcomes, duration/overtime; record provenance and sample sizes. UI and tests ship alongside systems.
Deferred: factions/heroes, research/unlocks, additional resources, stockpile combat mechanics, roads, directional influence, rarities, traps, evolutionary optimization, online multiplayer backend. Open tuning: prices, ranges, terrain distributions, thresholds, reward weights, repair/scar specifics, unit stats, starting footprint, HQ/overtime parameters. No numerical example is a final balance decision.
