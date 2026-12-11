import { describe, expect, it } from 'vitest'
import { captureCityContent, contentFingerprint, fingerprintBalance } from '../snapshot'
import { createProceduralRival } from '../content/proceduralRivals'
import { assertBattleMirror } from './bench/terrainSymmetry'
import { fullMapDevelopmentConfig } from '../config'
import { isTraversable, movementSpeedModifier, rangedBlocks } from '../terrain'
import { isOrthogonallyConnected, ownedTiles } from '../territory'
import { FULL_MAP_VERSION_V2, MAP_DIRECTIONS, isPurchaseFrontier, mapTileAt, mapTiles } from '../territory/fullMap'
import { generateFullMap } from '../territory/generate/fullMap'
import { prepareBattle } from './battlePreparation'
import { executeCommand, evaluateCommand } from './commands'
import { createRunWithRules, beginBuildPhase } from './run'
import { prepareRules } from './rules'
import { createRng, formatSeed } from './rng'
import { grantLandUnlocks, landPrice } from './tileLand'
import { resolvePreparedSiege } from './fight'
import type { RunState } from './types'
import type { Coord, TerrainKind } from '../territory/types'

const config = fullMapDevelopmentConfig()
const rules = prepareRules(config)
const full = rules.territory.procedural!.fullMap!
const makeRun = (seed = 1) => createRunWithRules(rules, { seed: formatSeed(seed) })

function frontier(run: RunState) {
  const map = run.city.territory.map!
  return mapTiles(map).filter(tile => isPurchaseFrontier(map, tile))
}

function buy(run: RunState, tile: Coord, expectedPrice = landPrice(run).price) {
  return executeCommand(run, { type: 'buyTile', x: tile.x, y: tile.y, expectedPrice })
}

function assertGroups(tiles: ReturnType<typeof mapTiles>, groups: typeof full.land.groups) {
  const remaining = new Map(tiles.filter(tile => tile.terrain !== 'grass').map(tile => [`${tile.x},${tile.y}`, tile]))
  while (remaining.size) {
    const [key, first] = remaining.entries().next().value!
    remaining.delete(key)
    const group = [first]
    for (const tile of group) {
      for (const d of MAP_DIRECTIONS) {
        const neighborKey = `${tile.x + d.x},${tile.y + d.y}`
        const neighbor = remaining.get(neighborKey)
        if (neighbor?.terrain === tile.terrain) {
          remaining.delete(neighborKey)
          group.push(neighbor)
        }
      }
    }
    const limit = groups[first.terrain as Exclude<TerrainKind, 'grass'>]!
    if (group.length < limit.min || group.length > limit.max) throw new Error(`Invalid ${first.terrain} group of ${group.length}`)
  }
}

function assertComposition(tiles: ReturnType<typeof mapTiles>, region: typeof full.land) {
  const fraction = (kind: string) => tiles.filter(tile => tile.terrain === kind).length / tiles.length
  for (const [kind, min] of Object.entries(region.composition?.min ?? {})) {
    if (fraction(kind) < min) throw new Error(`Below minimum ${kind} share`)
  }
  for (const [kind, max] of Object.entries(region.composition?.max ?? {})) {
    if (fraction(kind) > max) throw new Error(`Above maximum ${kind} share`)
  }
  for (const group of region.composition?.groups ?? []) {
    const share = tiles.filter(tile => group.kinds.includes(tile.terrain)).length / tiles.length
    if (share < (group.min ?? 0) || share > (group.max ?? 1)) throw new Error(`Invalid ${group.kinds.join('+')} share`)
  }
}

describe('persistent complete map (v2)', () => {
  it('leaves useful buildable space beyond the 6×6 headquarters', () => {
    const farm = rules.config.buildings.farm
    expect(farm).toMatchObject({ shape: 'rect', w: 3, h: 3 })
    let legal = 0
    for (let seed = 1; seed <= 100; seed++) {
      const run = makeRun(seed)
      const owned = ownedTiles(run.city.territory)
      const found = owned.some(({ x, y }) =>
        evaluateCommand(run, { type: 'placeBuilding', kind: 'farm', x, y, rot: 0 }).legal,
      )
      if (found) legal++
    }
    console.info('Seeds with at least one legal 3×3 farm placement after HQ', { legal, sample: 100 })
    expect(legal).toBeGreaterThan(95)
  })

  it('generates 1,000 compliant maps and pairs 500 independently seeded starts', () => {
    const samples: RunState[] = []
    const attempts: number[] = []
    const elapsed: number[] = []
    const stats: Record<string, number> = {}
    let crossesOwnership = 0
    let grassLo = 1
    let grassHi = 0
    for (let seed = 0; seed < 1000; seed++) {
      const started = performance.now()
      const generated = generateFullMap(createRng(formatSeed(seed)), full, rules.territory.procedural!.starting)
      elapsed.push(performance.now() - started)
      attempts.push(generated.attempts)
      const map = generated.territory.map!
      const all = mapTiles(map)
      const land = all.filter(tile => tile.state !== 'neutral')
      const neutral = all.filter(tile => tile.state === 'neutral')
      const own = ownedTiles(generated.territory)
      if (own.length < 108 || own.length > 144 || !isOrthogonallyConnected(own)) throw new Error('Invalid start')
      assertComposition(land, full.land)
      assertComposition(neutral, full.neutral)
      assertGroups(land, full.land.groups)
      assertGroups(neutral, full.neutral.groups)
      const grass = neutral.filter(tile => tile.terrain === 'grass').length / neutral.length
      grassLo = Math.min(grassLo, grass)
      grassHi = Math.max(grassHi, grass)
      if (land.some(tile => tile.state === 'owned' && tile.terrain !== 'grass' && MAP_DIRECTIONS.some(d => {
        const adjacent = mapTileAt(map, { x: tile.x + d.x, y: tile.y + d.y })
        return adjacent?.state === 'locked' && adjacent.terrain === tile.terrain
      }))) crossesOwnership++
      const run = makeRun(seed)
      if (run.city.buildings[0].cells.some(cell => mapTileAt(run.city.territory.map!, cell)?.terrain !== 'grass')) {
        throw new Error('Headquarters is not on grass')
      }
      samples.push(run)
    }
    for (let i = 0; i < 500; i++) {
      const left = samples[i].city
      const right = samples[i + 500].city
      const result = prepareBattle(left, right, rules, formatSeed(i + 1000))
      const code = result.ok ? 'compatible' : result.code
      stats[code] = (stats[code] ?? 0) + 1
      if (result.ok && (result.context.width !== 54 || result.context.height !== 21)) throw new Error('Wrong fixed field dimensions')
      if (!result.ok && result.code === 'permanent-terrain-obstruction' && !result.connectivity?.routesFound) {
        throw new Error('The seam has no connection')
      }
    }
    elapsed.sort((a, b) => a - b)
    console.info('Full-map evidence', {
      samples: attempts.length, meanAttempts: attempts.reduce((a, b) => a + b, 0) / attempts.length,
      maxAttempts: Math.max(...attempts), firstAttempt: attempts.filter(n => n === 1).length,
      meanMs: elapsed.reduce((a, b) => a + b, 0) / elapsed.length, p95Ms: elapsed[949], maxMs: elapsed.at(-1),
      grassLo, grassHi, crossesOwnership, pairings: stats,
    })
    expect(stats.compatible).toBeGreaterThan(475)
  }, 60_000)

  it('validates configuration and derives deterministic geography only at run creation', () => {
    const run = makeRun()
    expect(run.city.territory.map).toEqual(makeRun().city.territory.map)
    expect(run.city.territory.map).not.toEqual(makeRun(99).city.territory.map)
    expect(run.market.state.offers).toHaveLength(0)
    expect(beginBuildPhase({ ...run, round: 2 }).city.territory.map).toBe(run.city.territory.map)
    const territory = config.territory!
    if (territory.mode !== 'procedural') throw new Error('Expected procedural configuration')
    const invalid = (overrides: Partial<typeof full>) => () => prepareRules({
      ...config, territory: { ...territory, fullMap: { ...full, ...overrides } },
    })
    expect(invalid({ pricing: { ...full.pricing, priceIncreaseInterval: 0 } })).toThrow(/pricing/)
    expect(invalid({ width: 0 })).toThrow(/dimension/)
    expect(invalid({
      neutral: { ...full.neutral, composition: { groups: [{ kinds: ['water'], min: 2 }] } },
    })).toThrow(/composition/)
    expect(invalid({
      land: { ...full.land, composition: { min: { forest: 0.9, grass: 0.9 } } },
    })).toThrow(/allocation/)
  })

  it('rechecks ownership, adjacency, affordability, price and phase at purchase', () => {
    let run = makeRun()
    const map = run.city.territory.map!
    const tiles = mapTiles(map)
    const diagonal = tiles.find(tile => tile.state === 'locked' && !isPurchaseFrontier(map, tile) &&
      [-1, 1].some(x => [-1, 1].some(y => mapTileAt(map, { x: tile.x + x, y: tile.y + y })?.state === 'owned')))
    expect(diagonal).toBeDefined()
    expect(buy(run, diagonal!)).toMatchObject({ ok: false, code: 'not-adjacent' })
    expect(buy(run, { x: 20, y: 0 })).toMatchObject({ ok: false, code: 'not-adjacent' })
    expect(buy(run, tiles.find(tile => tile.state === 'neutral')!)).toMatchObject({ ok: false, code: 'neutral-tile' })
    expect(buy(run, tiles.find(tile => tile.state === 'owned')!)).toMatchObject({ ok: false, code: 'already-owned' })
    const legal = frontier(run)[0]
    expect(buy({ ...run, city: { ...run.city, gold: 1 } }, legal)).toMatchObject({ ok: false, code: 'insufficient-gold' })
    for (const phase of ['committed', 'battle', 'settled'] as const) {
      expect(buy({ ...run, phase }, legal)).toMatchObject({ ok: false, code: 'wrong-phase' })
    }
    const gold = run.city.gold
    for (let i = 0; i < 12; i++) {
      const result = buy(run, frontier(run)[0], 2)
      if (!result.ok) throw new Error(result.message)
      run = result.run
    }
    expect(run.city.gold).toBe(gold - 24)
    expect(landPrice(run)).toMatchObject({ acquired: 12, price: 3, remaining: 12 })
    expect(buy(run, frontier(run)[0], 2)).toMatchObject({ ok: false, code: 'stale-price', run })
    expect(run.city.territory.map?.terrain).toBe(map.terrain)
    expect(beginBuildPhase({ ...run, round: 2 }).city.territory.map).toBe(run.city.territory.map)
  })

  it('redeems only eligible free unlocks and counts them toward pricing', () => {
    const section = config.territory!
    if (section.mode !== 'procedural') throw new Error('Expected procedural settings')
    const rewardRules = prepareRules({ ...config, territory: { ...section, fullMap: { ...full, freeUnlocksPerReward: 2 } } })
    const run = grantLandUnlocks(createRunWithRules(rewardRules))
    expect(landPrice(run)).toMatchObject({ acquired: 0, price: 0, freeUnlocks: 2 })
    const result = buy(run, frontier(run)[0])
    if (!result.ok) throw new Error(result.message)
    expect(result.run.city.gold).toBe(run.city.gold)
    expect(landPrice(result.run)).toMatchObject({ acquired: 1, price: 0, freeUnlocks: 1, remaining: 11 })
  })

  it('keeps locked terrain in movement and ranged rules and reflects the seam exactly', () => {
    const run = makeRun()
    const enemy = makeRun(17)
    const seed = formatSeed(16)
    const first = prepareBattle(run.city, enemy.city, rules, seed)
    const swapped = prepareBattle(enemy.city, run.city, rules, seed)
    if (!first.ok || !swapped.ok) throw new Error('Expected a compatible pairing')
    const field = first.context.battlefield
    for (const tile of mapTiles(run.city.territory.map!)) {
      const cell = field.cellAt(tile)!
      expect(cell.terrain).toBe(tile.terrain)
      expect(cell.region).toBe(tile.state === 'owned' ? 'owned-city' : tile.state === 'locked' ? 'locked-city' : 'central-neutral')
      const mirror = swapped.context.battlefield.cellAt({ x: field.width - 1 - tile.x, y: tile.y })!
      expect(mirror.terrain).toBe(cell.terrain)
      expect(mirror.region).toBe(cell.region)
    }
    const table = rules.territory.terrain
    const locked = mapTiles(run.city.territory.map!).filter(tile => tile.state === 'locked')
    const terrain = (kind: TerrainKind) => field.cellAt(locked.find(tile => tile.terrain === kind)!)!.terrain
    expect(isTraversable(table, terrain('grass'))).toBe(true)
    expect(movementSpeedModifier(table, terrain('forest'))).toBeLessThan(1)
    expect(isTraversable(table, terrain('rock'))).toBe(false)
    expect(rangedBlocks(table, terrain('rock'), 'intermediate')).toBe(true)
    expect(rangedBlocks(table, terrain('forest'), 'intermediate')).toBe(true)

    expect(first.context.mode).toBe('procedural')
    if (first.context.mode !== 'procedural' || swapped.context.mode !== 'procedural') throw new Error('Expected procedural combat')
    const f = resolvePreparedSiege(first.context, { duration: 10 })
    const r = resolvePreparedSiege(swapped.context, { duration: 10 })
    expect([f.outcome, f.playerSpawned, f.enemySpawned]).toEqual(['draw', 0, 0])
    expect([r.outcome, r.playerSpawned, r.enemySpawned]).toEqual(['draw', 0, 0])
  })

  it('checks 100 independent built-rival pairings and mirrors fights with real deployment', () => {
    const pairings: Record<string, number> = {}
    let recipeFailures = 0
    let mirrored = 0
    for (let i = 0; i < 100; i++) {
      const a = createProceduralRival('mixed', formatSeed(4000 + i), rules)
      const b = createProceduralRival('military', formatSeed(5000 + i), rules)
      if (!a.ok || !b.ok) {
        const code = !a.ok ? a.code : !b.ok ? b.code : 'unknown'
        pairings[code] = (pairings[code] ?? 0) + 1
        recipeFailures++
        continue
      }
      const result = prepareBattle(a.city, b.city, rules, formatSeed(6000 + i))
      const key = result.ok ? 'compatible' : result.code
      pairings[key] = (pairings[key] ?? 0) + 1
      if (!result.ok || result.context.mode !== 'procedural' || mirrored === 4) continue
      const fight = resolvePreparedSiege(result.context, { duration: 30, replay: true })
      expect(fight.playerSpawned).toBeGreaterThan(0)
      expect(fight.enemySpawned).toBeGreaterThan(0)
      const followsTerrain = fight.frames.some(frame => frame.player.units.some(unit =>
        result.context.battlefield.cellAt({ x: Math.floor(unit.x), y: Math.floor(unit.y) })?.region === 'locked-city'))
      if (!followsTerrain) continue
      assertBattleMirror(result.context, `full-map pair ${i}`, 30)
      mirrored++
    }
    console.info('Built-rival pairings', pairings)
    // Larger revised footprints leave fewer rival recipe layouts on a random start; track separately from preparation failures.
    expect(recipeFailures).toBeLessThanOrEqual(40)
    expect(pairings.compatible).toBe(100 - recipeFailures)
    expect(mirrored).toBe(4)
  }, 30_000)

  it('fingerprints locked terrain and acquisition state in schema 3', () => {
    const run = makeRun()
    const map = run.city.territory.map!
    const tile = frontier(run).find(tile => tile.terrain === 'grass')!
    const i = tile.y * (map.width + map.neutralWidth) + tile.x
    const terrain = map.terrain.slice(0, i) + '1' + map.terrain.slice(i + 1)
    const changed = { ...run.city, territory: { ...run.city.territory, map: { ...map, terrain } } }
    const bought = buy(run, tile)
    if (!bought.ok) throw new Error(bought.message)
    const capture = (city: RunState['city']) => captureCityContent({
      city, round: 1, wins: 0, losses: 0,
      rulesVersion: rules.territory.procedural!.battlefield.combatRules!,
      balanceFingerprint: fingerprintBalance(config),
    })
    const original = capture(run.city)
    expect(original.schemaVersion).toBe(3)
    expect(contentFingerprint(capture(changed))).not.toBe(contentFingerprint(original))
    expect(contentFingerprint(capture({ ...bought.run.city, gold: run.city.gold }))).not.toBe(contentFingerprint(original))
  })

  it('rejects a persistent impassable seam without editing either map', () => {
    const a = makeRun()
    const b = makeRun(17)
    const left = a.city.territory.map!
    const stride = left.width + left.neutralWidth
    const terrain = [...left.terrain].map((code, i) => i % stride === stride - 1 ? '2' : code).join('')
    const blocked = { ...a.city, territory: { ...a.city.territory, map: { ...left, terrain } } }
    const before = structuredClone(blocked)
    const result = prepareBattle(blocked, b.city, rules, formatSeed(16))
    expect(result).toMatchObject({ ok: false, code: 'permanent-terrain-obstruction' })
    expect(blocked).toEqual(before)
    expect(a.city.territory.map).toBe(left)
  })

  it('allows construction on newly acquired buildable terrain and preserves the field terrain', () => {
    const run = makeRun()
    const rival = makeRun(17)
    const tile = frontier(run).find(point => point.terrain === 'grass')!
    const placement = { type: 'placeBuilding', kind: 'wall', x: tile.x, y: tile.y } as const
    expect(evaluateCommand(run, placement)).toMatchObject({ legal: false, code: 'not-owned' })
    expect(executeCommand(run, { type: 'clearTerrain', x: 14, y: 0 })).toMatchObject({ ok: false, code: 'not-owned' })
    const bought = buy(run, tile)
    if (!bought.ok) throw new Error(bought.message)
    expect(executeCommand(bought.run, placement).ok).toBe(true)
    const fields = [run, bought.run].map(player => prepareBattle(player.city, rival.city, rules, formatSeed(16)))
    if (!fields[0].ok || !fields[1].ok) throw new Error('Expected viable battlefields')
    const [left, right] = fields.map(result => result.ok && result.context.battlefield)
    if (!left || !right) throw new Error('Expected viable battlefields')
    expect([left.width, left.height]).toEqual([right.width, right.height])
    expect(Array.from({ length: left.width * left.height }, (_, i) => left.terrainAtIndex(i)))
      .toEqual(Array.from({ length: right.width * right.height }, (_, i) => right.terrainAtIndex(i)))
    expect(bought.run.city.territory.map?.version).toBe(FULL_MAP_VERSION_V2)
  })
})
