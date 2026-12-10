# Land market — E02.3

The parcel offer market below describes historical procedural gameplay and development fixtures. See [persistent full-map territory](FULL_MAP_TERRITORY.md).

Status: a pure, headless land market exists in `src/market/`. E02.I wired it into `RunState`, the shared commands, the configuration's `territory` section and snapshot schema 2, for procedural territory only. The shipped game has no market, there is no market UI, and procedural combat is disabled until E02.5. Parent issue: #4. Territory contract: [TERRITORY](TERRITORY.md). Design rules: [GDD](../design/GDD.md).

Evidence tags: **[run]** executed in this slice, **[design]** a plan for later slices.

## Agreed, provisional and open

| Item | State |
|---|---|
| Randomized offers; shape, size and terrain visible before purchase | agreed |
| Price depends on tile count, terrain and tiles owned beyond the start; reward parcels count; prices update after each acquisition | agreed |
| `price = baseTilePrice x sumOfTerrainModifiers x (1 + expansionRate x additionalOwnedTiles)` | provisional; every value is a parameter |
| Offer count, refresh timing, paid rerolls | open; configurable here, no default active rule |
| Reposition a `new` parcel for free; committed parcels are fixed | agreed |
| Removing, selling or refunding a parcel | not approved, not implemented |
| Whether a reward is chosen from offers or fixed | open (a reward is granted from a caller-supplied parcel) |

## Modules

| File | Content |
|---|---|
| `types.ts` | `MarketState`, `MarketOffer`, `PricingParams`, `MarketConfig`, `ParcelGenerator`, `BuildingCheck`, rejection codes |
| `pricing.ts` | `priceParcel`, `priceForTerritory`, `validatePricing`, `validateMarketConfig` |
| `offers.ts` | `createMarket`, `refreshMarket`, `evaluateOffers` |
| `acquire.ts` | `evaluateBuyParcel`, `buyParcel`, `repositionNewParcel`, `grantRewardParcel`, `rerollOffers` |
| `example.ts` | Fixture generator and `runExample`, used by the tests |

It imports only `src/territory/` (and the `Rng` shape). No `RunState`, Phaser, DOM, `Math.random` or clock.

## State

```ts
MarketState { offers: MarketOffer[]; nextOfferSerial: number; refreshCount: number }
MarketOffer { id: string; tiles: ParcelTile[]; status: 'available' | 'purchased' }
```

- `tiles` is the shape at rotation 0, normalized. Terrain composition is the tiles' terrain. Position and rotation are chosen at purchase.
- Offer ids are `offer-<serial>`; the serial only grows, so an id is never reused after a refresh. The purchased parcel keeps the offer id as its parcel id.
- A purchased offer stays in the list as `purchased` until the next refresh, so it cannot be bought twice and stays empty until refresh.
- **Not stored:** price, legal placements, "unplaceable" flags, owned tiles. `evaluateOffers(market, territory, limits, pricing)` derives per offer `state` (`purchased`, `placeable`, `unplaceable`), all legal placements (`enumeratePlacements`) and the current price. After any purchase, reward or reposition, call it again; an offer can turn unplaceable or placeable again because nothing is cached.

## Offer generation

`refreshMarket(market, rng, territory, limits, config, generate)` replaces every offer, purchased ones included.

- `rng` is a stable **root** stream (for example derived from the run seed). The generator receives `rng.derive("market-refresh-<n>")`, where `n` is `market.refreshCount`. Deriving does not advance the root. A refresh or reroll that succeeds returns a market with `refreshCount + 1`, so the next one uses a new stream; a rejected operation returns no market, so the count and the next stream are unchanged. There is no RNG rollback: failed transactions cannot alter future randomness because nothing is drawn from the root. Callers pass the same root every time; passing a different root changes the offers. A refresh that succeeds with zero offers (full territory, shortfall) still counts as a refresh.
- A shape is kept only if `enumeratePlacements` returns at least one placement; otherwise it counts as `rejected`. No parcel is searched, repaired or optimized.
- At most `maxGenerationAttempts` generator calls per refresh (1 to 10,000). `offerCount` is 0 to 64.
- **Full capacity:** when `offerCount > 0` and the territory already has `maxWidth x maxHeight` tiles, no tile can be added, so the result is an empty market with `shortfall.reason = 'territory-full'`, `attempts = 0`, and the generator is not called. Only this bound is checked up front; a territory below capacity whose remaining space no offer fits still runs to the attempt bound (`attempts-exhausted`). An invalid territory returns zero offers with `invalid-territory` and never calls the generator.
- Invalid config returns `invalid-config`; invalid limits return `invalid-limits`.
- Report: `requested`, `produced`, `attempts`, `rejected`, `failed` and the optional `shortfall { reason, message? }` with reasons `attempts-exhausted`, `invalid-territory`, `territory-full`, `generator-impossible`.

### Generator contract

```ts
type ParcelGenerator = (rng) => ParcelTile[] | GenerationFailure
type GenerationFailure = { ok: false; code: 'exhausted' | 'impossible'; message: string }
```

- Draw only from the given `rng`. No `Math.random`, clock or other global state.
- Success: return the tiles (rotation 0, local coordinates).
- Expected failure: return a `GenerationFailure`, or throw `ParcelGenerationError(code, message)`. `exhausted` means this draw failed (the generator's own retries ran out); the market counts it in `failed` and `attempts` and tries again. `impossible` means the constraints can never be met; the market stops immediately, keeps offers already made and reports `generator-impossible` with the message.
- Anything else thrown (a bug) propagates unchanged. A return value that is neither an array nor a `GenerationFailure` throws `TypeError`.
- Failures never loop: every call counts toward `maxGenerationAttempts`.

### E02.2 compatibility [design]

[TERRITORY](TERRITORY.md) specifies `generateParcel(rng, params): Parcel`. Adapt it in the integration layer without importing it here:

```ts
const generate: ParcelGenerator = (rng) => generateParcel(rng, params).tiles
```

If E02.2 reports failure by throwing or returning an error, wrap it into a `GenerationFailure` or `ParcelGenerationError`; the market defines the contract, so E02.2 only needs a thin adapter. The market uses only `tiles`.

## Pricing

`priceParcel(tiles, additionalOwnedTiles, pricing)` and `priceForTerritory(tiles, territory, pricing)` (which uses `additionalTileCount`) return `{ ok: true, price }` or a rejection.

- Parameters: `baseTilePrice >= 0`, `expansionRate >= 0`, and a finite `terrainModifiers[kind] >= 0` for **every** terrain kind. Anything else (negative, NaN, infinite, missing kind) is `invalid-pricing`.
- Rounding: the product is computed in floating point and rounded once, to the nearest integer with halves up (`Math.round`). A result that is not a non-negative safe integer is `invalid-price`. A price can be 0 if parameters make it 0; that is a configuration choice.
- Larger parcels cost more only as long as modifiers are positive; zero modifiers are allowed.
- Free reward parcels raise `additionalTileCount` and so later prices. Repositioning changes neither tile count nor price.
- All example values (base 10, modifiers 1 to 3, rate 0.05) are test values, not balance decisions.

## Acquisition

All operations are pure. Input is explicit `{ market, territory, gold, limits, ... }`; success returns `{ ok: true, market, territory, gold }`; rejection returns `{ ok: false, code, message, at? }` and no state, so the caller's objects are untouched (tests freeze them) [run].

| Function | Behavior |
|---|---|
| `evaluateBuyParcel(input)` | Preview. Runs every check, returns the resulting state and `price`. Changes nothing |
| `buyParcel({ ...input, expectedPrice })` | Execution. Re-runs every check and recomputes the price; a different current price is `stale-price` |
| `repositionNewParcel({ market, territory, gold, limits, parcelId, placement })` | Free move/turn of a `new` parcel via `repositionParcel`. Market and gold come back unchanged |
| `grantRewardParcel({ ..., parcel })` | Attaches the supplied parcel (its `x`, `y`, `rot`) as `new`. No gold, market unchanged. Use ids that cannot equal an offer id, e.g. `reward-<n>` (a clash is rejected later by `duplicate-parcel-id`) |
| `rerollOffers({ ..., rng, config, generate })` | Optional. See below. `rng` is the root stream described above |

Purchase check order: gold value, limits, pricing, offer exists (`unknown-offer`), offer available (`offer-unavailable`), price/affordability (`insufficient-gold`), whole-territory legality through `attachParcel` (overlap, connectivity, holes, gaps, max width and height, bad coordinates or rotation, passed through with the territory codes), then buildings. `stale-price` is checked in `buyParcel` after a successful preview. Territory rules are not duplicated.

Buildings: `buildings?: (next, previous) => { ok: true } | { ok: false, message }` is called with the proposed territory for purchases, rewards and repositions. A refusal is `building-conflict`. This module never sees buildings.

Not implemented: removal, selling, refunds.

## Refresh and reroll policy (E02.I) [run]

`refreshMarket` is the only required primitive; the integration layer decides when to call it and with which config. Nothing is automatic.

- **Refresh after combat:** call `refreshMarket` with an RNG derived from run seed and round (like `battleSeed`) when the round starts.
- **Purchased offers stay empty until refresh:** already true; they stay `purchased`. A policy that refills slots would call `refreshMarket` with a smaller `offerCount` or a future slot-fill function.
- **Paid reroll:** `rerollOffers` works only when `config.reroll = { cost }` is set. It charges `cost` and replaces the offers; it is rejected with `insufficient-gold`, `reroll-disabled` or, when no offer can be generated (full territory, impossible generator), `no-legal-offers` without charge. A rejected reroll leaves market, gold and the random sequence unchanged. No gameplay uses it.
- **Boons (more offers, discounts):** a boon can pass a larger `offerCount` or wrap `PricingParams` (for instance a lower `baseTilePrice`). Not implemented; no hooks were added.

## Shared command integration (E02.I) [run]

`buyParcel`, `repositionParcel` and `rerollLandMarket` are `GameplayCommand` members ([COMMANDS](COMMANDS.md)). Each calls this module with `run.city.territory`, `run.city.gold`, the territory rules' `limits` and `pricing`, and a buildings callback bound to the city (`buildingCheck`), passes the codes through (the territory codes become `parcel-overlap`, `territory-disconnected`, `territory-limit` and `invalid-parcel`), and returns the same run reference on a rejection. A human and an AI use the same commands and the same `enumeratePlacements`, so neither can skip price or placement. The command carries `expectedPrice`: the price is recomputed at execution and a different value is `stale-price`, so a shown price is a promise.

`RunState.market` is `{ state: MarketState, refreshedRound: number | null }`. `refreshedRound` stops a build phase from refreshing twice.

Randomness: the market root stream is `deriveSeed(run.seed, 'land-market')` (`marketRoot` in `src/sim/land.ts`). `refreshMarket` and `rerollOffers` derive their draws from the root and the market's refresh count, so a rejected command consumes nothing and a later refresh is the same as if the rejected command had never run. The starting territory uses a different stream (`territory:start`). Offers never depend on the starting land stream, the run key or combat.

The generator adapter (`parcelGenerator` in `src/sim/land.ts`) is the mapping this document asked for: it builds `ParcelParams` from the configuration with a placeholder id, calls `generateParcel`, returns its tiles, and maps `TerritoryGenerationError` (`attempts-exhausted` to `exhausted`; `invalid-params` and `unsatisfiable` to `impossible`).

Policy (**provisional**, test values, not approved market rules): `refresh: 'each-build-phase'` replaces the offers when a new build phase opens, so purchased offers become available again only through that refresh. `refresh: 'manual'` keeps the first market and relies on rerolls. Rerolls are disabled unless the configuration has `market.reroll.cost`. The first market is created with the run. Opening the same round again keeps the offers.

`grantRewardParcel(run, { tiles, x, y, rot })` (`src/sim/landCommands.ts`) is the trusted operation for free reward parcels. See [COMMANDS](COMMANDS.md#land-commands-and-territory-runs-e02i).

## Tests [run]

`src/market/market.test.ts`: tests covering deterministic generation and derived RNG streams, rejected rerolls leaving future offers identical (insufficient gold, disabled, no legal offers), the refresh count advancing only on success, generator failure handling (expected failures, impossible constraints, thrown `ParcelGenerationError`, bounded always-failing generator, programming errors propagating), full-capacity territories without generator calls, unplaceable rejection, partial markets, full territories and bounded attempts, invalid territory, config and limits, price formula, rounding, terrain differences, invalid pricing and overflow, escalating prices after purchases, reward parcels, insufficient gold, stale previews, duplicate and unknown offers, invalid positions and rotations, max dimensions, invalid gold, building callbacks, repositioning new versus committed parcels, unchanged state after rejection (frozen inputs), offers becoming unplaceable after acquisitions, placements changing after a reposition, and the reroll primitive.

Headless example (`runExample`, seed `mulberry32-1:1`, start 4 tiles, 500 gold; test values):

```
refresh                  gold=500 additional=0
purchase 1 (offer-0)     price=50  gold=450 additional=3
reward parcel (free)     gold=450 additional=5
purchase 2 (offer-1)     price=25  gold=425 additional=7
quote offer-2            price=41  (0 -> 3 -> 5 -> 7 additional tiles raise the same shape's price)
```

The integrated tests are in `src/sim/territoryRun.test.ts` and `src/recording/headlessTerritory.test.ts`.

## Open gameplay questions

- Offers per round, when they refresh, whether purchased slots refill, whether rerolls exist and what they cost.
- Terrain modifiers, base price, expansion rate, and whether the expansion term should be linear.
- Whether discounts or extra offers come from boons, and how they compose with pricing.
- Whether a reward is picked from offers or generated separately, and whether it can be declined.
- Whether a `new` parcel may be removed or refunded.
- Whether other capacity bounds (for example free tiles inside the limits) should short-circuit generation; only `maxWidth x maxHeight` is used now.
- Whether a generated shape may appear in several offers at once, and whether offers should be guaranteed distinct.
