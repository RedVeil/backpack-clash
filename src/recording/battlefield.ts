import { contentFingerprint, type BattlefieldRecord } from '../snapshot'
import { terrainLetter } from '../snapshot/runs'
import { BATTLEFIELD_STREAM_VERSION, fullMapBattlefieldVersion, type ProceduralBattle } from '../sim/battlePreparation'

export function recordBattlefield(battle: ProceduralBattle): BattlefieldRecord {
  const { battlefield, width, height, neutral, buildings } = battle
  const regionCode = { 'owned-city': 'o', 'city-gap': 'g', 'locked-city': 'l', 'central-neutral': 'n', 'extra-neutral': 'e' } as const
  let tiles = ''
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = battlefield.cellAt({ x, y })!
      const side = 'city' in cell ? cell.city : cell.owner
      // Fixed-width region, owner or associated side, and terrain.
      tiles += regionCode[cell.region] + (side ?? '-') + terrainLetter(cell.terrain)
    }
  }
  return {
    width,
    height,
    separation: battlefield.neutral.w,
    generator: battle.cities[0].territory.map
      ? fullMapBattlefieldVersion(battle.cities[0].territory.map.version)
      : BATTLEFIELD_STREAM_VERSION,
    neutralGenerator: neutral.version,
    neutralSeed: neutral.seed,
    digest: contentFingerprint({ tiles, cities: battlefield.cities, neutral: battlefield.neutral, buildings }),
  }
}
