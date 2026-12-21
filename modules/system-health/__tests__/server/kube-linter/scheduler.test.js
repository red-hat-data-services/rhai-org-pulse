import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const githubAppToken = require('../../../../../shared/server/github-app-token')
const github = require('../../../server/kube-linter/github')
const { createScheduler, REPORTS_KEY, LAST_FETCH_KEY, FETCH_TIMEOUT_MS } = require('../../../server/kube-linter/scheduler')
const snapshot = { repositories: [{ name: 'sample' }] }
const oldSnapshot = { repositories: [{ name: 'previous' }] }

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function setup(collect = vi.fn().mockResolvedValue(snapshot), secrets = { GITHUB_TOKEN: 'synthetic-token' }) {
  const storage = { readFromStorage: vi.fn().mockResolvedValue(oldSnapshot), writeToStorage: vi.fn().mockResolvedValue() }
  return { storage, collect, scheduler: createScheduler({ storage, secrets }, collect) }
}

beforeEach(() => {
  vi.stubEnv('DEMO_MODE', 'false')
  vi.spyOn(githubAppToken, 'getTokenSync').mockReturnValue(null)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('kube-linter refresh', () => {
  it('uses a rotating App token without a PAT and prefers it over fallback credentials', async () => {
    githubAppToken.getTokenSync.mockReturnValueOnce('synthetic-app-token').mockReturnValueOnce('synthetic-rotated-token')
    const client = vi.spyOn(github, 'createClient')
    expect((await setup(undefined, {}).scheduler.run()).status).toBe('success')
    expect((await setup().scheduler.run()).status).toBe('success')
    expect(client.mock.calls.map(([token]) => token)).toEqual(['synthetic-app-token', 'synthetic-rotated-token'])
  })

  it('skips demo mode without even reading the token or storage', async () => {
    vi.stubEnv('DEMO_MODE', 'true')
    const { storage, collect, scheduler } = setup()
    expect(await scheduler.run({ manual: true })).toMatchObject({ status: 'skipped' })
    expect(githubAppToken.getTokenSync).not.toHaveBeenCalled()
    expect(storage.readFromStorage).not.toHaveBeenCalled()
    expect(storage.writeToStorage).not.toHaveBeenCalled()
    expect(collect).not.toHaveBeenCalled()
  })

  it('keeps the last complete snapshot and allows retry after a discovery or collection error', async () => {
    const { storage, collect, scheduler } = setup()
    collect.mockRejectedValueOnce(Object.assign(new Error('upstream unavailable'), { status: 503 }))
    expect(await scheduler.run()).toMatchObject({ status: 'error', message: expect.stringContaining('503') })
    expect(collect).toHaveBeenCalledWith(expect.objectContaining({ previous: oldSnapshot }))
    expect(storage.writeToStorage).toHaveBeenCalledExactlyOnceWith(LAST_FETCH_KEY, expect.objectContaining({ status: 'error' }))
    expect((await scheduler.run({ manual: true })).status).toBe('success')
    expect(storage.writeToStorage).toHaveBeenCalledWith(REPORTS_KEY, snapshot)
    expect(await scheduler.run({ manual: true })).toMatchObject({ status: 'cooldown', retryAfter: 300 })
  })

  it('does not allow a timed-out collector to write or overlap a newer refresh', async () => {
    vi.useFakeTimers()
    const started = deferred()
    const held = deferred()
    const { storage, collect, scheduler } = setup()
    collect.mockImplementationOnce(({ signal }) => { started.resolve(signal); return held.promise })
    const first = scheduler.run()
    const signal = await started.promise
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS)
    expect(signal.aborted).toBe(true)
    expect((await scheduler.run({ manual: true })).status).toBe('skipped')
    held.resolve(oldSnapshot)
    expect(await first).toMatchObject({ status: 'error', message: expect.stringContaining('timed out') })
    expect(storage.writeToStorage).not.toHaveBeenCalledWith(REPORTS_KEY, oldSnapshot)
    expect((await scheduler.run()).status).toBe('success')
    expect(storage.writeToStorage).toHaveBeenCalledWith(REPORTS_KEY, snapshot)
  })

  it('keeps the lock if the deadline fires during a storage write', async () => {
    vi.useFakeTimers()
    const pendingWrite = deferred()
    const started = deferred()
    const { storage, scheduler } = setup()
    storage.writeToStorage.mockImplementationOnce(() => { started.resolve(); return pendingWrite.promise })
    const first = scheduler.run({ manual: true })
    await started.promise
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS)
    expect((await scheduler.run()).status).toBe('skipped')
    pendingWrite.resolve()
    expect((await first).status).toBe('success')
  })
})
