import { describe, it, expect } from 'vitest'
import {
  ONBOARDING_URL_KEYS,
  parseOnboardingJsonArrayParam,
  hydrateTableFiltersFromParams,
  hydrateScopeVersionsFromParams,
  buildTableFilterUrlPatch,
  buildScopeVersionsUrlPatch,
  buildChartsUrlPatch,
  hydrateChartsExpandedFromParams
} from '../../client/utils/component-onboarding-url-filters.js'

const allowed = {
  statusOptions: ['completed', 'in-progress', 'in_queue'],
  activityOptions: ['onboarding', 'offboarding'],
  productOptions: ['all', 'RHOAI', 'ODH']
}

describe('component-onboarding-url-filters', () => {
  it('round-trips status and version filters through URL patch helpers', () => {
    const params = buildTableFilterUrlPatch({
      search: 'widget',
      status: ['in-progress', 'in_queue'],
      activity: ['onboarding'],
      product: 'RHOAI',
      versions: ['3.7.EA1'],
      sort: 'days',
      sortDir: 'asc',
      highlight: 'RHOAIENG-1'
    })
    const hydrated = hydrateTableFiltersFromParams(
      Object.fromEntries(Object.entries(params).map(([key, value]) => [key, value || undefined])),
      allowed
    )
    expect(hydrated).toMatchObject({
      search: 'widget',
      status: ['in-progress', 'in_queue'],
      activity: ['onboarding'],
      product: 'RHOAI',
      versions: ['3.7.EA1'],
      sort: 'days',
      sortDir: 'asc',
      highlight: 'RHOAIENG-1',
      error: ''
    })
  })

  it('round-trips charts expanded state', () => {
    expect(buildChartsUrlPatch(true)).toEqual({ coCharts: '' })
    expect(buildChartsUrlPatch(false)).toEqual({ coCharts: 'collapsed' })
    expect(hydrateChartsExpandedFromParams({ coCharts: 'collapsed' })).toBe(false)
  })

  it('rejects invalid JSON array params', () => {
    expect(parseOnboardingJsonArrayParam('not-json')).toBeNull()
    expect(hydrateScopeVersionsFromParams({ [ONBOARDING_URL_KEYS.scopeVersions]: '[' })).toMatchObject({
      versions: [],
      error: expect.stringContaining('invalid')
    })
  })

  it('clears optional fields in patches when filters are empty', () => {
    expect(buildScopeVersionsUrlPatch([])).toEqual({ [ONBOARDING_URL_KEYS.scopeVersions]: '' })
    expect(buildTableFilterUrlPatch({
      search: '',
      status: [],
      activity: [],
      product: 'all',
      versions: [],
      sort: 'created',
      sortDir: 'desc',
      highlight: ''
    })).toEqual({
      [ONBOARDING_URL_KEYS.search]: '',
      [ONBOARDING_URL_KEYS.status]: '',
      [ONBOARDING_URL_KEYS.activity]: '',
      [ONBOARDING_URL_KEYS.product]: '',
      [ONBOARDING_URL_KEYS.versions]: '',
      [ONBOARDING_URL_KEYS.sort]: '',
      [ONBOARDING_URL_KEYS.sortDir]: '',
      highlight: ''
    })
  })
})