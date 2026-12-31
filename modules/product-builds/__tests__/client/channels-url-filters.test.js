import { describe, it, expect } from 'vitest'
import {
  CHANNELS_URL_KEYS,
  hydrateChannelsFromParams,
  buildChannelsUrlPatch
} from '../../client/utils/channels-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('channels-url-filters', () => {
  it('round-trips matrix filters, table filters, and sort', () => {
    const params = buildChannelsUrlPatch({
      search: 'cuda13.0',
      release: 'RHOAI 3.9',
      os: 'el9.8',
      accelerators: ['cuda|13.0', 'rocm|7.2'],
      torchVersions: ['2.11', 'notorch'],
      osVersions: ['ubi9', '10.0'],
      sort: 'torch_version',
      sortDir: 'desc'
    })
    const hydrated = hydrateChannelsFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      search: 'cuda13.0',
      release: 'RHOAI 3.9',
      os: 'el9.8',
      accelerators: ['cuda|13.0', 'rocm|7.2'],
      torchVersions: ['2.11', 'notorch'],
      osVersions: ['ubi9', '10.0'],
      sort: 'torch_version',
      sortDir: 'desc',
      error: ''
    })
  })

  it('omits empty filters from URL patch', () => {
    const params = buildChannelsUrlPatch({
      search: '',
      release: '',
      os: '',
      accelerators: [],
      torchVersions: [],
      osVersions: [],
      sort: '',
      sortDir: 'asc'
    })
    expect(patchEntries(params)).toEqual({})
  })

  it('reports invalid sort column', () => {
    const hydrated = hydrateChannelsFromParams({
      [CHANNELS_URL_KEYS.sort]: 'maturity'
    })
    expect(hydrated.sort).toBe('')
    expect(hydrated.error).toContain('invalid')
  })
})