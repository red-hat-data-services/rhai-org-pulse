import { describe, it, expect, vi } from 'vitest'
import {
  AUTOFIX_URL_KEYS,
  hydrateAutofixTimeFromParams,
  hydrateAutofixTableFromParams,
  buildAutofixTimeUrlPatch,
  buildAutofixTableUrlPatch,
  syncAutofixUrlParams
} from '../../client/utils/autofix-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('autofix-url-filters', () => {
  it('round-trips time window and table filters', () => {
    const timeParams = buildAutofixTimeUrlPatch('last30')
    const tableParams = buildAutofixTableUrlPatch({
      search: 'RHOAIENG-1',
      stateFilter: ['autofix-merged'],
      statusFilter: ['Done'],
      project: 'RHOAIENG',
      issueType: 'Bug',
      component: 'Model Server',
      sort: 'key',
      sortDir: 'asc'
    })
    const params = patchEntries({ ...timeParams, ...tableParams })

    expect(hydrateAutofixTimeFromParams(params)).toMatchObject({
      timeWindow: 'last30',
      error: ''
    })
    expect(hydrateAutofixTableFromParams(params)).toMatchObject({
      search: 'RHOAIENG-1',
      stateFilter: ['autofix-merged'],
      statusFilter: ['Done'],
      project: 'RHOAIENG',
      issueType: 'Bug',
      component: 'Model Server',
      sort: 'key',
      sortDir: 'asc',
      error: ''
    })
  })

  it('defaults month time window when afTime omitted', () => {
    expect(buildAutofixTimeUrlPatch('month')[AUTOFIX_URL_KEYS.timeWindow]).toBeUndefined()
    expect(hydrateAutofixTimeFromParams({}).timeWindow).toBe('month')
  })

  it('sync clears empty table filters', () => {
    const updateParams = vi.fn()
    syncAutofixUrlParams(
      { updateParams },
      buildAutofixTableUrlPatch({
        search: '',
        stateFilter: [],
        statusFilter: [],
        project: 'all',
        issueType: 'all',
        component: 'all',
        sort: 'created',
        sortDir: 'desc'
      })
    )
    expect(updateParams).toHaveBeenCalledWith(
      expect.objectContaining({
        [AUTOFIX_URL_KEYS.state]: undefined,
        [AUTOFIX_URL_KEYS.search]: undefined
      }),
      { push: false }
    )
  })
})