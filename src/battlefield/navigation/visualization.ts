import type { NavigationMaskLayers } from './types'

export type NavigationVisualizationLayer =
  | 'physical-blocked'
  | 'general-strategic-exclusion'
  | 'player-navigable'
  | 'enemy-navigable'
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

const COLORS: Record<NavigationVisualizationLayer, string> = {
  'physical-blocked': '#1a1a1a',
  'general-strategic-exclusion': '#5c2d2d',
  'player-navigable': '#2d5c3e',
  'enemy-navigable': '#2d3d5c',
  'player-advance': '#6ecf8f',
  'enemy-advance': '#6ea8ff',
  'player-opening-up': '#c4f0a8',
  'player-opening-down': '#8fd6a0',
  'enemy-opening-up': '#a8d4f0',
  'enemy-opening-down': '#8fb8f0',
}

export function layerColor(layer: NavigationVisualizationLayer): string {
  return COLORS[layer]
}

function distanceColor(distance: number, base: number): string {
  if (distance < 0) return '#2b2230'
  const clamped = Math.min(distance, 12)
  const channel = Math.min(255, base + clamped * 10)
  return `#${channel.toString(16).padStart(2, '0')}b0${Math.max(32, 220 - clamped * 12).toString(16).padStart(2, '0')}`
}

export function navigationVisualizationCells(
  masks: NavigationMaskLayers,
  layer: NavigationVisualizationLayer,
): NavigationVisualizationCell[] {
  const cells: NavigationVisualizationCell[] = []
  const { width, height } = masks
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x
      let color = '#222'
      let label: string | undefined
      switch (layer) {
        case 'physical-blocked':
          color = masks.physicalBlocked[index] ? COLORS[layer] : '#2f3328'
          break
        case 'general-strategic-exclusion':
          color = masks.generalStrategicExclusion[index] ? COLORS[layer] : '#2f3328'
          break
        case 'player-navigable':
          color = masks.sides[0].navigable[index] ? COLORS[layer] : '#2f3328'
          break
        case 'enemy-navigable':
          color = masks.sides[1].navigable[index] ? COLORS[layer] : '#2f3328'
          break
        case 'player-advance':
          color = masks.sides[0].advancePermitted[index] ? COLORS[layer] : '#2f3328'
          break
        case 'enemy-advance':
          color = masks.sides[1].advancePermitted[index] ? COLORS[layer] : '#2f3328'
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