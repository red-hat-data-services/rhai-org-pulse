export const AI_IMPACT_TIME_WINDOWS = ['week', 'month', '3months']

const MAX_STRING_LEN = 256
const MAX_ARRAY_LEN = 50

/** @param {unknown} raw @returns {string[] | null} */
export function parseJsonArrayParam(raw) {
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

/** @param {string[]} values */
export function serializeJsonArray(values) {
  return values?.length ? JSON.stringify(values) : undefined
}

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