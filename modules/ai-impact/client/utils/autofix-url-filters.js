import {
  parseJsonArrayParam,
  pickEnum,
  serializeAllOrValue,
  serializeJsonArray,
  serializeSearch,
  syncHashRouteParams
} from './hash-route-url-sync.js'

export const AUTOFIX_URL_KEYS = {
  timeWindow: 'afTime',
  search: 'afSearch',
  state: 'afState',
  status: 'afStatus',
  project: 'afProject',
  issueType: 'afIssueType',
  component: 'afComponent',
  sort: 'afSort',
  sortDir: 'afSortDir'
}

export const AUTOFIX_SORT_KEYS = ['key', 'summary', 'status', 'state', 'effort', 'component', 'created']

export const AUTOFIX_TIME_OPTIONS = [
  'week',
  'lastWeek',
  'last7',
  'month',
  'lastMonth',
  'last30',
  'last90',
  'last180',
  'all'
]

export const AUTOFIX_PIPELINE_STATES = [
  'triage-pending',
  'triage-missing-info',
  'triage-not-fixable',
  'triage-stale',
  'triage-external',
  'triage-security-review',
  'autofix-ready',
  'autofix-pending',
  'autofix-review',
  'autofix-ci-failing',
  'autofix-merged',
  'autofix-rejected',
  'autofix-max-retries',
  'autofix-blocked',
  'autofix-stale'
]

function filterAllowed(values, allowed) {
  if (!values.length) return []
  const set = new Set(allowed)
  return values.filter((value) => set.has(value))
}

/** @param {Record<string, string>} params */
export function hydrateAutofixTimeFromParams(params = {}) {
  const errors = []
  const timeWindow = pickEnum(params[AUTOFIX_URL_KEYS.timeWindow], AUTOFIX_TIME_OPTIONS, 'month')
  if (params[AUTOFIX_URL_KEYS.timeWindow] && params[AUTOFIX_URL_KEYS.timeWindow] !== timeWindow) {
    errors.push('Saved time window is invalid.')
  }
  return { timeWindow, error: errors.join(' ') }
}

/** @param {string} timeWindow */
export function buildAutofixTimeUrlPatch(timeWindow) {
  return {
    [AUTOFIX_URL_KEYS.timeWindow]: timeWindow !== 'month' ? timeWindow : undefined
  }
}

/** @param {Record<string, string>} params */
export function hydrateAutofixTableFromParams(params = {}) {
  const errors = []

  let search = ''
  const searchParam = params[AUTOFIX_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, 256)
  }

  let stateParsed = parseJsonArrayParam(params[AUTOFIX_URL_KEYS.state])
  if (params[AUTOFIX_URL_KEYS.state] && stateParsed === null) {
    errors.push('Saved pipeline state filters are invalid.')
    stateParsed = []
  }
  const stateFilter = filterAllowed(stateParsed ?? [], AUTOFIX_PIPELINE_STATES)

  let statusParsed = parseJsonArrayParam(params[AUTOFIX_URL_KEYS.status])
  if (params[AUTOFIX_URL_KEYS.status] && statusParsed === null) {
    errors.push('Saved status filters are invalid.')
    statusParsed = []
  }
  const statusFilter = statusParsed ?? []

  let project = 'all'
  const projectParam = params[AUTOFIX_URL_KEYS.project]
  if (typeof projectParam === 'string' && projectParam) {
    project = projectParam.slice(0, 256)
  }

  let issueType = 'all'
  const issueTypeParam = params[AUTOFIX_URL_KEYS.issueType]
  if (typeof issueTypeParam === 'string' && issueTypeParam) {
    issueType = issueTypeParam.slice(0, 256)
  }

  let component = 'all'
  const componentParam = params[AUTOFIX_URL_KEYS.component]
  if (typeof componentParam === 'string' && componentParam) {
    component = componentParam.slice(0, 256)
  }

  const sort = pickEnum(params[AUTOFIX_URL_KEYS.sort], AUTOFIX_SORT_KEYS, 'created')
  if (params[AUTOFIX_URL_KEYS.sort] && params[AUTOFIX_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort column is invalid.')
  }
  const sortDir = params[AUTOFIX_URL_KEYS.sortDir] === 'asc' ? 'asc' : 'desc'

  return {
    search,
    stateFilter,
    statusFilter,
    project,
    issueType,
    component,
    sort,
    sortDir,
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   search: string,
 *   stateFilter: string[],
 *   statusFilter: string[],
 *   project: string,
 *   issueType: string,
 *   component: string,
 *   sort: string,
 *   sortDir: string,
 * }} state
 */
export function buildAutofixTableUrlPatch(state) {
  const sort = AUTOFIX_SORT_KEYS.includes(state.sort) ? state.sort : 'created'
  const sortDir = state.sortDir === 'asc' ? 'asc' : 'desc'
  const defaultSort = sort === 'created' && sortDir === 'desc'

  return {
    [AUTOFIX_URL_KEYS.search]: serializeSearch(state.search),
    [AUTOFIX_URL_KEYS.state]: serializeJsonArray(state.stateFilter),
    [AUTOFIX_URL_KEYS.status]: serializeJsonArray(state.statusFilter),
    [AUTOFIX_URL_KEYS.project]: serializeAllOrValue(state.project),
    [AUTOFIX_URL_KEYS.issueType]: serializeAllOrValue(state.issueType),
    [AUTOFIX_URL_KEYS.component]: serializeAllOrValue(state.component),
    [AUTOFIX_URL_KEYS.sort]: defaultSort ? undefined : sort,
    [AUTOFIX_URL_KEYS.sortDir]: defaultSort ? undefined : sortDir
  }
}

export { syncHashRouteParams as syncAutofixUrlParams }