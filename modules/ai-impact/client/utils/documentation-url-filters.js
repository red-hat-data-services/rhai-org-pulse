import {
  pickEnum,
  serializeAllOrValue,
  serializeSearch,
  syncHashRouteParams
} from './hash-route-url-sync.js'

/** Query keys for Documentation (`highlight` = issue key from cross-links). */
export const DOCUMENTATION_URL_KEYS = {
  search: 'docSearch',
  docFilter: 'docFilter',
  sort: 'docSort',
  sortDir: 'docSortDir',
  completedSort: 'docCompletedSort',
  completedSortDir: 'docCompletedSortDir'
}

export const DOCUMENTATION_FILTER_OPTIONS = ['all', 'contributed', 'skipped', 'not-contributed']

export const DOCUMENTATION_READY_SORT_KEYS = ['key', 'summary', 'status', 'aiGenerated', 'ccsEpic', 'mrLinks']
export const DOCUMENTATION_COMPLETED_SORT_KEYS = ['key', 'summary', 'status', 'ccsEpic', 'mrLinks']

/** @param {Record<string, string>} params */
export function hydrateDocumentationFromParams(params = {}) {
  const errors = []

  let search = ''
  const searchParam = params[DOCUMENTATION_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, 256)
  }

  const docFilter = pickEnum(
    params[DOCUMENTATION_URL_KEYS.docFilter],
    DOCUMENTATION_FILTER_OPTIONS,
    'all'
  )
  if (params[DOCUMENTATION_URL_KEYS.docFilter] && params[DOCUMENTATION_URL_KEYS.docFilter] !== docFilter) {
    errors.push('Saved documentation filter is invalid.')
  }

  const sort = pickEnum(params[DOCUMENTATION_URL_KEYS.sort], DOCUMENTATION_READY_SORT_KEYS, 'aiGenerated')
  if (params[DOCUMENTATION_URL_KEYS.sort] && params[DOCUMENTATION_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort column is invalid.')
  }
  const sortDir = params[DOCUMENTATION_URL_KEYS.sortDir] === 'desc' ? 'desc' : 'asc'

  const completedSort = pickEnum(
    params[DOCUMENTATION_URL_KEYS.completedSort],
    DOCUMENTATION_COMPLETED_SORT_KEYS,
    'key'
  )
  if (params[DOCUMENTATION_URL_KEYS.completedSort] && params[DOCUMENTATION_URL_KEYS.completedSort] !== completedSort) {
    errors.push('Saved completed-table sort column is invalid.')
  }
  const completedSortDir = params[DOCUMENTATION_URL_KEYS.completedSortDir] === 'desc' ? 'desc' : 'asc'

  return {
    search,
    docFilter,
    sort,
    sortDir,
    completedSort,
    completedSortDir,
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   search: string,
 *   docFilter: string,
 *   sort: string,
 *   sortDir: string,
 *   completedSort: string,
 *   completedSortDir: string,
 * }} state
 */
export function buildDocumentationUrlPatch(state) {
  const sort = DOCUMENTATION_READY_SORT_KEYS.includes(state.sort) ? state.sort : 'aiGenerated'
  const sortDir = state.sortDir === 'desc' ? 'desc' : 'asc'
  const defaultReadySort = sort === 'aiGenerated' && sortDir === 'asc'

  const completedSort = DOCUMENTATION_COMPLETED_SORT_KEYS.includes(state.completedSort)
    ? state.completedSort
    : 'key'
  const completedSortDir = state.completedSortDir === 'desc' ? 'desc' : 'asc'
  const defaultCompletedSort = completedSort === 'key' && completedSortDir === 'asc'

  return {
    [DOCUMENTATION_URL_KEYS.search]: serializeSearch(state.search),
    [DOCUMENTATION_URL_KEYS.docFilter]: serializeAllOrValue(state.docFilter),
    [DOCUMENTATION_URL_KEYS.sort]: defaultReadySort ? undefined : sort,
    [DOCUMENTATION_URL_KEYS.sortDir]: defaultReadySort ? undefined : sortDir,
    [DOCUMENTATION_URL_KEYS.completedSort]: defaultCompletedSort ? undefined : completedSort,
    [DOCUMENTATION_URL_KEYS.completedSortDir]: defaultCompletedSort ? undefined : completedSortDir
  }
}

export { syncHashRouteParams as syncDocumentationUrlParams }