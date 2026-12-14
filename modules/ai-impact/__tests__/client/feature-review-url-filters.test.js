import { describe, it, expect, vi } from 'vitest'
import {
  FEATURE_URL_KEYS,
  hydrateFeatureReviewFromParams,
  buildFeatureReviewUrlPatch,
  syncFeatureReviewUrlParams
} from '../../client/utils/feature-review-url-filters.js'

const defaults = {
  timeWindow: 'month',
  search: '',
  recommendation: 'all',
  priority: 'all',
  humanReview: 'all',
  sort: 'default',
  chartsExpanded: true
}

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('feature-review-url-filters', () => {
  it('round-trips filter state', () => {
    const params = buildFeatureReviewUrlPatch({
      ...defaults,
      timeWindow: 'week',
      search: 'RHAI-1',
      recommendation: 'approve',
      humanReview: 'needs-review',
      sort: 'score-high',
      chartsExpanded: false
    })
    const hydrated = hydrateFeatureReviewFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      timeWindow: 'week',
      search: 'RHAI-1',
      recommendation: 'approve',
      humanReview: 'needs-review',
      sort: 'score-high',
      chartsExpanded: false,
      error: ''
    })
  })

  it('clears omitted keys via sync', () => {
    const updateParams = vi.fn()
    syncFeatureReviewUrlParams({ updateParams }, buildFeatureReviewUrlPatch(defaults))
    expect(updateParams).toHaveBeenCalledWith(
      expect.objectContaining({
        [FEATURE_URL_KEYS.timeWindow]: undefined,
        [FEATURE_URL_KEYS.search]: undefined
      }),
      { push: false }
    )
  })
})