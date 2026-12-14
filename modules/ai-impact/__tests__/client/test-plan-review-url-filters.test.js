import { describe, it, expect, vi } from 'vitest'
import {
  TEST_PLAN_URL_KEYS,
  hydrateTestPlanReviewFromParams,
  buildTestPlanReviewUrlPatch,
  syncTestPlanReviewUrlParams
} from '../../client/utils/test-plan-review-url-filters.js'

const defaults = {
  timeWindow: 'month',
  search: '',
  verdict: 'all',
  sort: 'default',
  chartsExpanded: true
}

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('test-plan-review-url-filters', () => {
  it('round-trips filter state including verdict casing', () => {
    const params = buildTestPlanReviewUrlPatch({
      ...defaults,
      search: 'plan',
      verdict: 'Ready',
      sort: 'score-low'
    })
    const hydrated = hydrateTestPlanReviewFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      search: 'plan',
      verdict: 'Ready',
      sort: 'score-low',
      error: ''
    })
  })

  it('clears omitted keys via sync', () => {
    const updateParams = vi.fn()
    syncTestPlanReviewUrlParams({ updateParams }, buildTestPlanReviewUrlPatch(defaults))
    expect(updateParams).toHaveBeenCalledWith(
      expect.objectContaining({ [TEST_PLAN_URL_KEYS.verdict]: undefined }),
      { push: false }
    )
  })
})