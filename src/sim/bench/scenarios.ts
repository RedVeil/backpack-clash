import { balance, type BuildingKind, type Facing } from '../../balance'
import { rivalForWins } from '../../content/rivals'
import { cellsOverlap, inBoundsCells, makeBuilding } from '../placement'
import { legacySquareTerritory } from '../../territory/legacy'
import type { City } from '../types'

export type ScenarioCategory =
  | 'early'
  | 'mid'
  | 'late'
  | 'congestion'
  | 'defense'
  | 'destruction'
  | 'targeting'
  | 'no-military'
  | 'symmetry'

/**
 * Kept on the scenario record so older references still typecheck.
 * E00.3d cleared it. Mirrored cities are expected to draw.
 */
export type KnownDefect = 'side-asymmetry'

export type BenchScenario = {
  id: string
  label: string
  category: ScenarioCategory
  knownDefect: KnownDefect | null
  player: City
  enemy: City
}

type Spot = { kind: BuildingKind; id: string; x: number; y: number; facing?: Facing }

export function buildCity(gold: number, spots: readonly Spot[]): City {
  const buildings = []
  for (const spot of spots) {
    const building = makeBuilding(spot.kind, spot.id, spot.x, spot.y, 0, {
      facing: spot.facing ?? 0,
      locked: true,
    })
    if (!inBoundsCells(building.cells)) {
      throw new Error(`${spot.id} is outside the city at ${spot.x},${spot.y}`)
    }
    for (const other of buildings) {
      if (cellsOverlap(building.cells, other.cells)) {
        throw new Error(`${spot.id} overlaps ${other.id}`)
      }
    }
    buildings.push(building)
  }
  return { gold, buildings, nextId: buildings.length + 1, territory: legacySquareTerritory(balance.grid) }
}

function keep(id = 'keep'): Spot {
  return { kind: 'keep', id, x: balance.keepOrigin.x, y: balance.keepOrigin.y }
}

function wallRow(x: number, gapY: number | null): Spot[] {
  const spots: Spot[] = []
  for (let y = 0; y <= balance.grid - 2; y += 2) {
    if (gapY !== null && y === gapY) continue
    spots.push({ kind: 'wall', id: `wall-${x}-${y}`, x, y })
  }
  return spots
}

function pair(gold: number, spots: readonly Spot[]): { player: City; enemy: City } {
  return { player: buildCity(gold, spots), enemy: buildCity(gold, spots) }
}

const barracksColumn: Spot[] = [0, 6, 12, 18, 24].map((y, index) => ({
  kind: 'barracks' as const,
  id: `barracks-${index + 1}`,
  x: 0,
  y,
  facing: 0 as Facing,
}))

const symmetrySpots: Spot[] = [keep(), { kind: 'barracks', id: 'barracks', x: 0, y: 0, facing: 0 }]

const economySpots: Spot[] = [
  keep(),
  { kind: 'farm', id: 'farm-1', x: 0, y: 20 },
  { kind: 'farm', id: 'farm-2', x: 8, y: 20 },
  { kind: 'market', id: 'market-1', x: 16, y: 20 },
  { kind: 'market', id: 'market-2', x: 24, y: 20 },
]

const congestion = pair(500, [keep(), ...barracksColumn, ...wallRow(22, 14)])
const symmetry = pair(80, symmetrySpots)
const economy = pair(30, economySpots)
const quiet = pair(0, [keep()])

const targetEnemy = buildCity(100, [
  keep('e-keep'),
  { kind: 'barracks', id: 'e-barracks', x: 0, y: 18, facing: 0 },
  { kind: 'farm', id: 'e-farm', x: 18, y: 20 },
  { kind: 'tower', id: 'e-tower', x: 18, y: 4 },
])

function targeting(id: string, label: string, kind: BuildingKind): BenchScenario {
  return {
    id,
    label,
    category: 'targeting',
    knownDefect: null,
    player: buildCity(150, [keep(), { kind, id: 'producer', x: 0, y: 12, facing: 0 }]),
    enemy: targetEnemy,
  }
}

export const BENCH_SCENARIOS: readonly BenchScenario[] = [
  {
    id: 'early-small',
    label: 'Early city: one barracks against the first rival',
    category: 'early',
    knownDefect: null,
    player: buildCity(40, [keep(), { kind: 'barracks', id: 'barracks', x: 0, y: 0, facing: 0 }]),
    enemy: rivalForWins(0),
  },
  {
    id: 'mid-rival',
    label: 'Mid city: two barracks, a tower and a farm against rival 4',
    category: 'mid',
    knownDefect: null,
    player: buildCity(80, [
      keep(),
      { kind: 'barracks', id: 'barracks-1', x: 0, y: 0, facing: 0 },
      { kind: 'barracks', id: 'barracks-2', x: 0, y: 8, facing: 0 },
      { kind: 'tower', id: 'tower', x: 18, y: 4 },
      { kind: 'farm', id: 'farm', x: 18, y: 20 },
    ]),
    enemy: rivalForWins(4),
  },
  {
    id: 'late-rival',
    label: 'Late city: mixed army and walls against rival 9',
    category: 'late',
    knownDefect: null,
    player: buildCity(240, [
      keep(),
      { kind: 'barracks', id: 'barracks-1', x: 0, y: 0, facing: 0 },
      { kind: 'barracks', id: 'barracks-2', x: 0, y: 8, facing: 0 },
      { kind: 'barracks', id: 'barracks-3', x: 0, y: 16, facing: 0 },
      { kind: 'barracks', id: 'barracks-4', x: 0, y: 24, facing: 0 },
      { kind: 'archery', id: 'archery-1', x: 16, y: 16, facing: 0 },
      { kind: 'archery', id: 'archery-2', x: 16, y: 24, facing: 0 },
      { kind: 'stables', id: 'stables', x: 16, y: 0, facing: 0 },
      { kind: 'workshop', id: 'workshop', x: 20, y: 8, facing: 0 },
      { kind: 'tower', id: 'tower-1', x: 20, y: 0 },
      { kind: 'tower', id: 'tower-2', x: 24, y: 0 },
      { kind: 'tower', id: 'tower-3', x: 24, y: 8 },
      { kind: 'farm', id: 'farm-1', x: 20, y: 16 },
      { kind: 'farm', id: 'farm-2', x: 24, y: 16 },
      { kind: 'farm', id: 'farm-3', x: 20, y: 22 },
      { kind: 'wall', id: 'wall-1', x: 28, y: 0 },
      { kind: 'wall', id: 'wall-2', x: 28, y: 4 },
      { kind: 'wall', id: 'wall-3', x: 28, y: 8 },
      { kind: 'wall', id: 'wall-4', x: 28, y: 12 },
      { kind: 'wall', id: 'wall-5', x: 28, y: 16 },
      { kind: 'wall', id: 'wall-6', x: 28, y: 20 },
      { kind: 'wall', id: 'wall-7', x: 28, y: 24 },
    ]),
    enemy: rivalForWins(9),
  },
  {
    id: 'congestion-gate',
    label: 'Five barracks each, funnelled through a two-tile wall gap',
    category: 'congestion',
    knownDefect: null,
    player: congestion.player,
    enemy: congestion.enemy,
  },
  {
    id: 'dense-defense',
    label: 'Rams and guards against a solid wall line and towers',
    category: 'defense',
    knownDefect: null,
    player: buildCity(220, [
      keep(),
      { kind: 'barracks', id: 'barracks-1', x: 0, y: 0, facing: 0 },
      { kind: 'barracks', id: 'barracks-2', x: 0, y: 12, facing: 0 },
      { kind: 'workshop', id: 'workshop', x: 0, y: 20, facing: 0 },
    ]),
    enemy: buildCity(120, [
      keep('e-keep'),
      ...wallRow(18, null).map((spot) => ({ ...spot, id: `e-${spot.id}` })),
      { kind: 'tower', id: 'e-tower-1', x: 14, y: 0 },
      { kind: 'tower', id: 'e-tower-2', x: 14, y: 16 },
      { kind: 'tower', id: 'e-tower-3', x: 22, y: 8 },
      { kind: 'tower', id: 'e-tower-4', x: 22, y: 20 },
    ]),
  },
  {
    id: 'destruction-line',
    label: 'Guards breaking a line of farms and markets',
    category: 'destruction',
    knownDefect: null,
    player: buildCity(300, [
      keep(),
      { kind: 'barracks', id: 'barracks-1', x: 0, y: 0, facing: 0 },
      { kind: 'barracks', id: 'barracks-2', x: 0, y: 8, facing: 0 },
      { kind: 'barracks', id: 'barracks-3', x: 0, y: 16, facing: 0 },
    ]),
    enemy: buildCity(100, [
      keep('e-keep'),
      { kind: 'barracks', id: 'e-barracks-1', x: 0, y: 0, facing: 0 },
      { kind: 'barracks', id: 'e-barracks-2', x: 0, y: 16, facing: 0 },
      { kind: 'farm', id: 'e-farm-1', x: 16, y: 0 },
      { kind: 'farm', id: 'e-farm-2', x: 16, y: 6 },
      { kind: 'farm', id: 'e-farm-3', x: 16, y: 12 },
      { kind: 'farm', id: 'e-farm-4', x: 16, y: 18 },
      { kind: 'farm', id: 'e-farm-5', x: 16, y: 24 },
      { kind: 'market', id: 'e-market-1', x: 22, y: 0 },
      { kind: 'market', id: 'e-market-2', x: 22, y: 8 },
      { kind: 'market', id: 'e-market-3', x: 22, y: 16 },
      { kind: 'market', id: 'e-market-4', x: 22, y: 24 },
    ]),
  },
  targeting('target-smash', 'Smash guards against units, a farm and a tower', 'barracks'),
  targeting('target-hunt', 'Hunt archers against units, a farm and a tower', 'archery'),
  targeting('target-rush', 'Rush cavalry against units, a farm and a tower', 'stables'),
  targeting('target-loot', 'Loot raiders against units, a farm and a tower', 'raiderCamp'),
  targeting('target-siege', 'Siege rams against units, a farm and a tower', 'workshop'),
  {
    id: 'economy-only',
    label: 'Farms and markets, no military production',
    category: 'no-military',
    knownDefect: null,
    player: economy.player,
    enemy: economy.enemy,
  },
  {
    id: 'quiet-keeps',
    label: 'Keeps only, no buildings that can act',
    category: 'no-military',
    knownDefect: null,
    player: quiet.player,
    enemy: quiet.enemy,
  },
  {
    id: 'symmetry-barracks',
    label: 'Identical keep and barracks on both sides',
    category: 'symmetry',
    knownDefect: null,
    player: symmetry.player,
    enemy: symmetry.enemy,
  },
]

export function scenarioById(id: string): BenchScenario {
  const scenario = BENCH_SCENARIOS.find((entry) => entry.id === id)
  if (!scenario) throw new Error(`unknown scenario ${id}`)
  return scenario
}
