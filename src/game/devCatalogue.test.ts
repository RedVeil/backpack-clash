import { describe, expect, it } from 'vitest'
import { compactDevelopmentConfig } from '../config'
import { developmentConfig } from './devCatalogue'

describe('development catalogue entry', () => {
  it('leaves the shipped game on the default address', () => {
    expect(developmentConfig('')).toBeUndefined()
    expect(developmentConfig('?seed=1')).toBeUndefined()
    expect(developmentConfig('?catalogue=other')).toBeUndefined()
  })

  it('loads the compact legacy-square catalogue only when asked', () => {
    const config = developmentConfig('?catalogue=compact')
    expect(config).toEqual(compactDevelopmentConfig())
    expect(config?.territory).toEqual({ mode: 'legacy' })
    expect(config?.buildings.barracks.shape).toBe('cells')
  })
})
