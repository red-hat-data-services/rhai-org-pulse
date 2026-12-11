import { describe, it, expect, vi } from 'vitest'
import {
  ONBOARDING_URL_KEYS,
  ONBOARDING_HIGHLIGHT_PARAM,
  parseOnboardingJsonArrayParam,
  hydrateTableFiltersFromParams,
  hydrateScopeVersionsFromParams,
  buildTableFilterUrlPatch,
  buildScopeVersionsUrlPatch,
  buildChartsUrlPatch,
  hydrateChartsExpandedFromParams,
  syncOnboardingUrlParams
} from '../../client/utils/component-onboarding-url-filters.js'

const allowed = {
  statusOptions: ['completed', 'in-progress', 'in_queue'],
  activityOptions: ['onboarding', 'offboarding'],
  productOptions: ['all', 'RHOAI', 'ODH']
}

const emptyTableState = {
  search: '',
  status: [],
  activity: [],
  product: 'all',
  versions: [],
  sort: 'created',
  sortDir: 'desc',
  highlight: ''
}

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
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
    const hydrated = hydrateTableFiltersFromParams(patchEntries(params), allowed)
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

  it('preserves trailing spaces in search while syncing to the URL', () => {
    const params = buildTableFilterUrlPatch({ ...emptyTableState, search: 'model ' })
    expect(params[ONBOARDING_URL_KEYS.search]).toBe('model ')
    const hydrated = hydrateTableFiltersFromParams(patchEntries(params), allowed)
    expect(hydrated.search).toBe('model ')
  })

  it('round-trips charts expanded state', () => {
    expect(buildChartsUrlPatch(true)).toEqual({ [ONBOARDING_URL_KEYS.charts]: undefined })
    expect(buildChartsUrlPatch(false)).toEqual({ [ONBOARDING_URL_KEYS.charts]: 'collapsed' })
    expect(hydrateChartsExpandedFromParams({ coCharts: 'collapsed' })).toBe(false)
  })

  it('rejects invalid JSON array params and reports combined errors', () => {
    expect(parseOnboardingJsonArrayParam('not-json')).toBeNull()
    expect(hydrateScopeVersionsFromParams({ [ONBOARDING_URL_KEYS.scopeVersions]: '[' })).toMatchObject({
      versions: [],
      error: expect.stringContaining('invalid')
    })
    const hydrated = hydrateTableFiltersFromParams({
      [ONBOARDING_URL_KEYS.status]: '[bad',
      [ONBOARDING_URL_KEYS.activity]: '[bad'
    }, allowed)
    expect(hydrated.error).toContain('status')
    expect(hydrated.error).toContain('activity')
  })

  it('omits cleared filter keys when syncing to navigation', () => {
    const updateParams = vi.fn()
    syncOnboardingUrlParams({ updateParams }, buildTableFilterUrlPatch(emptyTableState))
    expect(updateParams).toHaveBeenCalledWith(
      {
        [ONBOARDING_URL_KEYS.search]: undefined,
        [ONBOARDING_URL_KEYS.status]: undefined,
        [ONBOARDING_URL_KEYS.activity]: undefined,
        [ONBOARDING_URL_KEYS.product]: undefined,
        [ONBOARDING_URL_KEYS.versions]: undefined,
        [ONBOARDING_URL_KEYS.sort]: undefined,
        [ONBOARDING_URL_KEYS.sortDir]: undefined,
        [ONBOARDING_HIGHLIGHT_PARAM]: undefined
      },
      { push: false }
    )
    expect(buildScopeVersionsUrlPatch([])).toEqual({ [ONBOARDING_URL_KEYS.scopeVersions]: undefined })
  })
})