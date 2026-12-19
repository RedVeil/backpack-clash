import { assemblePainted } from '../battlefield/navigation/devFixtures'
import { generateNavigationMasks, type NavigationBuilding } from '../battlefield/navigation'
import {
  checkRangedTerrain,
  PROVISIONAL_FOREST_POLICY,
  rangedCellCenter,
} from '../battlefield/ranged'
import { sandMovementDevelopmentConfig } from '../config'
import { configFingerprint, loadConfig, serializeConfig } from '../config/document'
import { createProceduralRival } from '../content/proceduralRivals'
import { resolveFootprint, rotateFootprint } from '../geometry/footprint'
import { prepareBattle } from '../sim/battlePreparation'
import { evaluateCommand, executeCommand } from '../sim/commands'
import { observePreparedSiege, resolvePreparedSiege } from '../sim/fight'
import { createRunWithRules } from '../sim/run'
import { prepareRules, type SimRules } from '../sim/rules'
import { createRng, formatSeed } from '../sim/rng'
import { opposingHqBands } from '../sim/sandCombat/hqBand'
import { stepSandCombat } from '../sim/sandCombat/step'
import {
  type SandCombatBuilding,
  type SandCombatCell,
  type SandCombatField,
  type SandCombatUnit,
} from '../sim/sandCombat/types'
import { resolveSandMovements } from '../sim/sandMovement'
import { openField, unitAt } from '../sim/sandMovement/testHelpers'
import { landPrice } from '../sim/tileLand'
import type { City, FightFrame, FightResult, RunState } from '../sim/types'
import { sha256Hex } from '../snapshot/hash'
import { canonicalJson } from '../snapshot/canonical'
import { PROVISIONAL_TERRAIN_TABLE } from '../terrain'
import { isPurchaseFrontier, mapTiles } from '../territory/fullMap'
import { generateFullMap } from '../territory/generate/fullMap'
import { portableJson, toPortable } from './portableJson'
import { APPROVED_REFERENCE } from './reference'

export type FixtureFile = {
  readonly path: string
  readonly body: string
}

const TICK = 0.05
const RANGED = { table: PROVISIONAL_TERRAIN_TABLE, forestPolicy: PROVISIONAL_FOREST_POLICY } as const

export function approvedRules(): SimRules {
  return prepareRules(sandMovementDevelopmentConfig())
}

export function exportGodotFixtures(): FixtureFile[] {
  const rules = approvedRules()
  const files: FixtureFile[] = [
    manifest(rules),
    ...terrainFixtures(rules),
    ...landAndPlacementFixtures(rules),
    ...footprintFixtures(rules),
    ...economyFixtures(rules),
    ...navigationFixtures(rules),
    ...movementFixtures(),
    ...targetingFixtures(rules),
    ...destructionFixtures(rules),
    ...laneAndHqFixtures(rules),
    ...battleFixtures(rules),
  ]
  files.sort((left, right) => left.path.localeCompare(right.path, 'en'))
  return files
}

function manifest(rules: SimRules): FixtureFile {
  const config = loadConfig(sandMovementDevelopmentConfig())
  return file('manifest.json', {
    ...APPROVED_REFERENCE,
    configName: 'sandMovementDevelopmentConfig',
    configFingerprint: configFingerprint(config),
    configDocument: JSON.parse(serializeConfig(config)) as unknown,
    fight: {
      tick: rules.tick,
      duration: rules.duration,
    },
    map: {
      width: rules.territory.procedural!.fullMap!.width,
      height: rules.territory.procedural!.fullMap!.height,
      neutralWidth: rules.territory.procedural!.fullMap!.neutralWidth,
    },
  })
}

function terrainFixtures(rules: SimRules): FixtureFile[] {
  const full = rules.territory.procedural!.fullMap!
  const starting = rules.territory.procedural!.starting
  return [1, 17].map((state) => {
    const seed = formatSeed(state)
    const generated = generateFullMap(createRng(seed), full, starting)
    const map = generated.territory.map!
    return file(`terrain/full-map-seed-${state}.json`, fixture('terrain', `full-map-seed-${state}`, {
      seed,
      generator: 'generateFullMap',
      fullMapVersion: full.version,
    }, {
      attempts: generated.attempts,
      startingTileCount: generated.territory.startingTileCount,
      map,
    }))
  })
}

function landAndPlacementFixtures(rules: SimRules): FixtureFile[] {
  const seed = formatSeed(1)
  let run = createRunWithRules(rules, { seed })
  const map = run.city.territory.map!
  const frontier = mapTiles(map).filter((tile) => isPurchaseFrontier(map, tile))
  const grass = frontier.find((tile) => tile.terrain === 'grass')
  if (!grass) throw new Error('Seed 1 needs a grass frontier tile.')
  const locked = mapTiles(map).find((tile) => tile.state === 'locked' && !isPurchaseFrontier(map, tile))
  const price = landPrice(run)
  const rejectedLocked = evaluateCommand(run, { type: 'placeBuilding', kind: 'wall', x: grass.x, y: grass.y })
  const rejectedFar = locked
    ? executeCommand(run, { type: 'buyTile', x: locked.x, y: locked.y, expectedPrice: price.price })
    : { ok: false, code: 'not-adjacent' }
  const stale = executeCommand(run, { type: 'buyTile', x: grass.x, y: grass.y, expectedPrice: price.price + 1 })
  const bought = executeCommand(run, { type: 'buyTile', x: grass.x, y: grass.y, expectedPrice: price.price })
  if (!bought.ok) throw new Error(bought.message)
  run = bought.run
  const placed = executeCommand(run, { type: 'placeBuilding', kind: 'wall', x: grass.x, y: grass.y })
  if (!placed.ok) throw new Error(placed.message)
  const overlap = evaluateCommand(placed.run, { type: 'placeBuilding', kind: 'wall', x: grass.x, y: grass.y })
  const farmSpot = firstLegalPlacement(placed.run, 'farm')
  return [file('land/acquire-and-place-seed-1.json', fixture('land', 'acquire-and-place-seed-1', {
    seed,
    startGold: createRunWithRules(rules, { seed }).city.gold,
  }, {
    priceBefore: price,
    frontierCount: frontier.length,
    grassFrontier: grass,
    rejectedLockedPlacement: preview(rejectedLocked),
    rejectedNonAdjacentPurchase: rejectedFar.ok ? { ok: true } : { ok: false, code: rejectedFar.code },
    rejectedStalePrice: stale.ok ? { ok: true } : { ok: false, code: stale.code },
    purchase: {
      gold: bought.run.city.gold,
      acquired: bought.run.city.territory.map!.acquired,
      ownership: bought.run.city.territory.map!.ownership,
      nextPrice: landPrice(bought.run),
    },
    buildingsAfterPlacement: cityBuildings(placed.run.city),
    rejectedOverlap: preview(overlap),
    firstLegalFarm: farmSpot,
  }))]
}

function footprintFixtures(rules: SimRules): FixtureFile[] {
  const kinds = ['keep', 'farm', 'wall', 'barracks', 'workshop', 'tower', 'archery'] as const
  const rotations = kinds.map((kind) => {
    const source = rules.config.buildings[kind]
    if (!source) throw new Error(`Missing catalogue kind ${kind}.`)
    const footprint = resolveFootprint(source)
    return {
      kind,
      rotations: ([0, 1, 2, 3] as const).map((rot) => {
        const turned = rotateFootprint(footprint, rot)
        return { rot, w: turned.w, h: turned.h, cells: turned.cells, output: turned.output }
      }),
    }
  })
  return [file('footprints/revised-catalogue-rotations.json', fixture('footprints', 'revised-catalogue-rotations', {
    catalogue: 'revisedGridCatalogue',
  }, { buildings: rotations }))]
}

function economyFixtures(rules: SimRules): FixtureFile[] {
  const pair = builtPair(rules, 'economy', 'military', 11, 12, 13)
  const observed = observePreparedSiege(pair.prepared, { duration: 8, audit: true })
  const fight = resolvePreparedSiege(pair.prepared, { duration: 8, replay: true })
  return [file('economy/production-seed-13.json', fixture('economy', 'production-seed-13', {
    player: pair.playerInput,
    enemy: pair.enemyInput,
    battleSeed: pair.seed,
    duration: 8,
  }, {
    outcome: fight.outcome,
    endReason: fight.endReason,
    playerSpawned: fight.playerSpawned,
    enemySpawned: fight.enemySpawned,
    playerEndGold: fight.playerEndGold,
    loot: fight.loot,
    endGold: observed.observation.endGold,
    samples: sampleFrames(fight, [0, 20, 40, fight.frames.length - 1]),
  }))]
}

function navigationFixtures(rules: SimRules): FixtureFile[] {
  const pair = builtPair(rules, 'mixed', 'defensive', 21, 22, 23)
  const buildings = navigationBuildings(pair.prepared)
  const masks = generateNavigationMasks(pair.prepared.battlefield, rules.territory.terrain, buildings, 1, [])
  return [file('navigation/prepared-masks-seed-23.json', fixture('navigation', 'prepared-masks-seed-23', {
    player: pair.playerInput,
    enemy: pair.enemyInput,
    battleSeed: pair.seed,
    buildings,
  }, {
    width: pair.prepared.width,
    height: pair.prepared.height,
    masks: serializeMasks(masks),
  }))]
}

function movementFixtures(): FixtureFile[] {
  const contested = resolveSandMovements(openField(8, 8, 0), [
    unitAt('player', 2, 3, 0, 1, [{ x: 1, y: 0 }]),
    unitAt('enemy', 4, 3, 1, 1, [{ x: -1, y: 0 }]),
  ])
  const chain = resolveSandMovements(openField(8, 4, 1), [
    unitAt('a', 1, 1, 0, 1, [{ x: 1, y: 0 }]),
    unitAt('b', 2, 1, 0, 1, [{ x: 1, y: 0 }]),
    unitAt('c', 3, 1, 0, 1, [{ x: 1, y: 0 }]),
  ])
  return [
    file('movement/contested-tile.json', fixture('movement', 'contested-tile', {
      tick: 0,
      intentions: [
        { id: 'player', side: 0, cell: { x: 2, y: 3 }, step: { x: 1, y: 0 } },
        { id: 'enemy', side: 1, cell: { x: 4, y: 3 }, step: { x: -1, y: 0 } },
      ],
    }, summarizeResolution(contested))),
    file('movement/forward-chain.json', fixture('movement', 'forward-chain', {
      tick: 1,
      intentions: [
        { id: 'a', cell: { x: 1, y: 1 } },
        { id: 'b', cell: { x: 2, y: 1 } },
        { id: 'c', cell: { x: 3, y: 1 } },
      ],
    }, summarizeResolution(chain))),
  ]
}

function targetingFixtures(rules: SimRules): FixtureFile[] {
  const grass = assemblePainted(8, 7, 8, 2, () => 'grass')
  const forest = assemblePainted(8, 7, 8, 2, (x, y) => (x === 4 && y === 3 ? 'forest' : 'grass'))
  const water = assemblePainted(8, 7, 8, 2, (x, y) => (x === 4 && y === 3 ? 'water' : 'grass'))
  const rock = assemblePainted(8, 7, 8, 2, (x, y) => (x === 4 && y === 3 ? 'rock' : 'grass'))
  const ray = {
    origin: rangedCellCenter({ x: 2, y: 3 }),
    target: rangedCellCenter({ x: 6, y: 3 }),
  }
  const los = {
    grass: checkRangedTerrain(grass, ray, RANGED),
    forest: checkRangedTerrain(forest, ray, RANGED),
    water: checkRangedTerrain(water, ray, RANGED),
    rock: checkRangedTerrain(rock, ray, RANGED),
  }
  const wall = sandBuilding('wall', 1, [{ x: 5, y: 3 }])
  const archer = sandUnit(rules, 'archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 })
  const distant = sandUnit(rules, 'guard', 2, 1, { x: 16, y: 3 }, { moveAcc: 0, speed: 0 })
  const wide = assemblePainted(8, 12, 8, 2, () => 'grass')
  const strike = stepSandCombat(new Map(), sandField(wide, [nav(wide, wall)], 2), [archer, distant], [wall])
  return [file('targeting/los-and-building-fallback.json', fixture('targeting', 'los-and-building-fallback', {
    ray: { origin: { x: 2, y: 3 }, target: { x: 6, y: 3 } },
    combatRevision: 2,
    units: [archer, distant],
    buildings: [wall],
  }, {
    los,
    strike: {
      positions: strike.positions,
      behaviors: strike.behaviors,
      strikes: strike.strikes,
      counters: omitTickTimings(strike.counters),
    },
  }))]
}

function destructionFixtures(rules: SimRules): FixtureFile[] {
  const pair = builtPair(rules, 'military', 'defensive', 31, 32, 33)
  const beforeBuildings = navigationBuildings(pair.prepared)
  const before = generateNavigationMasks(pair.prepared.battlefield, rules.territory.terrain, beforeBuildings, 1, [])
  const victim = pair.prepared.cities[1].buildings.find((building) => building.kind !== 'keep')
  if (!victim) throw new Error('Destruction fixture needs a non-keep enemy building.')
  const afterBuildings = pair.prepared.buildings.flatMap((side, sideIndex) => side.map((building, index) => ({
    ...beforeBuildings[sideIndex === 0 ? index : pair.prepared.buildings[0].length + index]!,
    alive: building.id !== victim.id,
  })))
  const after = generateNavigationMasks(pair.prepared.battlefield, rules.territory.terrain, afterBuildings, 2, [])
  const observed = observePreparedSiege(pair.prepared, { duration: 20, audit: true })
  return [file('destruction/mask-regeneration-seed-33.json', fixture('destruction', 'mask-regeneration-seed-33', {
    player: pair.playerInput,
    enemy: pair.enemyInput,
    battleSeed: pair.seed,
    removedBuildingId: victim.id,
  }, {
    before: { revision: before.revision, digest: maskDigest(before), advancePermitted: [before.sides[0].advancePermitted, before.sides[1].advancePermitted] },
    after: { revision: after.revision, digest: maskDigest(after), advancePermitted: [after.sides[0].advancePermitted, after.sides[1].advancePermitted] },
    battle: {
      outcome: observed.result.outcome,
      deaths: observed.observation.deaths,
      maskRegenerations: observed.observation.sand?.maskRegenerations ?? 0,
    },
  }))]
}

function laneAndHqFixtures(rules: SimRules): FixtureFile[] {
  const map = assemblePainted(10, 16, 10, 2, () => 'grass')
  const wide = { minRow: 8, maxRow: 10 }
  const high = { minRow: 1, maxRow: 2 }
  const inside = march(map, [wide, wide], [sandUnit(rules, 'guard', 1, 0, { x: 1, y: 9 })], 6)
  const outside = march(map, [high, high], [sandUnit(rules, 'guard', 3, 0, { x: 2, y: 6 })], 8)
  const keep = sandBuilding('keep', 1, [{ x: 12, y: 2 }, { x: 13, y: 2 }, { x: 12, y: 4 }, { x: 13, y: 4 }], { kind: 'keep', isWall: false })
  const home = sandBuilding('home', 0, [{ x: 1, y: 9 }, { x: 2, y: 10 }], { kind: 'keep', isWall: false })
  return [file('lanes/hq-band-v2.json', fixture('lanes', 'hq-band-v2', {
    combatRules: APPROVED_REFERENCE.combatRules,
    note: 'Approved v2 applies HQ-band attraction across the field. Late enemy-town gating is unmerged.',
  }, {
    bandsFromKeeps: opposingHqBands([keep, home]),
    insideBandTrace: inside,
    outsideBandTrace: outside,
  }))]
}

function battleFixtures(rules: SimRules): FixtureFile[] {
  const mixed = builtPair(rules, 'mixed', 'military', 41, 42, 43)
  const ranged = builtPair(rules, 'ranged', 'defensive', 51, 52, 53)
  return [mixed, ranged].map((pair, index) => {
    const duration = rules.duration
    const fight = resolvePreparedSiege(pair.prepared, { duration, replay: true, audit: true })
    const observed = observePreparedSiege(pair.prepared, { duration, audit: true })
    const deathTicks = observed.observation.deaths.map((death) => death.tick)
    const picks = uniqueTicks([0, 40, 80, 200, ...deathTicks, fight.frames.length - 1], fight.frames.length)
    const id = index === 0 ? 'mixed-vs-military-seed-43' : 'ranged-vs-defensive-seed-53'
    return file(`battles/${id}.json`, fixture('battles', id, {
      player: pair.playerInput,
      enemy: pair.enemyInput,
      battleSeed: pair.seed,
      duration,
    }, {
      outcome: fight.outcome,
      endReason: fight.endReason,
      duration: fight.duration,
      playerKeepDestroyedAt: fight.playerKeepDestroyedAt,
      enemyKeepDestroyedAt: fight.enemyKeepDestroyedAt,
      playerSpawned: fight.playerSpawned,
      enemySpawned: fight.enemySpawned,
      playerDestroyedIds: fight.playerDestroyedIds,
      enemyDestroyedIds: fight.enemyDestroyedIds,
      playerEndGold: fight.playerEndGold,
      loot: fight.loot,
      deaths: observed.observation.deaths,
      sand: observed.observation.sand ? omitTimings(observed.observation.sand) : null,
      frameDigest: frameDigest(fight),
      samples: sampleFrames(fight, picks),
    }))
  })
}

function fixture(category: string, id: string, input: unknown, expected: unknown) {
  return {
    fixtureFormatVersion: APPROVED_REFERENCE.fixtureFormatVersion,
    id,
    category,
    source: APPROVED_REFERENCE,
    input: toPortable(input),
    expected: toPortable(expected),
  }
}

function file(path: string, value: unknown): FixtureFile {
  return { path, body: portableJson(value) }
}

function builtPair(
  rules: SimRules,
  playerProfile: 'economy' | 'military' | 'defensive' | 'mixed' | 'ranged',
  enemyProfile: 'economy' | 'military' | 'defensive' | 'mixed' | 'ranged',
  playerSeed: number,
  enemySeed: number,
  battleState: number,
) {
  for (let offset = 0; offset < 20; offset++) {
    const player = createProceduralRival(playerProfile, formatSeed(playerSeed + offset), rules)
    const enemy = createProceduralRival(enemyProfile, formatSeed(enemySeed + offset), rules)
    if (!player.ok || !enemy.ok) continue
    const seed = formatSeed(battleState + offset)
    const prepared = prepareBattle(player.city, enemy.city, rules, seed)
    if (!prepared.ok || prepared.context.mode !== 'procedural') continue
    return {
      seed,
      prepared: prepared.context,
      playerInput: cityInput(player.city, playerProfile, formatSeed(playerSeed + offset)),
      enemyInput: cityInput(enemy.city, enemyProfile, formatSeed(enemySeed + offset)),
    }
  }
  throw new Error(`Could not prepare ${playerProfile} vs ${enemyProfile}.`)
}

function cityInput(city: City, profile: string, seed: string) {
  return {
    profile,
    seed,
    gold: city.gold,
    nextId: city.nextId,
    buildings: cityBuildings(city),
    territory: city.territory,
  }
}

function cityBuildings(city: City) {
  return city.buildings.map((building) => ({
    id: building.id,
    kind: building.kind,
    x: building.x,
    y: building.y,
    rot: building.rot,
    facing: building.facing,
    cells: building.cells,
  }))
}

function firstLegalPlacement(run: RunState, kind: string) {
  const map = run.city.territory.map!
  for (const tile of mapTiles(map)) {
    if (tile.state !== 'owned') continue
    const previewed = evaluateCommand(run, { type: 'placeBuilding', kind, x: tile.x, y: tile.y, rot: 0 })
    if (previewed.legal) return { x: tile.x, y: tile.y, rot: 0 }
  }
  return null
}

function preview(result: ReturnType<typeof evaluateCommand>) {
  return result.legal ? { legal: true } : { legal: false, code: result.code }
}

function navigationBuildings(battle: {
  buildings: readonly [readonly { id: string; cells: readonly { x: number; y: number }[] }[], readonly { id: string; cells: readonly { x: number; y: number }[] }[]]
  battlefield: { indexOf(cell: { x: number; y: number }): number | undefined }
}): NavigationBuilding[] {
  return battle.buildings.flatMap((side, sideIndex) => side.map((building) => ({
    side: sideIndex as 0 | 1,
    alive: true,
    cells: building.cells.map((cell) => {
      const index = battle.battlefield.indexOf(cell)
      if (index === undefined) throw new Error(`Building ${building.id} is off the battlefield.`)
      return index
    }),
  })))
}

function serializeMasks(masks: ReturnType<typeof generateNavigationMasks>) {
  return {
    revision: masks.revision,
    width: masks.width,
    height: masks.height,
    physicalBlocked: masks.physicalBlocked,
    enclosed: masks.enclosed,
    generalStrategicExclusion: masks.generalStrategicExclusion,
    generalNavigable: masks.generalNavigable,
    sides: masks.sides.map((side) => ({
      navigable: side.navigable,
      friendlyBuildingBlocked: side.friendlyBuildingBlocked,
      directionalExclusion: side.directionalExclusion,
      advancePermitted: side.advancePermitted,
      openingDistanceUp: side.openingDistanceUp,
      openingDistanceDown: side.openingDistanceDown,
    })),
    diagnostics: masks.diagnostics,
    digest: maskDigest(masks),
  }
}

function maskDigest(masks: ReturnType<typeof generateNavigationMasks>): string {
  return sha256Hex(canonicalJson(toPortable(serializeMasksWithoutDigest(masks))))
}

function serializeMasksWithoutDigest(masks: ReturnType<typeof generateNavigationMasks>) {
  return {
    revision: masks.revision,
    physicalBlocked: masks.physicalBlocked,
    enclosed: masks.enclosed,
    generalStrategicExclusion: masks.generalStrategicExclusion,
    generalNavigable: masks.generalNavigable,
    sides: masks.sides.map((side) => ({
      navigable: side.navigable,
      friendlyBuildingBlocked: side.friendlyBuildingBlocked,
      directionalExclusion: side.directionalExclusion,
      advancePermitted: side.advancePermitted,
      openingDistanceUp: side.openingDistanceUp,
      openingDistanceDown: side.openingDistanceDown,
    })),
  }
}

function summarizeResolution(result: ReturnType<typeof resolveSandMovements>) {
  return {
    accepted: result.accepted,
    occupancySafeguardActivations: result.occupancySafeguardActivations,
    counts: result.counts ?? null,
    invalidReason: result.invalidReason ?? null,
  }
}

function sandUnit(
  rules: SimRules,
  kind: string,
  id: number,
  side: 0 | 1,
  cell: SandCombatCell,
  patch: Partial<SandCombatUnit> = {},
): SandCombatUnit {
  const spec = rules.config.units[kind as keyof typeof rules.config.units]
  if (!spec) throw new Error(`Missing unit ${kind}.`)
  return {
    id,
    side,
    order: spec.order,
    kind,
    peelToUnits: spec.peelToUnits ?? false,
    attackBuildings: spec.attackBuildings ?? true,
    attackRange: spec.attackRange ?? 1,
    acquisitionRange: spec.acquisitionRange ?? 3,
    attackKind: spec.attackKind ?? 'melee',
    cell,
    hp: spec.hp,
    cooldown: spec.interval,
    speed: spec.speed,
    damage: spec.damage,
    interval: spec.interval,
    moveAcc: 10,
    ...patch,
  }
}

function sandBuilding(
  id: string,
  side: 0 | 1,
  cells: readonly SandCombatCell[],
  patch: Partial<SandCombatBuilding> = {},
): SandCombatBuilding {
  return { id, side, kind: 'wall', alive: true, cells, lootTarget: false, isWall: true, ...patch }
}

function nav(map: { indexOf(cell: SandCombatCell): number | undefined }, building: SandCombatBuilding): NavigationBuilding {
  return {
    side: building.side,
    alive: building.alive,
    cells: building.cells.map((cell) => {
      const index = map.indexOf(cell)
      if (index === undefined) throw new Error(`Missing cell ${cell.x},${cell.y}`)
      return index
    }),
  }
}

function sandField(
  map: ReturnType<typeof assemblePainted>,
  buildings: readonly NavigationBuilding[] = [],
  revision: 1 | 2 = 2,
  bands: SandCombatField['hqBands'] = [null, null],
): SandCombatField {
  return {
    width: map.width,
    height: map.height,
    tick: 0,
    tickDt: TICK,
    masks: generateNavigationMasks(map, PROVISIONAL_TERRAIN_TABLE, buildings, 1, []),
    battlefield: map,
    table: PROVISIONAL_TERRAIN_TABLE,
    rangedTerrain: RANGED,
    terrainAt: (index) => map.terrainAtIndex(index),
    departureCost: (index) => {
      const terrain = map.terrainAtIndex(index)
      if (!terrain) return Number.POSITIVE_INFINITY
      const movement = PROVISIONAL_TERRAIN_TABLE[terrain].movement
      if (movement.blocksMovement || movement.speedModifier <= 0) return Number.POSITIVE_INFINITY
      return 1 / movement.speedModifier
    },
    forwardRouteMissing: [false, false],
    debug: false,
    revision,
    hqBands: bands,
  }
}

function march(
  map: ReturnType<typeof assemblePainted>,
  bands: NonNullable<SandCombatField['hqBands']>,
  units: readonly SandCombatUnit[],
  ticks: number,
) {
  const memory = new Map()
  let current = units.map((unit) => ({ ...unit }))
  const trace: { x: number; y: number }[][] = [current.map((unit) => unit.cell)]
  for (let tick = 0; tick < ticks; tick++) {
    const result = stepSandCombat(memory, { ...sandField(map, [], 2, bands), tick }, current, [])
    if (result.executionFailed) throw new Error(result.executionFailure ?? 'Sand step failed.')
    current = current.map((unit) => ({
      ...unit,
      cell: result.positions.get(unit.id) ?? unit.cell,
      moveAcc: 10,
      cooldown: result.cooldowns.get(unit.id) ?? unit.cooldown,
    }))
    trace.push(current.map((unit) => unit.cell))
  }
  return trace
}

function sampleFrames(fight: FightResult, ticks: readonly number[]) {
  return uniqueTicks(ticks, fight.frames.length).map((index) => serializeFrame(fight.frames[index]!, index))
}

function serializeFrame(frame: FightFrame, index: number) {
  return {
    index,
    t: frame.t,
    player: serializeSide(frame.player),
    enemy: serializeSide(frame.enemy),
  }
}

function serializeSide(side: FightFrame['player']) {
  return {
    hp: side.hp,
    cycle: side.cycle,
    units: side.units.map((unit) => ({
      x: unit.x,
      y: unit.y,
      hp: unit.hp,
      kind: unit.kind,
      intent: unit.intent,
      target: unit.target,
      targetX: unit.targetX,
      targetY: unit.targetY,
    })),
  }
}

function frameDigest(fight: FightResult): string {
  return sha256Hex(canonicalJson(fight.frames.map((frame, index) => serializeFrame(frame, index))))
}

function uniqueTicks(ticks: readonly number[], length: number): number[] {
  return [...new Set(ticks.filter((tick) => tick >= 0 && tick < length))].sort((a, b) => a - b)
}

function omitTimings(report: NonNullable<ReturnType<typeof observePreparedSiege>['observation']['sand']>) {
  const { aggroMs, movementMs, maskMs, ...rest } = report
  void aggroMs
  void movementMs
  void maskMs
  return rest
}

function omitTickTimings(counters: { aggroMs: number; movementMs: number } & Record<string, unknown>) {
  const { aggroMs, movementMs, ...rest } = counters
  void aggroMs
  void movementMs
  return rest
}
