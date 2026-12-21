import { afterEach, describe, expect, it, vi } from 'vitest'

const register = require('../../../server/kube-linter')
const { REPORTS_KEY } = require('../../../server/kube-linter/scheduler')
const { RefreshSkip } = require('../../../../../shared/server/refresh-registry')
const github = require('../../../server/kube-linter/github')

function setup(snapshot = null) {
  const mounts = []
  const router = { use: (path, child) => mounts.push({ path, child }) }
  const scopeGuards = { 'system-health:read': vi.fn(), 'system-health:write': vi.fn() }
  const context = {
    storage: {
      readFromStorage: vi.fn(async key => key === REPORTS_KEY ? snapshot : null),
      writeToStorage: vi.fn().mockResolvedValue()
    },
    requireAuth: vi.fn(),
    requireAdmin: vi.fn(),
    requireScope: vi.fn(scope => scopeGuards[scope]),
    registerScopes: vi.fn(),
    registerRefresh: vi.fn(),
    secrets: { GITHUB_TOKEN: 'synthetic-token' },
    RefreshSkip
  }
  register(router, context)
  const [{ path, child }] = mounts
  return {
    path, context, scopeGuards,
    handlers: Object.fromEntries(child.stack.map(layer => [layer.route.path, layer.route.stack.map(item => item.handle)])),
    refresh: context.registerRefresh.mock.calls[0][1]
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('kube-linter System Health registration', () => {
  it('mounts scoped reads and admin writes without registering duplicate scopes', async () => {
    const { path, context, scopeGuards, handlers, refresh } = setup()
    expect(path).toBe('/kube-linter')
    expect(handlers['/summary'].slice(0, 2)).toEqual([context.requireAuth, scopeGuards['system-health:read']])
    expect(handlers['/refresh'].slice(0, 2)).toEqual([context.requireAdmin, scopeGuards['system-health:write']])
    expect(context.registerScopes).not.toHaveBeenCalled()
    expect(context.registerRefresh).toHaveBeenCalledExactlyOnceWith('kube-linter', expect.objectContaining({ cadence: '1h' }))
    expect(refresh.timeout).toBeGreaterThan(300000)
    const response = { json: vi.fn() }
    await handlers['/summary'].at(-1)({}, response)
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ inventory: { repoCount: 0, workflowCount: 0 }, lastSyncedAt: null, historyLimit: 10 }))
  })

  it('bounds and validates repository keys, serves detail only for a tracked repo, and keeps history out of summary', async () => {
    const history = [{ id: 1, attempt: 2, status: 'pending', at: '2026-01-02T00:00:00Z', checks: [] },
      { id: 2, attempt: 1, status: 'succeeded', at: '2026-01-01T00:00:00Z', checks: [] }]
    const snapshot = { repositories: [{ name: 'sample', branch: 'dev', workflows: [{ id: 1, name: 'Lint', lanes: {
      push: { history, codeScanning: { status: 'access-unavailable' } },
      pull_request: { history: [], codeScanning: { status: 'not-confirmed' } }
    } }] }] }
    const { context, scopeGuards, handlers } = setup(snapshot)
    const route = handlers['/repos/:repoKey']
    expect(route.slice(0, 2)).toEqual([context.requireAuth, scopeGuards['system-health:read']])
    const response = { json: vi.fn(), status: vi.fn().mockReturnThis() }
    for (const key of ['other--sample', 'opendatahub-io--sample/../test', 'opendatahub-io--sample\n', `opendatahub-io--${'a'.repeat(500)}`]) {
      await route.at(-1)({ params: { repoKey: key } }, response)
      expect(response.status).toHaveBeenLastCalledWith(400)
    }
    expect(context.storage.readFromStorage).not.toHaveBeenCalled()
    await route.at(-1)({ params: { repoKey: 'opendatahub-io--missing' } }, response)
    expect(response.status).toHaveBeenLastCalledWith(404)
    await route.at(-1)({ params: { repoKey: 'opendatahub-io--sample' } }, response)
    expect(response.json).toHaveBeenLastCalledWith(expect.objectContaining({ workflows: [expect.objectContaining({ lanes: expect.objectContaining({ push: expect.objectContaining({ history }) }) })] }))
    await handlers['/summary'].at(-1)({}, response)
    const projected = response.json.mock.lastCall[0]
    const row = projected.lanes.push.repos[0]
    expect(row).toMatchObject({ status: 'pending', lastResult: { status: 'succeeded' }, latestActivity: { status: 'pending' } })
    expect(row).not.toHaveProperty('history')
    expect(projected.lanes.pull_request.repos[0].status).toBe('no-runs')
  })

  it('maps a demo refresh to a platform skip without touching storage', async () => {
    vi.stubEnv('DEMO_MODE', 'true')
    const { context, refresh } = setup()
    expect(await refresh.handler()).toBeInstanceOf(RefreshSkip)
    expect(context.storage.writeToStorage).not.toHaveBeenCalled()
  })

  it('surfaces upstream errors to the platform so a failed refresh does not consume cadence', async () => {
    vi.stubEnv('DEMO_MODE', 'false')
    vi.spyOn(github, 'collect').mockRejectedValueOnce(Object.assign(new Error('rate limited'), { status: 429 }))
    const { refresh } = setup()
    await expect(refresh.handler()).rejects.toThrow('Could not refresh kube-linter evidence (HTTP 429)')
  })
})
