import { describe, expect, it } from 'vitest'
import { cellsOf, SHAPES } from '../geometry/testShapes'
import { buildingAt } from '../sim/placement'
import type { PlacedBuilding } from '../sim/types'
import { bottomRun, labelAnchor, outlineSegments, topRun } from './footprintDraw'

const keys = (cells: readonly { x: number; y: number }[]) => cells.map((cell) => `${cell.x},${cell.y}`)

describe('footprint drawing', () => {
  it('traces a rectangle as the inset bounding rectangle', () => {
    const segments = outlineSegments(cellsOf(['##', '##']), 16, 1.5)
    const xs = segments.flatMap((segment) => [segment.x1, segment.x2])
    const ys = segments.flatMap((segment) => [segment.y1, segment.y2])
    expect(Math.min(...xs)).toBeCloseTo(1.5)
    expect(Math.max(...xs)).toBeCloseTo(32 - 1.5)
    expect(Math.min(...ys)).toBeCloseTo(1.5)
    expect(Math.max(...ys)).toBeCloseTo(32 - 1.5)
    expect(topRun(cellsOf(['##', '##']))).toEqual({ x: 0, y: 0, length: 2 })
    expect(bottomRun(cellsOf(['##', '##']))).toEqual({ x: 0, y: 1, length: 2 })
    expect(labelAnchor(cellsOf(['##', '##']))).toEqual({ x: 1, y: 1 })
  })

  it('does not outline the empty cells of an L', () => {
    const cells = cellsOf(SHAPES.L)
    const segments = outlineSegments(cells, 16, 1.5)
    const onEmptyRightEdge = segments.some(
      (segment) => segment.x1 === 32 - 1.5 && segment.x2 === 32 - 1.5 && segment.y1 < 16 && segment.y2 <= 32,
    )
    expect(onEmptyRightEdge).toBe(false)
    expect(topRun(cells)).toEqual({ x: 0, y: 0, length: 1 })
    expect(bottomRun(cells)).toEqual({ x: 0, y: 2, length: 2 })
    const anchor = labelAnchor(cells)
    expect(keys([anchor].map((point) => ({ x: Math.floor(point.x), y: Math.floor(point.y) })))[0]).not.toBe('1,0')
    expect(cells.some((cell) => cell.x === Math.floor(anchor.x) && cell.y === Math.floor(anchor.y))).toBe(true)
  })

  it('hits an occupied cell and misses the empty corner of the same bounding box', () => {
    const cells = cellsOf(SHAPES.L).map((cell) => ({ x: cell.x + 4, y: cell.y + 5 }))
    const building = {
      id: 'l',
      kind: 'wall',
      x: 4,
      y: 5,
      w: 2,
      h: 3,
      rot: 0,
      facing: 0,
      cells,
      scarred: false,
      locked: true,
    } as PlacedBuilding
    expect(buildingAt([building], 4, 5)?.id).toBe('l')
    expect(buildingAt([building], 5, 5)).toBeNull()
  })
})
