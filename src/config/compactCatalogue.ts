import { balance } from '../balance'
import type { BuildingConfig, FootprintCellConfig, GameConfig, OutputAnchorConfig } from './types'

/**
 * Provisional compact footprints for development configurations.
 * The shipped catalogue in `balance.ts` is not modified.
 * Effects, costs, health, ranges and spawn rates are copied unchanged.
 *
 * Rectangular share: 30 of 43 kinds (about 70%). The irregular kinds are the
 * barracks family (L, with an authored output), the workshop family (T, with an
 * authored output), the tower family (cross) and the academy (S). Elongated
 * rectangles are the 1×2 smithy family and the 2×3 archery and stables families.
 * A specialization has the same footprint as its base, including the output.
 */
export const COMPACT_KEEP = { w: 4, h: 4 } as const

const L: readonly FootprintCellConfig[] = [
  { x: 0, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: 2 },
  { x: 1, y: 2 },
]
const T: readonly FootprintCellConfig[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 2, y: 0 },
  { x: 1, y: 1 },
]
const S: readonly FootprintCellConfig[] = [
  { x: 1, y: 0 },
  { x: 2, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
]
const CROSS: readonly FootprintCellConfig[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: 2, y: 1 },
  { x: 1, y: 2 },
]

/** East of the L's foot. The tile behind it is the occupied foot. */
const L_OUTPUT: OutputAnchorConfig = { x: 2, y: 2, facing: 0 }
/** South of the T's stem. */
const T_OUTPUT: OutputAnchorConfig = { x: 1, y: 2, facing: 1 }

type Assignment =
  | { readonly shape: 'rect'; readonly w: number; readonly h: number }
  | { readonly shape: 'cells'; readonly cells: readonly FootprintCellConfig[]; readonly output?: OutputAnchorConfig }

const RECT = {
  keep: { shape: 'rect', w: 4, h: 4 },
  wall: { shape: 'rect', w: 1, h: 1 },
  standard: { shape: 'rect', w: 2, h: 2 },
  utility: { shape: 'rect', w: 1, h: 2 },
  large: { shape: 'rect', w: 2, h: 3 },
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

/** The compact footprint of one shipped kind. Throws when the catalogue and this map drift apart. */
export function compactFootprint(kind: string): Assignment {
  const found = assignments.get(kind)
  if (!found) throw new Error(`The compact catalogue has no footprint for ${kind}.`)
  return found
}

/** Shipped building effects with the compact footprints substituted. */
export function compactBuildings(): GameConfig['buildings'] {
  const source = structuredClone(balance.buildings) as Record<string, Record<string, unknown>>
  const buildings: Record<string, BuildingConfig> = {}
  for (const kind of Object.keys(source)) {
    const footprint = compactFootprint(kind)
    const rest = withoutGeometry(source[kind]!)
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
    throw new Error('The compact catalogue assigns a footprint to a kind the shipped catalogue does not have.')
  }
  return buildings
}

/**
 * Development document: the compact catalogue on the legacy square territory.
 * A territory section is required because explicit footprints and authored
 * outputs are schema 2. The shipped game never loads this document.
 */
export function compactDevelopmentConfig(): GameConfig {
  const body = structuredClone(balance) as unknown as GameConfig
  return { ...body, buildings: compactBuildings(), territory: { mode: 'legacy' } }
}
