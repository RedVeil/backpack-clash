import type { ShopKind } from '../balance'
import { distinctRotations, rotateFootprint } from '../geometry/footprint'
import { isMilitaryKind } from '../sim/catalog'
import { executeCommand, shopPrice, type PlaceBuildingCommand } from '../sim/commands'
import { firstOutputIssue, hasAuthoredOutput } from '../sim/facing'
import { RunCreationError } from '../sim/land'
import { footprintFor } from '../sim/placement'
import { createRng, type Rng } from '../sim/rng'
import { createRunWithRules } from '../sim/run'
import type { SimRules } from '../sim/rules'
import type { City, RunState } from '../sim/types'
import { landPrice } from '../sim/tileLand'
import { isPurchaseFrontier, mapTiles } from '../territory/fullMap'
import { ownedTiles } from '../territory'
import { shuffle } from '../territory/generate/random'

/** Small development recipes for the compact catalogue. */
const RECIPES = {
  economy: ['farm', 'market'],
  military: ['barracks', 'workshop'],
  defensive: ['tower', 'wall'],
  mixed: ['barracks', 'farm'],
  ranged: ['archery', 'archery'],
} as const satisfies Record<string, readonly [ShopKind, ShopKind]>

export type ProceduralRivalProfile = keyof typeof RECIPES

export type ProceduralRivalResult =
  | { ok: true; city: City }
  | {
    ok: false
    code: 'legacy-rules' | 'invalid-seed' | 'invalid-profile' | 'missing-building' | 'insufficient-gold'
      | 'run-creation-failed' | 'no-legal-layout'
    message: string
    cause?: RunCreationError['code']
  }

/** Build one reproducible opponent using the same run and commands as a player. */
export function createProceduralRival(
  profile: ProceduralRivalProfile, seed: string, rules: SimRules,
): ProceduralRivalResult {
  if (rules.territory.mode !== 'procedural') {
    return { ok: false, code: 'legacy-rules', message: 'A procedural fixture requires procedural territory rules.' }
  }
  if (!Object.hasOwn(RECIPES, profile)) {
    return { ok: false, code: 'invalid-profile', message: 'Unknown procedural fixture profile.' }
  }
  let rng: Rng
  try {
    rng = createRng(seed)
  } catch {
    return { ok: false, code: 'invalid-seed', message: 'A fixture needs a mulberry32-1 seed with a uint32 state.' }
  }

  let run: RunState
  try {
    run = createRunWithRules(rules, { seed: rng.seed })
  } catch (error) {
    if (!(error instanceof RunCreationError)) throw error
    return { ok: false, code: 'run-creation-failed', cause: error.code, message: error.message }
  }
  let built = buildProceduralFixture(run, profile, rng)
  if (!built.ok && built.code === 'no-legal-layout' && run.city.territory.map) {
    const [first, second] = RECIPES[profile]
    const budget = shopPrice(rules, first)! + shopPrice(rules, second)!
    const expansion = rng.derive('rival-tile-expansion')
    while (!built.ok) {
      const map = run.city.territory.map!
      const { price } = landPrice(run)
      if (run.city.gold - price < budget) break
      const frontier = mapTiles(map).filter(tile => isPurchaseFrontier(map, tile))
      if (!frontier.length) break
      shuffle(expansion, frontier)
      const tile = frontier.find(tile => rules.territory.buildableTerrains.includes(tile.terrain)) ?? frontier[0]
      const bought = executeCommand(run, { type: 'buyTile', x: tile.x, y: tile.y, expectedPrice: price })
      if (!bought.ok) break
      run = bought.run
      built = buildProceduralFixture(run, profile, rng)
    }
  }
  if (!built.ok) return built
  const committed = executeCommand(built.run, { type: 'commitCity' })
  if (!committed.ok) return { ok: false, code: 'no-legal-layout', message: committed.message }
  return { ok: true, city: committed.run.city }
}

/** Apply an existing fixture recipe to an editable run using the shared build commands. */
export function buildProceduralFixture(
  run: RunState, profile: ProceduralRivalProfile, rng: Rng,
): { ok: true; run: RunState } | Extract<ProceduralRivalResult, { ok: false }> {
  const { rules } = run
  if (rules.territory.mode !== 'procedural') {
    return { ok: false, code: 'legacy-rules', message: 'A procedural fixture requires procedural territory rules.' }
  }
  if (!Object.hasOwn(RECIPES, profile)) {
    return { ok: false, code: 'invalid-profile', message: 'Unknown procedural fixture profile.' }
  }
  const [first, second] = RECIPES[profile]
  const firstPrice = shopPrice(rules, first)
  const secondPrice = shopPrice(rules, second)
  if (firstPrice === null || secondPrice === null) {
    return { ok: false, code: 'missing-building', message: `The ${profile} fixture needs ${first} and ${second} in the shop.` }
  }
  const cost = firstPrice + secondPrice
  if (cost > run.city.gold) {
    return { ok: false, code: 'insufficient-gold', message: `The ${profile} fixture costs ${cost} gold.` }
  }

  const placementRng = rng.derive(`fixture:${profile}:v1`)
  const firstChoices = candidates(run, first, placementRng.derive('first'))
  const secondChoices = candidates(run, second, placementRng.derive('second'))
  // A legal first placement can leave no room for the second. Try the remaining
  // placements on this same territory and seed before reporting a failure.
  for (const choice of firstChoices) {
    const placed = executeCommand(run, choice)
    if (!placed.ok) continue
    for (const next of secondChoices) {
      const built = executeCommand(placed.run, next)
      if (!built.ok || firstOutputIssue(built.run.city, rules)) continue
      return { ok: true, run: built.run }
    }
  }
  return { ok: false, code: 'no-legal-layout', message: `This start cannot fit the ${profile} fixture legally.` }
}

function candidates(run: RunState, kind: ShopKind, rng: Rng): PlaceBuildingCommand[] {
  const shape = footprintFor(kind, run.rules)
  const facings = isMilitaryKind(run.rules, kind) && !hasAuthoredOutput(kind, run.rules) ? [0, 1, 2, 3] as const : [0] as const
  const choices: PlaceBuildingCommand[] = []
  const land = ownedTiles(run.city.territory)
  for (const rot of distinctRotations(shape)) {
    // A concave footprint can have an unowned top-left corner. Anchor on an occupied tile.
    const anchor = rotateFootprint(shape, rot).cells[0]
    for (const tile of land) {
      const x = tile.x - anchor.x
      const y = tile.y - anchor.y
      for (const facing of facings) choices.push({ type: 'placeBuilding', kind, x, y, rot, facing })
    }
  }
  shuffle(rng, choices)
  return choices
}
