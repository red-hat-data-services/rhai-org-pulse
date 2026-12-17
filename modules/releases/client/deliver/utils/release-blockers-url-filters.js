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

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncReleaseBlockersUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}