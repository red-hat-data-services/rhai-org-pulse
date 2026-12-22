import { describe, it, expect } from 'vitest'
import {
  CONFORMA_INSIGHTS_URL_KEYS,
  hydrateConformaInsightsFromParams,
  buildConformaInsightsUrlPatch
} from '../../../client/deliver/utils/conforma-insights-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('conforma-insights-url-filters', () => {
  it('round-trips All Exceptions table filters and sort', () => {
    const params = buildConformaInsightsUrlPatch({
      search: 'CVE-2024',
      policy: 'fbc',
      type: 'volatile',
      category: 'cve',
      aiCategory: 'fix_in_release',
      team: 'Gateway',
      targetRelease: 'rhoai-3.5',
      policyMapped: 'yes',
      actionableOnly: true,
      sort: 'team',
      sortDir: 'desc'
    })
    const hydrated = hydrateConformaInsightsFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      search: 'CVE-2024',
      policy: 'fbc',
      type: 'volatile',
      category: 'cve',
      aiCategory: 'fix_in_release',
      team: 'Gateway',
      targetRelease: 'rhoai-3.5',
      policyMapped: 'yes',
      actionableOnly: true,
      sort: 'team',
      sortDir: 'desc',
      error: ''
    })
  })

  it('omits empty filters from URL patch and clears legacy team key', () => {
    const params = buildConformaInsightsUrlPatch({
      search: '',
      policy: '',
      type: '',
      category: '',
      aiCategory: '',
      team: '',
      targetRelease: '',
      policyMapped: '',
      actionableOnly: false,
      sort: '',
      sortDir: 'asc'
    })
    expect(Object.keys(patchEntries(params))).toEqual([])
    expect(params.team).toBeUndefined()
  })

  it('hydrates team from legacy bare team param', () => {
    const hydrated = hydrateConformaInsightsFromParams({ team: 'Platform' })
    expect(hydrated.team).toBe('Platform')
  })

  it('reports invalid type filter', () => {
    const hydrated = hydrateConformaInsightsFromParams({
      [CONFORMA_INSIGHTS_URL_KEYS.type]: 'temporary'
    })
    expect(hydrated.type).toBe('')
    expect(hydrated.error).toContain('invalid')
  })
})