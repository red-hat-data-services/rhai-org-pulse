/**
 * Hash query params for Plan → PM Hub → Component Release Load report.
 * Uses `crl` prefix to avoid Plan `tab`, PM Hub `report`, and other routes.
 */
export const COMPONENT_RELEASE_LOAD_URL_KEYS = {
  pillars: 'crlPillars',
  components: 'crlComponents',
  versions: 'crlVersions',
  product: 'crlProduct',
  type: 'crlType',
  releaseType: 'crlReleaseType',
  status: 'crlStatus',
  blocked: 'crlBlocked',
  alignment: 'crlAlignment',
  delOwner: 'crlDelOwner',
  pmOwner: 'crlPmOwner',
  docs: 'crlDocs',
  sort: 'crlSort',
  sortDir: 'crlSortDir'
}

export const COMPONENT_RELEASE_LOAD_PRODUCT_OPTIONS = ['RHOAI', 'RHELAI', 'RHAII']
export const COMPONENT_RELEASE_LOAD_TYPE_OPTIONS = ['requested', 'committed']
export const COMPONENT_RELEASE_LOAD_STATUS_OPTIONS = ['Green', 'Yellow', 'Red']
export const COMPONENT_RELEASE_LOAD_DOCS_OPTIONS = ['Yes', 'No', 'Not set']
export const COMPONENT_RELEASE_LOAD_BLOCKED_OPTIONS = ['yes', 'no']

export const COMPONENT_RELEASE_LOAD_SORT_COLUMNS = [
  'key',
  'summary',
  'priority',
  'releaseType',
  'status',
  'colorStatus',
  'fixVersion',
  'targetVersion',
  'blocked',
  'alignmentCategory',
  'readiness',
  'assignee',
  'pmOwner',
  'docs'
]

const MAX_STRING_LEN = 256
const MAX_LIST_ITEMS = 48

function parseListParam(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return []
  return raw
    .split(',')
    .map(part => part.trim().slice(0, MAX_STRING_LEN))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS)
}

function serializeList(values) {
  if (!Array.isArray(values) || !values.length) return undefined
  const items = values
    .map(value => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS)
  return items.length ? items.join(',') : undefined
}

/** @param {Record<string, string>} params */
export function hasComponentReleaseLoadUrlParams(params = {}) {
  return Object.values(COMPONENT_RELEASE_LOAD_URL_KEYS).some(key => {
    const value = params[key]
    return typeof value === 'string' ? value.length > 0 : value != null
  })
}

/** @param {Record<string, string>} params */
export function hydrateComponentReleaseLoadFromParams(params = {}) {
  const errors = []

  const pillars = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.pillars])
  const components = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.components])
  const versions = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.versions])

  const product = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.product])
    .filter(p => COMPONENT_RELEASE_LOAD_PRODUCT_OPTIONS.includes(p))
  const type = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.type])
    .filter(t => COMPONENT_RELEASE_LOAD_TYPE_OPTIONS.includes(t))
  const releaseType = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.releaseType])
  const status = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.status])
    .filter(s => COMPONENT_RELEASE_LOAD_STATUS_OPTIONS.includes(s))
  const alignment = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.alignment])
  const delOwner = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.delOwner])
  const pmOwner = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.pmOwner])
  const docs = parseListParam(params[COMPONENT_RELEASE_LOAD_URL_KEYS.docs])
    .filter(d => COMPONENT_RELEASE_LOAD_DOCS_OPTIONS.includes(d))

  let blocked = null
  const blockedRaw = params[COMPONENT_RELEASE_LOAD_URL_KEYS.blocked]
  if (blockedRaw === 'yes') blocked = true
  else if (blockedRaw === 'no') blocked = false
  else if (blockedRaw) {
    errors.push('Saved blocked filter is invalid.')
  }

  let sort = COMPONENT_RELEASE_LOAD_SORT_COLUMNS.includes(params[COMPONENT_RELEASE_LOAD_URL_KEYS.sort])
    ? params[COMPONENT_RELEASE_LOAD_URL_KEYS.sort]
    : ''
  if (params[COMPONENT_RELEASE_LOAD_URL_KEYS.sort] && params[COMPONENT_RELEASE_LOAD_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort column is invalid.')
  }
  const sortDir = params[COMPONENT_RELEASE_LOAD_URL_KEYS.sortDir] === 'desc' ? 'desc' : 'asc'

  return {
    pillars,
    components,
    versions,
    product,
    type,
    releaseType,
    status,
    blocked,
    alignment,
    delOwner,
    pmOwner,
    docs,
    sort: sort ? { column: sort, direction: sortDir } : { column: null, direction: 'asc' },
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   pillars: string[],
 *   components: string[],
 *   versions: string[],
 *   product: string[],
 *   type: string[],
 *   releaseType: string[],
 *   status: string[],
 *   blocked: boolean | null,
 *   alignment: string[],
 *   delOwner: string[],
 *   pmOwner: string[],
 *   docs: string[],
 *   sort: { column: string | null, direction: string },
 * }} state
 */
export function buildComponentReleaseLoadUrlPatch(state) {
  const sortColumn = state.sort && COMPONENT_RELEASE_LOAD_SORT_COLUMNS.includes(state.sort.column)
    ? state.sort.column
    : ''
  const sortDir = state.sort && state.sort.direction === 'desc' ? 'desc' : 'asc'

  let blockedParam
  if (state.blocked === true) blockedParam = 'yes'
  else if (state.blocked === false) blockedParam = 'no'

  return {
    [COMPONENT_RELEASE_LOAD_URL_KEYS.pillars]: serializeList(state.pillars),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.components]: serializeList(state.components),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.versions]: serializeList(state.versions),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.product]: serializeList(
      (state.product || []).filter(p => COMPONENT_RELEASE_LOAD_PRODUCT_OPTIONS.includes(p))
    ),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.type]: serializeList(
      (state.type || []).filter(t => COMPONENT_RELEASE_LOAD_TYPE_OPTIONS.includes(t))
    ),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.releaseType]: serializeList(state.releaseType),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.status]: serializeList(
      (state.status || []).filter(s => COMPONENT_RELEASE_LOAD_STATUS_OPTIONS.includes(s))
    ),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.blocked]: blockedParam,
    [COMPONENT_RELEASE_LOAD_URL_KEYS.alignment]: serializeList(state.alignment),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.delOwner]: serializeList(state.delOwner),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.pmOwner]: serializeList(state.pmOwner),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.docs]: serializeList(
      (state.docs || []).filter(d => COMPONENT_RELEASE_LOAD_DOCS_OPTIONS.includes(d))
    ),
    [COMPONENT_RELEASE_LOAD_URL_KEYS.sort]: sortColumn || undefined,
    [COMPONENT_RELEASE_LOAD_URL_KEYS.sortDir]: sortColumn ? sortDir : undefined
  }
}

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncComponentReleaseLoadUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}