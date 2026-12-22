/**
 * Hash query params for System Health → Quality Analysis list filters.
 * Uses `qa` prefix; `report` remains the selected detail view.
 */
export const QUALITY_ANALYSIS_URL_KEYS = {
  tier: 'qaTier',
  component: 'qaComponent',
}

const MAX_STRING_LEN = 128

/** @param {Record<string, string>} params */
export function hasQualityAnalysisFilterUrlParams(params = {}) {
  return Object.values(QUALITY_ANALYSIS_URL_KEYS).some(key => {
    const value = params[key]
    return typeof value === 'string' ? value.length > 0 : value != null
  })
}

/** @param {Record<string, string>} params */
export function hydrateQualityAnalysisFromParams(params = {}) {
  const errors = []

  let tier = 'all'
  const tierRaw = params[QUALITY_ANALYSIS_URL_KEYS.tier]
  if (typeof tierRaw === 'string' && tierRaw.length > 0) {
    tier = tierRaw.slice(0, MAX_STRING_LEN)
  }

  let component = 'all'
  const componentRaw = params[QUALITY_ANALYSIS_URL_KEYS.component]
  if (typeof componentRaw === 'string' && componentRaw.length > 0) {
    component = componentRaw.slice(0, MAX_STRING_LEN)
  }

  return { tier, component, error: errors.join(' ') }
}

/**
 * @param {{ tier: string, component: string }} state
 */
export function buildQualityAnalysisUrlPatch(state) {
  return {
    [QUALITY_ANALYSIS_URL_KEYS.tier]:
      state.tier && state.tier !== 'all' ? String(state.tier).slice(0, MAX_STRING_LEN) : undefined,
    [QUALITY_ANALYSIS_URL_KEYS.component]:
      state.component && state.component !== 'all'
        ? String(state.component).slice(0, MAX_STRING_LEN)
        : undefined,
  }
}

/** @param {import('vue').Ref | { updateParams?: Function } | null} nav */
export function syncQualityAnalysisUrlParams(nav, patch) {
  const normalized = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === '' || value == null ? undefined : value])
  )
  nav?.updateParams?.(normalized, { push: false })
}