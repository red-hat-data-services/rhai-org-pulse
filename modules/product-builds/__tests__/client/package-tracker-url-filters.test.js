import { describe, it, expect } from 'vitest'
import {
  buildPackageTrackerUrlPatch,
  hydratePackageTrackerFromParams,
  hasPackageTrackerUrlParams,
  PACKAGE_TRACKER_URL_KEYS,
} from '../../client/utils/package-tracker-url-filters.js'

describe('package-tracker-url-filters', () => {
  it('hasPackageTrackerUrlParams is false when empty', () => {
    expect(hasPackageTrackerUrlParams({ tab: 'tracker' })).toBe(false)
  })

  it('hydrates risk, release, ticket, sort, and expanded rows', () => {
    const hydrated = hydratePackageTrackerFromParams({
      [PACKAGE_TRACKER_URL_KEYS.risk]: 'overdue',
      [PACKAGE_TRACKER_URL_KEYS.release]: '3.5',
      [PACKAGE_TRACKER_URL_KEYS.ticket]: 'rhai-99',
      [PACKAGE_TRACKER_URL_KEYS.sort]: 'key',
      [PACKAGE_TRACKER_URL_KEYS.sortDir]: 'asc',
      [PACKAGE_TRACKER_URL_KEYS.expanded]: 'RHAI-1,RHAI-2',
    })
    expect(hydrated.risk).toBe('overdue')
    expect(hydrated.release).toBe('3.5')
    expect(hydrated.ticketSearch).toBe('rhai-99')
    expect(hydrated.sortField).toBe('key')
    expect(hydrated.sortDir).toBe('asc')
    expect([...hydrated.expandedRows]).toEqual(['RHAI-1', 'RHAI-2'])
    expect(hydrated.error).toBe('')
  })

  it('omits default sort from URL patch', () => {
    const patch = buildPackageTrackerUrlPatch({
      risk: 'All',
      release: 'All',
      ticketSearch: '',
      sortField: 'days_overdue',
      sortDir: 'desc',
      expandedRows: new Set(),
    })
    expect(patch[PACKAGE_TRACKER_URL_KEYS.sort]).toBeUndefined()
    expect(patch[PACKAGE_TRACKER_URL_KEYS.sortDir]).toBeUndefined()
  })

  it('builds patch for active filters', () => {
    const patch = buildPackageTrackerUrlPatch({
      risk: 'at_risk',
      release: 'None',
      ticketSearch: 'RHAI-123',
      sortField: 'package',
      sortDir: 'asc',
      expandedRows: new Set(['RHAI-456']),
    })
    expect(patch).toEqual({
      [PACKAGE_TRACKER_URL_KEYS.risk]: 'at_risk',
      [PACKAGE_TRACKER_URL_KEYS.release]: 'None',
      [PACKAGE_TRACKER_URL_KEYS.ticket]: 'RHAI-123',
      [PACKAGE_TRACKER_URL_KEYS.sort]: 'package',
      [PACKAGE_TRACKER_URL_KEYS.sortDir]: 'asc',
      [PACKAGE_TRACKER_URL_KEYS.expanded]: 'RHAI-456',
    })
  })
})