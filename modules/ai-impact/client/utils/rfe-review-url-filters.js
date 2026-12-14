/**
 * Query keys for AI Impact RFE Review view state (hash route search params).
 *
 * Cross-links use `select` (RFE issue key) — not owned by this helper.
 */
export const RFE_URL_KEYS = {
  timeWindow: 'rfeTime',
  aiInvolvement: 'rfeAi',
  search: 'rfeSearch',
  passFail: 'rfePassFail',
  priority: 'rfePriority',
  status: 'rfeStatus',
  sort: 'rfeSort',
  charts: 'rfeCharts'
}

export const RFE_TIME_WINDOWS = ['week', 'month', '3months']
export const RFE_AI_OPTIONS = ['all', 'both', 'created', 'revised', 'none']
export const RFE_PASS_FAIL_OPTIONS = ['all', 'pass', 'fail', 'unassessed']
export const RFE_SORT_OPTIONS = ['default', 'score-asc', 'score-desc']

const MAX_STRING_LEN = 256

function pickEnum(raw, allowed, fallback) {
  return typeof raw === 'string' && allowed.includes(raw) ? raw : fallback
}

function serializeSearch(search) {
  if (typeof search !== 'string' || !search.length) return undefined
  return search.slice(0, MAX_STRING_LEN)
}

function serializeFreeText(value) {
  if (value === 'all' || value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') return undefined
  return value.slice(0, MAX_STRING_LEN)
}

/** @param {Record<string, string>} params */
export function hydrateChartsExpandedFromParams(params = {}, defaultExpanded = true) {
  const raw = params[RFE_URL_KEYS.charts]
  if (raw === 'collapsed' || raw === '0') return false
  if (raw === 'expanded' || raw === '1') return true
  return defaultExpanded
}

/**
 * @param {Record<string, string>} params
 */
export function hydrateRfeReviewFromParams(params = {}) {
  const errors = []

  const timeWindow = pickEnum(params[RFE_URL_KEYS.timeWindow], RFE_TIME_WINDOWS, 'month')
  if (params[RFE_URL_KEYS.timeWindow] && params[RFE_URL_KEYS.timeWindow] !== timeWindow) {
    errors.push('Saved time window is invalid.')
  }

  const aiInvolvement = pickEnum(params[RFE_URL_KEYS.aiInvolvement], RFE_AI_OPTIONS, 'all')
  if (params[RFE_URL_KEYS.aiInvolvement] && params[RFE_URL_KEYS.aiInvolvement] !== aiInvolvement) {
    errors.push('Saved AI involvement filter is invalid.')
  }

  let search = ''
  const searchParam = params[RFE_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, MAX_STRING_LEN)
  }

  const passFail = pickEnum(params[RFE_URL_KEYS.passFail], RFE_PASS_FAIL_OPTIONS, 'all')
  if (params[RFE_URL_KEYS.passFail] && params[RFE_URL_KEYS.passFail] !== passFail) {
    errors.push('Saved quality filter is invalid.')
  }

  let priority = 'all'
  const priorityParam = params[RFE_URL_KEYS.priority]
  if (typeof priorityParam === 'string' && priorityParam) {
    priority = priorityParam.slice(0, MAX_STRING_LEN)
  }

  let status = 'all'
  const statusParam = params[RFE_URL_KEYS.status]
  if (typeof statusParam === 'string' && statusParam) {
    status = statusParam.slice(0, MAX_STRING_LEN)
  }

  const sort = pickEnum(params[RFE_URL_KEYS.sort], RFE_SORT_OPTIONS, 'default')
  if (params[RFE_URL_KEYS.sort] && params[RFE_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort is invalid.')
  }

  const chartsExpanded = hydrateChartsExpandedFromParams(params)

  return {
    timeWindow,
    aiInvolvement,
    search,
    passFail,
    priority,
    status,
    sort,
    chartsExpanded,
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   timeWindow: string,
 *   aiInvolvement: string,
 *   search: string,
 *   passFail: string,
 *   priority: string,
 *   status: string,
 *   sort: string,
 *   chartsExpanded: boolean,
 * }} state
 */
export function buildRfeReviewUrlPatch(state) {
  return {
    [RFE_URL_KEYS.timeWindow]: state.timeWindow !== 'month' ? state.timeWindow : undefined,
    [RFE_URL_KEYS.aiInvolvement]: state.aiInvolvement !== 'all' ? state.aiInvolvement : undefined,
    [RFE_URL_KEYS.search]: serializeSearch(state.search),
    [RFE_URL_KEYS.passFail]: state.passFail !== 'all' ? state.passFail : undefined,
    [RFE_URL_KEYS.priority]: serializeFreeText(state.priority),
    [RFE_URL_KEYS.status]: serializeFreeText(state.status),
    [RFE_URL_KEYS.sort]: state.sort !== 'default' ? state.sort : undefined,
    [RFE_URL_KEYS.charts]: state.chartsExpanded ? undefined : 'collapsed'
  }
}

/** @param {import('vue').Ref | { value: object } | null} nav */
export function syncRfeReviewUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}