/**
 * Query keys for Deliver → Release Blockers awareness table filters (hash route).
 * Use the `rb` prefix to avoid colliding with Deliver tab (`tab`) and Conforma (`team`).
 */
export const RELEASE_BLOCKERS_URL_KEYS = {
  releaseBlocker: 'rbBlocker',
  fixVersion: 'rbFixVersion',
  status: 'rbStatus',
  team: 'rbTeam',
  component: 'rbComponent'
}

export const RELEASE_BLOCKERS_RB_FILTER_OPTIONS = ['Approved', 'Rejected']

/** Continuous Improvement section (`BlockerAnalysisSection`) — `rba` prefix. */
export const RELEASE_BLOCKERS_ANALYSIS_URL_KEYS = {
  search: 'rbaSearch',
  release: 'rbaRelease',
  component: 'rbaComponent',
  outcome: 'rbaOutcome',
  view: 'rbaView',
  sort: 'rbaSort',
  sortDir: 'rbaSortDir'
}

export const RELEASE_BLOCKERS_ANALYSIS_SORT_KEYS = [
  'key',
  'summary',
  'components',
  'fixVersions',
  'proposedDate',
  'regression',
  'couldIdentifyEarlier',
  'earlyDetectionCategory',
  'releaseBlocker'
]

export const RELEASE_BLOCKERS_ANALYSIS_VIEW_OPTIONS = ['release', 'component']
export const RELEASE_BLOCKERS_ANALYSIS_OUTCOME_OPTIONS = ['Approved', 'Rejected']

const MAX_STRING_LEN = 256

function readOptionalString(params, key) {
  const raw = params[key]
  if (typeof raw !== 'string' || !raw) return ''
  return raw.slice(0, MAX_STRING_LEN)
}

/** @param {Record<string, string>} params */
export function hydrateReleaseBlockersFromParams(params = {}) {
  const errors = []

  const releaseBlocker = readOptionalString(params, RELEASE_BLOCKERS_URL_KEYS.releaseBlocker)
  if (releaseBlocker && !RELEASE_BLOCKERS_RB_FILTER_OPTIONS.includes(releaseBlocker)) {
    errors.push('Saved release blocker filter is invalid.')
  }

  return {
    releaseBlocker: releaseBlocker && RELEASE_BLOCKERS_RB_FILTER_OPTIONS.includes(releaseBlocker)
      ? releaseBlocker
      : '',
    fixVersion: readOptionalString(params, RELEASE_BLOCKERS_URL_KEYS.fixVersion),
    status: readOptionalString(params, RELEASE_BLOCKERS_URL_KEYS.status),
    team: readOptionalString(params, RELEASE_BLOCKERS_URL_KEYS.team),
    component: readOptionalString(params, RELEASE_BLOCKERS_URL_KEYS.component),
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   releaseBlocker: string,
 *   fixVersion: string,
 *   status: string,
 *   team: string,
 *   component: string,
 * }} state
 */
export function buildReleaseBlockersUrlPatch(state) {
  const patch = {}
  for (const [field, key] of Object.entries(RELEASE_BLOCKERS_URL_KEYS)) {
    const value = state[field]
    patch[key] = typeof value === 'string' && value.length ? value.slice(0, MAX_STRING_LEN) : undefined
  }
  return patch
}

/** @param {Record<string, string>} params */
export function hydrateReleaseBlockersAnalysisFromParams(params = {}) {
  const errors = []

  let search = ''
  const searchParam = params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, MAX_STRING_LEN)
  }

  const release = readOptionalString(params, RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.release)
  const component = readOptionalString(params, RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.component)

  let outcome = readOptionalString(params, RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.outcome)
  if (outcome && !RELEASE_BLOCKERS_ANALYSIS_OUTCOME_OPTIONS.includes(outcome)) {
    errors.push('Saved analysis outcome filter is invalid.')
    outcome = ''
  }

  const view = RELEASE_BLOCKERS_ANALYSIS_VIEW_OPTIONS.includes(params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.view])
    ? params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.view]
    : 'release'
  if (params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.view] && params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.view] !== view) {
    errors.push('Saved analysis view is invalid.')
  }

  const sort = RELEASE_BLOCKERS_ANALYSIS_SORT_KEYS.includes(params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sort])
    ? params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sort]
    : ''
  if (params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sort] && params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sort] !== sort) {
    errors.push('Saved analysis sort column is invalid.')
  }
  const sortDir = params[RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sortDir] === 'asc' ? 'asc' : 'desc'

  return {
    search,
    release,
    component,
    outcome: RELEASE_BLOCKERS_ANALYSIS_OUTCOME_OPTIONS.includes(outcome) ? outcome : '',
    view,
    sort,
    sortDir,
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   search: string,
 *   release: string,
 *   component: string,
 *   outcome: string,
 *   view: string,
 *   sort: string,
 *   sortDir: string,
 * }} state
 */
export function buildReleaseBlockersAnalysisUrlPatch(state) {
  const view = RELEASE_BLOCKERS_ANALYSIS_VIEW_OPTIONS.includes(state.view) ? state.view : 'release'
  const sort = RELEASE_BLOCKERS_ANALYSIS_SORT_KEYS.includes(state.sort) ? state.sort : ''
  const sortDir = state.sortDir === 'asc' ? 'asc' : 'desc'

  return {
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.search]: serializeOptionalSearch(state.search),
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.release]: serializeOptionalSearch(state.release),
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.component]: serializeOptionalSearch(state.component),
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.outcome]: RELEASE_BLOCKERS_ANALYSIS_OUTCOME_OPTIONS.includes(state.outcome)
      ? state.outcome
      : undefined,
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.view]: view !== 'release' ? view : undefined,
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sort]: sort || undefined,
    [RELEASE_BLOCKERS_ANALYSIS_URL_KEYS.sortDir]: sort ? sortDir : undefined
  }
}

function serializeOptionalSearch(value) {
  if (typeof value !== 'string' || !value.length) return undefined
  return value.slice(0, MAX_STRING_LEN)
}

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncReleaseBlockersUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}