import { describe, expect, it } from 'vitest'
import { reflectCell, reflectPoint } from '../battlefield'
import { createProceduralRival, type ProceduralRivalProfile } from '../content/proceduralRivals'
import { smallStartDevelopmentConfig } from '../config'
import { attachParcel, commitParcels, enumeratePlacements, type TerrainKind } from '../territory'
import { generateParcel } from '../territory/generate'
import { legacySquareTerritory } from '../territory/legacy'
import { isTraversable } from '../terrain'
import { battleModeSupported } from './battleMode'
import { prepareBattle } from './battlePreparation'
import { fixtureCity, grassConfig, placeFixture, prepared, rangedStressBattle, type ProceduralBattle } from './bench/terrainScenarios'
import { observePreparedSiege, observeSiege, resolveSiege } from './fight'
import { createRng, deriveSeed, formatSeed } from './rng'
import { prepareRules } from './rules'
import type { FightResult, GridFrame } from './types'

function march(terrain: (x: number, y: number) => TerrainKind, singleSpawn = false) {
  const config = grassConfig(8, 12)
  config.units.guard = { ...config.units.guard, peelToUnits: false }
  const rules = prepareRules(config)
  const a = fixtureCity(12, 12, terrain)
  const b = fixtureCity(10, 10, undefined, { x: -7, y: -4 })
  placeFixture(a, rules, 'keep', 6, 0)
  placeFixture(a, rules, 'barracks', 0, 3)
  placeFixture(b, rules, 'keep', -6, -2)
  if (singleSpawn) a.gold = config.buildings.barracks.upkeep ?? 0
  return { a, b, rules, battle: prepared(a, b, rules) }
}

function framesFor(battle: ProceduralBattle, duration?: number) {
  return observePreparedSiege(battle, { duration, replay: true, audit: true }).result.frames
}

function firstUnitPositions(battle: ProceduralBattle) {
  const frames = framesFor(battle, 5)
  const positions: { x: number; y: number; tick: number }[] = []
  for (const [tick, frame] of frames.entries()) {
    const unit = frame.player.units[0]
    if (!unit) continue
    const x = Math.floor(unit.x)
    const y = Math.floor(unit.y)
    const last = positions.at(-1)
    if (!last || last.x !== x || last.y !== y) positions.push({ x, y, tick })
  }
  return positions
}

function oneLane(separation: number, forestGate = false) {
  const config = grassConfig(separation, 12)
  config.units.guard = { ...config.units.guard, order: 'siege', peelToUnits: false }
  const rules = prepareRules(config)
  const a = fixtureCity(12, 12)
  placeFixture(a, rules, 'keep', 0, 6)
  placeFixture(a, rules, 'barracks', 2, 3)
  a.gold = config.buildings.barracks.upkeep ?? 0
  const battle = prepared(a, a, rules)
  const { battlefield } = battle
  const assignments = []
  const middle = battlefield.width / 2
  for (let y = 0; y < battlefield.height; y++) {
    for (let x = battlefield.neutral.x; x < battlefield.neutral.x + battlefield.neutral.w; x++) {
      const index = y * battlefield.width + x
      if (y !== 5) assignments.push({ index, terrain: y % 2 ? 'water' as const : 'rock' as const })
      else if (forestGate && (x === middle - 1 || x === middle)) assignments.push({ index, terrain: 'forest' as const })
    }
  }
  const lane = battlefield.withNeutralTerrain(assignments)
  if (!lane.ok) throw new Error(lane.message)
  // Force exactly one walkable lane so the resolver must exercise contested steps and swaps.
  return { ...battle, battlefield: lane.battlefield }
}

function assertFrameMirror(forward: GridFrame, reverse: GridFrame, width: number, context: string) {
  if (forward.hp.join() !== reverse.hp.join() || forward.cycle.join() !== reverse.cycle.join() ||
      forward.units.length !== reverse.units.length || forward.path.length !== reverse.path.length) {
    throw new Error(`${context}: frame totals differ`)
  }
  for (const [i, unit] of forward.units.entries()) {
    const other = reverse.units[i]!
    if (reflectPoint(unit.x, width) !== other.x || unit.y !== other.y || unit.hp !== other.hp ||
        unit.kind !== other.kind || unit.intent !== other.intent || unit.target !== other.target ||
        Math.abs(reflectPoint(unit.targetX, width) - other.targetX) > 1e-9 ||
        unit.targetY !== other.targetY || unit.pathAt !== other.pathAt || unit.pathTiles !== other.pathTiles) {
      throw new Error(`${context}: unit ${i} differs: ${JSON.stringify([unit, other])}`)
    }
  }
  for (let i = 0; i < forward.path.length; i += 2) {
    if (reflectCell(forward.path[i]!, width) !== reverse.path[i] || forward.path[i + 1] !== reverse.path[i + 1]) {
      throw new Error(`${context}: path tile ${i / 2} differs`)
    }
  }
}

function firstUnit(frame: FightResult['frames'][number], side: 'player' | 'enemy') {
  return frame[side].units[0]?.x ?? -1
}

function assertBattleMirror(battle: ProceduralBattle, context: string, duration?: number) {
  const [left, right] = battle.cities
  const reversedBattle = prepared(right, left, battle.rules, battle.seed)
  const options = { replay: true, audit: true, duration }
  const { result: fwd, observation } = observePreparedSiege(battle, options)
  const { result: rev, observation: reversed } = observePreparedSiege(reversedBattle, options)
  expect([battle.width, battle.height], context).toEqual([reversedBattle.width, reversedBattle.height])
  expect([rev.endReason, rev.duration, rev.playerKeepDestroyedAt, rev.enemyKeepDestroyedAt], context)
    .toEqual([fwd.endReason, fwd.duration, fwd.enemyKeepDestroyedAt, fwd.playerKeepDestroyedAt])
  expect(rev.outcome, context).toBe(fwd.outcome === 'draw' ? 'draw' : fwd.outcome === 'win' ? 'loss' : 'win')
  expect([rev.playerSpawned, rev.enemySpawned], context).toEqual([fwd.enemySpawned, fwd.playerSpawned])
  expect([rev.playerDestroyedIds, rev.enemyDestroyedIds], context).toEqual([fwd.enemyDestroyedIds, fwd.playerDestroyedIds])
  expect(reversed.endGold, context).toEqual([...observation.endGold].reverse())
  // Either corner flank can report the first blocker when both block at the same instant.
  const stats = ({ losMs: _los, targetingMs: _targeting, terrainBlocked, buildingBlocked, ...counts }:
    typeof observation.meter.ranged) => ({ ...counts, blocked: terrainBlocked + buildingBlocked })
  expect(stats(reversed.meter.ranged), context).toEqual(stats(observation.meter.ranged))
  expect(rev.frames.length, context).toBe(fwd.frames.length)
  for (const [i, frame] of fwd.frames.entries()) {
    assertFrameMirror(frame.player, rev.frames[i]!.enemy, battle.width, `${context} player tick ${i}`)
    assertFrameMirror(frame.enemy, rev.frames[i]!.player, battle.width, `${context} enemy tick ${i}`)
  }
  return { fwd, observation }
}

describe('prepared terrain combat', () => {
  it('matches a whole all-grass legacy fight including frames and field digests, with the normal guard still active', () => {
    const config = grassConfig(8, 12)
    const { territory: _procedural, ...base } = config
    const common = { ...base, grid: 12, fight: { ...base.fight, neutralTiles: 8 } }
    const legacy = prepareRules({ ...common, territory: { mode: 'legacy' } })
    const procedural = prepareRules({ ...common, territory: config.territory })
    const a = fixtureCity(12, 12)
    const b = fixtureCity(12, 12)
    a.territory = b.territory = legacySquareTerritory(12)
    placeFixture(a, legacy, 'keep', 1, 4)
    placeFixture(a, legacy, 'workshop', 6, 3)
    placeFixture(b, legacy, 'keep', 3, 4)
    const options = { replay: true, rules: legacy, audit: true }
    const actual = observePreparedSiege(prepared(a, b, procedural), options)
    const expected = observeSiege(a, b, options)
    expect(actual.result).toEqual(expected.result)
    expect(actual.observation.samples.map(sample => ({
      ...sample, marks: sample.marks.map(({ moveBudget: _budget, ...mark }) => mark),
    }))).toEqual(expected.observation.samples)
    expect(battleModeSupported(procedural, a, b)).toBe(false)
    expect(() => resolveSiege(a, b, { rules: procedural })).toThrow(/not available in procedural/)
    expect(() => observeSiege(a, b, { rules: procedural })).toThrow(/not available in procedural/)
  })

  it('spawns in world coordinates and spends grass, forest, then grass departure budget', () => {
    const { battle } = march(x => x === 3 ? 'forest' : 'grass', true)
    expect([battle.width, battle.height]).toEqual([30, 12])
    expect(battle.buildings[0][1]!.output?.cell).toEqual({ x: 2, y: 5 })
    const first = firstUnitPositions(battle).slice(0, 4)
    const spawned = first[0]!.tick
    expect(first.map(({ x, y, tick }) => [x, y, tick - spawned])).toEqual([
      [2, 5, 0], [3, 5, 2], [4, 5, 6], [5, 5, 8],
    ])
    const { battle: forestDoor } = march((x, y) => x === 2 && y === 5 ? 'forest' : 'grass')
    const [inForest, onGrass] = firstUnitPositions(forestDoor)
    expect(inForest).toMatchObject({ x: 2, y: 5 })
    expect(onGrass!.tick - inForest!.tick).toBe(4)
  })

  it.each(['rock', 'water', 'forest'] as const)('routes around a strip of %s when the bypass is cheaper', terrain => {
    const { battle } = march((x, y) => x >= 3 && x <= 7 && y === 5 ? terrain : 'grass', true)
    const first = firstUnitPositions(battle)
    expect(first[1]).toMatchObject({ x: 2, y: 6 })
    expect(first.some(cell => cell.x >= 3 && cell.x <= 7 && cell.y === 5)).toBe(false)
    expect(first.some(cell => cell.x > 7)).toBe(true)
  })

  it.each(['rock', 'water'] as const)('preparation rejects a %s spawn', terrain => {
    const { a, b, rules } = march(() => 'grass')
    a.territory = {
      ...a.territory,
      parcels: a.territory.parcels.map(parcel => ({
        ...parcel, tiles: parcel.tiles.map(tile => tile.x === 2 && tile.y === 5 ? { ...tile, terrain } : tile),
      })),
    }
    expect(prepareBattle(a, b, rules, formatSeed(815))).toMatchObject({
      ok: false, code: 'invalid-deployment', issues: [{ side: 0, worldCell: { x: 2, y: 5 } }],
    })
  })

  it('cancels simultaneous claims in a one-tile gate and retains failed-step budget', () => {
    const battle = oneLane(9)
    const run = observePreparedSiege(battle, { duration: 7, replay: true, audit: true })
    const { frames } = run.result
    const gate = Math.floor(battle.width / 2)
    expect(firstUnit(frames.at(-1)!, 'player')).toBe(gate - 0.5)
    expect(firstUnit(frames.at(-1)!, 'enemy')).toBe(gate + 1.5)
    expect(frames.some(frame => firstUnit(frame, 'player') === gate + 0.5 ||
      firstUnit(frame, 'enemy') === gate + 0.5)).toBe(false)
    const [left, right] = run.observation.samples.at(-1)!.marks
    const spawnTick = frames.findIndex(frame => frame.player.units.length > 0)
    const distance = left!.x - firstUnit(frames[spawnTick]!, 'player')
    const accrued = (frames.length - spawnTick) * battle.rules.config.units.guard.speed * battle.rules.tick
    expect(left!.moveBudget).toBeCloseTo(right!.moveBudget!)
    expect(left!.moveBudget).toBeCloseTo(accrued - distance)
    expect(left!.moveBudget).toBeGreaterThan(10)
  })

  it('allows a simultaneous swap through forest on an even-width board', () => {
    const battle = oneLane(8, true)
    const frames = framesFor(battle, 7)
    const crossed = frames.findIndex(frame => firstUnit(frame, 'player') > firstUnit(frame, 'enemy'))
    expect(crossed).toBeGreaterThan(0)
    expect(firstUnit(frames[crossed]!, 'player')).toBe(firstUnit(frames[crossed - 1]!, 'enemy'))
    expect(firstUnit(frames[crossed]!, 'enemy')).toBe(firstUnit(frames[crossed - 1]!, 'player'))
    for (const frame of frames) assertFrameMirror(frame.player, frame.enemy, battle.width, `gate at ${frame.t}`)
  })

  it('keeps simultaneous spawns and tower pulses symmetric at a zero-width gap', () => {
    const config = grassConfig(0, 12)
    config.buildings.tower = {
      ...config.buildings.tower, interval: config.buildings.barracks.interval, range: 8,
    }
    const rules = prepareRules(config)
    const city = fixtureCity(12, 12)
    placeFixture(city, rules, 'keep', 0, 5)
    placeFixture(city, rules, 'barracks', 9, 2)
    placeFixture(city, rules, 'tower', 9, 6)
    const battle = prepared(city, city, rules)
    const spawned = framesFor(battle, 5).find(frame => frame.player.units.length > 0)!
    expect(spawned.enemy.units[0]?.hp).toBe(spawned.player.units[0]?.hp)
    expect(spawned.player.units[0]?.hp).toBeLessThan(config.units.guard.hp)
    assertFrameMirror(spawned.player, spawned.enemy, battle.width, 'opening tower pulse')
  })

  it('uses exact irregular perimeters, then freely traverses the destroyed footprint', () => {
    const config = grassConfig(8, 12)
    config.units.guard = { ...config.units.guard, order: 'loot', peelToUnits: false }
    config.buildings.academy = { ...config.buildings.academy, hp: 10, loot: 1 }
    const rules = prepareRules(config)
    const a = fixtureCity(12, 12)
    const b = fixtureCity(12, 12, (x, y) => x === 10 && y === 5 ? 'rock' : 'grass')
    placeFixture(a, rules, 'keep', 0, 6)
    placeFixture(a, rules, 'barracks', 2, 3)
    placeFixture(b, rules, 'keep', 1, 4)
    const target = placeFixture(b, rules, 'academy', 7, 5)
    const battle = prepared(a, b, rules)
    const run = observePreparedSiege(battle, { duration: 20, replay: true, audit: true })
    const { deaths, meter } = run.observation
    const death = deaths.find(entry => entry.id === target)
    expect(death).toBeDefined()
    const shape = battle.buildings[1][1]!
    expect(shape.cells).toHaveLength(4)
    const contactFrames = run.result.frames.slice(0, death!.tick).filter(frame => frame.player.units[0]?.target === 'Academy')
    const slots = contactFrames.filter(frame => frame.player.units[0]?.intent === 'assault')
    expect(slots.length).toBeGreaterThan(0)
    for (const frame of slots) {
      const unit = frame.player.units[0]!
      const [x, y] = frame.player.path.slice(unit.pathAt, unit.pathAt + 2)
      expect(shape.cells.some(cell => Math.abs(cell.x - x!) + Math.abs(cell.y - y!) === 1)).toBe(true)
      expect(isTraversable(battle.rules.territory.terrain, battle.battlefield.cellAt({ x: x!, y: y! })!.terrain)).toBe(true)
    }
    expect(run.result.frames.slice(death!.tick + 1).some(frame => frame.player.units.some(unit => shape.cells.some(cell =>
      cell.x === Math.floor(unit.x) && cell.y === Math.floor(unit.y),
    )))).toBe(true)
    expect(meter.topologyRevision).toBe(1 + new Set(deaths.map(entry => entry.tick)).size)
    expect(meter.flow.smash.invalidations['contact-mask']).toBeGreaterThan(0)
    expect(meter.emptyMaskRestores).toBeGreaterThan(0)
    expect(meter.lootFallbackSides[0]).toBe(1)
    expect(meter.flow.rush.calls).toBe(2 * meter.topologyRevision)
    expect(meter.flow.siege.calls).toBe(2 * meter.topologyRevision)
    expect(meter.flow.loot.sides[0].calls).toBe(1)
    expect(meter.flow.loot.sides[1].calls).toBe(meter.topologyRevision)
    const again = observePreparedSiege(battle, { duration: 20, replay: true, audit: true })
    expect(again.result).toEqual(run.result)
    expect(again.observation.samples).toEqual(run.observation.samples)
  })
})

it('mirrors every frame in at least 100 seeded procedural pairs, including expansions', { timeout: 120_000 }, () => {
  const profiles = ['economy', 'military', 'defensive', 'mixed'] as const satisfies readonly ProceduralRivalProfile[]
  const rules = prepareRules(smallStartDevelopmentConfig())
  const sizes = new Set<string>()
  const matchupProfiles = new Set<string>()
  let fights = 0
  let expanded = 0
  let moving = 0
  let destructive = 0
  for (let index = 0; index < 190; index++) {
    const root = formatSeed(index)
    const leftProfile = profiles[index % profiles.length]!
    const rightProfile = profiles[Math.floor(index / profiles.length) % profiles.length]!
    const left = createProceduralRival(leftProfile, deriveSeed(root, 'player'), rules)
    const right = createProceduralRival(rightProfile, deriveSeed(root, 'opponent'), rules)
    if (!left.ok || !right.ok) continue
    let a = left.city
    if (index % 8 === 0) {
      const generated = generateParcel(createRng(deriveSeed(root, 'parcel')), rules.territory.procedural!.parcel)
      const placement = enumeratePlacements(a.territory, generated.tiles, rules.territory.limits)[0]!
      const attached = attachParcel(a.territory, { ...generated, ...placement, status: 'new' }, rules.territory.limits)
      if (!attached.ok) throw new Error(attached.code)
      a = { ...a, territory: commitParcels(attached.territory) }
      expanded++
    }
    const seed = deriveSeed(root, 'battle')
    const battle = prepared(a, right.city, rules, seed)
    const { fwd, observation } = assertBattleMirror(battle, `seed ${index} (${leftProfile}/${rightProfile})`)
    if (fwd.playerSpawned + fwd.enemySpawned > 0) moving++
    if (observation.deaths.length > 0) destructive++
    sizes.add(`${battle.width}×${battle.height}`)
    matchupProfiles.add(`${leftProfile}/${rightProfile}`)
    fights++
  }
  console.log({ fights, expanded, moving, destructive, sizes: sizes.size, profiles: matchupProfiles.size })
  expect(fights).toBeGreaterThanOrEqual(100)
  expect(moving).toBeGreaterThan(50)
  expect(destructive).toBeGreaterThan(10)
  expect(expanded).toBeGreaterThan(10)
  expect(sizes.size).toBeGreaterThan(8)
  expect(matchupProfiles.size).toBe(16)
})

it('reflects real tower decisions and combat in 24 seeded ranged-heavy forest and rock matchups', { timeout: 120_000 }, () => {
  for (const cover of ['forest', 'rock'] as const) {
    const totals = { losCalls: 0, shots: 0, terrainBlocked: 0 }
    for (let i = 0; i < 12; i++) {
      const seed = formatSeed(820 + i)
      const battle = rangedStressBattle(seed, cover)
      const { fwd, observation } = assertBattleMirror(battle, `${cover} ranged ${seed}`, 12)
      expect(fwd.playerSpawned + fwd.enemySpawned).toBeGreaterThan(20)
      expect(observation.meter.ranged.invalidEndpoints).toBe(0)
      for (const key of ['losCalls', 'shots', 'terrainBlocked'] as const) totals[key] += observation.meter.ranged[key]
    }
    console.log({ cover, ...totals })
    expect(totals.shots).toBeGreaterThan(0)
    expect(totals.terrainBlocked).toBeGreaterThan(0)
  }
})
