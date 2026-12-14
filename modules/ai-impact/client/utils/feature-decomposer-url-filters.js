import {
  pickEnum,
  serializeSearch,
  syncHashRouteParams
} from './hash-route-url-sync.js'

/** Query keys for Feature Decomposer (`select` = strategy strat_id). */
export const DECOMPOSER_URL_KEYS = {
  timeWindow: 'fdTime',
  search: 'fdSearch'
}

export const DECOMPOSER_TIME_OPTIONS = ['all', 'week', 'month', '3months']

/** @param {Record<string, string>} params */
export function hydrateFeatureDecomposerFromParams(params = {}) {
  const errors = []

  const timeWindow = pickEnum(params[DECOMPOSER_URL_KEYS.timeWindow], DECOMPOSER_TIME_OPTIONS, 'month')
  if (params[DECOMPOSER_URL_KEYS.timeWindow] && params[DECOMPOSER_URL_KEYS.timeWindow] !== timeWindow) {
    errors.push('Saved time window is invalid.')
  }

  let search = ''
  const searchParam = params[DECOMPOSER_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, 256)
  }

  return { timeWindow, search, error: errors.join(' ') }
}

/**
 * @param {{ timeWindow: string, search: string }} state
 */
export function buildFeatureDecomposerUrlPatch(state) {
  return {
    [DECOMPOSER_URL_KEYS.timeWindow]: state.timeWindow !== 'month' ? state.timeWindow : undefined,
    [DECOMPOSER_URL_KEYS.search]: serializeSearch(state.search)
  }
}

export { syncHashRouteParams as syncFeatureDecomposerUrlParams }