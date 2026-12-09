# Land market — E02.3

Status: a pure, headless land market exists in `src/market/`. Nothing in the game, commands, configuration, snapshots, `RunState`, `City`, UI or combat uses it. The configuration fingerprint, snapshot schema and `RULES_VERSION` are unchanged. Parent issue: #4. Territory contract: [TERRITORY](TERRITORY.md). Design rules: [GDD](../design/GDD.md).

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

- `generate(rng)` returns the tiles of one parcel. It must draw only from the given RNG. No parcel is searched, repaired or optimized.
- A shape is kept only if `enumeratePlacements` returns at least one placement; otherwise it counts as `rejected`.
- At most `maxGenerationAttempts` generator calls per refresh (1 to 10,000). `offerCount` is 0 to 64. A full territory therefore ends with zero offers and `report.shortfall = { reason: 'attempts-exhausted' }`. An invalid territory returns zero offers with reason `invalid-territory` and never calls the generator.
- The report gives `requested`, `produced`, `attempts`, `rejected` and the optional `shortfall`.
- Invalid config returns `invalid-config`; invalid limits return `invalid-limits`.
- Determinism: same state, RNG state, territory, limits, config and generator give the same market. Tests use fixed shapes and `mulberry32-1` seeds [run].

### E02.2 compatibility [design]

[TERRITORY](TERRITORY.md) specifies `generateParcel(rng, params): Parcel`. Adapt it without changing either side:

```ts
const generate: ParcelGenerator = (rng) => generateParcel(rng, params).tiles
```

The market uses only `tiles`; the parcel's id and position are ignored. `Rng` from `src/sim/rng.ts` satisfies `GeneratorRng`. Nothing here imports E02.2.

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
| `rerollOffers({ ..., rng, config, generate })` | Optional. See below |

Purchase check order: gold value, limits, pricing, offer exists (`unknown-offer`), offer available (`offer-unavailable`), price/affordability (`insufficient-gold`), whole-territory legality through `attachParcel` (overlap, connectivity, holes, gaps, max width and height, bad coordinates or rotation, passed through with the territory codes), then buildings. `stale-price` is checked in `buyParcel` after a successful preview. Territory rules are not duplicated.

Buildings: `buildings?: (next, previous) => { ok: true } | { ok: false, message }` is called with the proposed territory for purchases, rewards and repositions. A refusal is `building-conflict`. This module never sees buildings.

Not implemented: removal, selling, refunds.

## Refresh and reroll policy [design]

`refreshMarket` is the only required primitive; the integration layer decides when to call it and with which config. Nothing is automatic.

- **Refresh after combat:** call `refreshMarket` with an RNG derived from run seed and round (like `battleSeed`) when the round starts.
- **Purchased offers stay empty until refresh:** already true; they stay `purchased`. A policy that refills slots would call `refreshMarket` with a smaller `offerCount` or a future slot-fill function.
- **Paid reroll:** `rerollOffers` works only when `config.reroll = { cost }` is set. It charges `cost` and replaces the offers; it is rejected with `insufficient-gold`, `reroll-disabled` or, when no offer can be generated, `no-legal-offers` without charge. No gameplay uses it.
- **Boons (more offers, discounts):** a boon can pass a larger `offerCount` or wrap `PricingParams` (for instance a lower `baseTilePrice`). Not implemented; no hooks were added.

## Shared command integration [design]

Later (the integration slice): `buyParcel`, `repositionParcel` and `claimRewardParcel` become `GameplayCommand` members that call these functions with `run.territory`, `run.gold` and the configuration's `territory.pricing` and `limits`, pass the codes through, and supply the buildings callback from the city. Human and AI actions use the same functions and `enumeratePlacements`, so neither can skip price or placement. `market` would be a `RunState` field serialized with the run; that schema change is for the integration PR.

## Tests [run]

`src/market/market.test.ts`: 35 tests covering deterministic generation and RNG use, unplaceable rejection, partial markets, full territories and bounded attempts, invalid territory, config and limits, price formula, rounding, terrain differences, invalid pricing and overflow, escalating prices after purchases, reward parcels, insufficient gold, stale previews, duplicate and unknown offers, invalid positions and rotations, max dimensions, invalid gold, building callbacks, repositioning new versus committed parcels, unchanged state after rejection (frozen inputs), offers becoming unplaceable after acquisitions, placements changing after a reposition, and the reroll primitive.

Headless example (`runExample`, seed `mulberry32-1:1`, start 4 tiles, 500 gold; test values):

```
refresh                  gold=500 additional=0
purchase 1 (offer-0)     price=50  gold=450 additional=3
reward parcel (free)     gold=450 additional=5
purchase 2 (offer-1)     price=25  gold=425 additional=7
quote offer-2            price=41  (0 -> 3 -> 5 -> 7 additional tiles raise the same shape's price)
```

`npm test`: 27 files passed, 1 skipped; 318 tests passed, 1 skipped. `npm run build`: passed (existing chunk-size warning only).

## Open gameplay questions

- Offers per round, when they refresh, whether purchased slots refill, whether rerolls exist and what they cost.
- Terrain modifiers, base price, expansion rate, and whether the expansion term should be linear.
- Whether discounts or extra offers come from boons, and how they compose with pricing.
- Whether a reward is picked from offers or generated separately, and whether it can be declined.
- Whether a `new` parcel may be removed or refunded.
- Whether a generated shape may appear in several offers at once, and whether offers should be guaranteed distinct.
