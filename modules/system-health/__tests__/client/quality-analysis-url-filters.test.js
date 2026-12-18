import { describe, it, expect } from 'vitest'
import {
  buildQualityAnalysisUrlPatch,
  hydrateQualityAnalysisFromParams,
  hasQualityAnalysisFilterUrlParams,
  QUALITY_ANALYSIS_URL_KEYS,
} from '../../client/utils/quality-analysis-url-filters.js'

describe('quality-analysis-url-filters', () => {
  it('detects filter params', () => {
    expect(hasQualityAnalysisFilterUrlParams({ report: 'foo' })).toBe(false)
    expect(hasQualityAnalysisFilterUrlParams({ [QUALITY_ANALYSIS_URL_KEYS.tier]: 'upstream' })).toBe(true)
  })

  it('hydrates tier and component', () => {
    const state = hydrateQualityAnalysisFromParams({
      [QUALITY_ANALYSIS_URL_KEYS.tier]: 'midstream',
      [QUALITY_ANALYSIS_URL_KEYS.component]: 'Model Serving',
    })
    expect(state.tier).toBe('midstream')
    expect(state.component).toBe('Model Serving')
  })

  it('builds patch omitting defaults', () => {
    expect(
      buildQualityAnalysisUrlPatch({ tier: 'all', component: 'all' })
    ).toEqual({
      [QUALITY_ANALYSIS_URL_KEYS.tier]: undefined,
      [QUALITY_ANALYSIS_URL_KEYS.component]: undefined,
    })
    expect(
      buildQualityAnalysisUrlPatch({ tier: 'upstream', component: 'Dashboard' })
    ).toEqual({
      [QUALITY_ANALYSIS_URL_KEYS.tier]: 'upstream',
      [QUALITY_ANALYSIS_URL_KEYS.component]: 'Dashboard',
    })
  })
})