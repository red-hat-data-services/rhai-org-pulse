/**
 * Query keys for Build & Release / component onboarding view state (hash route search params).
 *
 * Filters:
 * - coScopeVersions — page "Version Filter" (metrics/charts scope)
 * - coStatus — table status multi-select
 * - coActivity — onboarding / offboarding
 * - coProduct — RHOAI | ODH
 * - coSearch — table search box
 * - coVersions — table target-version multi-select
 *
 * Other shareable state:
 * - coSort / coSortDir — table column sort
 * - coCharts — charts panel (`collapsed` when folded; omitted when expanded)
 * - highlight — expanded table row / cross-link from other AI Impact views
 */
export const ONBOARDING_URL_KEYS = {
  scopeVersions: 'coScopeVersions',
  status: 'coStatus',
  activity: 'coActivity',
  product: 'coProduct',
  search: 'coSearch',
  versions: 'coVersions',
  sort: 'coSort',
  sortDir: 'coSortDir',
  charts: 'coCharts'
}

export const ONBOARDING_HIGHLIGHT_PARAM = 'highlight'

export const ONBOARDING_SORT_KEYS = [
  'key',
  'component',
  'product',
  'status',
  'activity',
  'steps',
  'days',
  'created'
]

const MAX_ARRAY_LEN = 50
const MAX_STRING_LEN = 256

/**
 * Parse a JSON-encoded string array from a route param. Returns null when invalid.
 * @param {unknown} raw
 * @returns {string[] | null}
 */
export function parseOnboardingJsonArrayParam(raw) {
  if (raw === undefined || raw === null || raw === '') return []
  if (typeof raw !== 'string') return null
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length > MAX_ARRAY_LEN) return null
    if (parsed.some((value) => typeof value !== 'string' || !value || value.length > MAX_STRING_LEN)) return null
    return parsed
  } catch {
    return null
  }
}

function filterAllowed(values, allowed) {
  if (!values.length) return []
  const set = new Set(allowed)
  return values.filter((value) => set.has(value))
}

function serializeSearch(search) {
  if (typeof search !== 'string' || !search.length) return undefined
  return search.slice(0, MAX_STRING_LEN)
}

/**
 * @param {Record<string, string>} params
 * @param {{ statusOptions: string[], activityOptions: string[], productOptions: string[] }} allowed
 */
export function hydrateTableFiltersFromParams(params = {}, allowed) {
  const errors = []

  let statusParsed = parseOnboardingJsonArrayParam(params[ONBOARDING_URL_KEYS.status])
  if (params[ONBOARDING_URL_KEYS.status] && statusParsed === null) {
    errors.push('Saved status filters are invalid.')
    statusParsed = []
  }
  const status = filterAllowed(statusParsed ?? [], allowed.statusOptions)

  let activityParsed = parseOnboardingJsonArrayParam(params[ONBOARDING_URL_KEYS.activity])
  if (params[ONBOARDING_URL_KEYS.activity] && activityParsed === null) {
    errors.push('Saved activity filters are invalid.')
    activityParsed = []
  }
  const activity = filterAllowed(activityParsed ?? [], allowed.activityOptions)

  let versionsParsed = parseOnboardingJsonArrayParam(params[ONBOARDING_URL_KEYS.versions])
  if (params[ONBOARDING_URL_KEYS.versions] && versionsParsed === null) {
    errors.push('Saved version filters are invalid.')
    versionsParsed = []
  }
  const versions = versionsParsed ?? []

  let product = 'all'
  const productParam = params[ONBOARDING_URL_KEYS.product]
  if (typeof productParam === 'string' && productParam) {
    product = allowed.productOptions.includes(productParam) ? productParam : 'all'
    if (productParam !== product) errors.push('Saved product filter is invalid.')
  }

  let search = ''
  const searchParam = params[ONBOARDING_URL_KEYS.search]
  if (typeof searchParam === 'string' && searchParam) {
    search = searchParam.slice(0, MAX_STRING_LEN)
  }

  const sort = ONBOARDING_SORT_KEYS.includes(params[ONBOARDING_URL_KEYS.sort])
    ? params[ONBOARDING_URL_KEYS.sort]
    : 'created'
  const sortDir = params[ONBOARDING_URL_KEYS.sortDir] === 'asc' ? 'asc' : 'desc'

  let highlight = ''
  if (typeof params[ONBOARDING_HIGHLIGHT_PARAM] === 'string') {
    highlight = params[ONBOARDING_HIGHLIGHT_PARAM].slice(0, MAX_STRING_LEN)
  }

  return { status, activity, versions, product, search, sort, sortDir, highlight, error: errors.join(' ') }
}

/** @param {Record<string, string>} params */
export function hydrateScopeVersionsFromParams(params = {}) {
  const raw = parseOnboardingJsonArrayParam(params[ONBOARDING_URL_KEYS.scopeVersions])
  if (params[ONBOARDING_URL_KEYS.scopeVersions] && raw === null) {
    return { versions: [], error: 'Saved page version filters are invalid.' }
  }
  return { versions: raw ?? [], error: '' }
}

/** @param {Record<string, string>} params @param {boolean} defaultExpanded */
export function hydrateChartsExpandedFromParams(params = {}, defaultExpanded = true) {
  const raw = params[ONBOARDING_URL_KEYS.charts]
  if (raw === 'collapsed' || raw === '0') return false
  if (raw === 'expanded' || raw === '1') return true
  return defaultExpanded
}

function serializeArray(values) {
  return values?.length ? JSON.stringify(values) : undefined
}

/**
 * @param {{
 *   search: string,
 *   status: string[],
 *   activity: string[],
 *   product: string,
 *   versions: string[],
 *   sort: string,
 *   sortDir: string,
 *   highlight: string,
 * }} state
 */
export function buildTableFilterUrlPatch(state) {
  const sort = ONBOARDING_SORT_KEYS.includes(state.sort) ? state.sort : 'created'
  const sortDir = state.sortDir === 'asc' ? 'asc' : 'desc'
  const defaultSort = sort === 'created' && sortDir === 'desc'

  return {
    [ONBOARDING_URL_KEYS.search]: serializeSearch(state.search),
    [ONBOARDING_URL_KEYS.status]: serializeArray(state.status),
    [ONBOARDING_URL_KEYS.activity]: serializeArray(state.activity),
    [ONBOARDING_URL_KEYS.product]: state.product && state.product !== 'all' ? state.product : undefined,
    [ONBOARDING_URL_KEYS.versions]: serializeArray(state.versions),
    [ONBOARDING_URL_KEYS.sort]: defaultSort ? undefined : sort,
    [ONBOARDING_URL_KEYS.sortDir]: defaultSort ? undefined : sortDir,
    [ONBOARDING_HIGHLIGHT_PARAM]: state.highlight?.trim()
      ? state.highlight.trim().slice(0, MAX_STRING_LEN)
      : undefined
  }
}

/** @param {string[]} versions */
export function buildScopeVersionsUrlPatch(versions) {
  return {
    [ONBOARDING_URL_KEYS.scopeVersions]: serializeArray(versions)
  }
}

/** @param {boolean} expanded */
export function buildChartsUrlPatch(expanded) {
  return {
    [ONBOARDING_URL_KEYS.charts]: expanded ? undefined : 'collapsed'
  }
}

/** @param {import('vue').Ref | { value: object } | null} nav */
export function syncOnboardingUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}