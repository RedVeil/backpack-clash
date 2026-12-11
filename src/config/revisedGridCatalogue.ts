import { balance } from '../balance'
import type { BuildingConfig, FootprintCellConfig, GameConfig, OutputAnchorConfig } from './types'

/**
 * E02.9 footprints: ~1.5× the compact development catalogue on each axis (~2.25
 * area for rects). Effects, costs, health, spawn rates and non-range combat
 * numbers are copied unchanged. Tower `range` is scaled ~1.5× (rounded).
 */
export const REVISED_KEEP = { w: 6, h: 6 } as const

/** L barracks family, 9 cells (~2.25× the compact 4-cell L). */
const L: readonly FootprintCellConfig[] = [
  { x: 0, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: 2 },
  { x: 0, y: 3 },
  { x: 0, y: 4 },
  { x: 1, y: 3 },
  { x: 1, y: 4 },
  { x: 2, y: 3 },
  { x: 2, y: 4 },
]
/** T workshop family, 9 cells (~2.25× the compact 4-cell T). */
const T: readonly FootprintCellConfig[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 2, y: 0 },
  { x: 3, y: 0 },
  { x: 4, y: 0 },
  { x: 1, y: 2 },
  { x: 2, y: 1 },
  { x: 2, y: 2 },
  { x: 3, y: 2 },
]
/** S academy, 9 cells (~2.25× the compact 4-cell S). */
const S: readonly FootprintCellConfig[] = [
  { x: 2, y: 0 },
  { x: 3, y: 0 },
  { x: 4, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: 2, y: 1 },
  { x: 3, y: 1 },
  { x: 2, y: 2 },
  { x: 3, y: 2 },
]
/** Cross tower family, 11 cells (~2.2× the compact 5-cell cross). */
const CROSS: readonly FootprintCellConfig[] = [
  { x: 2, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: 2, y: 1 },
  { x: 3, y: 1 },
  { x: 4, y: 1 },
  { x: 1, y: 2 },
  { x: 2, y: 2 },
  { x: 3, y: 2 },
  { x: 2, y: 3 },
  { x: 2, y: 4 },
]

/** East of the L foot at (2,4). The tile behind it is occupied. */
const L_OUTPUT: OutputAnchorConfig = { x: 3, y: 4, facing: 0 }
/** South of the T stem at (2,2). */
const T_OUTPUT: OutputAnchorConfig = { x: 2, y: 3, facing: 1 }

type Assignment =
  | { readonly shape: 'rect'; readonly w: number; readonly h: number }
  | { readonly shape: 'cells'; readonly cells: readonly FootprintCellConfig[]; readonly output?: OutputAnchorConfig }

const RECT = {
  keep: { shape: 'rect', w: 6, h: 6 },
  wall: { shape: 'rect', w: 1, h: 1 },
  standard: { shape: 'rect', w: 3, h: 3 },
  utility: { shape: 'rect', w: 2, h: 3 },
  large: { shape: 'rect', w: 3, h: 4 },
} as const satisfies Record<string, Assignment>

function assign(kinds: readonly string[], footprint: Assignment): void {
  for (const kind of kinds) assignments.set(kind, footprint)
}

const assignments = new Map<string, Assignment>()
assign(['keep'], RECT.keep)
assign(['wall'], RECT.wall)
assign(['farm', 'plantation', 'ranch', 'supplyDepot'], RECT.standard)
assign(['market', 'tradingPost', 'treasury', 'merchantGuild'], RECT.standard)
assign(['smithy', 'armoury', 'weaponsmith', 'engineeringWorkshop'], RECT.utility)
assign(['archery', 'crossbowmen', 'longbowmen', 'skirmishers'], RECT.large)
assign(['stables', 'heavyCavalry', 'lightCavalry', 'mountedArchers'], RECT.large)
assign(['magicTower', 'frostTower', 'flameTower', 'lightningTower'], RECT.standard)
assign(['temple', 'hospital', 'warShrine', 'sanctuary'], RECT.standard)
assign(['academy'], { shape: 'cells', cells: S })
assign(['barracks', 'guardhouse', 'raiderCamp', 'pikemenCamp'], { shape: 'cells', cells: L, output: L_OUTPUT })
assign(['workshop', 'catapultWorks', 'batteringRam', 'siegeBallista'], { shape: 'cells', cells: T, output: T_OUTPUT })
assign(['tower', 'archerTower', 'cannon', 'mortar'], { shape: 'cells', cells: CROSS })

function withoutGeometry(spec: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...spec }
  delete rest.shape
  delete rest.w
  delete rest.h
  delete rest.cells
  delete rest.output
  return rest
}

function scaleTowerRange(spec: Record<string, unknown>): Record<string, unknown> {
  if (typeof spec.range !== 'number') return spec
  return { ...spec, range: Math.round(spec.range * 1.5) }
}

export function revisedGridFootprint(kind: string): Assignment {
  const found = assignments.get(kind)
  if (!found) throw new Error(`The revised grid catalogue has no footprint for ${kind}.`)
  return found
}

/** Shipped building effects with revised footprints and scaled tower ranges. */
export function revisedGridBuildings(): GameConfig['buildings'] {
  const source = structuredClone(balance.buildings) as Record<string, Record<string, unknown>>
  const buildings: Record<string, BuildingConfig> = {}
  for (const kind of Object.keys(source)) {
    const footprint = revisedGridFootprint(kind)
    const rest = scaleTowerRange(withoutGeometry(source[kind]!))
    if (footprint.shape === 'rect') {
      buildings[kind] = { ...rest, shape: 'rect', w: footprint.w, h: footprint.h } as BuildingConfig
    } else {
      buildings[kind] = {
        ...rest,
        shape: 'cells',
        cells: footprint.cells.map((cell) => ({ x: cell.x, y: cell.y })),
        ...(footprint.output ? { output: { ...footprint.output } } : {}),
      } as unknown as BuildingConfig
    }
  }
  if (Object.keys(buildings).length !== assignments.size) {
    throw new Error('The revised catalogue assigns a footprint to a kind the shipped catalogue does not have.')
  }
  return buildings
}

export function revisedGridDevelopmentConfig(): GameConfig {
  const body = structuredClone(balance) as unknown as GameConfig
  return { ...body, buildings: revisedGridBuildings(), territory: { mode: 'legacy' } }
}