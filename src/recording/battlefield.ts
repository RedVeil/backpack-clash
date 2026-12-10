import { contentFingerprint, type BattlefieldRecord } from '../snapshot'
import { BATTLEFIELD_STREAM_VERSION, type ProceduralBattle } from '../sim/battlePreparation'

export function recordBattlefield(battle: ProceduralBattle): BattlefieldRecord {
  const { battlefield, width, height, neutral, buildings } = battle
  const regionCode = { 'owned-city': 'o', 'city-gap': 'g', 'central-neutral': 'n', 'extra-neutral': 'e' } as const
  let tiles = ''
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = battlefield.cellAt({ x, y })!
      const side = 'city' in cell ? cell.city : cell.owner
      tiles += regionCode[cell.region] + (side ?? '-') + cell.terrain[0]
    }
  }
  return {
    width,
    height,
    separation: battlefield.neutral.w,
    generator: BATTLEFIELD_STREAM_VERSION,
    neutralGenerator: neutral.version,
    neutralSeed: neutral.seed,
    digest: contentFingerprint({ tiles, cities: battlefield.cities, neutral: battlefield.neutral, buildings }),
  }
}
