import { validateConfig } from '../config/validate'
import type { FootprintCellConfig, GameConfig, OutputAnchorConfig } from '../config/types'

/**
 * Canonical footprint from the stored document, kept only when that document
 * states explicit cells or an authored output. A plain rectangle has none, and
 * its military arrow stays the calculated midpoint of the captured cells.
 */
export type StoredFootprint =
  | { shape: 'rect'; w: number; h: number; output: OutputAnchorConfig }
  | { shape: 'cells'; cells: readonly FootprintCellConfig[]; output?: OutputAnchorConfig }

export type BuildingDefinition = {
  label: string
  /** True when the stored document gives this kind a spawn id. */
  military: boolean
  footprint: StoredFootprint | null
}

/**
 * Labels and military classification read from one stored balance document.
 * `grid` is that document's grid, not the live table.
 */
export type HistoricalDefinitions = {
  grid: number
  buildings: ReadonlyMap<string, BuildingDefinition>
}

/**
 * Read labels from a stored balance document.
 * A document current schema validation rejects is unreadable.
 * Callers must not substitute the live balance table.
 */
export function readHistoricalDefinitions(config: unknown): HistoricalDefinitions | null {
  if (validateConfig(config).length > 0) return null
  const body = config as GameConfig
  const buildings = new Map<string, BuildingDefinition>()
  for (const [kind, definition] of Object.entries(body.buildings)) {
    const spawns = definition.spawns
    const output = definition.output
    const footprint: StoredFootprint | null =
      definition.shape === 'cells'
        ? { shape: 'cells', cells: definition.cells.map((cell) => ({ x: cell.x, y: cell.y })), ...(output ? { output: { ...output } } : {}) }
        : output
          ? { shape: 'rect', w: definition.w, h: definition.h, output: { ...output } }
          : null
    buildings.set(kind, {
      label: definition.label,
      military: typeof spawns === 'string' && spawns.length > 0,
      footprint,
    })
  }
  return { grid: body.grid, buildings }
}
