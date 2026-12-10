import { expect, it } from 'vitest'
import { reflectCell } from '../battlefield'
import { smallStartDevelopmentConfig } from '../config'
import { createProceduralRival, type ProceduralRivalProfile } from '../content/proceduralRivals'
import { attachParcel, commitParcels, enumeratePlacements } from '../territory'
import { generateParcel, TerritoryGenerationError } from '../territory/generate'
import { prepareBattle, type BattlePreparationFailure } from './battlePreparation'
import { createRng, deriveSeed, formatSeed } from './rng'
import { prepareRules } from './rules'

const PROFILES = ['economy', 'military', 'defensive', 'mixed'] as const satisfies readonly ProceduralRivalProfile[]

const SAMPLE_SIZE = 1600

it('measures preparation for a fixed sample of 1,600 procedural matchups', () => {
  const rules = prepareRules(smallStartDevelopmentConfig())
  const times: number[] = []
  const geometry: Record<string, number> = {}
  const separations: Record<string, number> = {}
  const fixtureFailures: Record<string, number> = {}
  const expansionFailures: Record<string, number> = {}
  const preparationFailures: Record<string, number> = {}
  const preparationFailureDetails: { seed: string; failure: BattlePreparationFailure }[] = []
  const warnings: Record<string, number> = {}
  const fixtureFailuresByProfile: Record<string, number> = {}
  const increment = (counts: Record<string, number>, key: string) => { counts[key] = (counts[key] ?? 0) + 1 }
  let successes = 0
  let expanded = 0
  let successfulExpansions = 0
  let unequalHeights = 0
  let swapped = 0
  const started = performance.now()

  for (let i = 0; i < SAMPLE_SIZE; i++) {
    const root = formatSeed(i)
    const leftProfile = PROFILES[i % PROFILES.length]
    const rightProfile = PROFILES[Math.floor(i / PROFILES.length) % PROFILES.length]
    const left = createProceduralRival(leftProfile, deriveSeed(root, 'player'), rules)
    const right = createProceduralRival(rightProfile, deriveSeed(root, 'opponent'), rules)
    if (!left.ok || !right.ok) {
      if (!left.ok) increment(fixtureFailuresByProfile, leftProfile)
      if (!right.ok) increment(fixtureFailuresByProfile, rightProfile)
      const codes = [left, right].map(result => result.ok ? 'ok' : result.code)
      increment(fixtureFailures, codes.join('/'))
      continue
    }

    let player = left.city
    const expand = i % 8 === 0
    if (expand) {
      let generated
      try {
        generated = generateParcel(createRng(deriveSeed(root, 'parcel')), rules.territory.procedural!.parcel)
      } catch (error) {
        if (!(error instanceof TerritoryGenerationError)) throw error
        increment(expansionFailures, error.code)
        continue
      }
      const { territory } = player
      const placement = enumeratePlacements(territory, generated.tiles, rules.territory.limits)[0]
      if (!placement) {
        increment(expansionFailures, 'no-legal-placement')
        continue
      }
      const attached = attachParcel(territory, { ...generated, ...placement, status: 'new' }, rules.territory.limits)
      if (!attached.ok) {
        increment(expansionFailures, attached.code)
        continue
      }
      player = { ...player, territory: commitParcels(attached.territory) }
      expanded++
    }

    const seed = deriveSeed(root, 'battle')
    const before = performance.now()
    const result = prepareBattle(player, right.city, rules, seed)
    times.push(performance.now() - before)
    if (i % 37 === 0) {
      const reverse = prepareBattle(right.city, player, rules, seed)
      if (!result.ok) expect(reverse).toMatchObject({ ok: false, code: result.code })
      else {
        if (!reverse.ok) throw new Error(reverse.message)
        const { battlefield, width, height } = result.context
        const mirrored = Array.from({ length: width * height }, (_, i) =>
          battlefield.terrainAtIndex(i - i % width + reflectCell(i % width, width)),
        )
        expect([reverse.context.width, reverse.context.height]).toEqual([width, height])
        expect(Array.from(mirrored.keys(), i => reverse.context.battlefield.terrainAtIndex(i))).toEqual(mirrored)
      }
      swapped++
    }
    if (!result.ok) {
      increment(preparationFailures, result.code === 'neutral-generation-failed' ? `${result.code}:${result.cause.code}` : result.code)
      preparationFailureDetails.push({ seed, failure: result })
      continue
    }
    const { context } = result
    if (context.mode !== 'procedural' || !context.neutral.connectivity.viable ||
        context.neutral.connectivity.outputsWithoutHeadquartersRoute?.length !== 0) {
      throw new Error(`Preparation violated the route contract for ${seed}.`)
    }
    successes++
    if (expand) successfulExpansions++
    if (context.battlefield.cities[0].localBounds.h !== context.battlefield.cities[1].localBounds.h) unequalHeights++
    increment(geometry, `${context.width}×${context.height}`)
    increment(separations, String(context.battlefield.neutral.w))
    for (const warning of context.deployment.warnings) increment(warnings, warning)
  }

  times.sort((a, b) => a - b)
  const p = (fraction: number) => Number(times[Math.ceil(times.length * fraction) - 1].toFixed(3))
  const orderedGeometry = Object.fromEntries(Object.entries(geometry).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })))
  console.log(JSON.stringify({
    attempted: SAMPLE_SIZE, preparationCalls: times.length, successes, expanded, successfulExpansions,
    unequalHeights, swapped, fixtureFailures, fixtureFailuresByProfile, expansionFailures, preparationFailures,
    preparationFailureDetails, geometry: orderedGeometry, separations, warnings,
    preparationMs: { p50: p(0.5), p95: p(0.95), max: p(1) },
    wallMs: Math.round(performance.now() - started),
  }, null, 2))
  expect(times.length).toBeGreaterThanOrEqual(1000)
  const excluded = [...Object.values(fixtureFailures), ...Object.values(expansionFailures)]
  expect(times.length + excluded.reduce((sum, count) => sum + count, 0)).toBe(SAMPLE_SIZE)
  expect(successes, `Battle preparation failures: ${JSON.stringify(preparationFailures)}`).toBe(times.length)
  expect(Object.keys(geometry).length).toBeGreaterThan(8)
  expect(successfulExpansions).toBeGreaterThan(0)
}, 240_000)
