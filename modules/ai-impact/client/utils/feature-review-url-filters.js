import {
  AI_IMPACT_TIME_WINDOWS,
  hydrateChartsExpandedFromParams,
  pickEnum,
  serializeAllOrValue,
  serializeSearch,
  syncHashRouteParams
} from './hash-route-url-sync.js'

/** Query keys for AI Impact Feature Review (`select` is used for cross-links). */
export const FEATURE_URL_KEYS = {
  timeWindow: 'frTime',
  search: 'frSearch',
  recommendation: 'frRec',
  priority: 'frPriority',
  humanReview: 'frHumanReview',
  sort: 'frSort',
  charts: 'frCharts'
}

export const FEATURE_REC_OPTIONS = ['all', 'approve', 'revise', 'reject']
export const FEATURE_HUMAN_REVIEW_OPTIONS = ['all', 'needs-review', 'awaiting-review', 'approved']
export const FEATURE_SORT_OPTIONS = ['default', 'score-low', 'score-high']

/** @param {Record<string, string>} params */
export function hydrateFeatureReviewFromParams(params = {}) {
  const errors = []

  const timeWindow = pickEnum(params[FEATURE_URL_KEYS.timeWindow], AI_IMPACT_TIME_WINDOWS, 'month')
  if (params[FEATURE_URL_KEYS.timeWindow] && params[FEATURE_URL_KEYS.timeWindow] !== timeWindow) {
    errors.push('Saved time window is invalid.')
  }

  let search = ''
  const searchParam = params[FEATURE_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, 256)
  }

  const recommendation = pickEnum(params[FEATURE_URL_KEYS.recommendation], FEATURE_REC_OPTIONS, 'all')
  if (params[FEATURE_URL_KEYS.recommendation] && params[FEATURE_URL_KEYS.recommendation] !== recommendation) {
    errors.push('Saved AI recommendation filter is invalid.')
  }

  let priority = 'all'
  const priorityParam = params[FEATURE_URL_KEYS.priority]
  if (typeof priorityParam === 'string' && priorityParam) {
    priority = priorityParam.slice(0, 256)
  }

  const humanReview = pickEnum(params[FEATURE_URL_KEYS.humanReview], FEATURE_HUMAN_REVIEW_OPTIONS, 'all')
  if (params[FEATURE_URL_KEYS.humanReview] && params[FEATURE_URL_KEYS.humanReview] !== humanReview) {
    errors.push('Saved human review filter is invalid.')
  }

  const sort = pickEnum(params[FEATURE_URL_KEYS.sort], FEATURE_SORT_OPTIONS, 'default')
  if (params[FEATURE_URL_KEYS.sort] && params[FEATURE_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort is invalid.')
  }

  const chartsExpanded = hydrateChartsExpandedFromParams(params, FEATURE_URL_KEYS.charts)

  return {
    timeWindow,
    search,
    recommendation,
    priority,
    humanReview,
    sort,
    chartsExpanded,
    error: errors.join(' ')
  }
}

/** @param {ReturnType<typeof hydrateFeatureReviewFromParams>} state */
export function buildFeatureReviewUrlPatch(state) {
  return {
    [FEATURE_URL_KEYS.timeWindow]: state.timeWindow !== 'month' ? state.timeWindow : undefined,
    [FEATURE_URL_KEYS.search]: serializeSearch(state.search),
    [FEATURE_URL_KEYS.recommendation]: state.recommendation !== 'all' ? state.recommendation : undefined,
    [FEATURE_URL_KEYS.priority]: serializeAllOrValue(state.priority),
    [FEATURE_URL_KEYS.humanReview]: state.humanReview !== 'all' ? state.humanReview : undefined,
    [FEATURE_URL_KEYS.sort]: state.sort !== 'default' ? state.sort : undefined,
    [FEATURE_URL_KEYS.charts]: state.chartsExpanded ? undefined : 'collapsed'
  }
}

export { syncHashRouteParams as syncFeatureReviewUrlParams }