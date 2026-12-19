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
import {
  SAND_HQ_CENTERWARD_INTERVAL,
  SAND_LANE_HALF_WIDTH,
  SAND_MOVE_BUDGET_TOLERANCE,
  SAND_TARGET_FAIL_THRESHOLD,
  SAND_TARGET_QUIET_TICKS,
} from '../sim/sandCombat/constants'
import { opposingHqBands } from '../sim/sandCombat/hqBand'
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
import {
  exportSandScenarioInput,
  gapLaneMap,
  makeSandField,
  navigationBuilding,
  paintedMap,
  runSandMarch,
  runSandStep,
  sandBuilding,
  sandUnitFromRules,
  serializeSandMemory,
  type PaintedLayout,
} from './sandFixtureKit'
import { serializeMovementIntention, type PortableMovementScenarioInput } from './sandFixtureReplay'

export type FixtureFile = {
  readonly path: string
  readonly body: string
}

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
    sandConstants: {
      targetFailThreshold: SAND_TARGET_FAIL_THRESHOLD,
      targetQuietTicks: SAND_TARGET_QUIET_TICKS,
      moveBudgetTolerance: SAND_MOVE_BUDGET_TOLERANCE,
      hqCenterwardInterval: SAND_HQ_CENTERWARD_INTERVAL,
      laneHalfWidth: SAND_LANE_HALF_WIDTH,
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
  const contestedField = openField(8, 8, 0)
  const contestedUnits = [
    unitAt('player', 2, 3, 0, 1, [{ x: 1, y: 0 }]),
    unitAt('enemy', 4, 3, 1, 1, [{ x: -1, y: 0 }]),
  ]
  const contestedInput: PortableMovementScenarioInput = {
    resolver: 'resolveSandMovements',
    field: { width: contestedField.width, height: contestedField.height, tick: contestedField.tick },
    navigation: { mode: 'open', blockedCells: [] },
    units: contestedUnits.map(serializeMovementIntention),
  }
  const contested = resolveSandMovements(contestedField, contestedUnits)

  const chainField = openField(8, 4, 1)
  const chainUnits = [
    unitAt('a', 1, 1, 0, 1, [{ x: 1, y: 0 }]),
    unitAt('b', 2, 1, 0, 1, [{ x: 1, y: 0 }]),
    unitAt('c', 3, 1, 0, 1, [{ x: 1, y: 0 }]),
  ]
  const chainInput: PortableMovementScenarioInput = {
    resolver: 'resolveSandMovements',
    field: { width: chainField.width, height: chainField.height, tick: chainField.tick },
    navigation: { mode: 'open', blockedCells: [] },
    units: chainUnits.map(serializeMovementIntention),
  }
  const chain = resolveSandMovements(chainField, chainUnits)

  return [
    file('movement/contested-tile.json', fixture('movement', 'contested-tile', contestedInput, summarizeResolution(contested))),
    file('movement/forward-chain.json', fixture('movement', 'forward-chain', chainInput, summarizeResolution(chain))),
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
  const layout: PaintedLayout = { playerWidth: 8, mapHeight: 12, enemyWidth: 8, neutralWidth: 2 }
  const wide = paintedMap(layout)
  const wall = sandBuilding('wall', 1, [{ x: 5, y: 3 }])
  const archer = sandUnitFromRules(rules, 'archer', 1, 0, { x: 2, y: 3 }, { cooldown: 0.01 })
  const distant = sandUnitFromRules(rules, 'guard', 2, 1, { x: 16, y: 3 }, { moveAcc: 0, speed: 0 })
  const memory = new Map()
  const field = makeSandField(wide, [navigationBuilding(wide, wall)], { revision: 3, hqBands: [null, null] })
  const sandInput = exportSandScenarioInput(rules, layout, field, [archer, distant], [wall], memory, {
    combatRules: APPROVED_REFERENCE.combatRules,
  })
  const strike = runSandStep(field, [archer, distant], [wall], memory)
  return [file('targeting/los-and-building-fallback.json', fixture('targeting', 'los-and-building-fallback', {
    ray: { origin: { x: 2, y: 3 }, target: { x: 6, y: 3 } },
    ...sandInput,
  }, {
    los,
    strike: {
      positions: [...strike.positions.entries()],
      behaviors: [...strike.behaviors.entries()],
      strikes: strike.strikes,
      counters: omitTickTimings(strike.counters),
      finalMemory: serializeSandMemory(memory),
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
  const laneLayout: PaintedLayout = { playerWidth: 8, mapHeight: 14, enemyWidth: 8, neutralWidth: 2 }
  const laneBands = [{ minRow: 6, maxRow: 7 }, { minRow: 6, maxRow: 7 }] as const
  const combatRules = APPROVED_REFERENCE.combatRules

  const deploymentRows = [1, 6, 12] as const
  const deploymentTraces = deploymentRows.map((row) => {
    const map = paintedMap(laneLayout)
    const field = makeSandField(map, [], { hqBands: laneBands, revision: 3 })
    const unit = sandUnitFromRules(rules, 'guard', row, 0, { x: 1, y: row })
    const memory = new Map()
    const input = exportSandScenarioInput(rules, laneLayout, field, [unit], [], memory, {
      durationTicks: 8,
      combatRules,
    })
    const marched = runSandMarch(field, [unit], [], 8, memory)
    const finalCell = marched.trace[marched.trace.length - 1]![0]!
    return {
      row,
      input,
      expected: {
        row,
        finalY: finalCell.y,
        finalX: finalCell.x,
        trace: marched.trace,
        finalMemory: serializeSandMemory(memory),
      },
    }
  })

  const ownNeutralMap = paintedMap(laneLayout)
  const ownField = makeSandField(ownNeutralMap, [], { hqBands: laneBands, revision: 3 })
  const ownUnit = sandUnitFromRules(rules, 'guard', 3, 0, { x: 2, y: 1 })
  const ownMemory = new Map()
  const ownCityInput = exportSandScenarioInput(rules, laneLayout, ownField, [ownUnit], [], ownMemory, {
    durationTicks: 5,
    combatRules,
  })
  const ownMarch = runSandMarch(ownField, [ownUnit], [], 5, ownMemory)

  const neutralMemory = new Map()
  const neutralField = makeSandField(ownNeutralMap, [], { hqBands: laneBands, revision: 3, tick: 0, debug: true })
  const neutralUnit = sandUnitFromRules(rules, 'guard', 3, 0, { x: 8, y: 12 })
  const neutralInput = exportSandScenarioInput(rules, laneLayout, neutralField, [neutralUnit], [], neutralMemory, {
    combatRules,
  })
  const neutralStep = runSandStep(neutralField, [neutralUnit], [], neutralMemory)

  const wallMap = paintedMap(laneLayout)
  const wallBuilding = sandBuilding('wall', 1, [{ x: 14, y: 6 }])
  const wallField = makeSandField(wallMap, [navigationBuilding(wallMap, wallBuilding)], { hqBands: laneBands, revision: 3 })
  const wallUnit = sandUnitFromRules(rules, 'guard', 3, 0, { x: 11, y: 5 })
  const wallMemory = new Map()
  const wallInput = exportSandScenarioInput(rules, laneLayout, wallField, [wallUnit], [wallBuilding], wallMemory, {
    durationTicks: 12,
    combatRules,
  })
  const wallHeld = runSandMarch(wallField, [wallUnit], [wallBuilding], 12, wallMemory)

  const clearedWall = { ...wallBuilding, alive: false }
  const clearedField = makeSandField(wallMap, [], { hqBands: laneBands, revision: 3 })
  const clearedUnit = { ...wallHeld.finalUnits[0]! }
  const clearedMemory = new Map()
  const clearedInput = exportSandScenarioInput(rules, laneLayout, clearedField, [clearedUnit], [clearedWall], clearedMemory, {
    durationTicks: 12,
    combatRules,
  })
  const clearedMarch = runSandMarch(clearedField, [clearedUnit], [clearedWall], 12, clearedMemory)

  const wideBuilding = sandBuilding('wide', 1, [{ x: 14, y: 4 }, { x: 14, y: 5 }, { x: 14, y: 6 }])
  const wideMap = paintedMap(laneLayout)
  const wideField = makeSandField(wideMap, [navigationBuilding(wideMap, wideBuilding)], { hqBands: laneBands, revision: 3 })
  const wideUnit = sandUnitFromRules(rules, 'guard', 3, 0, { x: 11, y: 3 })
  const wideMemory = new Map()
  const wideInput = exportSandScenarioInput(rules, laneLayout, wideField, [wideUnit], [wideBuilding], wideMemory, {
    durationTicks: 10,
    combatRules,
  })
  const wideHeld = runSandMarch(wideField, [wideUnit], [wideBuilding], 10, wideMemory)

  const rearBuilding = sandBuilding('rear', 1, [{ x: 11, y: 2 }])
  const rearMap = paintedMap(laneLayout)
  const rearField = makeSandField(rearMap, [navigationBuilding(rearMap, rearBuilding)], { hqBands: laneBands, revision: 3, tick: 4, debug: true })
  const rearUnit = sandUnitFromRules(rules, 'guard', 3, 0, { x: 13, y: 1 })
  const rearMemory = new Map()
  const rearInput = exportSandScenarioInput(rules, laneLayout, rearField, [rearUnit], [rearBuilding], rearMemory, {
    combatRules,
  })
  const rearStep = runSandStep(rearField, [rearUnit], [rearBuilding], rearMemory)

  const suppressMap = paintedMap(laneLayout)
  const suppressField = makeSandField(suppressMap, [], { hqBands: laneBands, revision: 3, tick: 0, debug: true })
  const suppressMover = sandUnitFromRules(rules, 'guard', 3, 0, { x: 12, y: 1 })
  const laneBlocker = sandUnitFromRules(rules, 'guard', 4, 1, { x: 17, y: 2 }, { moveAcc: 0, speed: 0, cooldown: 30 })
  const suppressMemory = new Map()
  const suppressInput = exportSandScenarioInput(rules, laneLayout, suppressField, [suppressMover, laneBlocker], [], suppressMemory, {
    combatRules,
  })
  const suppressStep = runSandStep(suppressField, [suppressMover, laneBlocker], [], suppressMemory)

  const clearMap = paintedMap(laneLayout)
  const clearField = makeSandField(clearMap, [], { hqBands: laneBands, revision: 3, tick: 0, debug: true })
  const clearMover = sandUnitFromRules(rules, 'guard', 3, 0, { x: 12, y: 1 })
  const rearLaneEnemy = sandUnitFromRules(rules, 'guard', 5, 1, { x: 10, y: 2 }, { moveAcc: 0, speed: 0, cooldown: 30 })
  const clearMemory = new Map()
  const clearInput = exportSandScenarioInput(rules, laneLayout, clearField, [clearMover, rearLaneEnemy], [], clearMemory, {
    combatRules,
  })
  const clearStep = runSandStep(clearField, [clearMover, rearLaneEnemy], [], clearMemory)

  const chaseMap = paintedMap(laneLayout)
  const chaseField = makeSandField(chaseMap, [], { hqBands: laneBands, revision: 3 })
  const chaseMover = sandUnitFromRules(rules, 'guard', 3, 0, { x: 12, y: 1 })
  const chaseTarget = sandUnitFromRules(rules, 'guard', 6, 1, { x: 13, y: 3 }, { moveAcc: 0, speed: 0, cooldown: 30 })
  const chaseMemory = new Map()
  const chaseInput = exportSandScenarioInput(rules, laneLayout, chaseField, [chaseMover, chaseTarget], [], chaseMemory, {
    combatRules,
  })
  const chaseStep = runSandStep(chaseField, [chaseMover, chaseTarget], [], chaseMemory)

  const gapMap = gapLaneMap()
  const gapLayout: PaintedLayout = { playerWidth: 8, mapHeight: 14, enemyWidth: 8, neutralWidth: 2 }
  const gapField = makeSandField(gapMap, [], {
    hqBands: [{ minRow: 1, maxRow: 2 }, { minRow: 1, maxRow: 2 }],
    revision: 3,
  })
  const gapPlayer = sandUnitFromRules(rules, 'guard', 1, 0, { x: 3, y: 5 })
  const gapEnemy = sandUnitFromRules(rules, 'guard', 2, 1, { x: 5, y: 5 })
  const gapMemory = new Map()
  const gapInput = exportSandScenarioInput(rules, gapLayout, gapField, [gapPlayer, gapEnemy], [], gapMemory, {
    combatRules,
  })
  const gapStep = runSandStep(gapField, [gapPlayer, gapEnemy], [], gapMemory)

  const keep = sandBuilding('keep', 1, [{ x: 12, y: 2 }, { x: 13, y: 2 }, { x: 12, y: 4 }, { x: 13, y: 4 }], { kind: 'keep', isWall: false })
  const home = sandBuilding('home', 0, [{ x: 1, y: 9 }, { x: 2, y: 10 }], { kind: 'keep', isWall: false })

  return [
    file('lanes/deployment-lanes-preserve-rows.json', fixture('lanes', 'deployment-lanes-preserve-rows', {
      scenarios: deploymentTraces.map((row) => row.input),
    }, {
      scenarios: deploymentTraces.map((row) => row.expected),
    })),
    file('lanes/hq-attraction-blocked-own-neutral.json', fixture('lanes', 'hq-attraction-blocked-own-neutral', {
      ownCity: ownCityInput,
      neutralStep: neutralInput,
    }, {
      ownCity: {
        final: ownMarch.trace[ownMarch.trace.length - 1]![0],
        trace: ownMarch.trace,
        maxX: Math.max(...ownMarch.trace.flat().map((cell) => cell.x)),
        finalMemory: serializeSandMemory(ownMemory),
      },
      neutralStep: {
        final: neutralStep.positions.get(3) ?? null,
        debug: neutralStep.debugUnits?.find((unit) => unit.id === 3) ?? null,
        finalMemory: serializeSandMemory(neutralMemory),
      },
    })),
    file('lanes/lane-objective-wall-holds-row.json', fixture('lanes', 'lane-objective-wall-holds-row', wallInput, {
      final: wallHeld.trace[wallHeld.trace.length - 1]![0],
      trace: wallHeld.trace,
      finalMemory: serializeSandMemory(wallMemory),
    })),
    file('lanes/lane-objective-wall-cleared.json', fixture('lanes', 'lane-objective-wall-cleared', clearedInput, {
      final: clearedMarch.trace[clearedMarch.trace.length - 1]![0],
      trace: clearedMarch.trace,
      yIncreased: (clearedMarch.trace[clearedMarch.trace.length - 1]![0]?.y ?? 0) > 1,
      finalMemory: serializeSandMemory(clearedMemory),
    })),
    file('lanes/multi-cell-footprint-holds-lane.json', fixture('lanes', 'multi-cell-footprint-holds-lane', wideInput, {
      final: wideHeld.trace[wideHeld.trace.length - 1]![0],
      trace: wideHeld.trace,
      finalMemory: serializeSandMemory(wideMemory),
    })),
    file('lanes/rear-objective-no-suppression.json', fixture('lanes', 'rear-objective-no-suppression', rearInput, {
      debug: rearStep.debugUnits?.[0] ?? null,
      finalMemory: serializeSandMemory(rearMemory),
    })),
    file('lanes/enemy-ahead-suppresses-hq.json', fixture('lanes', 'enemy-ahead-suppresses-hq', suppressInput, {
      moverDebug: suppressStep.debugUnits?.find((unit) => unit.id === 3) ?? null,
      finalMemory: serializeSandMemory(suppressMemory),
    })),
    file('lanes/enemy-behind-no-suppression.json', fixture('lanes', 'enemy-behind-no-suppression', clearInput, {
      moverDebug: clearStep.debugUnits?.find((unit) => unit.id === 3) ?? null,
      finalMemory: serializeSandMemory(clearMemory),
    })),
    file('lanes/aggro-overrides-hq-attraction.json', fixture('lanes', 'aggro-overrides-hq-attraction', chaseInput, {
      behavior: chaseStep.behaviors.get(3) ?? null,
      final: chaseStep.positions.get(3) ?? null,
      finalMemory: serializeSandMemory(chaseMemory),
    })),
    file('lanes/both-armies-open-bypass.json', fixture('lanes', 'both-armies-open-bypass', gapInput, {
      player: gapStep.positions.get(1) ?? null,
      enemy: gapStep.positions.get(2) ?? null,
      finalMemory: serializeSandMemory(gapMemory),
    })),
    file('lanes/hq-bands-from-keep-footprints.json', fixture('lanes', 'hq-bands-from-keep-footprints', {
      buildings: [keep, home],
    }, {
      bands: opposingHqBands([keep, home]),
    })),
  ]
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
