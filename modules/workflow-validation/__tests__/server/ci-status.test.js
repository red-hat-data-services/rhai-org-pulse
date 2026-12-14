import { describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'

const { ciJobReference, createCiStatusLookup } = require('../../server/ci-status')

const url = 'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows/-/jobs/200'
const announcement = { ci_job_id: '200', ci_pipeline_id: '100', ci_job_url: url }
const job = ciJobReference(announcement)
const signal = new AbortController().signal

describe('GitLab job status', () => {
  it('uses only job references for the configured GitLab project', () => {
    expect(job).toEqual({ id: '200', pipelineId: '100', url })
    expect(ciJobReference({ ...announcement, ci_job_url: url.replace('rhoai-customer-workflows', 'other-project') })).toBeNull()
    expect(ciJobReference({ ...announcement, ci_job_url: url.replace('/200', '/201') })).toBeNull()
  })

  it.each([
    ['2026-12-09T02:26:06.358040Z 01O WFV_CI_COMPLETE job=200\r\n', 'completed', { status: 206 }],
    ['WFV_CI_COMPLETE job=200\n', 'completed', { status: 200, headers: { 'Content-Length': '24' } }],
    ['WFV_CI_COMPLETE job=200\n', 'failed', { status: 200, headers: { 'Content-Length': '65537' } }],
    ['2026-12-09T02:26:06.358040Z 01O [workflow-reporter] RCA agent completed\r\n', 'completed', { status: 206 }],
    ['$ echo "[workflow-reporter] RCA agent completed"\nRCA agent completed\n', 'failed', { status: 206 }],
    ['$ printf "WFV_CI_COMPLETE job=200"\nWFV_CI_COMPLETE job=201\n', 'failed', { status: 206 }]
  ])('classifies a failed job from its trace and bypasses the cache on refresh (%s)', async (trace, state, traceOptions) => {
    const payload = { id: 200, status: 'failed', pipeline: { id: 100, project_id: 387270 } }
    const fetch = vi.fn().mockImplementation(async request => request.endsWith('/trace')
      ? new Response(trace, traceOptions)
      : Response.json(payload))
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)

    await expect(lookup(job, { signal })).resolves.toEqual({ state, url })
    await lookup(job, { signal })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][0]).toBe('https://gitlab.cee.redhat.com/api/v4/projects/387270/jobs/200')
    expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
    expect(fetch.mock.calls[1][0]).toBe('https://gitlab.cee.redhat.com/api/v4/projects/387270/jobs/200/trace')
    expect(fetch.mock.calls[1][1].headers.Range).toBe('bytes=-65536')
    await lookup(job, { signal, refresh: true })
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('keeps a failed job failed when the trace cannot be read', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: 200, status: 'failed', pipeline: { id: 100, project_id: 387270 } }))
      .mockRejectedValueOnce(new TypeError('trace request failed'))
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)

    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'failed', url })
  })

  it('reads the RCA completion line from a slow GitLab trace', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: 200, status: 'failed', pipeline: { id: 100, project_id: 387270 } }))
      .mockImplementationOnce(async (_url, options) => {
        await delay(2200, undefined, { signal: options.signal })
        return new Response('[workflow-reporter] RCA agent completed\n', { status: 206 })
      })
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)

    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'completed', url })
  })

  it('shows Unknown for an unavailable response or a job from a different pipeline', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ id: 200, status: 'failed', pipeline: { id: 101, project_id: 387270 } }))
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)

    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'unknown', url })
    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'unknown', url })
  })

  it('shows Unknown when GitLab is unreachable and reports success after it recovers', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ id: 200, status: 'success', pipeline: { id: 100, project_id: 387270 } }))
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)

    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'unknown', url })
    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'success', url })
  })

  it('routes requests through the configured HTTPS proxy', async () => {
    const destinations = []
    const proxy = createServer()
    proxy.on('connect', (request, socket) => {
      destinations.push(request.url)
      socket.destroy()
    })
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
    vi.stubEnv('HTTPS_PROXY', `http://127.0.0.1:${proxy.address().port}`)
    vi.stubEnv('https_proxy', undefined)
    vi.stubEnv('NO_PROXY', '')
    vi.stubEnv('no_proxy', undefined)

    try {
      const lookup = createCiStatusLookup(() => 'test-secret')
      await expect(lookup(job, { signal })).resolves.toEqual({ state: 'unknown', url })
      expect(destinations).toEqual(['gitlab.cee.redhat.com:443'])
    } finally {
      vi.unstubAllEnvs()
      await new Promise(resolve => proxy.close(resolve))
    }
  })

  it('keeps the newer status when a slow lookup finishes after a refresh', async () => {
    const slow = Promise.withResolvers()
    const pipeline = { id: 100, project_id: 387270 }
    const fetch = vi.fn()
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(Response.json({ id: 200, status: 'success', pipeline }))
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)

    const initial = lookup(job, { signal })
    await expect(lookup(job, { signal, refresh: true })).resolves.toEqual({ state: 'success', url })
    slow.resolve(Response.json({ id: 200, status: 'running', pipeline }))
    await expect(initial).resolves.toEqual({ state: 'success', url })
    await expect(lookup(job, { signal })).resolves.toEqual({ state: 'success', url })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('ignores an expired cache entry when a newer lookup fails', async () => {
    const slow = Promise.withResolvers()
    const pipeline = { id: 100, project_id: 387270 }
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: 200, status: 'running', pipeline }))
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    const lookup = createCiStatusLookup(() => 'test-secret', fetch)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)

    try {
      await expect(lookup(job, { signal })).resolves.toEqual({ state: 'running', url })
      now.mockReturnValue(11_000)
      const inFlight = lookup(job, { signal })
      await expect(lookup(job, { signal, refresh: true })).resolves.toEqual({ state: 'unknown', url })
      slow.resolve(Response.json({ id: 200, status: 'success', pipeline }))
      await expect(inFlight).resolves.toEqual({ state: 'success', url })
    } finally {
      now.mockRestore()
    }
  })
})
