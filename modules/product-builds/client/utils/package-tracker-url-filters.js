/**
 * Hash query params for Product Builds → Package Analysis → Tracker tab.
 * Uses `pt` prefix to avoid colliding with `tab` and other views.
 */
export const PACKAGE_TRACKER_URL_KEYS = {
  risk: 'ptRisk',
  release: 'ptRelease',
  ticket: 'ptTicket',
  sort: 'ptSort',
  sortDir: 'ptSortDir',
  expanded: 'ptExpanded',
}

export const PACKAGE_TRACKER_RISK_OPTIONS = ['overdue', 'at_risk', 'on_track', 'no_date']

export const PACKAGE_TRACKER_SORT_COLUMNS = [
  'key',
  'package',
  'status',
  'assignee',
  'target_date',
  'release',
  'fix_version',
  'size',
  'lead_time',
  'days_overdue',
]

const MAX_STRING_LEN = 256
const MAX_LIST_ITEMS = 48
const MAX_TICKET_LEN = 64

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
export function hasPackageTrackerUrlParams(params = {}) {
  return Object.values(PACKAGE_TRACKER_URL_KEYS).some(key => {
    const value = params[key]
    return typeof value === 'string' ? value.length > 0 : value != null
  })
}

/** @param {Record<string, string>} params */
export function hydratePackageTrackerFromParams(params = {}) {
  const errors = []

  const riskRaw = params[PACKAGE_TRACKER_URL_KEYS.risk]
  let risk = 'All'
  if (riskRaw) {
    if (PACKAGE_TRACKER_RISK_OPTIONS.includes(riskRaw)) {
      risk = riskRaw
    } else {
      errors.push('Saved risk filter is invalid.')
    }
  }

  let release = 'All'
  const releaseRaw = params[PACKAGE_TRACKER_URL_KEYS.release]
  if (typeof releaseRaw === 'string' && releaseRaw.length > 0) {
    release = releaseRaw.slice(0, MAX_STRING_LEN)
  }

  let ticketSearch = ''
  const ticketRaw = params[PACKAGE_TRACKER_URL_KEYS.ticket]
  if (typeof ticketRaw === 'string' && ticketRaw.length > 0) {
    ticketSearch = ticketRaw.slice(0, MAX_TICKET_LEN)
  }

  let sortField = 'days_overdue'
  const sortRaw = params[PACKAGE_TRACKER_URL_KEYS.sort]
  if (sortRaw) {
    if (PACKAGE_TRACKER_SORT_COLUMNS.includes(sortRaw)) {
      sortField = sortRaw
    } else {
      errors.push('Saved sort column is invalid.')
    }
  }

  const sortDir = params[PACKAGE_TRACKER_URL_KEYS.sortDir] === 'asc' ? 'asc' : 'desc'

  const expanded = parseListParam(params[PACKAGE_TRACKER_URL_KEYS.expanded])

  return {
    risk,
    release,
    ticketSearch,
    sortField,
    sortDir,
    expandedRows: new Set(expanded),
    error: errors.join(' '),
  }
}

/**
 * @param {{
 *   risk: string,
 *   release: string,
 *   ticketSearch: string,
 *   sortField: string,
 *   sortDir: string,
 *   expandedRows: Set<string>,
 * }} state
 */
export function buildPackageTrackerUrlPatch(state) {
  const risk =
    state.risk && state.risk !== 'All' && PACKAGE_TRACKER_RISK_OPTIONS.includes(state.risk)
      ? state.risk
      : undefined

  const release =
    state.release && state.release !== 'All'
      ? String(state.release).slice(0, MAX_STRING_LEN)
      : undefined

  const ticket =
    typeof state.ticketSearch === 'string' && state.ticketSearch.length > 0
      ? state.ticketSearch.slice(0, MAX_TICKET_LEN)
      : undefined

  const defaultSort = state.sortField === 'days_overdue' && state.sortDir === 'desc'
  const sortColumn = PACKAGE_TRACKER_SORT_COLUMNS.includes(state.sortField) && !defaultSort
    ? state.sortField
    : undefined
  const sortDir = sortColumn && state.sortDir === 'asc' ? 'asc' : undefined

  const expanded = state.expandedRows instanceof Set
    ? serializeList([...state.expandedRows])
    : serializeList(state.expandedRows || [])

  return {
    [PACKAGE_TRACKER_URL_KEYS.risk]: risk,
    [PACKAGE_TRACKER_URL_KEYS.release]: release,
    [PACKAGE_TRACKER_URL_KEYS.ticket]: ticket,
    [PACKAGE_TRACKER_URL_KEYS.sort]: sortColumn,
    [PACKAGE_TRACKER_URL_KEYS.sortDir]: sortDir,
    [PACKAGE_TRACKER_URL_KEYS.expanded]: expanded,
  }
}

/** Keys to remove from the hash when leaving the Tracker tab. */
export const PACKAGE_TRACKER_URL_PARAM_KEYS = Object.values(PACKAGE_TRACKER_URL_KEYS)

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncPackageTrackerUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}