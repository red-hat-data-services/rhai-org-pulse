/**
 * Query keys for Deliver → Conforma Insights → All Exceptions table (hash route).
 * `conf` prefix avoids Deliver `tab`, Release Blockers `rb*` / `rba*`, and legacy bare `team`.
 */
export const CONFORMA_INSIGHTS_URL_KEYS = {
  search: 'confSearch',
  policy: 'confPolicy',
  type: 'confType',
  category: 'confCategory',
  aiCategory: 'confAiCategory',
  team: 'confTeam',
  targetRelease: 'confTargetRelease',
  policyMapped: 'confPolicyMapped',
  actionableOnly: 'confActionable',
  sort: 'confSort',
  sortDir: 'confSortDir'
}

/** @deprecated Legacy chart drill-down used bare `team`; still read on hydrate. */
export const CONFORMA_INSIGHTS_LEGACY_TEAM_KEY = 'team'

export const CONFORMA_INSIGHTS_TYPE_OPTIONS = ['volatile', 'permanent']
export const CONFORMA_INSIGHTS_POLICY_MAPPED_OPTIONS = ['yes', 'no']

export const CONFORMA_INSIGHTS_SORT_KEYS = [
  'policyFile',
  'type',
  'value',
  'category',
  'aiCategory',
  'targetRelease',
  'policyMapped',
  'team',
  'effectiveUntil',
  'daysAfterGa'
]

const MAX_STRING_LEN = 256

function readOptionalString(params, key) {
  const raw = params[key]
  if (typeof raw !== 'string' || !raw) return ''
  return raw.slice(0, MAX_STRING_LEN)
}

/** @param {Record<string, string>} params */
export function hydrateConformaInsightsFromParams(params = {}) {
  const errors = []

  const search = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.search)

  const policy = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.policy)

  let type = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.type)
  if (type && !CONFORMA_INSIGHTS_TYPE_OPTIONS.includes(type)) {
    errors.push('Saved exception type filter is invalid.')
    type = ''
  }

  const category = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.category)
  const aiCategory = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.aiCategory)

  let team = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.team)
  if (!team) {
    team = readOptionalString(params, CONFORMA_INSIGHTS_LEGACY_TEAM_KEY)
  }

  const targetRelease = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.targetRelease)

  let policyMapped = readOptionalString(params, CONFORMA_INSIGHTS_URL_KEYS.policyMapped)
  if (policyMapped && !CONFORMA_INSIGHTS_POLICY_MAPPED_OPTIONS.includes(policyMapped)) {
    errors.push('Saved ProdSec filter is invalid.')
    policyMapped = ''
  }

  const actionableRaw = params[CONFORMA_INSIGHTS_URL_KEYS.actionableOnly]
  const actionableOnly = actionableRaw === '1' || actionableRaw === 'true'

  const sort = CONFORMA_INSIGHTS_SORT_KEYS.includes(params[CONFORMA_INSIGHTS_URL_KEYS.sort])
    ? params[CONFORMA_INSIGHTS_URL_KEYS.sort]
    : ''
  if (params[CONFORMA_INSIGHTS_URL_KEYS.sort] && params[CONFORMA_INSIGHTS_URL_KEYS.sort] !== sort) {
    errors.push('Saved exception sort column is invalid.')
  }
  const sortDir = params[CONFORMA_INSIGHTS_URL_KEYS.sortDir] === 'desc' ? 'desc' : 'asc'

  return {
    search,
    policy,
    type: CONFORMA_INSIGHTS_TYPE_OPTIONS.includes(type) ? type : '',
    category,
    aiCategory,
    team,
    targetRelease,
    policyMapped: CONFORMA_INSIGHTS_POLICY_MAPPED_OPTIONS.includes(policyMapped) ? policyMapped : '',
    actionableOnly,
    sort,
    sortDir: sort ? sortDir : 'asc',
    error: errors.join(' ')
  }
}

/**
 * @param {{
 *   search: string,
 *   policy: string,
 *   type: string,
 *   category: string,
 *   aiCategory: string,
 *   team: string,
 *   targetRelease: string,
 *   policyMapped: string,
 *   actionableOnly: boolean,
 *   sort: string,
 *   sortDir: string,
 * }} state
 */
export function buildConformaInsightsUrlPatch(state) {
  const type = CONFORMA_INSIGHTS_TYPE_OPTIONS.includes(state.type) ? state.type : ''
  const policyMapped = CONFORMA_INSIGHTS_POLICY_MAPPED_OPTIONS.includes(state.policyMapped)
    ? state.policyMapped
    : ''
  const sort = CONFORMA_INSIGHTS_SORT_KEYS.includes(state.sort) ? state.sort : ''
  const sortDir = state.sortDir === 'desc' ? 'desc' : 'asc'

  return {
    [CONFORMA_INSIGHTS_URL_KEYS.search]: serializeOptionalString(state.search),
    [CONFORMA_INSIGHTS_URL_KEYS.policy]: serializeOptionalString(state.policy),
    [CONFORMA_INSIGHTS_URL_KEYS.type]: type || undefined,
    [CONFORMA_INSIGHTS_URL_KEYS.category]: serializeOptionalString(state.category),
    [CONFORMA_INSIGHTS_URL_KEYS.aiCategory]: serializeOptionalString(state.aiCategory),
    [CONFORMA_INSIGHTS_URL_KEYS.team]: serializeOptionalString(state.team),
    [CONFORMA_INSIGHTS_URL_KEYS.targetRelease]: serializeOptionalString(state.targetRelease),
    [CONFORMA_INSIGHTS_URL_KEYS.policyMapped]: policyMapped || undefined,
    [CONFORMA_INSIGHTS_URL_KEYS.actionableOnly]: state.actionableOnly ? '1' : undefined,
    [CONFORMA_INSIGHTS_URL_KEYS.sort]: sort || undefined,
    [CONFORMA_INSIGHTS_URL_KEYS.sortDir]: sort ? sortDir : undefined,
    [CONFORMA_INSIGHTS_LEGACY_TEAM_KEY]: undefined
  }
}

function serializeOptionalString(value) {
  if (typeof value !== 'string' || !value.length) return undefined
  return value.slice(0, MAX_STRING_LEN)
}

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncConformaInsightsUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}