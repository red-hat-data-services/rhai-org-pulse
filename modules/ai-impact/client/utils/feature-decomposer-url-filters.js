import {
  pickEnum,
  serializeSearch,
  syncHashRouteParams
} from './hash-route-url-sync.js'

/** Query keys for Feature Decomposer (`select` = strategy strat_id). */
export const DECOMPOSER_URL_KEYS = {
  timeWindow: 'fdTime',
  search: 'fdSearch',
  sort: 'fdSort',
  sortDir: 'fdSortDir'
}

export const DECOMPOSER_SORT_KEYS = ['strategy', 'title', 'epics', 'criticalPath', 'score', 'review']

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

  const sort = pickEnum(params[DECOMPOSER_URL_KEYS.sort], DECOMPOSER_SORT_KEYS, 'strategy')
  if (params[DECOMPOSER_URL_KEYS.sort] && params[DECOMPOSER_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort column is invalid.')
  }
  const sortDir = params[DECOMPOSER_URL_KEYS.sortDir] === 'desc' ? 'desc' : 'asc'

  return { timeWindow, search, sort, sortDir, error: errors.join(' ') }
}

/**
 * @param {{ timeWindow: string, search: string, sort: string, sortDir: string }} state
 */
export function buildFeatureDecomposerUrlPatch(state) {
  const sort = DECOMPOSER_SORT_KEYS.includes(state.sort) ? state.sort : 'strategy'
  const sortDir = state.sortDir === 'desc' ? 'desc' : 'asc'
  const defaultSort = sort === 'strategy' && sortDir === 'asc'

  return {
    [DECOMPOSER_URL_KEYS.timeWindow]: state.timeWindow !== 'month' ? state.timeWindow : undefined,
    [DECOMPOSER_URL_KEYS.search]: serializeSearch(state.search),
    [DECOMPOSER_URL_KEYS.sort]: defaultSort ? undefined : sort,
    [DECOMPOSER_URL_KEYS.sortDir]: defaultSort ? undefined : sortDir
  }
}

export { syncHashRouteParams as syncFeatureDecomposerUrlParams }