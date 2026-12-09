import { TERRAIN_KINDS } from '../territory'
import type { TerrainKind } from '../territory'
import type { TerrainProperties, TerrainTable, TerrainTableCheck, TerrainRejectionCode } from './types'

/** Largest speed modifier. Terrain may slow movement, not speed it up. */
export const MAX_SPEED_MODIFIER = 1

const NO_CLEARING = { clearable: false } as const
const OPEN_SHOTS = { blocksOutgoing: false, blocksIncoming: false, blocksThrough: false } as const
const WALKABLE = { blocksMovement: false, speedModifier: 1 } as const

/**
 * Structure (what blocks what) follows the approved GDD terrain categories.
 * The numbers marked PROVISIONAL are placeholders so the module is usable and
 * testable. They are not balance decisions; configuration supplies real ones.
 * Mineral construction by non-mine buildings is an open design question and
 * is `allowed` here only as a placeholder.
 */
export const PROVISIONAL_TERRAIN_TABLE: TerrainTable = {
  grass: {
    construction: 'allowed',
    movement: WALKABLE,
    ranged: OPEN_SHOTS,
    clearing: NO_CLEARING,
    foodBonus: 0,
  },
  forest: {
    construction: 'requires-clearing',
    movement: { blocksMovement: false, speedModifier: 0.5 }, // PROVISIONAL
    ranged: { blocksOutgoing: false, blocksIncoming: true, blocksThrough: true },
    clearing: { clearable: true, cost: 10, becomes: 'grass' }, // cost PROVISIONAL
    foodBonus: 0,
  },
  rock: {
    construction: 'blocked',
    movement: { blocksMovement: true },
    ranged: { blocksOutgoing: true, blocksIncoming: true, blocksThrough: true },
    clearing: NO_CLEARING,
    foodBonus: 0,
  },
  water: {
    construction: 'blocked',
    movement: { blocksMovement: true },
    ranged: OPEN_SHOTS,
    clearing: NO_CLEARING,
    foodBonus: 0,
  },
  fertile: {
    construction: 'allowed',
    movement: WALKABLE,
    ranged: OPEN_SHOTS,
    clearing: NO_CLEARING,
    foodBonus: 0.5, // PROVISIONAL: bonus at full footprint coverage
  },
  mineral: {
    construction: 'allowed', // OPEN: eligibility for non-mine buildings
    movement: WALKABLE,
    ranged: OPEN_SHOTS,
    clearing: NO_CLEARING,
    foodBonus: 0,
  },
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isKind = (v: unknown): v is TerrainKind => (TERRAIN_KINDS as readonly unknown[]).includes(v)
const CONSTRUCTION = ['allowed', 'requires-clearing', 'blocked']

function bad(code: TerrainRejectionCode, terrain: string, message: string): TerrainTableCheck {
  return { ok: false, code, terrain, message: `${terrain}: ${message}` }
}

function checkProperties(kind: string, p: unknown): TerrainTableCheck {
  if (!isObject(p)) return bad('missing-terrain', kind, 'definition is not an object')
  if (!CONSTRUCTION.includes(p.construction as string))
    return bad('invalid-construction', kind, 'construction must be allowed, requires-clearing or blocked')

  const m = p.movement
  if (!isObject(m) || typeof m.blocksMovement !== 'boolean')
    return bad('invalid-movement', kind, 'movement.blocksMovement must be a boolean')
  if (m.blocksMovement) {
    if ('speedModifier' in m) return bad('invalid-movement', kind, 'blocked terrain must not define a speedModifier')
  } else if (!isFiniteNumber(m.speedModifier) || m.speedModifier <= 0 || m.speedModifier > MAX_SPEED_MODIFIER) {
    return bad('invalid-movement', kind, `speedModifier must be a finite number in (0, ${MAX_SPEED_MODIFIER}]`)
  }

  const r = p.ranged
  if (
    !isObject(r) ||
    typeof r.blocksOutgoing !== 'boolean' ||
    typeof r.blocksIncoming !== 'boolean' ||
    typeof r.blocksThrough !== 'boolean'
  )
    return bad('invalid-ranged', kind, 'ranged needs boolean blocksOutgoing, blocksIncoming and blocksThrough')

  const c = p.clearing
  if (!isObject(c) || typeof c.clearable !== 'boolean') return bad('invalid-clearing', kind, 'clearing.clearable must be a boolean')
  if (c.clearable) {
    if (!isFiniteNumber(c.cost) || c.cost < 0) return bad('invalid-clearing', kind, 'clearing cost must be a finite number >= 0')
    if (!isKind(c.becomes)) return bad('invalid-clearing', kind, 'clearing.becomes must be a terrain kind')
    if (c.becomes === kind) return bad('invalid-clearing', kind, 'clearing must change the terrain')
  }

  if (!isFiniteNumber(p.foodBonus) || p.foodBonus < 0) return bad('invalid-food-bonus', kind, 'foodBonus must be a finite number >= 0')
  return { ok: true }
}

/** Validate untrusted (for example configuration) input as a complete terrain table. */
export function validateTerrainTable(table: unknown): TerrainTableCheck {
  if (!isObject(table)) return { ok: false, code: 'missing-terrain', message: 'terrain table is not an object' }
  for (const key of Object.keys(table)) {
    if (!isKind(key)) return { ok: false, code: 'unknown-terrain', terrain: key, message: `${key}: not a terrain kind` }
  }
  for (const kind of TERRAIN_KINDS) {
    if (!(kind in table)) return bad('missing-terrain', kind, 'no definition')
    const check = checkProperties(kind, table[kind])
    if (!check.ok) return check
  }
  const t = table as TerrainTable
  for (const kind of TERRAIN_KINDS) {
    const c = t[kind].clearing
    if (c.clearable && t[c.becomes].clearing.clearable)
      return bad('invalid-clearing', kind, `clearing result ${c.becomes} is itself clearable`)
  }
  return { ok: true }
}

export function terrainProperties(table: TerrainTable, kind: TerrainKind): TerrainProperties {
  return table[kind]
}
