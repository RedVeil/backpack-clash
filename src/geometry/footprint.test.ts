import { describe, expect, it } from 'vitest'
import {
  FOOTPRINT_LIMITS,
  cellsFootprint,
  cellsIntersect,
  distinctRotations,
  exposedEdges,
  footprintDistance,
  footprintIssues,
  footprintsAdjacent,
  INFLUENCE_RADIUS_LIMIT,
  influenceArea,
  influences,
  isSolidRectangle,
  nextRotation,
  occupiedCells,
  outputIssue,
  placedOutput,
  rectFootprint,
  resolveFootprint,
  rotateFootprint,
  sameFootprint,
} from './footprint'
import type { Cell, Footprint, Quadrant } from './footprint'
import { SHAPES, cellsOf, draw } from './testShapes'

const keys = (cells: readonly Cell[]) => cells.map((cell) => `${cell.x},${cell.y}`)

describe('resolving footprints', () => {
  it('turns a rectangle into every tile of the rectangle, row-major', () => {
    const fp = rectFootprint(3, 2)
    expect(keys(fp.cells)).toEqual(['0,0', '1,0', '2,0', '0,1', '1,1', '2,1'])
    expect([fp.w, fp.h]).toEqual([3, 2])
    expect(fp.output).toBeNull()
  })

  it('resolves rect shorthand and the equivalent explicit cells to the same footprint', () => {
    const rect = resolveFootprint({ shape: 'rect', w: 2, h: 3 })
    const cells = resolveFootprint({ shape: 'cells', cells: rect.cells.map((cell) => ({ ...cell })) })
    expect(sameFootprint(rect, cells)).toBe(true)
  })

  it('normalizes and orders explicit cells regardless of how they are listed', () => {
    const shuffled = cellsFootprint([
      { x: 6, y: 5 },
      { x: 5, y: 6 },
      { x: 5, y: 5 },
      { x: 7, y: 5 },
    ])
    expect(keys(shuffled.cells)).toEqual(['0,0', '1,0', '2,0', '0,1'])
    expect([shuffled.w, shuffled.h]).toEqual([3, 2])
  })

  it('derives the bounding size from the cells, not from anything stated', () => {
    for (const shape of Object.values(SHAPES)) {
      const fp = cellsFootprint(cellsOf(shape))
      expect(fp.w).toBe(Math.max(...fp.cells.map((cell) => cell.x)) + 1)
      expect(fp.h).toBe(Math.max(...fp.cells.map((cell) => cell.y)) + 1)
    }
  })

  it('caches a catalogue entry so repeated lookups return the same object', () => {
    const spec = { shape: 'rect', w: 2, h: 2 } as const
    expect(resolveFootprint(spec)).toBe(resolveFootprint(spec))
  })
})

describe('rotation', () => {
  const orientations = (fp: Footprint) => ([0, 1, 2, 3] as const).map((rot) => keys(rotateFootprint(fp, rot).cells))

  it('turns an L shape through all four orientations, each normalized and row-major', () => {
    const fp = cellsFootprint(cellsOf(SHAPES.L))
    const [r0, r1, r2, r3] = orientations(fp)
    expect(r0).toEqual(['0,0', '0,1', '0,2', '1,2'])
    expect(r1).toEqual(['0,0', '1,0', '2,0', '0,1'])
    expect(r2).toEqual(['0,0', '1,0', '1,1', '1,2'])
    expect(r3).toEqual(['2,0', '0,1', '1,1', '2,1'])
    for (const rot of [0, 1, 2, 3] as const) {
      const rotated = rotateFootprint(fp, rot)
      expect(Math.min(...rotated.cells.map((cell) => cell.x))).toBe(0)
      expect(Math.min(...rotated.cells.map((cell) => cell.y))).toBe(0)
      expect(rotated.cells).toEqual([...rotated.cells].sort((a, b) => a.y - b.y || a.x - b.x))
    }
    expect(new Set([r0, r1, r2, r3].map((cells) => cells.join('|'))).size).toBe(4)
  })

  it('restores the original geometry after four quarter turns for every shape', () => {
    for (const [name, shape] of Object.entries(SHAPES)) {
      const fp = cellsFootprint(cellsOf(shape))
      let turned = fp
      for (let i = 0; i < 4; i++) turned = rotateFootprint(turned, 1)
      expect(keys(turned.cells), name).toEqual(keys(fp.cells))
      expect(sameFootprint(turned, fp), name).toBe(true)
    }
  })

  it('turning by rot equals turning by one quarter rot times', () => {
    const fp = cellsFootprint(cellsOf(SHAPES.S))
    let step = fp
    for (const rot of [1, 2, 3] as const) {
      step = rotateFootprint(step, 1)
      expect(keys(rotateFootprint(fp, rot).cells)).toEqual(keys(step.cells))
    }
    expect(rotateFootprint(fp, 4)).toBe(fp)
    expect(rotateFootprint(fp, -1)).toBe(rotateFootprint(fp, 3))
  })

  it('swaps width and height on odd rotations', () => {
    const fp = cellsFootprint(cellsOf(SHAPES.T))
    expect([fp.w, fp.h]).toEqual([3, 2])
    expect([rotateFootprint(fp, 1).w, rotateFootprint(fp, 1).h]).toEqual([2, 3])
    expect([rotateFootprint(fp, 2).w, rotateFootprint(fp, 2).h]).toEqual([3, 2])
  })

  it('keeps the rectangle rule: a square has one orientation, a rectangle two', () => {
    expect(distinctRotations(rectFootprint(2, 2))).toEqual([0])
    expect(distinctRotations(rectFootprint(2, 3))).toEqual([0, 1])
    expect(distinctRotations(cellsFootprint(cellsOf(SHAPES.L)))).toEqual([0, 1, 2, 3])
    expect(distinctRotations(cellsFootprint(cellsOf(SHAPES.cross)))).toEqual([0])
    expect(distinctRotations(cellsFootprint(cellsOf(SHAPES.S)))).toEqual([0, 1])
  })

  it('moves the rotate command through the distinct orientations only', () => {
    const square = rectFootprint(2, 2)
    expect(nextRotation(square, 0)).toBe(0)
    const rect = rectFootprint(2, 3)
    expect(nextRotation(rect, 0)).toBe(1)
    expect(nextRotation(rect, 1)).toBe(0)
    const l = cellsFootprint(cellsOf(SHAPES.L))
    const seen: Quadrant[] = []
    let rot: Quadrant = 0
    for (let i = 0; i < 5; i++) {
      seen.push(rot)
      rot = nextRotation(l, rot)
    }
    expect(seen).toEqual([0, 1, 2, 3, 0])
  })

  it('tolerates negative intermediate coordinates and normalizes deterministically', () => {
    const fp = cellsFootprint(cellsOf(SHAPES.T))
    const twice = rotateFootprint(fp, 2)
    expect(twice.cells.every((cell) => cell.x >= 0 && cell.y >= 0)).toBe(true)
    expect(keys(twice.cells)).toEqual(['1,0', '0,1', '1,1', '2,1'])
  })

  it('translates local cells into city coordinates in the same order', () => {
    const fp = cellsFootprint(cellsOf(SHAPES.L))
    const placed = occupiedCells(fp, 1, 10, 20)
    expect(keys(placed)).toEqual(['10,20', '11,20', '12,20', '10,21'])
  })
})

describe('authored output', () => {
  const l = cellsFootprint(cellsOf(SHAPES.L), { x: 1, y: 0, facing: 0 })

  it('rotates the output tile and facing with the footprint', () => {
    for (const rot of [0, 1, 2, 3] as const) {
      const rotated = rotateFootprint(l, rot)
      const output = rotated.output!
      expect(output.facing).toBe((rot % 4) as Quadrant)
      expect(outputIssue(rotated.cells, output), `rot ${rot}`).toBeNull()
    }
  })

  it('stays outside the cells, one step from an occupied cell in its facing direction', () => {
    expect(outputIssue(l.cells, l.output)).toBeNull()
    expect(outputIssue(l.cells, { x: 0, y: 0, facing: 0 })?.message).toMatch(/outside/)
    expect(outputIssue(l.cells, { x: 3, y: 0, facing: 0 })?.message).toMatch(/adjacent/)
    expect(outputIssue(l.cells, { x: 1, y: 0, facing: 2 })?.message).toMatch(/adjacent/)
    expect(outputIssue(l.cells, { x: 1, y: 0, facing: 9 })?.message).toMatch(/facing/)
    expect(outputIssue(l.cells, { x: 1.5, y: 0, facing: 0 })?.message).toMatch(/integer/)
    expect(outputIssue(l.cells, null)?.message).toMatch(/needs/)
  })

  it('accepts an output in a concave notch of the footprint', () => {
    const u = cellsFootprint(cellsOf(SHAPES.U))
    expect(outputIssue(u.cells, { x: 1, y: 0, facing: 3 })).toBeNull()
  })

  it('places the authored output in city coordinates', () => {
    const placed = placedOutput(l, 1, 10, 20)!
    const rotated = rotateFootprint(l, 1)
    expect(placed.cell).toEqual({ x: 10 + rotated.output!.x, y: 20 + rotated.output!.y })
    expect(placed.facing).toBe(1)
    expect(placedOutput(rectFootprint(2, 2), 0, 0, 0)).toBeNull()
  })

  it('counts the output when comparing footprints', () => {
    const plain = cellsFootprint(cellsOf(SHAPES.L))
    expect(sameFootprint(plain, l)).toBe(false)
    expect(sameFootprint(l, cellsFootprint(cellsOf(SHAPES.L), { x: 1, y: 0, facing: 0 }))).toBe(true)
  })
})

describe('footprint validation', () => {
  const issue = (cells: readonly unknown[]) => footprintIssues(cells)[0]?.code ?? null

  it('accepts rectangles, elongated, L, T, S, cross and concave shapes', () => {
    for (const [name, shape] of Object.entries(SHAPES)) expect(footprintIssues(cellsOf(shape)), name).toEqual([])
  })

  it('rejects an empty footprint', () => {
    expect(issue([])).toBe('empty')
  })

  it('rejects non-integer and malformed coordinates', () => {
    expect(issue([{ x: 0, y: 0.5 }])).toBe('coordinate')
    expect(issue([{ x: '0', y: 0 }])).toBe('coordinate')
    expect(issue([null])).toBe('coordinate')
    expect(issue([{ x: Number.NaN, y: 0 }])).toBe('coordinate')
  })

  it('rejects duplicate cells', () => {
    expect(issue([{ x: 0, y: 0 }, { x: 0, y: 0 }])).toBe('duplicate')
  })

  it('requires a normalized origin', () => {
    expect(issue([{ x: 1, y: 0 }])).toBe('origin')
    expect(issue([{ x: 0, y: 1 }])).toBe('origin')
    expect(issue([{ x: -1, y: 0 }, { x: 0, y: 0 }])).toBe('origin')
  })

  it('rejects disconnected footprints, including diagonal contact', () => {
    expect(issue(cellsOf(['#.#']))).toBe('disconnected')
    expect(issue(cellsOf(['#.', '.#']))).toBe('disconnected')
    expect(issue(cellsOf(['##.', '...', '..#']))).toBe('disconnected')
  })

  it('rejects an enclosed hole, including one only open diagonally', () => {
    expect(issue(cellsOf(['###', '#.#', '###']))).toBe('hole')
    expect(issue(cellsOf(['####', '#..#', '#..#', '####']))).toBe('hole')
    expect(issue(cellsOf(['###', '#.#', '##.']))).toBe('hole')
  })

  it('allows a notch that opens to the outside', () => {
    expect(issue(cellsOf(['###', '#.#', '#.#']))).toBeNull()
  })

  it('enforces the technical limits', () => {
    const wide = Array.from({ length: FOOTPRINT_LIMITS.maxDimension + 1 }, (_, x) => ({ x, y: 0 }))
    expect(issue(wide)).toBe('limit')
    const many = Array.from({ length: FOOTPRINT_LIMITS.maxTiles + 1 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12) }))
    expect(issue(many)).toBe('limit')
    const fits = Array.from({ length: FOOTPRINT_LIMITS.maxDimension }, (_, x) => ({ x, y: 0 }))
    expect(issue(fits)).toBeNull()
  })
})

describe('exposed edges, overlap, distance and adjacency', () => {
  it('lists every side that faces an unoccupied tile', () => {
    const edges = exposedEdges(cellsOf(['##', '#.']))
    expect(edges).toHaveLength(8)
    expect(edges.filter((edge) => edge.x === 0 && edge.y === 0).map((edge) => edge.facing)).toEqual([2, 3])
    expect(edges.filter((edge) => edge.x === 1 && edge.y === 0).map((edge) => edge.facing)).toEqual([0, 1, 3])
  })

  it('treats a square rectangle as four sides of exposure only on its border', () => {
    expect(exposedEdges(rectFootprint(3, 3).cells)).toHaveLength(12)
  })

  it('does not count a side shared by two occupied cells', () => {
    expect(exposedEdges(rectFootprint(2, 1).cells)).toHaveLength(6)
  })

  it('finds no overlap between two footprints whose bounding rectangles overlap', () => {
    const a = occupiedCells(cellsFootprint(cellsOf(SHAPES.L)), 0, 0, 0)
    const b = occupiedCells(rectFootprint(1, 1), 0, 1, 0)
    expect(cellsIntersect(a, b)).toBe(false)
    const c = occupiedCells(rectFootprint(1, 1), 0, 0, 0)
    expect(cellsIntersect(a, c)).toBe(true)
  })

  it('measures distance between occupied cells, not bounding rectangles', () => {
    const l = occupiedCells(cellsFootprint(cellsOf(SHAPES.L)), 0, 0, 0)
    const corner = [{ x: 1, y: 0 }]
    expect(footprintDistance(l, corner)).toBe(1)
    expect(footprintDistance(l, corner, 'manhattan')).toBe(1)
    expect(footprintDistance(l, [{ x: 1, y: 1 }])).toBe(1)
    expect(footprintDistance(l, [{ x: 5, y: 1 }], 'chebyshev')).toBe(4)
    expect(footprintDistance(l, [{ x: 3, y: 0 }], 'manhattan')).toBe(3)
    expect(footprintDistance(l, l)).toBe(0)
    expect(footprintDistance([], l)).toBe(Infinity)
  })

  it('decides orthogonal adjacency from occupied cells, and diagonal contact is not adjacency', () => {
    const l = occupiedCells(cellsFootprint(cellsOf(SHAPES.L)), 0, 0, 0)
    expect(footprintsAdjacent(l, [{ x: 2, y: 2 }])).toBe(true)
    expect(footprintsAdjacent(l, [{ x: 1, y: 1 }])).toBe(true)
    expect(footprintsAdjacent(l, [{ x: 1, y: 0 }])).toBe(true)
    expect(footprintsAdjacent(l, [{ x: 1, y: 3 }])).toBe(true)
    expect(footprintsAdjacent(l, [{ x: 2, y: 1 }])).toBe(false)
    expect(footprintsAdjacent(l, [{ x: 2, y: 3 }])).toBe(false)
    expect(footprintsAdjacent(l, [{ x: 1, y: 2 }])).toBe(false)
  })
})

describe('influence areas', () => {
  const area = (cells: readonly Cell[], radius: number) => new Set(keys(influenceArea(cells, radius)))

  it('is the union of square neighbourhoods around every occupied cell, diagonals included', () => {
    const single = area([{ x: 5, y: 5 }], 1)
    expect(single.size).toBe(9)
    expect(single.has('4,4')).toBe(true)
    expect(single.has('6,6')).toBe(true)
  })

  it('includes the occupied cells and returns a sorted list without duplicates', () => {
    const cells = occupiedCells(cellsFootprint(cellsOf(SHAPES.L)), 0, 0, 0)
    const list = influenceArea(cells, 1)
    expect(new Set(keys(list)).size).toBe(list.length)
    expect(list).toEqual([...list].sort((a, b) => a.y - b.y || a.x - b.x))
    for (const cell of cells) expect(keys(list)).toContain(`${cell.x},${cell.y}`)
  })

  it('does not fill the unoccupied corner of the bounding rectangle unless it is within the radius', () => {
    // The L occupies (0,0) (0,1) (0,2) (1,2). Tile (1,0) is an empty corner of its 2x3 box.
    const cells = occupiedCells(cellsFootprint(cellsOf(SHAPES.L)), 0, 10, 10)
    expect(area(cells, 0).has('11,10')).toBe(false)
    expect(area(cells, 0).size).toBe(4)
    expect(area(cells, 1).has('11,10')).toBe(true)
  })

  it('differs from the bounding rectangle grown by the radius', () => {
    const cells = occupiedCells(cellsFootprint(cellsOf(SHAPES.cross)), 0, 0, 0)
    const grown = (3 + 2) * (3 + 2)
    expect(influenceArea(cells, 1)).toHaveLength(grown - 4)
    expect(area(cells, 1).has('-1,-1')).toBe(false)
    expect(area(cells, 1).has('0,-1')).toBe(true)
    expect(area(cells, 2).has('-1,-1')).toBe(true)
  })

  it('matches the cell-by-cell reference for every shape and orientation', () => {
    for (const [name, shape] of Object.entries(SHAPES)) {
      for (const rot of [0, 1, 2, 3] as const) {
        const cells = occupiedCells(cellsFootprint(cellsOf(shape)), rot, 3, 3)
        for (const radius of [0, 1, 2]) {
          const expected = new Set<string>()
          for (let y = -2; y < 14; y++) {
            for (let x = -2; x < 14; x++) {
              if (cells.some((cell) => Math.max(Math.abs(cell.x - x), Math.abs(cell.y - y)) <= radius)) expected.add(`${x},${y}`)
            }
          }
          expect(area(cells, radius), `${name} rot ${rot} r ${radius}`).toEqual(expected)
        }
      }
    }
  })

  it('qualifies a target when one of its tiles lies in the area', () => {
    const cells = occupiedCells(cellsFootprint(cellsOf(SHAPES.L)), 0, 10, 10)
    expect(influences(cells, 1, [{ x: 11, y: 10 }])).toBe(true)
    expect(influences(cells, 0, [{ x: 11, y: 10 }])).toBe(false)
    expect(influences(cells, 1, [{ x: 13, y: 12 }, { x: 12, y: 13 }])).toBe(true)
    expect(influences(cells, 1, [{ x: 14, y: 10 }])).toBe(false)
  })

  it('rejects an invalid radius and refuses to materialize one past the technical limit', () => {
    expect(() => influenceArea([{ x: 0, y: 0 }], -1)).toThrow()
    expect(() => influenceArea([{ x: 0, y: 0 }], 1.5)).toThrow()
    expect(() => influenceArea([{ x: 0, y: 0 }], INFLUENCE_RADIUS_LIMIT + 1)).toThrow(/32/)
    const edge = influenceArea([{ x: 0, y: 0 }], INFLUENCE_RADIUS_LIMIT)
    const span = INFLUENCE_RADIUS_LIMIT * 2 + 1
    expect(edge).toHaveLength(span * span)
    expect(edge[0]).toEqual({ x: -INFLUENCE_RADIUS_LIMIT, y: -INFLUENCE_RADIUS_LIMIT })
    expect(influences([{ x: 0, y: 0 }], 10_000, [{ x: 9_000, y: 0 }])).toBe(true)
    expect(influences([{ x: 0, y: 0 }], 10_000, [{ x: 10_001, y: 0 }])).toBe(false)
  })

  it('treats a filled box as a rectangle and a missing corner as irregular', () => {
    expect(isSolidRectangle(rectFootprint(2, 3))).toBe(true)
    expect(isSolidRectangle(cellsFootprint(rectFootprint(2, 2).cells))).toBe(true)
    expect(isSolidRectangle(cellsFootprint(cellsOf(SHAPES.L)))).toBe(false)
  })
})

describe('shapes helper', () => {
  it('draws cells from rows', () => {
    expect(draw(['#.', '##'])).toEqual([{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }])
  })
})

