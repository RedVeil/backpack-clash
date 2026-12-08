# Combat symmetry — E00.3d

Status: corrected on this branch. The two benchmark defects now draw, and the frames of those battles stay mirrored. `RULES_VERSION` is `prototype-0.2`. Snapshots already stored as `prototype-0.1` are not rewritten.

Roles: design lead scoped the contract, systems design recorded the rule delta below, prototype development implemented it. Economy design was skipped because gold amounts, prices, and upkeep did not change. Playtest review is the scenario evidence in this file, not a separate reviewer.

## Contract

For a city placed on both sides under the same gold and the same duration:

- The player side and the enemy side are not different kinds of army. The enemy city is the horizontal mirror of the player city, and that is the only difference.
- Every replay frame matches after that mirror: building hp, unit position, hp, intent, and target.
- Swapping the two city arguments inverts a win and a loss. Duration, spawns, gold, and frames invert with them. The simulator already mirrors whichever city is passed as the enemy, so the swap is the mirror.
- Both headquarters destroyed on the same tick is a draw. The draw is still neither a win nor a loss. That draw rule is unchanged from prototype-0.1 and is not the GDD's later "draw counts as a loss for both".
- The same inputs still produce the same result. No random tie-break was added.

Exact frame alignment is stronger than "the winner matches". A battle can draw while one side's units stand on different tiles. The suite checks the frames.

## What was verified, and where it first showed up

The old `symmetry-barracks` result was a player loss at 56.8 s. `congestion-gate` was a player win at 69.8 s. Both had equal spawns and equal gold. Replaying them and comparing each frame to its mirror found the same first break, at t = 6.25 s, before either keep was touched:

- The two lead guards stood three tiles apart, outside melee range (2.5), on mirror tiles.
- They had the same remaining path length, so the sort kept array order. Player buildings act first, so the player guard was earlier in the array.
- The player guard stepped forward. The enemy guard was then inside melee range, spent the tick on an attack that was still on cooldown, and did not step.
- From that tick the positions were no longer mirrors. In the open, the wounded player survivor lost the rest of the battle. In the walled gap, the extra tile let the player column through. Same cause, opposite winners.

Later breaks had different causes. They do not show up in those two opening frames.

| Cause | Evidence | Correction |
|---|---|---|
| Equal path length fell through to array order. The earlier unit moved, and the later unit's melee check saw the new position. On the killing exchange the earlier unit also struck first, so a mirrored duel left one survivor. | First mismatched frame of both benchmark mirrors, t = 6.25 s. Guards have 55 hp and 10 damage, so the sixth hit is lethal. | Units that share a remaining distance plan against the same occupancy, move, then apply damage together. A strictly shorter remaining path still acts first. |
| Flow next-step and around-step ties preferred east, then west, then south, then north, on both sides. | North- and south-facing barracks: opening smash field at cell (55, 22) stepped east for the player and east again for the enemy mirror, which should have stepped west. The first guard step at t = 3.05 s then diverged. East-facing doors did not hit this tie. | The player keeps east-then-west. The enemy uses west-then-east. South still beats north on both sides. Player paths that already preferred east are unchanged. |
| `outputCell` sorts by ascending world x and takes the upper-middle of an even front. On an even-width north or south door the enemy door was one tile east of the mirror. | Barracks 4 wide, facing south at (10, 16). Player door (12, 22). Enemy door was (56, 22). The mirror of (12, 22) is (55, 22). East-facing doors vary in y, which is not flipped, so they already matched. | The door is chosen in city space, then the tile is mirrored. East-facing spawns stay on the same tile. |
| Attack-slot perimeters were cached by building id. Mirrored keeps both use `keep`, so the second keep was given the first keep's tiles. | Workshop mirror. At t = 14.15 s the enemy ram on (14, 13) was assigned the slot (53, 6), which belongs to the other keep, and walked away. The player ram stayed and attacked. Rival fights were unaffected: rival ids are `rival-keep-1`. | The cache key is side plus id. |
| Equal-distance attack slots kept whichever perimeter tile was listed first. That list follows cell order and is not a mirror. | Same class of tie as the flow field. The slot cache had to be fixed before this one was visible on the workshop mirror. | On a distance tie, smaller y wins, then the player prefers smaller x and the enemy larger x. |
| A one-tile standoff used to be won by the earlier array entry. After equal-distance units plan together, both refuse the same tile and a head-on ram pair never reaches either keep. Keep hp 1 still timed out with both keeps standing. | Workshop mirror before the swap rule. | If the only shorter step is a tile occupied by a unit, the unit may step there when that unit is leaving, including a straight swap. Two claims on one tile still both fail. Melee units strike once they are in range, so they do not swap through each other. |

Directional scans that pick the first neighbor (leaving a building, choosing a side to attack, stepping around a blocked flow tile) use the same side order as the flow field. The player's order is the old east, west, south, north order.

## Rule tradeoffs

These are behavior changes, not a new combat system.

- A unit with a strictly shorter path still moves and strikes before a unit with a longer path. Only ties became simultaneous.
- Two units of equal progress that want one empty tile both wait. The old rule gave it to the earlier array entry, which was the player on a mirror.
- Two units of equal progress that want each other's tiles exchange them. Head-on rams therefore pass and can siege both keeps. They previously stuck, or the player side shoved through. Guards do not use this once they are in melee range.
- Enemy path ties prefer west where they used to prefer east. Player path ties keep the old preference.
- North and south doors on an even width spawn one tile differently on the enemy side. East and west doors do not.

No unit stats, prices, or tick length changed.

## Before and after the benchmark scenarios

Compared with the E00.3c reference, same machine class, `resolveSiege` without replay. "Unchanged" means outcome, end reason, spawns, gold, loot, and destroyed ids. A few ticks of keep time still count as a timing shift below.

| Scenario | Before | After | Why |
|---|---|---|---|
| `symmetry-barracks` | player loss, keep at 56.8 s, 18/18 spawns | draw, timeout, both keeps stand, 24/24 spawns, gold 44 → 32 | The t = 6.25 s step no longer happens. They fight in the center until the clock ends, so more upkeep is paid. |
| `congestion-gate` | player win, enemy keep at 69.8 s, 115/115 | draw, timeout, no buildings destroyed, 120/120, gold 270 → 260 | Same step. The column no longer takes the gap because it is the player. |
| `late-rival` | draw, timeout, 117/98 spawns | player win, enemy keep at 71.2 s, 112/98, loot 0 → 10, rival keep and two barracks destroyed | Putting the enemy path order back to east-first still won, at the same 71.2 s. Disabling tile swaps still won, at 74.05 s with 117/98 spawns. The flip is the equal-distance resolution: the old array-order step was stalling the larger army into a timeout. |
| `target-siege` | player loss at 39.05 s, 6/13 spawns, no enemy buildings | player loss at 35.8 s, 5/11, the enemy farm dies, loot 8 | Still a loss. The farm death remains if swaps are disabled, so it comes from the simultaneous resolution and the slot tie, not from rams passing through. |
| `early-small` | loss at 33.35 s, 11/11 | loss at 31.7 s, 10/10, same buildings | Timing only. |
| `mid-rival` | loss at 40.5 s | loss at 40.35 s, same spawns, gold, and buildings | Timing only. |
| `dense-defense` | win at 69.55 s | win at 70.15 s, same spawns, gold, and buildings | Timing only. |
| `destruction-line` | win at 39.6 s | win at 41.7 s, same spawns, gold, loot, and buildings | Timing only. |
| `target-smash` | loss at 47.4 s, 15/15 | loss at 53.6 s, 17/17 | Same winner. The keep lasts longer, so two more guards spawn. |
| `target-hunt` | loss at 36.1 s | loss at 37.35 s, same spawns and gold | Timing only. |
| `target-rush` | loss at 49.9 s, enemy spawned 16 | loss at 51.95 s, enemy spawned 17 | Same winner. One extra enemy spawn. |
| `target-loot` | loss at 44.2 s | loss at 44.6 s, same spawns and gold | Timing only. |
| `economy-only` | draw, timeout, no spawns | unchanged | No units. |
| `quiet-keeps` | draw at tick 0 | unchanged | No actors. |

The reference file was regenerated after this review. Checksums moved in every battle that has units, including ones whose winner did not change, because paths and hit timing moved.

## What the suite now locks

`src/sim/symmetry.test.ts` checks frame alignment, not only the final winner:

- The two old benchmark mirrors, including the t = 6.25 s frame.
- A one-tile wall gap.
- Guards, archers, cavalry, raiders, rams, towers, and a mixed army.
- North, south, and west doors, plus the opening smash field of those cities.
- Mirrored rams given 120 s, so both keeps fall. They fall on the same tick and the result is a draw. At the default 75 s the same mirror times out with both keeps standing; 800 hp is not enough time after the walk.
- An asymmetric barracks-versus-barracks-farm-tower swap. The winner flips, the duration matches, and every frame is the mirror.
- Three repeats of the barracks mirror with replay off.

## Remaining asymmetries

These did not break the suite. They are not claimed to be impossible.

- Equal-distance target picks (`nearestFoe`, tower `nearestEnemyUnit`) still keep the first or last unit in array order. Inside one side, that order is spawn order. Mirrored buildings spawn in the same order, and the tower mirror and the side-swap both stayed aligned. A layout whose equal-distance targets are not in mirrored array order was not constructed.
- Line of sight uses the existing Bresenham walk. On a mirrored occupancy the visited cells are the mirror of each other, because the step decisions use absolute deltas. That was not given its own isolated test.
- Building pulses still run player buildings first. Spawn tiles are on opposite sides, so a mirrored fight does not block one door and not the other. A unit standing on the enemy door while the mirrored unit is not on the player door would make one spawn fail. The suite's mirrored frames did not hit that.
- `Math.hypot` ties are exact only when the coordinates are exact mirrors. A non-mirrored float coincidence can still prefer array order.
- Cross-engine float behavior is still unverified. The reference is Node 22 / V8.

## Performance

The corrections do not rebuild flow fields. Dijkstra, the cache, and the tick length are the E00.3c versions. The extra work is grouping units by remaining distance and resolving their plans.

On this machine, `economy-only` and `quiet-keeps` stayed at one Dijkstra per field per side, and their medians stayed at 11.92 ms and 1.02 ms (before: 12.19 ms and 0.97 ms). `dense-defense`, which still fights into buildings, stayed at 160.65 ms against 160.37 ms, with smash calls 828 against 825. `symmetry-barracks` fell from 105.78 ms to 17.61 ms because smash calls fell from 523 to 2. `congestion-gate` rose from 395.37 ms to 501.33 ms even though smash calls fell from 1 300 to 2: the units stay alive, and attack slots (232.31 ms) and targeting (184.21 ms) are the new cost. `late-rival` rose from 161.10 ms to 352.94 ms because it now enters the enemy city (smash calls 8 to 319). The full table is in [BENCHMARK](BENCHMARK.md).
