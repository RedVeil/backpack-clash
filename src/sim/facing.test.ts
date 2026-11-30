import { describe, expect, it } from 'vitest'
import type { Facing } from '../balance'
import { originKeepingSpawn, outputCell } from './facing'
import { cellsFor, nextRot } from './placement'

describe('spawn point and rotation', () => {
  it('keeps the spawn tile when a barracks footprint turns', () => {
    const facings: Facing[] = [0, 1, 2, 3]
    for (const facing of facings) {
      let rot: 0 | 1 | 2 | 3 = 0
      let origin = { x: 4, y: 4 }
      const first = outputCell({ cells: cellsFor('barracks', origin.x, origin.y, rot), facing })
      expect(first).not.toBeNull()

      for (let turn = 0; turn < 4; turn++) {
        const next = nextRot('barracks', rot)
        const kept = originKeepingSpawn('barracks', next, facing, first!)
        const after = outputCell({ cells: cellsFor('barracks', kept.x, kept.y, next), facing })
        expect(after).toEqual(first)
        rot = next
        origin = kept
      }

      expect(origin).toEqual({ x: 4, y: 4 })
    }
  })

  it('east spawn of a 4x6 stays on the same cell as a 6x4', () => {
    const spawn = outputCell({ cells: cellsFor('barracks', 5, 6, 0), facing: 0 })
    expect(spawn).toEqual({ x: 9, y: 9 })
    const origin = originKeepingSpawn('barracks', 1, 0, spawn!)
    expect(origin).toEqual({ x: 3, y: 7 })
    expect(outputCell({ cells: cellsFor('barracks', origin.x, origin.y, 1), facing: 0 })).toEqual(spawn)
  })
})
