/**
 * Hash query params for Product Builds → Channels (`/#/product-builds/channels`).
 * Drawer selection continues to use `channel`. Matrix filters (`search`, `release`, `os`)
 * apply above the table; All channels pill filters use `acc`, `torch`, and `rhel`.
 */
export const CHANNELS_URL_KEYS = {
  search: 'search',
  release: 'release',
  os: 'os',
  accelerators: 'acc',
  torchVersions: 'torch',
  osVersions: 'rhel',
  sort: 'sort',
  sortDir: 'sortDir'
}

export const CHANNELS_SORT_KEYS = [
  'name',
  'accelerator',
  'torch_version',
  'rhel_version',
  'compatible_releases',
  'latest_drop',
  'wheel_count'
]

const MAX_STRING_LEN = 256
const MAX_LIST_ITEMS = 24

function readOptionalString(params, key) {
  const raw = params[key]
  if (typeof raw !== 'string' || !raw) return ''
  return raw.slice(0, MAX_STRING_LEN)
}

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
  const encoded = values
    .map(value => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS)
  return encoded.length ? encoded.join(',') : undefined
}

/** @param {Record<string, string>} params */
export function hydrateChannelsFromParams(params = {}) {
  const errors = []

  const search = readOptionalString(params, CHANNELS_URL_KEYS.search)
  const release = readOptionalString(params, CHANNELS_URL_KEYS.release)
  const os = readOptionalString(params, CHANNELS_URL_KEYS.os)

  const accelerators = parseListParam(params[CHANNELS_URL_KEYS.accelerators])
  const torchVersions = parseListParam(params[CHANNELS_URL_KEYS.torchVersions])
  const osVersions = parseListParam(params[CHANNELS_URL_KEYS.osVersions])

  const sort = CHANNELS_SORT_KEYS.includes(params[CHANNELS_URL_KEYS.sort])
    ? params[CHANNELS_URL_KEYS.sort]
    : ''
  if (params[CHANNELS_URL_KEYS.sort] && params[CHANNELS_URL_KEYS.sort] !== sort) {
    errors.push('Saved sort column is invalid.')
  }
  const sortDir = params[CHANNELS_URL_KEYS.sortDir] === 'desc' ? 'desc' : 'asc'

  return {
    search,
    release,
    os,
    accelerators,
    torchVersions,
    osVersions,
    sort,
    sortDir: sort ? sortDir : 'asc',
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   search: string,
 *   release: string,
 *   os: string,
 *   accelerators: string[],
 *   torchVersions: string[],
 *   osVersions: string[],
 *   sort: string,
 *   sortDir: string,
 * }} state
 */
export function buildChannelsUrlPatch(state) {
  const sort = CHANNELS_SORT_KEYS.includes(state.sort) ? state.sort : ''
  const sortDir = state.sortDir === 'desc' ? 'desc' : 'asc'

  return {
    [CHANNELS_URL_KEYS.search]: serializeOptionalString(state.search),
    [CHANNELS_URL_KEYS.release]: serializeOptionalString(state.release),
    [CHANNELS_URL_KEYS.os]: serializeOptionalString(state.os),
    [CHANNELS_URL_KEYS.accelerators]: serializeList(state.accelerators),
    [CHANNELS_URL_KEYS.torchVersions]: serializeList(state.torchVersions),
    [CHANNELS_URL_KEYS.osVersions]: serializeList(state.osVersions),
    [CHANNELS_URL_KEYS.sort]: sort || undefined,
    [CHANNELS_URL_KEYS.sortDir]: sort ? sortDir : undefined
  }
}

function serializeOptionalString(value) {
  if (typeof value !== 'string' || !value.length) return undefined
  return value.slice(0, MAX_STRING_LEN)
}

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncChannelsUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}