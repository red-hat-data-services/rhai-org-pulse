import { describe, it, expect, vi } from 'vitest'
import {
  RELEASE_BLOCKERS_URL_KEYS,
  hydrateReleaseBlockersFromParams,
  buildReleaseBlockersUrlPatch,
  syncReleaseBlockersUrlParams
} from '../../../client/deliver/utils/release-blockers-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('release-blockers-url-filters', () => {
  it('round-trips awareness table filters', () => {
    const params = buildReleaseBlockersUrlPatch({
      releaseBlocker: 'Approved',
      fixVersion: '3.7 EA1 RHOAI RELEASE',
      status: 'In Progress',
      team: 'Platform',
      component: 'Model Server'
    })
    const hydrated = hydrateReleaseBlockersFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      releaseBlocker: 'Approved',
      fixVersion: '3.7 EA1 RHOAI RELEASE',
      status: 'In Progress',
      team: 'Platform',
      component: 'Model Server',
      error: ''
    })
  })

  it('omits empty filters from URL patch', () => {
    const params = buildReleaseBlockersUrlPatch({
      releaseBlocker: '',
      fixVersion: '',
      status: '',
      team: '',
      component: ''
    })
    expect(patchEntries(params)).toEqual({})
  })

  it('reports invalid release blocker filter', () => {
    const hydrated = hydrateReleaseBlockersFromParams({
      [RELEASE_BLOCKERS_URL_KEYS.releaseBlocker]: 'Proposed'
    })
    expect(hydrated.releaseBlocker).toBe('')
    expect(hydrated.error).toContain('invalid')
  })

  it('sync uses updateParams with push false', () => {
    const updateParams = vi.fn()
    syncReleaseBlockersUrlParams(
      { updateParams },
      { [RELEASE_BLOCKERS_URL_KEYS.team]: 'App Eng' }
    )
    expect(updateParams).toHaveBeenCalledWith(
      { [RELEASE_BLOCKERS_URL_KEYS.team]: 'App Eng' },
      { push: false }
    )
  })
})