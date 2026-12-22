import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const githubAppToken = require('../../../../../shared/server/github-app-token')
const github = require('../../../server/kube-linter/github')
const { createScheduler, FETCH_TIMEOUT_MS } = require('../../../server/kube-linter/scheduler')
const { createKubeLinterStorage, REPORTS_KEY, REPORTS_ALTERNATE_KEY, LAST_FETCH_KEY, LAST_FETCH_ALTERNATE_KEY } = require('../../../server/kube-linter/storage')
const snapshot = { repositories: [{ name: 'sample' }] }
const oldSnapshot = { repositories: [{ name: 'previous' }] }

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function setup(collect = vi.fn().mockResolvedValue(snapshot), secrets = { GITHUB_TOKEN: 'synthetic-token' }) {
  const storage = { readFromStorage: vi.fn(async key => key === REPORTS_KEY ? oldSnapshot : null), writeToStorage: vi.fn().mockResolvedValue() }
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
    expect(storage.writeToStorage).toHaveBeenCalledWith(REPORTS_ALTERNATE_KEY, expect.objectContaining(snapshot))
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
    expect(storage.writeToStorage).not.toHaveBeenCalledWith(REPORTS_ALTERNATE_KEY, expect.objectContaining(oldSnapshot))
    expect((await scheduler.run()).status).toBe('success')
    expect(storage.writeToStorage).toHaveBeenCalledWith(REPORTS_ALTERNATE_KEY, expect.objectContaining(snapshot))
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

  it('keeps the published snapshot and receipt readable during and after interrupted writes', async () => {
    const files = new Map([
      [REPORTS_KEY, JSON.stringify(oldSnapshot)],
      [LAST_FETCH_KEY, JSON.stringify({ status: 'success', timestamp: 'earlier' })]
    ])
    const publishing = deferred()
    const writing = deferred()
    let rejectWrites = true
    const storage = {
      readFromStorage: vi.fn(async key => files.has(key) ? JSON.parse(files.get(key)) : null),
      writeToStorage: vi.fn(async (key, value) => {
        if (rejectWrites) {
          files.set(key, '{')
          if (key === REPORTS_ALTERNATE_KEY) {
            publishing.resolve()
            await writing.promise
          }
          throw Object.assign(new Error('Storage write failed'), { code: 'EIO' })
        }
        files.set(key, JSON.stringify(value))
      })
    }
    const scheduler = createScheduler({ storage, secrets: { GITHUB_TOKEN: 'synthetic-token' } }, vi.fn().mockResolvedValue(snapshot))
    const records = createKubeLinterStorage(storage)
    const refresh = scheduler.run()
    const result = expect(refresh).rejects.toThrow('Storage write failed')
    await publishing.promise
    expect(await records.reports.read()).toEqual(oldSnapshot)
    writing.resolve()
    await result
    expect(files.get(REPORTS_ALTERNATE_KEY)).toBe('{')
    expect(files.get(LAST_FETCH_ALTERNATE_KEY)).toBe('{')
    expect(await records.reports.read()).toEqual(oldSnapshot)
    expect(await records.lastFetch.read()).toEqual({ status: 'success', timestamp: 'earlier' })

    rejectWrites = false
    expect(await scheduler.run({ manual: true })).toMatchObject({ status: 'success' })
    expect(await records.reports.read()).toEqual(snapshot)
    expect(JSON.parse(files.get(REPORTS_KEY))).toEqual(oldSnapshot)
    expect(await records.lastFetch.read()).toMatchObject({ status: 'success', timestamp: expect.not.stringMatching('earlier') })
  })
})
