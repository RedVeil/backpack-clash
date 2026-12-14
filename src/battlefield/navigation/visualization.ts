import type { Battlefield } from '../assembly'
import type { NavigationBuilding } from './types'
import type { NavigationMaskLayers } from './types'

export type NavigationVisualizationLayer =
  | 'terrain-context'
  | 'physical-blocked'
  | 'general-strategic-exclusion'
  | 'friendly-player'
  | 'friendly-enemy'
  | 'directional-player'
  | 'directional-enemy'
  | 'player-advance'
  | 'enemy-advance'
  | 'player-opening-up'
  | 'player-opening-down'
  | 'enemy-opening-up'
  | 'enemy-opening-down'

export type NavigationVisualizationCell = Readonly<{
  x: number
  y: number
  color: string
  label?: string
}>

const TERRAIN: Record<string, string> = {
  grass: '#3d5a34',
  forest: '#2a4a2a',
  rock: '#4a4a50',
  water: '#244c7a',
  fertile: '#4f6d3f',
  mineral: '#6a5c48',
}

const COLORS: Record<Exclude<NavigationVisualizationLayer, 'terrain-context'>, string> = {
  'physical-blocked': '#120f10',
  'general-strategic-exclusion': '#6b3038',
  'friendly-player': '#aa6a2a',
  'friendly-enemy': '#2a5aaa',
  'directional-player': '#705030',
  'directional-enemy': '#304870',
  'player-advance': '#7bdf9d',
  'enemy-advance': '#7aa7ff',
  'player-opening-up': '#c4f0a8',
  'player-opening-down': '#8fd6a0',
  'enemy-opening-up': '#a8d4f0',
  'enemy-opening-down': '#8fb8f0',
}

export function layerColor(layer: NavigationVisualizationLayer): string {
  if (layer === 'terrain-context') return TERRAIN.grass
  return COLORS[layer]
}

function distanceColor(distance: number, base: number): string {
  if (distance < 0) return '#2b2230'
  const clamped = Math.min(distance, 12)
  const channel = Math.min(255, base + clamped * 10)
  return `#${channel.toString(16).padStart(2, '0')}b0${Math.max(32, 220 - clamped * 12).toString(16).padStart(2, '0')}`
}

export function terrainContextCells(
  battlefield: Battlefield,
  masks: NavigationMaskLayers,
  buildings: readonly NavigationBuilding[],
): NavigationVisualizationCell[] {
  const cells: NavigationVisualizationCell[] = []
  const friendly = new Uint8Array(masks.width * masks.height)
  for (const building of buildings) {
    if (building.alive === false) continue
    for (const index of building.cells) friendly[index] = building.side + 1
  }
  for (let y = 0; y < battlefield.height; y++) {
    for (let x = 0; x < battlefield.width; x++) {
      const index = y * battlefield.width + x
      let color = TERRAIN.grass
      const terrain = battlefield.terrainAtIndex(index)
      if (terrain && TERRAIN[terrain]) color = TERRAIN[terrain]
      if (masks.generalStrategicExclusion[index] || masks.enclosed[index]) color = '#4b3640'
      const mark = friendly[index]
      if (mark === 1) color = '#9d6b2d'
      if (mark === 2) color = '#3d6f9d'
      cells.push({ x, y, color })
    }
  }
  return cells
}

export function navigationVisualizationCells(
  masks: NavigationMaskLayers,
  layer: NavigationVisualizationLayer,
  context?: NavigationVisualizationCell[],
): NavigationVisualizationCell[] {
  if (layer === 'terrain-context' && context) return context
  const cells: NavigationVisualizationCell[] = []
  const { width, height } = masks
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x
      let color = context?.[index]?.color ?? '#222'
      let label: string | undefined
      switch (layer) {
        case 'terrain-context':
          color = context?.[index]?.color ?? color
          break
        case 'physical-blocked':
          color = masks.physicalBlocked[index] ? COLORS[layer] : color
          break
        case 'general-strategic-exclusion':
          color = masks.generalStrategicExclusion[index] ? COLORS[layer] : color
          break
        case 'friendly-player':
          color = masks.sides[0].friendlyBuildingBlocked[index] ? COLORS[layer] : color
          break
        case 'friendly-enemy':
          color = masks.sides[1].friendlyBuildingBlocked[index] ? COLORS[layer] : color
          break
        case 'directional-player':
          color = masks.sides[0].directionalExclusion[index] ? COLORS[layer] : color
          break
        case 'directional-enemy':
          color = masks.sides[1].directionalExclusion[index] ? COLORS[layer] : color
          break
        case 'player-advance':
          color = masks.sides[0].advancePermitted[index] ? COLORS[layer] : '#2f2230'
          break
        case 'enemy-advance':
          color = masks.sides[1].advancePermitted[index] ? COLORS[layer] : '#2f2230'
          break
        case 'player-opening-up': {
          const distance = masks.sides[0].openingDistanceUp[index]
          color = distanceColor(distance, 95)
          if (distance >= 0) label = String(distance)
          break
        }
        case 'player-opening-down': {
          const distance = masks.sides[0].openingDistanceDown[index]
          color = distanceColor(distance, 120)
          if (distance >= 0) label = String(distance)
          break
        }
        case 'enemy-opening-up': {
          const distance = masks.sides[1].openingDistanceUp[index]
          color = distanceColor(distance, 205)
          if (distance >= 0) label = String(distance)
          break
        }
        case 'enemy-opening-down': {
          const distance = masks.sides[1].openingDistanceDown[index]
          color = distanceColor(distance, 230)
          if (distance >= 0) label = String(distance)
          break
        }
      }
      cells.push({ x, y, color, label })
    }
  }
  return cells
}