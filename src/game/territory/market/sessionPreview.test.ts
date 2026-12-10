import { describe, expect, it } from 'vitest'
import { createTerritoryFixture, placementForOffer } from '../fixtures'
import { evaluateCommand } from '../../../sim/commands'
import { evaluateSession, placementKey, type OfferSession } from './sessionPreview'

describe('sessionPreview', () => {
  it('keys placements by offer, tile and rotation', () => {
    const a: OfferSession = { kind: 'offer', offerId: 'offer-0', x: 1, y: 2, rot: 0 }
    const b: OfferSession = { ...a, x: 1, y: 3 }
    expect(placementKey(a)).not.toBe(placementKey(b))
  })

  it('evaluates buy placement through the shared command path', () => {
    const run = createTerritoryFixture('small')
    const offer = run.market.state.offers[0]!
    const place = placementForOffer(run, offer.id)
    const session: OfferSession = { kind: 'offer', offerId: offer.id, ...place }
    const context = {
      run,
      evaluate: (command: Parameters<typeof evaluateCommand>[1]) => evaluateCommand(run, command),
    }
    const preview = evaluateSession(context, session)
    expect(preview).not.toBeNull()
    expect(preview!.footprint?.length).toBeGreaterThan(0)
  })
})