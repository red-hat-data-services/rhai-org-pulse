const register = require('../../../server/component-build-release-check');
const { REPORTS_KEY, REPORTS_ALTERNATE_KEY, LAST_ERROR_KEY, LAST_ERROR_ALTERNATE_KEY } = require('../../../server/component-build-release-check/storage');
const { RefreshSkip } = require('../../../../../shared/server/refresh-registry');

const route = '/component-build-release-check';

async function harness({ token = 'test-token', beforeWrite } = {}) {
  const data = new Map();
  const app = { use: vi.fn() };
  const registerRefresh = vi.fn();
  const sha = 'a'.repeat(40);
  const org = [{ full_name: 'opendatahub-io/feast', id: 1, default_branch: 'main', private: false }];
  const github = vi.fn(async (url) => {
    const path = new URL(url).pathname;
    if (path.startsWith('/orgs/')) return Response.json(org);
    if (path === '/repos/opendatahub-io/feast') return Response.json({ ...org[0], visibility: 'public' });
    if (path.endsWith('/actions/workflows')) return Response.json({ workflows: [
      { path: '.github/workflows/pr-build-validation.yml', name: 'PR Build Validation', state: 'active', id: 11 }
    ] });
    if (path.includes('/branches/')) return Response.json({ commit: { sha } });
    if (path.includes('/contents/')) return Response.json({ type: 'file', encoding: 'base64', sha,
      content: Buffer.from('on: [pull_request]\njobs:\n  build:\n    steps:\n      - name: Build image\n        run: ./scripts/validate-build.sh image\n').toString('base64') });
    return Response.json({ workflow_runs: [] });
  });
  vi.stubGlobal('fetch', github);
  register(app, {
    storage: {
      readFromStorage: async (key) => typeof data.get(key) === 'string' ? JSON.parse(data.get(key)) : data.get(key) ?? null,
      writeToStorage: async (key, value) => {
        await beforeWrite?.(key, value, data);
        data.set(key, value);
      }
    },
    secrets: { GITHUB_TOKEN: token },
    requireAuth: (req, res, next) => req.get('x-role') ? next() : res.sendStatus(401),
    requireAdmin: (req, res, next) => req.get('x-role') === 'admin' ? next() : res.sendStatus(403),
    requireScope: (scope) => (req, res, next) => req.get('x-scope') === scope ? next() : res.sendStatus(403),
    registerRefresh,
    RefreshSkip
  });
  const [[path, child]] = app.use.mock.calls;
  expect(path).toBe(route);
  async function request(path, { method = 'GET', headers = {}, params = {} } = {}) {
    const { route } = child.stack.find((layer) => layer.route.path === path);
    const req = { get: (key) => headers[key], params };
    const res = {
      status: 200,
      headers: new Headers(),
      set(name, value) { this.headers.set(name, value); return this; },
      sendStatus(value) { this.status = value; return this; },
      json: async () => undefined
    };
    const wrapper = {
      sendStatus: res.sendStatus.bind(res),
      set(name, value) { res.set(name, value); return this; },
      status(value) { res.sendStatus(value); return this; },
      json(value) { res.json = async () => value; return this; }
    };
    const handlers = route.stack.filter((item) => item.method === method.toLowerCase());
    expect(handlers.length).toBeGreaterThan(0);
    async function next(index) { await handlers[index]?.handle(req, wrapper, () => next(index + 1)); }
    await next(0);
    return res;
  }
  const manual = () => request('/refresh', { method: 'POST', headers: { 'x-role': 'admin', 'x-scope': 'system-health:write' } });
  const summary = async () => (await request('/summary', { headers: { 'x-role': 'member', 'x-scope': 'system-health:read' } })).json();
  return { request, manual, summary, data, github, scheduled: registerRefresh.mock.calls[0][1], registerRefresh };
}

beforeEach(() => { vi.stubEnv('DEMO_MODE', 'false'); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('component build release check routes and refresh registration', () => {
  it('uses the existing read/write scopes and admin guard', async () => {
    const { request, registerRefresh } = await harness();
    expect(registerRefresh).toHaveBeenCalledWith('component-build-release-check', expect.objectContaining({ cadence: '1h', timeout: 245_000 }));
    expect((await request('/summary')).status).toBe(401);
    expect((await request('/summary', { headers: { 'x-role': 'admin', 'x-scope': 'system-health:write' } })).status).toBe(403);
    expect((await request('/refresh', { method: 'POST', headers: { 'x-role': 'admin' } })).status).toBe(403);
    expect((await request('/refresh', { method: 'POST', headers: { 'x-role': 'member', 'x-scope': 'system-health:write' } })).status).toBe(403);
  });

  it('scopes repository detail and distinguishes invalid, unknown and discovered repositories', async () => {
    const { request, scheduled } = await harness();
    const path = '/repos/:repoKey';
    const headers = { 'x-role': 'member', 'x-scope': 'system-health:read' };
    expect((await request(path, { params: { repoKey: 'owner--repo' } })).status).toBe(401);
    expect((await request(path, { headers, params: { repoKey: 'owner--/etc' } })).status).toBe(400);
    expect((await request(path, { headers, params: { repoKey: 'owner--repo' } })).status).toBe(404);
    await scheduled.handler();
    const res = await request(path, { headers, params: { repoKey: 'opendatahub-io--feast' } });
    expect(await res.json()).toMatchObject({ repo: 'opendatahub-io/feast', workflows: [{ id: 11, runs: [] }] });
  });

  it('does not fetch or persist demo results', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    const { github, data, manual, summary, scheduled } = await harness();
    expect(await scheduled.handler()).toBeInstanceOf(RefreshSkip);
    expect(await (await manual()).json()).toMatchObject({ status: 'skipped' });
    expect(await summary()).toMatchObject({ lastSyncedAt: null, repos: [] });
    expect(github).not.toHaveBeenCalled();
    expect(data.size).toBe(0);
  });

  it('preserves last-known-good evidence and throws to the platform on a partial fetch', async () => {
    const { data, github, manual, scheduled, summary } = await harness();
    expect(await scheduled.handler()).toMatchObject({ status: 'success' });
    const snapshot = data.get(REPORTS_KEY);
    snapshot.discovery.scannedAt = '2020-01-01T00:00:00.000Z';
    const prior = github.getMockImplementation();
    const throttled = await manual();
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers.get('Retry-After'))).toBeGreaterThan(0);
    github.mockImplementation(async (url) => {
      if (url.includes('/feast/actions/workflows')) throw new Error('transient upstream failure');
      return prior(url);
    });
    await expect(scheduled.handler()).rejects.toThrow(/opendatahub-io\/feast/);
    expect(data.get(REPORTS_KEY)).toBe(snapshot);
    expect(snapshot.repos).toHaveLength(1);
    expect(await summary()).toMatchObject({ lastSyncedAt: snapshot.lastSyncedAt, lastError: { message: expect.stringContaining('/feast') } });
  });

  it('aborts at the fetch deadline and prevents a late result from publishing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { data, github, scheduled } = await harness();
    let finish;
    github.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const refresh = scheduled.handler();
    const failure = expect(refresh).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(240_000);
    expect(github.mock.calls[0][1].signal.aborted).toBe(true);
    expect(await scheduled.handler()).toBeInstanceOf(RefreshSkip);
    finish(Response.json({ workflow_runs: [] }));
    await failure;
    expect(data.has(REPORTS_KEY)).toBe(false);
  });

  it('keeps the scheduled/manual lock until a snapshot write settles', async () => {
    let release;
    let started;
    const writing = new Promise((resolve) => { started = resolve; });
    const pause = new Promise((resolve) => { release = resolve; });
    const { manual, scheduled, data } = await harness({ beforeWrite: async (key) => {
      if (key !== REPORTS_KEY) return;
      started();
      await pause;
    } });
    const refresh = scheduled.handler();
    await writing;
    try {
      expect(await (await manual()).json()).toMatchObject({ status: 'skipped', message: expect.stringContaining('in progress') });
      expect(data.has(REPORTS_KEY)).toBe(false);
    } finally {
      release();
      await refresh;
    }
    expect(data.has(REPORTS_KEY)).toBe(true);
  });

  it('serves the previous evidence and receipt if both writes are interrupted', async () => {
    let interrupt = false;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { data, github, scheduled, summary, request } = await harness({ beforeWrite: (key, _value, data) => {
        if (!interrupt) return;
        data.set(key, '{');
        throw new Error('Incomplete write');
      } });
      const prior = github.getMockImplementation();
      const { lastSyncedAt } = await scheduled.handler();
      github.mockRejectedValueOnce(new Error('Network unavailable'));
      await expect(scheduled.handler()).rejects.toThrow('Last complete data was not replaced.');
      const lastError = data.get(LAST_ERROR_KEY);
      expect(lastError).toBeDefined();
      github.mockImplementation(prior);

      interrupt = true;
      await expect(scheduled.handler()).rejects.toThrow('Could not refresh component build release check evidence.');
      expect(data.get(REPORTS_ALTERNATE_KEY)).toBe('{');
      expect(data.get(LAST_ERROR_ALTERNATE_KEY)).toBe('{');
      expect(await summary()).toMatchObject({ lastSyncedAt, totals: { repos: 1 }, lastError: { at: lastError.at, message: lastError.message } });
      const res = await request('/repos/:repoKey', { headers: { 'x-role': 'member', 'x-scope': 'system-health:read' }, params: { repoKey: 'opendatahub-io--feast' } });
      expect(await res.json()).toMatchObject({ repo: 'opendatahub-io/feast', lastSyncedAt });

      interrupt = false;
      await expect(scheduled.handler()).resolves.toMatchObject({ status: 'success' });
      expect(data.get(REPORTS_ALTERNATE_KEY)).toMatchObject({ storageRevision: 2 });
      expect((await summary()).totals.repos).toBe(1);
    } finally {
      warn.mockRestore();
    }
  });
});
