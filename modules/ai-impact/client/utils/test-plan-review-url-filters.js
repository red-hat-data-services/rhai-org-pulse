import {
  AI_IMPACT_TIME_WINDOWS,
  hydrateChartsExpandedFromParams,
  pickEnum,
  serializeSearch,
  syncHashRouteParams
} from './hash-route-url-sync.js'

/** Query keys for AI Impact Test Plan Review (`select` is used for cross-links). */
export const TEST_PLAN_URL_KEYS = {
  timeWindow: 'tpTime',
  search: 'tpSearch',
  verdict: 'tpVerdict',
  sort: 'tpSort',
  charts: 'tpCharts'
}

export const TEST_PLAN_VERDICT_OPTIONS = ['all', 'Ready', 'Revise', 'Rework']
export const TEST_PLAN_SORT_OPTIONS = ['default', 'score-low', 'score-high']

/** @param {Record<string, string>} params */
export function hydrateTestPlanReviewFromParams(params = {}) {
  const errors = []

  const timeWindow = pickEnum(params[TEST_PLAN_URL_KEYS.timeWindow], AI_IMPACT_TIME_WINDOWS, 'month')
  if (params[TEST_PLAN_URL_KEYS.timeWindow] && params[TEST_PLAN_URL_KEYS.timeWindow] !== timeWindow) {
    errors.push('Saved time window is invalid.')
  }

  let search = ''
  const searchParam = params[TEST_PLAN_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, 256)
  }

  const verdict = pickEnum(params[TEST_PLAN_URL_KEYS.verdict], TEST_PLAN_VERDICT_OPTIONS, 'all')
  if (params[TEST_PLAN_URL_KEYS.verdict] && params[TEST_PLAN_URL_KEYS.verdict] !== verdict) {
    errors.push('Saved verdict filter is invalid.')
  }

  const sort = pickEnum(params[TEST_PLAN_URL_KEYS.sort], TEST_PLAN_SORT_OPTIONS, 'default')
  if (params[TEST_PLAN_URL_KEYS.sort] && params[TEST_PLAN_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort is invalid.')
  }

  const chartsExpanded = hydrateChartsExpandedFromParams(params, TEST_PLAN_URL_KEYS.charts)

  return {
    timeWindow,
    search,
    verdict,
    sort,
    chartsExpanded,
    error: errors.join(' ')
  }
}

/** @param {ReturnType<typeof hydrateTestPlanReviewFromParams>} state */
export function buildTestPlanReviewUrlPatch(state) {
  return {
    [TEST_PLAN_URL_KEYS.timeWindow]: state.timeWindow !== 'month' ? state.timeWindow : undefined,
    [TEST_PLAN_URL_KEYS.search]: serializeSearch(state.search),
    [TEST_PLAN_URL_KEYS.verdict]: state.verdict !== 'all' ? state.verdict : undefined,
    [TEST_PLAN_URL_KEYS.sort]: state.sort !== 'default' ? state.sort : undefined,
    [TEST_PLAN_URL_KEYS.charts]: state.chartsExpanded ? undefined : 'collapsed'
  }
}

export { syncHashRouteParams as syncTestPlanReviewUrlParams }