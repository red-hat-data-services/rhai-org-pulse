import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const registerRoutes = require('../../../server/api-contracts/routes')

const fixture = JSON.parse(readFileSync(
  join(__dirname, '../../../../../fixtures/system-health/api-contracts/reports.json'),
  'utf8'
))

function makeStorage(data = {}) {
  const store = { ...data }
  return {
    async readFromStorage(key) {
      return store[key] ? JSON.parse(JSON.stringify(store[key])) : null
    },
    async writeToStorage(key, value) {
      store[key] = value
    }
  }
}

function makeRouter() {
  const routes = { get: {}, post: {} }
  return {
    get: vi.fn(function(path, ...handlers) {
      routes.get[path] = handlers
    }),
    post: vi.fn(function(path, ...handlers) {
      routes.post[path] = handlers
    }),
    _routes: routes
  }
}

function makeRes() {
  const res = {
    _status: 200,
    _json: null,
    set: vi.fn(() => res),
    status(code) { res._status = code; return res },
    json(data) { res._json = data; return res }
  }
  return res
}

async function invoke(router, method, path, { query = {}, params = {} } = {}) {
  const handlers = router._routes[method][path]
  expect(handlers).toBeDefined()
  const req = { query, params, body: {} }
  const res = makeRes()
  for (const handler of handlers) {
    await handler(req, res)
  }
  return res
}

const STORAGE_KEY = 'system-health/api-contracts/reports.json'

describe('api-contracts routes', () => {
  let router, storage, scheduler, requireAdmin

  beforeEach(() => {
    vi.clearAllMocks()
    storage = makeStorage({ [STORAGE_KEY]: fixture })
    scheduler = { manualRefresh: vi.fn() }
    requireAdmin = vi.fn()
    router = makeRouter()
    registerRoutes(router, {
      storage,
      requireAuth: vi.fn(),
      requireAdmin,
      requireScope: vi.fn(() => vi.fn()),
      scheduler
    })
  })

  it('registers all expected routes', () => {
    expect(Object.keys(router._routes.get)).toEqual(expect.arrayContaining(['/summary', '/status', '/repos/:repoKey']))
    expect(Object.keys(router._routes.post)).toContain('/refresh')
  })

  it('guards refresh with admin auth', () => {
    expect(router._routes.post['/refresh']).toContain(requireAdmin)
  })

  it('returns totals and repo projections from stored reports', async () => {
    const res = await invoke(router, 'get', '/summary')

    expect(res._status).toBe(200)
    expect(res._json.totals).toMatchObject({
      repoCount: 26,
      passingRepos: 24,
      failingRepos: 1,
      pendingRepos: 1,
      noRunRepos: 0,
      breakingFindings: 16
    })
    expect(res._json.repos).toHaveLength(26)
    expect(res._json.repos[0]).not.toHaveProperty('workflows')
    expect(res._json.recentFailures[0].repo).toBe('opendatahub-io/eval-hub')
  })

  it('filters the summary by status and contract kind', async () => {
    const failed = await invoke(router, 'get', '/summary', { query: { status: 'fail' } })
    expect(failed._json.repos.map((repo) => repo.name)).toEqual(['eval-hub'])

    const consumer = await invoke(router, 'get', '/summary', { query: { kind: 'consumer' } })
    expect(consumer._json.repos.map((repo) => repo.name)).toEqual(['odh-dashboard'])
  })

  it('returns the full workflow detail for a repo', async () => {
    const res = await invoke(router, 'get', '/repos/:repoKey', {
      params: { repoKey: 'opendatahub-io--eval-hub' }
    })

    expect(res._status).toBe(200)
    expect(res._json.repo).toBe('opendatahub-io/eval-hub')
    expect(res._json.workflows).toHaveLength(1)
    expect(res._json.workflows[0].reports[0].findingsCount).toBe(8)
    expect(res._json.id).toBe('opendatahub-io--eval-hub')
  })

  it.each(['not-a-key', '--repo', 'owner--', 'owner--repo/extra', 'owner--repo\n'])(
    'rejects a malformed repo key (%j)', async (repoKey) => {
      const invalid = await invoke(router, 'get', '/repos/:repoKey', { params: { repoKey } })
      expect(invalid._status).toBe(400)
    }
  )

  it('accepts dashes, dots, and underscores in well-formed repo keys', async () => {
    const missing = await invoke(router, 'get', '/repos/:repoKey', {
      params: { repoKey: 'opendatahub-io--example--repo_v1.0' }
    })
    expect(missing._status).toBe(404)
  })

  it('reports data freshness', async () => {
    const res = await invoke(router, 'get', '/status')
    expect(res._json).toEqual({
      dataAvailable: true,
      lastSyncedAt: fixture.lastSyncedAt,
      org: 'opendatahub-io',
      repoCount: 26
    })
  })

  it('returns cooldown as HTTP 429 and success payloads from refresh', async () => {
    scheduler.manualRefresh.mockResolvedValueOnce({ status: 'cooldown', retryAfter: 30, httpStatus: 429 })
    const cooldown = await invoke(router, 'post', '/refresh')
    expect(cooldown._status).toBe(429)
    expect(cooldown.set).toHaveBeenCalledWith('Retry-After', '30')
    expect(cooldown._json).toEqual({ status: 'cooldown', retryAfter: 30 })

    scheduler.manualRefresh.mockResolvedValueOnce({ status: 'success', repoCount: 26 })
    const success = await invoke(router, 'post', '/refresh')
    expect(success._status).toBe(200)
    expect(success._json).toEqual({ status: 'success', repoCount: 26 })
  })

  it('omits the refresh route when no scheduler is provided', () => {
    const bareRouter = makeRouter()
    registerRoutes(bareRouter, {
      storage,
      requireAuth: vi.fn(),
      requireAdmin,
      requireScope: vi.fn(() => vi.fn())
    })
    expect(bareRouter._routes.post['/refresh']).toBeUndefined()
  })
})
