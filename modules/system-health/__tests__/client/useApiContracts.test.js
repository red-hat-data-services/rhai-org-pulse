import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/client/services/api', () => ({ apiRequest: vi.fn() }))

import { apiRequest } from '@shared/client/services/api'
import { useApiContracts } from '../../client/composables/useApiContracts.js'

describe('useApiContracts summary requests', () => {
  beforeEach(() => { vi.mocked(apiRequest).mockReset() })

  it.each(['success', 'error'])('ignores an older %s after a refresh reloads the summary', async (kind) => {
    const older = Promise.withResolvers()
    const latest = { lastSyncedAt: '2026-12-18T16:00:00Z' }
    vi.mocked(apiRequest)
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ status: 'success' })
      .mockResolvedValueOnce(latest)
    const { loadSummary, refresh, summary, error, loading } = useApiContracts()
    const initial = loadSummary()
    await refresh()

    if (kind === 'success') older.resolve({ lastSyncedAt: '2026-12-17T16:00:00Z' })
    else older.reject(new Error('Old summary request failed'))
    await initial

    expect(summary.value).toEqual(latest)
    expect(error.value).toBeNull()
    expect(loading.value).toBe(false)
  })

  it('keeps loading while the newest summary request is still pending', async () => {
    const older = Promise.withResolvers()
    const newer = Promise.withResolvers()
    vi.mocked(apiRequest).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const { loadSummary, loading } = useApiContracts()
    const firstRequest = loadSummary()
    const secondRequest = loadSummary()
    older.resolve({})
    await firstRequest
    expect(loading.value).toBe(true)

    newer.resolve({})
    await secondRequest
    expect(loading.value).toBe(false)
  })
})
