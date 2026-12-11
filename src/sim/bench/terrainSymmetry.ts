import { expect } from 'vitest'
import { reflectCell, reflectPoint } from '../../battlefield'
import { raidLootFor } from '../economy'
import { observePreparedSiege } from '../fight'
import type { GridFrame } from '../types'
import { prepared, type ProceduralBattle } from './terrainScenarios'

export function assertFrameMirror(forward: GridFrame, reverse: GridFrame, width: number, context: string) {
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
  const attacks = forward.attacks ?? []
  const mirrored = reverse.attacks ?? []
  if (attacks.length !== mirrored.length) {
    throw new Error(`${context}: attack flash count ${attacks.length} vs ${mirrored.length}`)
  }
  for (let i = 0; i < attacks.length; i++) {
    const a = attacks[i]!
    const b = mirrored[i]!
    if (
      Math.abs(reflectPoint(a.fromX, width) - b.fromX) > 1e-9
      || a.fromY !== b.fromY
      || Math.abs(reflectPoint(a.toX, width) - b.toX) > 1e-9
      || a.toY !== b.toY
      || a.kind !== b.kind
    ) {
      throw new Error(`${context}: attack flash ${i} differs: ${JSON.stringify([a, b])}`)
    }
  }
}

export function assertBattleMirror(battle: ProceduralBattle, context: string, duration?: number) {
  const [left, right] = battle.cities
  const reversedBattle = prepared(right, left, battle.rules, battle.seed)
  const { width, height, battlefield } = battle
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = battlefield.cellAt({ x, y })!
      const other = reversedBattle.battlefield.cellAt({ x: reflectCell(x, width), y })
      if (!other || other.terrain !== cell.terrain || other.region !== cell.region ||
          other.owner !== (cell.owner === null ? null : 1 - cell.owner)) {
        throw new Error(`${context}: field cell ${x},${y} does not reflect`)
      }
    }
  }
  for (const side of [0, 1] as const) {
    const reflected = reversedBattle.buildings[1 - side]
    battle.buildings[side].forEach((building, index) => {
      const other = reflected[index]!
      const cells = building.cells.map(({ x, y }) => `${reflectCell(x, width)},${y}`).sort()
      expect(cells, context).toEqual(other.cells.map(({ x, y }) => `${x},${y}`).sort())
      if (building.output) {
        expect(other.output, context).toEqual({
          cell: { x: reflectCell(building.output.cell.x, width), y: building.output.cell.y },
          facing: [2, 1, 0, 3][building.output.facing],
        })
      } else expect(other.output, context).toBeNull()
    })
  }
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
  const lootFor = (ids: readonly string[], side: 0 | 1) => battle.cities[side].buildings
    .filter(building => ids.includes(building.id))
    .reduce((sum, building) => sum + raidLootFor(building.kind, battle.rules), 0)
  expect(fwd.loot, context).toBe(lootFor(fwd.enemyDestroyedIds, 1))
  expect(rev.loot, context).toBe(lootFor(fwd.playerDestroyedIds, 0))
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
