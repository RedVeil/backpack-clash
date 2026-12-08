import { validateConfig } from '../config/validate'
import type { GameConfig } from '../config/types'

export type BuildingDefinition = {
  label: string
  /** True when the stored document gives this kind a spawn id. */
  military: boolean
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
    buildings.set(kind, {
      label: definition.label,
      military: typeof spawns === 'string' && spawns.length > 0,
    })
  }
  return { grid: body.grid, buildings }
}
