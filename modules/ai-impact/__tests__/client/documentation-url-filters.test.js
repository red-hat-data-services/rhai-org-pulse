import { describe, it, expect, vi } from 'vitest'
import {
  DOCUMENTATION_URL_KEYS,
  hydrateDocumentationFromParams,
  buildDocumentationUrlPatch,
  syncDocumentationUrlParams
} from '../../client/utils/documentation-url-filters.js'

function patchEntries(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
}

describe('documentation-url-filters', () => {
  it('round-trips search, filter, and sort params', () => {
    const params = buildDocumentationUrlPatch({
      search: 'RHAISTRAT',
      docFilter: 'contributed',
      sort: 'key',
      sortDir: 'desc',
      completedSort: 'status',
      completedSortDir: 'desc'
    })
    const hydrated = hydrateDocumentationFromParams(patchEntries(params))
    expect(hydrated).toMatchObject({
      search: 'RHAISTRAT',
      docFilter: 'contributed',
      sort: 'key',
      sortDir: 'desc',
      completedSort: 'status',
      completedSortDir: 'desc',
      error: ''
    })
  })

  it('omits default filter and sort from URL patch', () => {
    const params = buildDocumentationUrlPatch({
      search: '',
      docFilter: 'all',
      sort: 'aiGenerated',
      sortDir: 'asc',
      completedSort: 'key',
      completedSortDir: 'asc'
    })
    expect(params[DOCUMENTATION_URL_KEYS.docFilter]).toBeUndefined()
    expect(params[DOCUMENTATION_URL_KEYS.sort]).toBeUndefined()
    expect(params[DOCUMENTATION_URL_KEYS.completedSort]).toBeUndefined()
  })

  it('sync uses updateParams with push false', () => {
    const updateParams = vi.fn()
    syncDocumentationUrlParams({ updateParams }, { highlight: 'RHAISTRAT-1' })
    expect(updateParams).toHaveBeenCalledWith({ highlight: 'RHAISTRAT-1' }, { push: false })
  })
})