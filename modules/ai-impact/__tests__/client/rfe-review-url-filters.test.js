import { describe, it, expect, vi } from 'vitest'
import {
  RFE_URL_KEYS,
  hydrateRfeReviewFromParams,
  buildRfeReviewUrlPatch,
  syncRfeReviewUrlParams
} from '../../client/utils/rfe-review-url-filters.js'

const defaults = {
  timeWindow: 'month',
  aiInvolvement: 'all',
  search: '',
  passFail: 'all',
  priority: 'all',
  status: 'all',
  sort: 'default',
  chartsExpanded: true
}

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('rfe-review-url-filters', () => {
  it('round-trips filter state through URL patch helpers', () => {
    const params = buildRfeReviewUrlPatch({
      ...defaults,
      timeWindow: 'week',
      aiInvolvement: 'both',
      search: 'RHAI-1',
      passFail: 'pass',
      priority: 'Major',
      status: 'In Progress',
      sort: 'score-desc',
      chartsExpanded: false
    })
    const hydrated = hydrateRfeReviewFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      timeWindow: 'week',
      aiInvolvement: 'both',
      search: 'RHAI-1',
      passFail: 'pass',
      priority: 'Major',
      status: 'In Progress',
      sort: 'score-desc',
      chartsExpanded: false,
      error: ''
    })
  })

  it('preserves trailing spaces in search while syncing to the URL', () => {
    const params = buildRfeReviewUrlPatch({ ...defaults, search: 'feature ' })
    expect(params[RFE_URL_KEYS.search]).toBe('feature ')
    const hydrated = hydrateRfeReviewFromParams(patchEntries(params))
    expect(hydrated.search).toBe('feature ')
  })

  it('drops cleared params as undefined for updateParams', () => {
    const updateParams = vi.fn()
    syncRfeReviewUrlParams({ updateParams }, buildRfeReviewUrlPatch(defaults))
    expect(updateParams).toHaveBeenCalledWith(
      expect.objectContaining({
        [RFE_URL_KEYS.timeWindow]: undefined,
        [RFE_URL_KEYS.search]: undefined,
        [RFE_URL_KEYS.charts]: undefined
      }),
      { push: false }
    )
  })
})