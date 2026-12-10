import { TERRAIN_FILL } from '../../draw'
import type { TerrainKind } from '../../../territory'

/** CSS colors aligned with the shared terrain palette. */
export const TERRAIN_CSS: Readonly<Record<TerrainKind, string>> = Object.fromEntries(
  Object.entries(TERRAIN_FILL).map(([kind, hex]) => [kind, `#${hex.toString(16).padStart(6, '0')}`]),
) as Record<TerrainKind, string>