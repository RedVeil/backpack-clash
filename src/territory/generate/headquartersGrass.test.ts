import { describe, expect, it } from 'vitest'
import { smallStartDevelopmentConfig } from '../../config'
import { HEADQUARTERS_KIND } from '../../config/version'
import { createRun } from '../../sim/run'
import { formatSeed } from '../../sim/rng'
import { ownedTiles } from '../index'
import { generateStartingTerritory } from './index'
import { PROVISIONAL_STARTING } from './provisional'
import { createRng } from '../../sim/rng'

const SEEDS = Array.from({ length: 80 }, (_, i) => i + 1)

function hasGrassRectangle(tiles: readonly { x: number; y: number; terrain: string }[], w: number, h: number): boolean {
  const grass = new Set(tiles.filter((t) => t.terrain === 'grass').map((t) => `${t.x},${t.y}`))
  const fits = (ox: number, oy: number, rw: number, rh: number) => {
    for (let dy = 0; dy < rh; dy++) {
      for (let dx = 0; dx < rw; dx++) {
        if (!grass.has(`${ox + dx},${oy + dy}`)) return false
      }
    }
    return true
  }
  for (const t of tiles) {
    if (fits(t.x, t.y, w, h) || fits(t.x, t.y, h, w)) return true
  }
  return false
}

describe('headquarters grass reservation', () => {
  it('places the headquarters only on grass across representative procedural seeds', () => {
    const config = smallStartDevelopmentConfig({ startGold: 200 })
    for (const n of SEEDS) {
      const seed = formatSeed(n)
      const run = createRun({ config, seed })
      const keep = run.city.buildings.find((b) => b.kind === HEADQUARTERS_KIND)
      expect(keep, seed).toBeTruthy()
      if (!keep) continue
      const tiles = ownedTiles(run.city.territory)
      for (const cell of keep.cells) {
        const terrain = tiles.find((t) => t.x === cell.x && t.y === cell.y)?.terrain
        expect(terrain, `${seed} @ ${cell.x},${cell.y}`).toBe('grass')
      }
    }
  })

  it('generates a grass rectangle sized for the headquarters on every starting-territory seed sample', () => {
    const { minRectWidth: w, minRectHeight: h } = PROVISIONAL_STARTING.small.buildable
    for (const n of SEEDS) {
      const territory = generateStartingTerritory(createRng(`mulberry32-1:${n}`), PROVISIONAL_STARTING.small)
      const tiles = ownedTiles(territory)
      expect(hasGrassRectangle(tiles, w, h), `seed ${n}`).toBe(true)
    }
  })
})