import { generateFullMap } from '../territory/generate/fullMap'
import { HEADQUARTERS_KIND } from '../config/version'
import { createMarket, refreshMarket } from '../market'
import type { BuildingCheck, ParcelGenerator } from '../market/types'
import { ParcelGenerationError } from '../market/types'
import { boundingRect, ownedTiles } from '../territory'
import type { Territory } from '../territory'
import { TerritoryGenerationError, generateParcel, generateStartingTerritory } from '../territory/generate'
import { isMilitaryKind } from './catalog'
import { buildingOutput } from './facing'
import { constructionBlock, outputLandIssue, territoryIndex } from './landCheck'
import { distinctRotations, rotateFootprint } from '../geometry/footprint'
import { cellsFor, boundsOf, footprintFor } from './placement'
import { createRng, deriveSeed, type Rng } from './rng'
import type { SimRules } from './rules'
import type { Cell, City, LandMarket, PlacedBuilding, RunState } from './types'

export type LegalityCheck = { ok: true } | { ok: false; message: string }

/**
 * Whether every existing building is still legal on `territory`: footprint on
 * owned, buildable ground, and a military output on owned walkable ground.
 * Territory edits run this so land can never be changed under a building.
 */
export function buildingsStayLegal(buildings: readonly PlacedBuilding[], territory: Territory, rules: SimRules): LegalityCheck {
  for (const building of buildings) {
    const block = constructionBlock(territory, building.kind, building.cells, rules)
    if (block) return { ok: false, message: `${building.id} would no longer be legal: ${block.message}.` }
    if (!isMilitaryKind(rules, building.kind)) continue
    const probe = buildingOutput(building, rules)
    if (!probe) continue
    if (outputLandIssue(territory, probe, rules)) {
      return { ok: false, message: `The output tile of ${building.id} would no longer be on owned, walkable land.` }
    }
  }
  return { ok: true }
}

/** The callback the market and territory modules take, bound to a city's buildings. */
export function buildingCheck(city: City, rules: SimRules): BuildingCheck {
  return (next) => buildingsStayLegal(city.buildings, next, rules)
}

/** Stream for the starting territory. Independent of the market and of combat. */
export function startingStream(seed: string): Rng {
  return createRng(deriveSeed(seed, 'territory:start'))
}

/** Root stream of the land market. Each refresh uses a child chosen by the refresh count. */
export function marketRoot(seed: string): Rng {
  return createRng(deriveSeed(seed, 'land-market'))
}

/**
 * Adapter between the parcel generator and the market, as set out in
 * docs/architecture/TERRITORY_GENERATION.md. Parameter errors can never be
 * fixed by retrying, so they stop the refresh; a spent draw is retried.
 */
export function parcelGenerator(rules: SimRules): ParcelGenerator {
  const procedural = rules.territory.procedural
  if (!procedural) throw new Error('Land generation needs procedural territory rules.')
  const params = procedural.parcel
  return (rng) => {
    try {
      return generateParcel(rng as Rng, params).tiles
    } catch (error) {
      if (!(error instanceof TerritoryGenerationError)) throw error
      if (error.code === 'attempts-exhausted') throw new ParcelGenerationError('exhausted', error.message)
      if (error.code === 'invalid-params' || error.code === 'unsatisfiable') throw new ParcelGenerationError('impossible', error.message)
      throw error
    }
  }
}

export function emptyLandMarket(): LandMarket {
  return { state: createMarket(), refreshedRound: null }
}

/**
 * New offers for `round`, drawn from the stream chosen by the refresh count.
 * Legacy rules have no market and return the market unchanged.
 */
export function refreshLandMarket(
  run: Pick<RunState, 'seed' | 'rules' | 'market'> & { city: Pick<City, 'territory'>; round: number },
): LandMarket {
  const procedural = run.rules.territory.procedural
  if (!procedural || procedural.fullMap) return run.market
  const refreshed = refreshMarket(
    run.market.state,
    marketRoot(run.seed),
    run.city.territory,
    run.rules.territory.limits,
    procedural.market,
    parcelGenerator(run.rules),
  )
  if (!refreshed.ok) throw new RunCreationError('land-market', refreshed.message)
  return { state: refreshed.market, refreshedRound: run.round }
}

export type RunCreationFailure = 'starting-territory' | 'headquarters' | 'land-market'

/** A run could not start. The configuration was valid but did not produce a playable start. */
export class RunCreationError extends Error {
  readonly code: RunCreationFailure
  constructor(code: RunCreationFailure, message: string) {
    super(message)
    this.name = 'RunCreationError'
    this.code = code
  }
}

/** Starting land from the run seed. Generation failures fail run creation. */
export function startingTerritory(seed: string, rules: SimRules): Territory {
  const procedural = rules.territory.procedural
  if (!procedural) throw new Error('A starting territory needs procedural territory rules.')
  try {
    if (procedural.fullMap) return generateFullMap(startingStream(seed), procedural.fullMap, procedural.starting, seed).territory
    return generateStartingTerritory(startingStream(seed), procedural.starting)
  } catch (error) {
    if (error instanceof TerritoryGenerationError) throw new RunCreationError('starting-territory', error.message)
    throw error
  }
}

/**
 * Provisional policy. The headquarters goes where its footprint lies wholly on
 * owned buildable land and its centre is closest to the centre of the territory's
 * bounding box. Ties go to the smaller y, then smaller x, then the upright
 * rotation. All distances are compared as integers (doubled coordinates).
 * Configuration validation reserves a buildable block that holds the footprint,
 * so a generated territory always has at least one such place.
 */
export function placeHeadquarters(territory: Territory, rules: SimRules): PlacedBuilding | null {
  const owned = ownedTiles(territory)
  const rect = boundingRect(owned)
  if (!rect) return null
  const shape = footprintFor(HEADQUARTERS_KIND, rules)
  const centreX2 = 2 * rect.x + rect.w
  const centreY2 = 2 * rect.y + rect.h
  let best: { cells: Cell[]; rot: 0 | 1 | 2 | 3; score: number; x: number; y: number } | null = null
  for (const rot of distinctRotations(shape)) {
    const { w, h } = rotateFootprint(shape, rot)
    for (let y = rect.y; y + h <= rect.y + rect.h; y++) {
      for (let x = rect.x; x + w <= rect.x + rect.w; x++) {
        const cells = cellsFor(HEADQUARTERS_KIND, x, y, rot, rules)
        if (constructionBlock(territory, HEADQUARTERS_KIND, cells, rules)) continue
        if (!cells.every((cell) => territoryIndex(territory).tileAt(cell.x, cell.y)?.terrain === 'grass')) continue
        const dx = 2 * x + w - centreX2
        const dy = 2 * y + h - centreY2
        const score = dx * dx + dy * dy
        const better = !best || score < best.score || (score === best.score && (y < best.y || (y === best.y && x < best.x)))
        if (better) best = { cells, rot, score, x, y }
      }
    }
  }
  if (!best) return null
  const box = boundsOf(best.cells)
  return {
    id: 'keep-1',
    kind: HEADQUARTERS_KIND,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rot: best.rot,
    facing: 0,
    cells: best.cells,
    scarred: false,
    locked: true,
  }
}
