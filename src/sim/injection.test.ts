import { readdirSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { balance } from '../balance'
import { RIVAL_COUNT, rivalBudget, rivalForWins } from '../content/rivals'
import { cloneConfig, loadConfig, serializeConfig, type EditableConfig } from '../config'
import { ConfigValidationError } from '../config/errors'
import { createMemoryDatabase, openMemoryLibrary } from '../persistence/index'
import type { PersistFault } from '../persistence/types'
import { APP_VERSION } from '../recording/version'
import { BattleRecorder } from '../recording/recorder'
import { scriptedRivalForWins } from '../recording/scriptedRival'
import { battleRecordFromFight, fingerprintBalance } from '../snapshot/index'
import { RULES_VERSION } from '../snapshot/version'
import { requireBuilding } from './catalog'
import { ecoPulseGold } from './economy'
import { mapGeometry } from './flowSearch'
import { observeSiege, resolveSiege } from './fight'
import { inBoundsCells, makeBuilding, placeBuilding } from './placement'
import { replayDigest } from './regression/record'
import { battleSeed, createRng, DEFAULT_RUN_SEED, deriveSeed, formatSeed, parseSeedState } from './rng'
import { asGameConfig, prepareRules, shippedRules, type SimRules } from './rules'
import { createRun, settleFight } from './run'
import { catalogueShop } from './shop'
import type { City, FightResult } from './types'
import { upgradeBuilding } from './upgrade'
import { mirrorCityX, worldBuilding } from './world'

const srcPath = new URL('..', import.meta.url).pathname
const SRC = srcPath.endsWith('/') ? srcPath : `${srcPath}/`

function draft(): EditableConfig {
  return cloneConfig(loadConfig(balance))
}

function barracksCity(rules?: SimRules): City {
  const run = rules ? createRun({ config: rules.config }) : createRun()
  const placed = placeBuilding(run.city, 'barracks', 0, 0, 0, 0, run.rules)
  if (!placed.ok) throw new Error(placed.reason)
  return placed.city
}

function fightPair(rules?: SimRules, seed?: string): FightResult {
  return resolveSiege(barracksCity(rules), barracksCity(rules), {
    duration: 12,
    replay: true,
    rules,
    seed,
  })
}

function winResult(gold: number, loot: number, destroyed: string[] = []): FightResult {
  return {
    outcome: 'win',
    endReason: 'keeps',
    duration: 4,
    playerKeepDestroyedAt: null,
    enemyKeepDestroyedAt: 4,
    loot,
    playerEndGold: gold,
    playerSpawned: 0,
    enemySpawned: 0,
    playerDestroyedIds: destroyed,
    enemyDestroyedIds: [],
    frames: [],
  }
}

function clock() {
  let next = 0
  let time = Date.parse('2026-12-08T04:00:00.000Z')
  return {
    newId: () => {
      next += 1
      return `id-${next}`
    },
    now: () => {
      const stamp = new Date(time).toISOString()
      time += 1000
      return stamp
    },
  }
}

function smashChecksum(rules: SimRules, player: City, enemy: City): number {
  const observed = observeSiege(player, enemy, { duration: 1, rules })
  const row = observed.observation.samples[0]?.directed.find((item) => item.kind === 'smash' && item.side === 0)
  if (!row) throw new Error('The opening smash field is missing.')
  return row.checksum
}

describe('seeded rng', () => {
  it('repeats a sequence for one seed and diverges for another', () => {
    const left = createRng(formatSeed(1))
    const right = createRng(formatSeed(1))
    const other = createRng(formatSeed(2))
    const sequence = [left.nextUint32(), left.nextUint32(), left.nextUint32()]
    expect([right.nextUint32(), right.nextUint32(), right.nextUint32()]).toEqual(sequence)
    expect(other.nextUint32()).not.toBe(sequence[0])
    expect(left.seed).toBe(formatSeed(1))
    expect(right.seed).toBe(left.seed)
  })

  it('keeps each generator local when two streams are drawn interleaved', () => {
    const first = createRng(formatSeed(4))
    const second = createRng(formatSeed(5))
    const a1 = first.nextUint32()
    const b1 = second.nextUint32()
    const a2 = first.nextUint32()
    const alone = createRng(formatSeed(4))
    expect(alone.nextUint32()).toBe(a1)
    expect(alone.nextUint32()).toBe(a2)
    expect(second.nextUint32()).not.toBe(b1)
  })

  it('derives a child stream without drawing from the parent', () => {
    const parent = createRng(formatSeed(7))
    const child = parent.derive('terrain')
    const drawn = parent.nextUint32()
    const sibling = createRng(formatSeed(7))
    expect(sibling.nextUint32()).toBe(drawn)
    expect(parent.derive('terrain').nextUint32()).toBe(child.nextUint32())
    expect(deriveSeed(formatSeed(7), 'terrain')).not.toBe(deriveSeed(formatSeed(7), 'battle:1'))
    expect(deriveSeed(formatSeed(7), 'terrain')).toBe(deriveSeed(formatSeed(7), 'terrain'))
  })

  it('canonicalizes a seed and rejects one the battle record cannot store', () => {
    expect(parseSeedState('mulberry32-1:01')).toBe(1)
    expect(createRng('mulberry32-1:01').seed).toBe('mulberry32-1:1')
    expect(createRun({ seed: 'mulberry32-1:01' }).seed).toBe('mulberry32-1:1')
    expect(battleSeed(DEFAULT_RUN_SEED, 1)).toBe(battleSeed(formatSeed(1), 1))
    expect(battleSeed(formatSeed(1), 1)).not.toBe(battleSeed(formatSeed(1), 2))
    expect(() => formatSeed(-1)).toThrow()
    expect(() => parseSeedState('')).toThrow()
    expect(() => battleSeed(formatSeed(1), 0)).toThrow()
  })
})

describe('configuration injection', () => {
  it('matches the shipped battle when rules are passed explicitly', () => {
    const rules = prepareRules(loadConfig(balance).config)
    const omitted = fightPair(undefined, formatSeed(3))
    const explicit = fightPair(rules, formatSeed(9))
    expect(replayDigest(explicit.frames)).toEqual(replayDigest(omitted.frames))
    expect(explicit.playerEndGold).toBe(omitted.playerEndGold)
    expect(explicit.outcome).toBe(omitted.outcome)
    expect(balance.buildings.barracks.spawnCount).toBe(1)
  })

  it('repeats configuration A after B, and keeps each result on its own statistics', () => {
    const fragile = draft()
    fragile.units.guard.hp = 1
    const sturdy = draft()
    sturdy.units.guard.hp = 400
    const rulesA = prepareRules(fragile)
    const rulesB = prepareRules(sturdy)
    const before = fingerprintBalance(balance)
    const first = fightPair(rulesA, formatSeed(11))
    const middle = fightPair(rulesB, formatSeed(11))
    const again = fightPair(rulesA, formatSeed(11))
    expect(replayDigest(again.frames)).toEqual(replayDigest(first.frames))
    expect(replayDigest(middle.frames).digest).not.toBe(replayDigest(first.frames).digest)
    expect(fingerprintBalance(balance)).toBe(before)
    expect(fragile.units.guard.hp).toBe(1)
    expect(sturdy.units.guard.hp).toBe(400)
  })

  it('derives lane geometry and does not share a flow field across sizes', () => {
    const narrow = draft()
    narrow.grid = 24
    narrow.fight.neutralTiles = 2
    narrow.fight.towerNeutralReach = 1
    const rules = prepareRules(narrow)
    expect(rules.geometry.laneW).toBe(50)
    expect(rules.geometry.laneH).toBe(24)
    expect(rules.geometry.enemyCityOrigin).toBe(26)
    expect(mirrorCityX(0, rules.geometry)).toBe(26 + 24 - 1)
    const wall = makeBuilding('wall', 'wall-1', 0, 0)
    const mirrored = worldBuilding(1, wall, rules.geometry)
    expect(mirrored.x).toBe(mirrorCityX(wall.x + wall.w - 1, rules.geometry))
    expect(mirrored.cells.every((cell) => cell.x < rules.geometry.laneW && cell.y < rules.geometry.laneH)).toBe(true)

    const wide = mapGeometry(rules.geometry.laneW, rules.geometry.laneH)
    expect(wide).toBe(mapGeometry(50, 24))
    expect(wide).not.toBe(mapGeometry(shippedRules().geometry.laneW, shippedRules().geometry.laneH))
    expect(wide.width).toBe(50)
    expect(wide.height).toBe(24)

    const run = createRun({ config: narrow })
    const enemy = createRun({ config: narrow }).city
    const viewLength = rules.geometry.laneW * rules.geometry.laneH
    const observed = observeSiege(run.city, enemy, { duration: 1, rules })
    const smash = observed.observation.samples[0]?.directed.find((item) => item.kind === 'smash' && item.side === 0)
    expect(smash).toBeTruthy()
    expect(smash!.reachable).toBeGreaterThan(0)
    expect(smash!.reachable).toBeLessThanOrEqual(viewLength)
    expect(inBoundsCells([{ x: 23, y: 0 }], rules)).toBe(true)
    expect(inBoundsCells([{ x: 29, y: 0 }])).toBe(true)
    expect(inBoundsCells([{ x: 29, y: 0 }], rules)).toBe(false)
    expect(inBoundsCells([{ x: 24, y: 0 }], rules)).toBe(false)
  })

  it('isolates traversal costs in the per-battle flow cache', () => {
    const player = createRun().city
    const enemyRun = createRun()
    enemyRun.city.buildings.push(makeBuilding('wall', 'wall-1', 20, 10))
    const soft = draft()
    soft.fight.smashBreakCost = 4
    soft.fight.breakCost = 4
    const hard = draft()
    hard.fight.smashBreakCost = 12
    hard.fight.breakCost = 12
    const rulesA = prepareRules(soft)
    const rulesB = prepareRules(hard)
    const first = smashChecksum(rulesA, player, enemyRun.city)
    const other = smashChecksum(rulesB, player, enemyRun.city)
    const again = smashChecksum(rulesA, player, enemyRun.city)
    expect(other).not.toBe(first)
    expect(again).toBe(first)
    expect(mapGeometry(68, 30)).toBe(mapGeometry(68, 30))
  })

  it('applies placement, economy, upgrades, and progression from the run rules', () => {
    const custom = draft()
    custom.buildings.farm.cost = 70
    custom.buildings.farm.base = true
    custom.scarYield = 0.5
    custom.winsToEnd = 1
    custom.stipend = 3
    custom.upgrades.farm[0]!.cost = 500
    const run = createRun({ config: custom, seed: formatSeed(8) })
    expect(run.seed).toBe(formatSeed(8))
    expect(run.shop.kinds).toContain('farm')
    const placed = placeBuilding(run.city, 'farm', 0, 20, 0, 0, run.rules)
    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    const farm = placed.city.buildings.find((building) => building.kind === 'farm')
    expect(farm).toBeTruthy()
    if (!farm) return
    expect(upgradeBuilding(placed.city, farm.id, 'plantation', run.rules)).toBeNull()
    const shippedPlaced = placeBuilding(createRun().city, 'farm', 0, 20)
    expect(shippedPlaced.ok).toBe(true)
    if (!shippedPlaced.ok) return
    const shippedFarm = shippedPlaced.city.buildings.find((building) => building.kind === 'farm')
    expect(shippedFarm).toBeTruthy()
    if (!shippedFarm) return
    expect(upgradeBuilding(shippedPlaced.city, shippedFarm.id, 'plantation')).not.toBeNull()

    const settled = settleFight(
      { ...run, city: placed.city },
      winResult(placed.city.gold, 5, [farm.id]),
    )
    expect(settled.over).toBe(true)
    expect(settled.endReason).toBe('win-cap')
    expect(settled.city.gold).toBe(placed.city.gold + 3 + 5)
    expect(settled.seed).toBe(run.seed)
    expect(settled.rules).toBe(run.rules)
    const scarred = settled.city.buildings.find((building) => building.id === farm.id)
    expect(scarred?.scarred).toBe(true)
    if (!scarred) return
    expect(ecoPulseGold(scarred, settled.rules)).toBe(3)
    expect(ecoPulseGold(scarred)).toBe(4)

    const hidden = draft()
    hidden.buildings.farm.base = false
    expect(catalogueShop(prepareRules(hidden)).kinds).not.toContain('farm')
    expect(catalogueShop().kinds).toContain('farm')

    const poor = draft()
    poor.startGold = 10
    poor.stipend = 1
    const poorRules = prepareRules(poor)
    const shipped = shippedRules()
    const layoutIndex = Math.min(RIVAL_COUNT - 1, 10)
    expect(rivalBudget(10, poorRules)).toBe(20)
    expect(rivalBudget(10)).toBe(shipped.startGold + 10 * shipped.stipend)
    expect(rivalForWins(10, poorRules).gold).toBe(40)
    expect(rivalForWins(10).gold).toBe(
      Math.max(40, Math.floor((shipped.startGold + layoutIndex * shipped.stipend) * 0.5)),
    )
  })

  it('rejects an invalid injected config and leaves the shipped run usable', () => {
    const bad = draft()
    bad.startGold = -1
    expect(() => createRun({ config: bad })).toThrow(ConfigValidationError)
    const run = createRun()
    expect(run.city.gold).toBe(shippedRules().startGold)
    expect(run.seed).toBe(DEFAULT_RUN_SEED)
    expect(run.rules.geometry.laneW).toBe(68)
  })

  it('owns a frozen configuration after the source is edited', () => {
    const body = draft()
    const prepared = prepareRules(body)
    const run = createRun({ config: body, seed: formatSeed(4) })
    expect(run.rules.config).not.toBe(body)
    expect(prepared.config).not.toBe(body)
    expect(Object.isFrozen(run.rules)).toBe(true)
    expect(Object.isFrozen(run.rules.geometry)).toBe(true)
    expect(Object.isFrozen(run.rules.config.units.guard)).toBe(true)
    expect(() => {
      ;(run.rules as { stipend: number }).stipend = 1
    }).toThrow(TypeError)
    expect(() => {
      ;(run.rules.geometry as { grid: number }).grid = 1
    }).toThrow(TypeError)
    expect(run.rules.stipend).toBe(run.rules.config.stipend)
    expect(run.rules.smashBreakCost).toBe(run.rules.config.fight.smashBreakCost)
    expect(requireBuilding(run.rules, 'barracks').hp).toBe(run.rules.config.buildings.barracks?.hp)

    const placed = placeBuilding(run.city, 'farm', 0, 20, 0, 0, run.rules)
    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    const farm = placed.city.buildings.find((building) => building.kind === 'farm')
    expect(farm).toBeTruthy()
    if (!farm) return
    const pulse = ecoPulseGold(farm, run.rules)
    const player = barracksCity(run.rules)
    const enemy = barracksCity(run.rules)
    const fight = resolveSiege(player, enemy, { duration: 8, replay: true, rules: run.rules, seed: formatSeed(4) })
    const settled = settleFight({ ...run, city: placed.city }, winResult(placed.city.gold, 5, [farm.id]))
    const fingerprint = fingerprintBalance(run.rules.config)

    body.stipend = 99
    body.scarYield = 0.1
    body.winsToEnd = 1
    body.units.guard.hp = 1
    body.buildings.farm.cost = 1
    body.buildings.farm.goldPulse = 1

    expect(prepared.stipend).toBe(12)
    expect(prepared.config.units.guard?.hp).toBe(run.rules.config.units.guard?.hp)
    expect(requireBuilding(run.rules, 'farm').cost).toBe(18)
    expect(requireBuilding(run.rules, 'farm').goldPulse).toBe(6)
    expect(ecoPulseGold(farm, run.rules)).toBe(pulse)
    const placedAgain = placeBuilding(run.city, 'farm', 0, 20, 0, 0, run.rules)
    expect(placedAgain).toEqual(placed)
    const fightAgain = resolveSiege(player, enemy, { duration: 8, replay: true, rules: run.rules, seed: formatSeed(4) })
    expect(replayDigest(fightAgain.frames)).toEqual(replayDigest(fight.frames))
    const settledAgain = settleFight({ ...run, city: placed.city }, winResult(placed.city.gold, 5, [farm.id]))
    expect(settledAgain.city.gold).toBe(settled.city.gold)
    expect(settledAgain.endReason).toBe(settled.endReason)
    expect(fingerprintBalance(run.rules.config)).toBe(fingerprint)

    const fresh = createRun({ config: body })
    expect(fresh.rules.stipend).toBe(99)
    expect(fresh.rules.config.units.guard?.hp).toBe(1)
    expect(requireBuilding(fresh.rules, 'farm').cost).toBe(1)
    expect(fresh.city.gold).toBe(body.startGold)
    expect(fresh.rules).not.toBe(run.rules)
  })

  it('copies the shipped table when a run omits a configuration', () => {
    const run = createRun()
    const stipend = run.rules.stipend
    expect(run.rules.config).not.toBe(balance)
    expect(Object.isFrozen(run.rules.config)).toBe(true)
    const table = balance as { stipend: number }
    table.stipend = 4
    try {
      expect(run.rules.stipend).toBe(stipend)
      expect(run.rules.config.stipend).toBe(stipend)
      expect(createRun().rules.stipend).toBe(4)
    } finally {
      table.stipend = stipend
    }
  })

  it('does not write the configuration while a battle runs', () => {
    const body = draft()
    const before = serializeConfig(loadConfig(body))
    fightPair(prepareRules(body), formatSeed(2))
    expect(serializeConfig(loadConfig(body))).toBe(before)
  })
})

describe('snapshot configuration and seed', () => {
  it('stores the configuration and seed that resolved the battle, including on retry', async () => {
    const first = draft()
    first.stipend = 7
    first.units.guard.hp = 11
    const later = draft()
    later.stipend = 19
    later.units.guard.hp = 90
    const database = createMemoryDatabase()
    const fault: PersistFault = { failNext: false }
    const library = openMemoryLibrary(database, { persistFault: fault })
    const seed = battleSeed(formatSeed(42), 3)
    const run = createRun({ config: first, seed: formatSeed(42) })
    const recorderA = new BattleRecorder(library, clock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: first,
    })
    let seenSeed = ''
    let seenFingerprint = ''
    const failed = await recorderA.record({
      attempt: null,
      player: {
        city: run.city,
        round: 3,
        wins: 1,
        losses: 0,
        origin: { type: 'human' },
        runId: 'run-a',
      },
      seed,
      selectOpponent: (battle) => {
        seenSeed = battle.seed
        seenFingerprint = fingerprintBalance(battle.config)
        fault.failNext = true
        return scriptedRivalForWins(
          { round: battle.round, wins: battle.wins },
          prepareRules(asGameConfig(battle.config)),
        )
      },
      resolve: () => {
        throw new Error('The opponent write failed before the fight.')
      },
    })
    expect(failed.ok).toBe(false)
    if (failed.ok || !failed.attempt) return
    expect(seenSeed).toBe(seed)
    expect(seenFingerprint).toBe(fingerprintBalance(first))
    expect(failed.attempt.seed).toBe(seed)
    expect(failed.attempt.playerContent.balanceFingerprint).toBe(seenFingerprint)

    const recorderB = new BattleRecorder(library, clock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: later,
    })
    let retrySeed = ''
    let retryFingerprint = ''
    const done = await recorderB.record({
      attempt: failed.attempt,
      player: {
        city: createRun().city,
        round: 1,
        wins: 0,
        losses: 0,
        origin: { type: 'human' },
        runId: 'other-run',
      },
      seed: battleSeed(formatSeed(99), 1),
      selectOpponent: () => {
        throw new Error('The opponent was already selected.')
      },
      resolve: (player, enemy, battle) => {
        retrySeed = battle.seed
        retryFingerprint = fingerprintBalance(battle.config)
        return resolveSiege(player, enemy, {
          duration: 1,
          rules: prepareRules(asGameConfig(battle.config)),
          seed: battle.seed,
        })
      },
    })
    expect(done.ok).toBe(true)
    if (!done.ok) return
    expect(retrySeed).toBe(seed)
    expect(retryFingerprint).toBe(seenFingerprint)
    expect(done.attempt.seed).toBe(seed)
    expect(done.attempt.balanceFingerprint).toBe(seenFingerprint)
    const battle = await library.getBattle(done.attempt.battleId)
    expect(battle?.seed).toBe(seed)
    expect(battle?.balanceFingerprint).toBe(seenFingerprint)
    expect(battle?.playerOccurrenceId).toBe(failed.attempt.playerOccurrence.occurrenceId)
    const stored = await library.getBalance(seenFingerprint)
    expect(fingerprintBalance(stored?.config)).toBe(seenFingerprint)
    const storedConfig = asGameConfig(stored?.config)
    expect(storedConfig.stipend).toBe(7)
    expect(storedConfig.units.guard?.hp).toBe(11)
    expect(fingerprintBalance(later)).not.toBe(seenFingerprint)
  })

  it('ignores configuration edits during a waiting save and during the retry', async () => {
    const body = draft()
    body.units.guard.hp = 30
    const run = createRun({ config: body, seed: formatSeed(6) })
    const fingerprint = fingerprintBalance(run.rules.config)
    const player = barracksCity(run.rules)
    const enemy = barracksCity(run.rules)
    const before = resolveSiege(player, enemy, { duration: 6, replay: true, rules: run.rules, seed: formatSeed(6) })
    const database = createMemoryDatabase()
    const fault: PersistFault = { failNext: false }
    const library = openMemoryLibrary(database, { persistFault: fault })
    let release: (() => void) | null = null
    const writeSnapshot = library.commitSnapshot.bind(library)
    let held = false
    library.commitSnapshot = async (content, occurrence, config) => {
      if (!held) {
        held = true
        await new Promise<void>((resolve) => {
          release = resolve
        })
      }
      return writeSnapshot(content, occurrence, config)
    }
    const recorder = new BattleRecorder(library, clock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: run.rules.config,
    })
    let seenFingerprint = ''
    const pending = recorder.record({
      attempt: null,
      player: {
        city: player,
        round: run.round,
        wins: run.wins,
        losses: run.losses,
        origin: { type: 'human' },
        runId: 'run-hold',
      },
      seed: battleSeed(run.seed, run.round),
      selectOpponent: (battle) => {
        seenFingerprint = fingerprintBalance(battle.config)
        fault.failNext = true
        return scriptedRivalForWins({ round: battle.round, wins: battle.wins }, run.rules)
      },
      resolve: () => {
        throw new Error('The opponent write failed before the fight.')
      },
    })
    if (!release) throw new Error('The snapshot write did not wait.')
    const resume = release as () => void
    body.units.guard.hp = 1
    body.stipend = 1
    expect(() => {
      ;(run.rules.config as { stipend: number }).stipend = 2
    }).toThrow(TypeError)
    const during = resolveSiege(player, enemy, { duration: 6, replay: true, rules: run.rules, seed: formatSeed(6) })
    expect(replayDigest(during.frames)).toEqual(replayDigest(before.frames))
    resume()
    const failed = await pending
    expect(failed.ok).toBe(false)
    if (failed.ok || !failed.attempt) return
    expect(seenFingerprint).toBe(fingerprint)
    expect(failed.attempt.balanceFingerprint).toBe(fingerprint)
    expect(failed.attempt.playerContent.balanceFingerprint).toBe(fingerprint)

    body.units.guard.hp = 99
    body.stipend = 70
    const replacement = draft()
    replacement.stipend = 50
    replacement.units.guard.hp = 4
    const retryRecorder = new BattleRecorder(library, clock(), {
      appVersion: APP_VERSION,
      rulesVersion: RULES_VERSION,
      balanceConfig: replacement,
    })
    let retryFingerprint = ''
    const done = await retryRecorder.record({
      attempt: failed.attempt,
      player: {
        city: createRun().city,
        round: 1,
        wins: 0,
        losses: 0,
        origin: { type: 'human' },
        runId: 'other-run',
      },
      seed: battleSeed(formatSeed(99), 1),
      selectOpponent: () => {
        throw new Error('The opponent was already selected.')
      },
      resolve: (left, right, battle) => {
        retryFingerprint = fingerprintBalance(battle.config)
        const fought = resolveSiege(left, right, { duration: 6, replay: true, rules: run.rules, seed: battle.seed })
        const fromRecord = resolveSiege(left, right, {
          duration: 6,
          replay: true,
          rules: prepareRules(asGameConfig(battle.config)),
          seed: battle.seed,
        })
        expect(replayDigest(fought.frames)).toEqual(replayDigest(fromRecord.frames))
        const fromEdited = resolveSiege(left, right, {
          duration: 6,
          replay: true,
          rules: prepareRules(body),
          seed: battle.seed,
        })
        expect(replayDigest(fromEdited.frames).digest).not.toBe(replayDigest(fought.frames).digest)
        return fought
      },
    })
    expect(done.ok).toBe(true)
    if (!done.ok) return
    expect(retryFingerprint).toBe(fingerprint)
    expect(done.attempt.balanceFingerprint).toBe(fingerprint)
    const stored = await library.getBalance(fingerprint)
    const storedConfig = asGameConfig(stored?.config)
    expect(storedConfig.units.guard?.hp).toBe(30)
    expect(storedConfig.stipend).toBe(12)
    expect(createRun({ config: body }).rules.config.units.guard?.hp).toBe(99)
    expect(settleFight(run, winResult(10, 0)).city.gold).toBe(10 + run.rules.stipend)
  })

  it('accepts a historical null seed and a versioned seed, and rejects an empty one', () => {
    const fight = winResult(11, 0)
    const historical = battleRecordFromFight({
      battleId: 'battle-old',
      playerOccurrenceId: 'occ-player',
      enemyOccurrenceId: 'occ-enemy',
      rulesVersion: RULES_VERSION,
      balanceFingerprint: 'a'.repeat(64),
      seed: null,
      fight,
    })
    expect(historical.seed).toBeNull()
    const seeded = battleRecordFromFight({
      battleId: 'battle-new',
      playerOccurrenceId: 'occ-player',
      enemyOccurrenceId: 'occ-enemy',
      rulesVersion: RULES_VERSION,
      balanceFingerprint: 'b'.repeat(64),
      seed: formatSeed(4),
      fight,
    })
    expect(seeded.seed).toBe('mulberry32-1:4')
    expect(() =>
      battleRecordFromFight({
        battleId: 'battle-bad',
        playerOccurrenceId: 'occ-player',
        enemyOccurrenceId: 'occ-enemy',
        rulesVersion: RULES_VERSION,
        balanceFingerprint: 'c'.repeat(64),
        seed: '',
        fight,
      }),
    ).toThrow()
  })
})

describe('deterministic gameplay paths', () => {
  it('has no platform random call under src', () => {
    const needle = 'Math' + '.random'
    const files = walk(SRC).filter((file) => file.endsWith('.ts'))
    const hits = files.filter((file) => readFileSync(file, 'utf8').includes(needle))
    expect(hits).toEqual([])
  })
})

function walk(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = `${dir}${entry}`
    if (statSync(path).isDirectory()) found.push(...walk(`${path}/`))
    else found.push(path)
  }
  return found
}
