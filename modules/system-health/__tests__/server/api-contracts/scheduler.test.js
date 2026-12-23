import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const express = require('express')
const registerSystemHealth = require('../../../server')
const githubFetch = require('../../../server/api-contracts/github-fetch')
const scheduler = require('../../../server/api-contracts/scheduler')
const { LAST_FETCH_KEY } = require('../../../server/api-contracts/storage')
const githubAppToken = require('../../../../../shared/server/github-app-token')
const { createRefreshRegistry, RefreshSkip } = require('../../../../../shared/server/refresh-registry')

const HANDLER = 'system-health:api-contracts'

function makeStorage() {
  const data = new Map()
  return {
    readFromStorage: vi.fn(async (key) => data.get(key)),
    writeToStorage: vi.fn(async (key, value) => { data.set(key, value) })
  }
}

async function registerWithRefreshRegistry(storage) {
  const registry = await createRefreshRegistry(storage)
  registerSystemHealth(express.Router(), {
    storage,
    secrets: { GITHUB_TOKEN: 'test-token' },
    requireAuth: vi.fn(),
    requireAdmin: vi.fn(),
    requireScope: () => vi.fn(),
    registerScopes: vi.fn(),
    registerRefresh(id, config) {
      if (id === 'api-contracts') registry.register(HANDLER, config)
    },
    RefreshSkip
  })
  return registry
}

describe('API-contract refresh scheduler', () => {
  beforeEach(() => {
    vi.stubEnv('DEMO_MODE', 'false')
    vi.spyOn(githubAppToken, 'getTokenSync').mockReturnValue(null)
    scheduler.init({ GITHUB_TOKEN: 'test-token' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('aborts a timed-out refresh without allowing manual or scheduled refreshes to overlap', async () => {
    vi.useFakeTimers()
    const storage = makeStorage()
    let settle
    const fetchAndStore = vi.spyOn(githubFetch, 'fetchAndStore')
      .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve }))
      .mockResolvedValueOnce({ status: 'success' })

    const first = scheduler.runFetch(storage)
    expect(scheduler.isFetchInProgress()).toBe(true)
    const signal = fetchAndStore.mock.calls[0][0].signal
    await vi.advanceTimersByTimeAsync(scheduler.FETCH_TIMEOUT_MS + 1)

    expect(signal.aborted).toBe(true)
    await expect(scheduler.runFetch(storage)).resolves.toMatchObject({ status: 'skipped' })
    await expect(scheduler.manualRefresh(storage)).resolves.toMatchObject({ status: 'skipped' })
    expect(fetchAndStore).toHaveBeenCalledTimes(1)

    settle({ status: 'success' })
    await expect(first).resolves.toMatchObject({ status: 'error', message: 'API-contract refresh timed out' })
    await expect(storage.readFromStorage(LAST_FETCH_KEY)).resolves.toMatchObject({ status: 'error' })
    expect(scheduler.isFetchInProgress()).toBe(false)
    await expect(scheduler.runFetch(storage)).resolves.toMatchObject({ status: 'success' })
    await expect(scheduler.manualRefresh(storage)).resolves.toMatchObject({ status: 'cooldown', httpStatus: 429 })
  })

  it('uses the platform GitHub App token, even without a PAT, and picks up rotation', async () => {
    scheduler.init({})
    githubAppToken.getTokenSync.mockReturnValue('first-installation-token')
    const fetchAndStore = vi.spyOn(githubFetch, 'fetchAndStore').mockResolvedValue({ status: 'success' })
    const storage = makeStorage()

    expect(scheduler.getTokenSource()).toBe('GitHub App')
    await scheduler.runFetch(storage)
    githubAppToken.getTokenSync.mockReturnValue('rotated-installation-token')
    await scheduler.runFetch(storage)

    expect(fetchAndStore.mock.calls.map(([options]) => options.token))
      .toEqual(['first-installation-token', 'rotated-installation-token'])
  })

  it('does not consume hourly cadence until the shared registry sees a complete refresh', async () => {
    const storage = makeStorage()
    const registry = await registerWithRefreshRegistry(storage)
    const fetchAndStore = vi.spyOn(githubFetch, 'fetchAndStore')
      .mockResolvedValueOnce({ status: 'partial', message: 'Workflow discovery was incomplete' })
      .mockResolvedValueOnce({ status: 'success' })

    const partial = await registry.runAll()
    await expect(partial.execution).resolves.toMatchObject({
      [HANDLER]: { success: false, error: 'Workflow discovery was incomplete' }
    })
    await expect(storage.readFromStorage(LAST_FETCH_KEY)).resolves.toMatchObject({ status: 'partial' })

    const retry = await registry.runAll()
    await expect(retry.execution).resolves.toMatchObject({ [HANDLER]: { success: true } })
    const withinHour = await registry.runAll()
    expect(withinHour.counts).toEqual({ total: 1, due: 0, skipped: 1 })
    expect((await registry.getStatus()).handlers[HANDLER].baseCadence).toBe('1h')
    expect(fetchAndStore).toHaveBeenCalledTimes(2)
  })

  it('skips registered refreshes in demo mode without contacting GitHub or writing a fetch receipt', async () => {
    vi.stubEnv('DEMO_MODE', 'true')
    const storage = makeStorage()
    const registry = await registerWithRefreshRegistry(storage)
    const fetchAndStore = vi.spyOn(githubFetch, 'fetchAndStore')

    const result = await registry.runAll()
    await expect(result.execution).resolves.toMatchObject({
      [HANDLER]: { skipped: true, reason: 'Refresh disabled in demo mode' }
    })
    expect((await registry.getStatus()).handlers[HANDLER].lastSuccessfulRun).toBeNull()
    await expect(storage.readFromStorage(LAST_FETCH_KEY)).resolves.toBeUndefined()
    expect(fetchAndStore).not.toHaveBeenCalled()
  })
})
