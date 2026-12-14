export const AI_IMPACT_TIME_WINDOWS = ['week', 'month', '3months']

const MAX_STRING_LEN = 256

export function pickEnum(raw, allowed, fallback) {
  return typeof raw === 'string' && allowed.includes(raw) ? raw : fallback
}

export function serializeSearch(search) {
  if (typeof search !== 'string' || !search.length) return undefined
  return search.slice(0, MAX_STRING_LEN)
}

export function serializeAllOrValue(value) {
  if (value === 'all' || value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') return undefined
  return value.slice(0, MAX_STRING_LEN)
}

/** @param {Record<string, string>} params @param {string} chartsKey */
export function hydrateChartsExpandedFromParams(params = {}, chartsKey, defaultExpanded = true) {
  const raw = params[chartsKey]
  if (raw === 'collapsed' || raw === '0') return false
  if (raw === 'expanded' || raw === '1') return true
  return defaultExpanded
}

/** @param {import('vue').Ref | { value: object } | null} nav */
export function syncHashRouteParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}