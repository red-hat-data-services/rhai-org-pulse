import { describe, it, expect } from 'vitest'
import {
  COMPONENT_RELEASE_LOAD_URL_KEYS,
  hydrateComponentReleaseLoadFromParams,
  buildComponentReleaseLoadUrlPatch,
  hasComponentReleaseLoadUrlParams
} from '../../../client/plan/utils/component-release-load-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('component-release-load-url-filters', () => {
  it('round-trips scope and client filters with sort', () => {
    const params = buildComponentReleaseLoadUrlPatch({
      pillars: ['Inference'],
      components: ['llm-d'],
      versions: ['3.5'],
      product: ['RHOAI'],
      type: ['requested', 'committed'],
      releaseType: ['Feature'],
      status: ['Green', 'Yellow'],
      blocked: true,
      alignment: ['tv_only', 'fv_only'],
      delOwner: ['alice@redhat.com'],
      pmOwner: ['bob@redhat.com'],
      docs: ['Yes', 'Not set'],
      sort: { column: 'key', direction: 'desc' }
    })
    const hydrated = hydrateComponentReleaseLoadFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      pillars: ['Inference'],
      components: ['llm-d'],
      versions: ['3.5'],
      product: ['RHOAI'],
      type: ['requested', 'committed'],
      releaseType: ['Feature'],
      status: ['Green', 'Yellow'],
      blocked: true,
      alignment: ['tv_only', 'fv_only'],
      delOwner: ['alice@redhat.com'],
      pmOwner: ['bob@redhat.com'],
      docs: ['Yes', 'Not set'],
      sort: { column: 'key', direction: 'desc' },
      error: ''
    })
  })

  it('detects when URL params are present', () => {
    expect(hasComponentReleaseLoadUrlParams({})).toBe(false)
    expect(hasComponentReleaseLoadUrlParams({
      [COMPONENT_RELEASE_LOAD_URL_KEYS.product]: 'RHOAI'
    })).toBe(true)
  })

  it('omits empty filters from URL patch', () => {
    const params = buildComponentReleaseLoadUrlPatch({
      pillars: [],
      components: [],
      versions: [],
      product: [],
      type: [],
      releaseType: [],
      status: [],
      blocked: null,
      alignment: [],
      delOwner: [],
      pmOwner: [],
      docs: [],
      sort: { column: null, direction: 'asc' }
    })
    expect(patchEntries(params)).toEqual({})
  })
})