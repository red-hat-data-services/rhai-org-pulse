import { afterEach, describe, expect, it, vi } from 'vitest'

const productPages = require('../../server/delivery/product-pages')
const { syncLifecycle, LIFECYCLE_KEY } = require('../../server/build-health/lifecycle-sync')

function storage(initial = null) {
  let value = initial
  return {
    readFromStorage: vi.fn(async () => value),
    writeToStorage: vi.fn(async (key, data) => { value = data }),
    snapshot: () => value
  }
}

function response(payload, status = 200) {
  return { ok: status === 200, status, json: async () => payload }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('build health lifecycle collection', () => {
  it('retains maintenance and EOL releases, even without due dates', async () => {
    const data = storage()
    vi.spyOn(productPages, 'getProductPagesToken').mockResolvedValue('token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      { shortname: 'rhoai-3.4.z', phase: 600, canceled: false },
      { shortname: 'rhoai-2.25', phase: 1000, canceled: false },
      { name: 'rhoai-3.6', phase: 500, canceled: false },
      { shortname: 'rhoai-3.7', phase: 'unknown', canceled: 'no' }
    ])))
    const result = await syncLifecycle(data, { productPagesProductShortnames: ['rhoai'] })
    expect(result).toEqual({ status: 'ok', succeeded: ['rhoai'], failed: [] })
    expect(data.writeToStorage).toHaveBeenCalledWith(LIFECYCLE_KEY, expect.any(Object))
    const source = data.snapshot().sources[0]
    expect(source.status).toBe('ok')
    expect(Number.isFinite(Date.parse(source.fetchedAt))).toBe(true)
    expect(source.releases).toEqual([
      { name: 'rhoai-3.4.z', phase: 600, canceled: false, milestones: null },
      { name: 'rhoai-2.25', phase: 1000, canceled: false, milestones: null },
      { name: 'rhoai-3.6', phase: 500, canceled: false, milestones: null },
      { name: 'rhoai-3.7', phase: null, canceled: null, milestones: null }
    ])
  })

  it('retains raw milestone evidence and leaves incomplete evidence unknown', async () => {
    const data = storage()
    vi.spyOn(productPages, 'getProductPagesToken').mockResolvedValue('token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      { shortname: 'rhai-3.5', phase: 1000, major_milestones: [
        { name: '3.5 GA RHOAI RELEASE', draft: false },
        { name: '3.5 EA1 RHOAI RELEASE', draft: true },
        { name: '3.5 GA RHELAI RELEASE' },
        { name: '3.5 GA RHAII RELEASE', draft: null },
        { name: '3.5 GA RHAIIS RELEASE', draft: 'false' }
      ] },
      { shortname: 'rhai-3.6', major_milestones: [{ name: '3.6 GA RHOAI RELEASE' }, {}] },
      { shortname: 'rhai-3.7', major_milestones: [] },
      { shortname: 'rhai-3.8', major_milestones: 'invalid' }
    ])))
    await syncLifecycle(data, { productPagesProductShortnames: ['rhai'] })
    expect(data.snapshot().sources[0].releases).toEqual([
      { name: 'rhai-3.5', phase: 1000, canceled: null, milestones: [
        { name: '3.5 GA RHOAI RELEASE', draft: false },
        { name: '3.5 EA1 RHOAI RELEASE', draft: true },
        { name: '3.5 GA RHELAI RELEASE', draft: false },
        { name: '3.5 GA RHAII RELEASE', draft: null },
        { name: '3.5 GA RHAIIS RELEASE', draft: null }
      ] },
      { name: 'rhai-3.6', phase: null, canceled: null, milestones: null },
      { name: 'rhai-3.7', phase: null, canceled: null, milestones: [] },
      { name: 'rhai-3.8', phase: null, canceled: null, milestones: null }
    ])
  })

  it('updates successful sources and marks failures without changing old data or timestamps', async () => {
    const old = { shortname: 'rhoai', fetchedAt: '2026-01-01T00:00:00.000Z', releases: [{ name: 'rhoai-2.25', phase: 1000, canceled: false }], status: 'ok' }
    const data = storage({ schemaVersion: 1, sources: [old] })
    vi.spyOn(productPages, 'getProductPagesToken').mockResolvedValue('token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({}, 503)).mockResolvedValueOnce(response([])))
    const result = await syncLifecycle(data, { productPagesProductShortnames: ['rhoai', 'rhelai', 'rhaii'] })
    expect(result).toEqual({ status: 'partial', succeeded: ['rhelai'], failed: ['rhoai', 'rhaii'] })
    expect(data.snapshot().sources).toEqual([
      { ...old, status: 'failed' },
      expect.objectContaining({ shortname: 'rhelai', status: 'ok', releases: [] }),
      { shortname: 'rhaii', fetchedAt: null, releases: [], status: 'failed' }
    ])
  })

  it('follows pagination and rejects incomplete or untrusted pagination', async () => {
    vi.spyOn(productPages, 'getProductPagesToken').mockResolvedValue('token')
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ count: 2, next: '?product__shortname=rhoai&page=2', results: [{ shortname: 'rhoai-3.4', phase: 600, canceled: false }] }))
      .mockResolvedValueOnce(response({ count: 2, next: null, results: [{ shortname: 'rhoai-3.5', phase: 500, canceled: false }] }))
    vi.stubGlobal('fetch', fetchMock)
    const data = storage()
    expect((await syncLifecycle(data, { productPagesProductShortnames: ['rhoai'] })).status).toBe('ok')
    expect(data.snapshot().sources[0].releases).toHaveLength(2)
    fetchMock.mockReset().mockResolvedValueOnce(response({ count: 2, next: null, results: [{ shortname: 'rhoai-3.4' }] }))
    expect((await syncLifecycle(data, { productPagesProductShortnames: ['rhoai'] })).status).toBe('failed')
    expect(data.snapshot().sources[0].releases).toHaveLength(2)
    fetchMock.mockReset().mockResolvedValueOnce(response({ next: 'https://other.example/api/v7/releases/?product__shortname=rhoai', results: [] }))
    expect((await syncLifecycle(data, { productPagesProductShortnames: ['rhoai'] })).status).toBe('failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not mark malformed or unauthenticated fetches fresh', async () => {
    const data = storage()
    vi.spyOn(productPages, 'getProductPagesToken').mockResolvedValue('token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ unexpected: [] })))
    const result = await syncLifecycle(data, { productPagesProductShortnames: ['rhoai'] })
    expect(result.status).toBe('failed')
    expect(data.snapshot().sources[0]).toEqual({ shortname: 'rhoai', status: 'failed', fetchedAt: null, releases: [] })
    productPages.getProductPagesToken.mockResolvedValue(null)
    expect((await syncLifecycle(data, { productPagesProductShortnames: ['rhoai'] })).status).toBe('failed')
  })

  it('drops removed sources and normalizes duplicate configured shortnames', async () => {
    const old = { shortname: 'RHOAI', fetchedAt: '2026-01-01T00:00:00.000Z', releases: [{ name: 'rhoai-2.25', phase: 1000, canceled: false }], status: 'ok' }
    const data = storage({ schemaVersion: 1, sources: [old, { shortname: 'removed', fetchedAt: '2026-01-01T00:00:00.000Z', releases: [], status: 'failed' }] })
    vi.spyOn(productPages, 'getProductPagesToken').mockResolvedValue('token')
    const fetchMock = vi.fn().mockResolvedValue(response({}, 503))
    vi.stubGlobal('fetch', fetchMock)
    const result = await syncLifecycle(data, { productPagesProductShortnames: [' RHOAI ', 'rhoai'] })
    expect(result).toEqual({ status: 'failed', succeeded: [], failed: ['rhoai'] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(data.snapshot().sources).toEqual([{ ...old, shortname: 'rhoai', status: 'failed' }])
    expect((await syncLifecycle(data, { productPagesProductShortnames: [] })).status).toBe('skipped')
    expect(data.snapshot().sources).toEqual([])
  })
})
