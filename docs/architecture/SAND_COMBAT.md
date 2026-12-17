# Sand-inspired combat · E06.1d / E06.1e

Status: wired into procedural combat. Default for `/?procedural-play=1`. Historical combat rules keep flow-field movement, attack slots, and their previous targeting.

Rules ids:

| Id | Behavior |
|---|---|
| `procedural-combat:full-map-v2-sand-movement-v3` | Procedural-play default. E06.1e.2 conditional HQ attraction and open-field lane preservation. |
| `procedural-combat:full-map-v2-sand-movement-v2` | E06.1e.1. Recorded battles keep this id: local building fallback and HQ-band advancement on neutral and own-city tiles. |
| `procedural-combat:full-map-v2-sand-movement-v1` | E06.1d. Hunt ignores buildings while any enemy unit is alive, equal bypasses prefer down, and acquisition treats the building cell itself as a sight blocker. |

Both v1 and later ids use E06.1 attack geometry (declared attack kind, attack range, and acquisition range). They do not force those fields onto older documents. A full-map section, when present, must stay `full-map:v2`. A smaller procedural battlefield may use either id in tests. Recorded procedural-play battles still use the full-map v2 generator. A stored battle replays the id in its configuration. New recordings use v3. v1 and v2 are not rewritten in place.

`sandMovementDevelopmentConfig()` is `fullMapDevelopmentConfig()` with only `combatRules` changed. Unit stats, building stats, terrain generation, attack ranges, acquisition ranges, economy, and progression are unchanged.

## How to compare

| Route | Movement |
|---|---|
| `/?procedural-play=1` | Sand-inspired. Development default. |
| `/?procedural-play=1&movement=flow` | Previous flow-field combat with attack ranges. |
| `/?procedural-play=1&sand-debug=1` | Sand movement, and the Paths toggle draws aggro, ranges, candidates, and failure marks. |

`sand-debug=1` is development-only. Frames omit the overlay when it is off, so recordings stay free of that payload. With the overlay, each army's preferred HQ band is a faint row span, lane bounds are a faint horizontal outline, battlefield region is a small tinted disc on the unit, an eligible HQ-attraction tick is a blue ring, lane-objective suppression is an orange box on the unit, a blue vertical mark is a centerward correction, an amber box is a building chosen as a fallback, and a white dot shows the lateral bypass preference. Full navigation-mask colors stay on the existing `navigation-masks=1` view.

## Tick order

On a sand tick, after the existing spawn, economy, and tower pulses:

1. Aggro and attack eligibility are read from the post-spawn battlefield.
2. Every living unit submits ranked intentions, including units that will stay.
3. One resolver pass accepts or rejects those intentions. Evaluation is right to left. Vertical order flips with tick parity. The first valid claimant wins. There is no waiting-time or random priority.
4. Accepted steps are applied as one batch. Origins are cleared before destinations. A failed batch applies no steps and records `atomicExecutionFailures`.
5. Attack range and line of sight are checked again on the cells units actually occupy.
6. Unit damage is applied together, after every strike for the tick has been chosen. Claim order does not give either army an attack. Tower damage still happens in the existing pulse, before movement.
7. Deaths and building destruction use the existing cleanup.
8. If any building died, navigation masks are regenerated once. Unit movement, spawn, and death do not regenerate masks.

Flow-field combat still plans and damages inside distance groups. Sand can strike on the tick a unit steps into range, when its cooldown is already ready. A unit's cooldown still advances only while it has an immediate target, matching the previous shot clock. Distance-group damage is not used.

## Movement

Player units normally advance left to right. Enemy units advance right to left. Steps are one cardinal cell. Speeds, budgets, and terrain departure costs are the existing movement table. A unit moves at most once per tick.

Ordinary rank, when the unit has no aggro target:

1. Forward, including when a unit occupies that cell and might leave this tick.
2. The lateral direction whose opening distance is nearest. `NO_OPENING_DISTANCE` (-1) is unavailable, not a short distance.
3. The other lateral, when it also has an opening.
4. Stay.

On v1, ties on opening distance use the next three cells of unit congestion, then down before up.

On v2 the same distance and congestion comparisons come first. A shorter opening still wins when the longer one is closer to the headquarters. The compared row is the opening cell, not only the neighboring cell. When distance, congestion, and opening-row distance to the opposing headquarters center are equal, the tie alternates by `(unit id + tick) & 1`. Backward is not a normal alternative when forward and both laterals are blocked. Fallback movement, used when that side has no forward route, uses the same tie instead of always preferring down.

On v3, HQ-aware bypass tie-breaking applies only inside the enemy town and only when lane-objective scans would permit HQ attraction. Outside the enemy town, equal openings use distance, congestion, and the deterministic alternating tie only.

## Battlefield regions

Each cell is classified for movement guidance using the battlefield's region and side data:

- **Own town** — owned city, city gap, locked purchasable tiles, and extra-neutral tiles belonging to the unit's city. Not the permanent neutral strip.
- **Neutral battlefield** — the permanent `central-neutral` strip only.
- **Enemy town** — the opposing city's owned, locked, gap, and extra-neutral tiles. Not the permanent neutral strip.

Boundaries are not inferred from hardcoded field dimensions.

## Preferred HQ band

v2+ only. At battle start each army takes a preferred row band from the opposing headquarters footprint: the minimum and maximum occupied keep rows. The band is not the map center and its height is not fixed. It is stored for the battle and is not recomputed when the keep moves or dies.

Inside the band, ordinary advancement stays forward-first. There is no pull toward the exact center row.

Outside the band, an ordinary step prefers one centerward cell about once every `SAND_HQ_CENTERWARD_INTERVAL` successful advance or fallback steps. The interval is 3 and is provisional. A unit's phase is its id modulo 3, so a group does not sidestep on the same tick.

That centerward step is used only when it is physically open, permitted by that side's navigation mask, closer to the band, no more congested than forward, not the cell the unit just left, and both the current forward cell and the forward cell from the destination are open and permitted. Otherwise the unit keeps ordinary forward movement or the existing lateral bypass. Aggro, an immediate attack, and escape from an excluded cell ignore the band. The band never forbids a legal step outside it.

On v3, centerward correction and HQ-aware bypass ties are additionally gated:

1. The unit is in the **enemy town**.
2. The unit is outside the opposing HQ preferred band.
3. The unit has no active local aggro target and no immediately attackable target.
4. No eligible enemy objective remains **ahead** in the unit's current lane (see below).
5. The centerward interval permits the step.

Lane scans are strategic movement guidance only. They do not extend acquisition range, override line of sight, or assign aggro. They use a pre-movement footprint snapshot; building cells refresh after destruction.

### Lane objectives

The current lane is the unit's row plus `SAND_LANE_HALF_WIDTH` rows above and below (inclusive). The provisional constant `SAND_LANE_HALF_WIDTH` is 2.

An enemy objective qualifies when it is alive, is an eligible target for the moving unit's role, has at least one occupied cell in the lane, and at least one of those cells is ahead in that army's normal advancement direction. Multi-cell buildings are evaluated by footprint cells, not building centers. Targets behind the unit do not suppress attraction. Targets the unit cannot attack do not suppress it.

When `forwardRouteExists` is false for that side, ordinary steps ignore `advancePermitted` and still refuse backward. The missing route is counted.

## When the strategic mask is ignored

`advancePermitted` (`ordinaryAdvancePermitted`) constrains ordinary advance only. It does not block:

1. A physically legal step that approaches the selected aggro target, including backward when that step is the approach.
2. Leaving a cell where `advancePermitted` is 0. Permitted neighbors are tried first, then any other physically legal cardinal, then stay. Rock, water, and living buildings stay blocked.
3. An attack. Strikes do not consult the mask.

A unit that cannot leave an excluded cell is counted as `trappedExcluded`. Nothing is teleported or deleted.

Living buildings are impassable during the step even when the mask left an enemy building transparent. Destruction regenerates the mask, and a later tick may enter that cell. Smash no longer pays a flow-field break cost to walk through a living building.

## Aggro and attacks

Before intentions, each unit looks at enemies inside its own acquisition range, and at buildings it is allowed to attack inside the larger of acquisition and attack range. The search is local. There is no map-wide hunt. Older rules ids still search the whole map.

Eligible targets and role preference are separate. An enemy unit outside this search, or one whose approach is blocked, does not remove a nearby building. The choice order is:

1. An eligible target that can be attacked now.
2. An accessible preferred target inside the search.
3. Another accessible eligible local enemy.
4. Ordinary directional advancement.

An immediately attackable building stays selected when a unit enters acquisition range but is not itself immediately attackable. A building behind the unit is eligible when the local range, line of sight, and approach checks pass. Explicit refusals stay: a unit with `attackBuildings` false does not take buildings, and siege without `peelToUnits` does not take units. Range, acquisition, line of sight, cooldown, and the strike-cell check are unchanged.

Melee acquisition is blocked by rock, water, walls, and other buildings. Forest does not block it. Ranged acquisition uses the existing ranged line of sight: rock, walls, buildings, and forest block; water does not. Units do not block acquisition on their own. A wall or building can be the target when the unit attacks structures. A unit is not chased through a wall just because it is close.

An immediately attackable target outranks a target that still needs a step, including when peel would otherwise drop buildings because a unit is merely inside acquisition. The unit stays, including while the shot is on cooldown. There is no kiting and no ranged retreat.

If the target is not yet in range, neighboring cells are scored by squared cell distance (`dx² + dy²`), with a penalty for a cell another unit occupies and for an unjustified reverse step. Rush adds a bonus to a forward step that does not increase that distance. No path is calculated and no attack slot is reserved.

Chebyshev distance is not the approach measure. From `(2,2)` toward `(4,4)`, the steps `(3,2)` and `(2,3)` leave Chebyshev unchanged and still reduce squared distance. Treating that as no progress marked an open diagonal target as persistently blocked.

A physically obstructed enemy is not acquired. A reducing step that is only occupied stays a candidate. Three consecutive movement-ready attempts that do not reduce squared cell distance quiet that target for eight ticks (`SAND_TARGET_FAIL_THRESHOLD`, `SAND_TARGET_QUIET_TICKS`). Ticks spent waiting on budget are not attempts. The quiet record stores the approach class at that moment. The target returns when the quiet expires, its cell changes, the approach becomes open after having been blocked, or it becomes immediately attackable. An approach that was already open does not clear the quiet by itself. Dead units, dead buildings, and expired quiet keys are removed from that memory.

A building strike is aimed at a footprint cell the attack can actually hit. Among those cells the nearest by squared cell distance is used. The forward-building preference looks only at the in-bounds cell directly ahead.

Returning to the previous cell is ranked after other ordinary steps when another step exists. Aggro may still return when the target changed, forward is physically blocked, the unit is excluded, or that step is the only one that gets closer. The penalty is not a permanent ban.

## Roles

Every role uses the same resolver. The orders in the catalogue are smash, rush, loot, and siege. Defend and Support are described in the GDD and are not implemented here.

v2 preferences. v1 hunt still ignores buildings while any enemy unit is alive, and v1 rush and loot still ignore buildings that are not on the forward cell.

| Order | Preference |
|---|---|
| Smash | Enemy units, then a building on the forward cell, then other attackable buildings. |
| Rush | Peeling units, then a building on the forward cell, then other nearby buildings. With no local target the unit advances. |
| Hunt | The nearest locally accessible enemy unit, then a locally accessible building. No map-wide search. |
| Loot (Raid) | Loot buildings, then peeling units, then other attackable buildings. |
| Siege | Buildings. Units only when that unit's `peelToUnits` flag is set. Ram and catapult do not peel. Ballista does. |

Necessary differences from flow-field combat: no individual path, no attack slots, no walking through living buildings, no map-wide hunt, and attacks resolve after the simultaneous move instead of inside a distance group. Direct swaps and circular moves are rejected by the resolver.

## Contested melee

When two units both want the empty cell between them, the unit further right is evaluated first and takes the cell. The other stays when the winner's projected cell is already a legal melee strike. It does not sidestep. Attack eligibility is checked again after the batch.

## Diagnostics

`FightObservation.sand` is present only for this rules id. It counts successful steps, rejected intentions, stationary blockers, contested destinations, alternative moves, dependency links, resolver passes, occupancy-safeguard activations, atomic execution failures, target deprioritizations, trapped excluded units, excluded spawns, missing forward routes, mask regenerations, and time in aggro, movement resolution, and mask generation.

Alternative moves are accepted steps that were not the unit's first candidate. Dependency links are accepted steps into a cell another accepted mover vacated, counted from the origin map for that batch. Resolver totals are numbers on every resolve. The detailed rejection arrays and per-unit traces are recorded when sand debug, replay, or a probe is active. A headless resolve does not keep those arrays.

A normal battle should keep safeguard activations and atomic execution failures at zero. The safeguard still drops an overlapping footprint if one appears, and the count is recorded rather than hidden. Audit mode throws on a rejected batch.

## Initial comparison

One headless run and one replay per row, using the configured 75 second fight (1 500 ticks at 0.05s, or earlier when a keep falls). Measured on 14 Dec 2026 at about 7:53 PM IST. Flow and sand each built cities from the same rival recipe and seed, then resolved separately. Outcomes and tick counts differ, so headless time is not a speed comparison. These are single samples on small development recipes. They are not a speed claim. E06.1e owns balance and performance.

`early-economy` has no army, so both sides time out. `ranged-heavy` is two archery ranges; both sides still time out, with units moving for the full fight. `dense-melee` and `congested-outputs` shorten barracks and workshop intervals. `walls` is barracks and a workshop against a tower and a wall. Every sand row kept safeguard activations and rejected batches at 0.

Sand `movementMs` is the resolver only. Sand `aggroMs` is target selection. Flow `movementMs` is the whole flow-field movement phase, including paths and distance-group damage. Headless time is the whole resolve.

| Row | Flow result | Sand result | Flow headless | Sand headless | Sand replay | Sand steps | Sand aggro | Sand resolver |
|---|---|---|---:|---:|---:|---:|---:|---:|
| early-economy | draw, 1500 ticks | draw, 1500 ticks | 8 ms | 23 ms | 49 ms | 0 | 0 ms | 1 ms |
| mid-mixed | win, 1013 ticks | win, 922 ticks | 90 ms | 180 ms | 156 ms | 1151 | 57 ms | 3 ms |
| late-military | draw, 1500 ticks | win, 778 ticks | 18 ms | 84 ms | 90 ms | 589 | 39 ms | 2 ms |
| dense-melee | win, 1006 ticks | loss, 762 ticks | 82 ms | 89 ms | 114 ms | 682 | 39 ms | 2 ms |
| ranged-heavy | draw, 1500 ticks | draw, 1500 ticks | 132 ms | 357 ms | 376 ms | 3063 | 161 ms | 6 ms |
| obstacle-forest | draw, 1500 ticks | win, 1355 ticks | 54 ms | 152 ms | 158 ms | 2010 | 57 ms | 5 ms |
| walls | win, 643 ticks | win, 529 ticks | 14 ms | 53 ms | 53 ms | 386 | 40 ms | 1 ms |
| congested-outputs | draw, 1500 ticks | loss, 396 ticks | 110 ms | 128 ms | 135 ms | 2206 | 48 ms | 6 ms |

On the rows where both armies fight, sand's extra time is mostly aggro selection. Mask generation stayed at about 1 ms. Buildings did die on the rows that end by keep, and those rows regenerated masks.

## Known limits

The HQ band is a soft bias, not a path to the keep. On v2 a unit outside it corrects on roughly one ordinary step in three anywhere on the field. On v3 correction waits until the enemy town unless lane objectives or aggro apply. Buildings outside the unit's own acquisition and attack radii are not acquired. v1 recordings do not gain either correction. v2 recordings keep v2 movement.

## Out of scope

Multi-cell units, rotation, individual or cooperative pathfinding, formations, new attacks, economy changes, placement changes, and new units or buildings. Balance and performance work remain in E06.1e. E06.1e.2 does not change the movement resolver, mask generation, stats, damage, terrain, or economy beyond the rule-version gate above.