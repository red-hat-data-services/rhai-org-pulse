import { describe, it, expect, vi } from 'vitest'
import {
  DECOMPOSER_URL_KEYS,
  hydrateFeatureDecomposerFromParams,
  buildFeatureDecomposerUrlPatch,
  syncFeatureDecomposerUrlParams
} from '../../client/utils/feature-decomposer-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('feature-decomposer-url-filters', () => {
  it('round-trips search and all-time window', () => {
    const params = buildFeatureDecomposerUrlPatch({
      timeWindow: 'all',
      search: 'GenAI ',
      sort: 'score',
      sortDir: 'desc'
    })
    expect(params[DECOMPOSER_URL_KEYS.timeWindow]).toBe('all')
    const hydrated = hydrateFeatureDecomposerFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      timeWindow: 'all',
      search: 'GenAI ',
      sort: 'score',
      sortDir: 'desc',
      error: ''
    })
  })

  it('omits default month from URL patch', () => {
    const params = buildFeatureDecomposerUrlPatch({
      timeWindow: 'month',
      search: '',
      sort: 'strategy',
      sortDir: 'asc'
    })
    expect(params[DECOMPOSER_URL_KEYS.timeWindow]).toBeUndefined()
    expect(params[DECOMPOSER_URL_KEYS.sort]).toBeUndefined()
    expect(params[DECOMPOSER_URL_KEYS.sortDir]).toBeUndefined()
  })

  it('sync uses updateParams with push false', () => {
    const updateParams = vi.fn()
    syncFeatureDecomposerUrlParams({ updateParams }, { select: 'strat-1' })
    expect(updateParams).toHaveBeenCalledWith({ select: 'strat-1' }, { push: false })
  })
})