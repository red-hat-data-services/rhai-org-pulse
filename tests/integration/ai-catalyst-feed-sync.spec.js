const { test: base, expect } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const express = require('express');
const coreDir = path.dirname(require.resolve('@org-pulse/core/package.json'));
const storage = require(path.join(coreDir, 'shared/server/storage'));
const { createTestContext } = require(path.join(coreDir, 'shared/server/module-context'));
const { setupErrorTracking, logCapturedErrors } = require('./helpers');

/**
 * Integration tests for the AI Catalyst feed sync against a local stub
 *
 * Each test owns a non-demo Express backend, temporary storage, a dummy
 * credential and a loopback feed stub. Browser module requests are routed
 * to that backend; BASE_URL is only used to load the frontend shell.
 * No configured deployment or developer data is changed, and no feed tests
 * skip themselves when the frontend shell uses demo mode.
 *
 * Tag: @ai-catalyst
 * Usage: npx playwright test tests/integration/ai-catalyst-feed-sync.spec.js --workers=1
 */

const test = base.extend({
  backend: async ({ playwright }, use) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-catalyst-feed-'));
    const previousDataDir = storage.DATA_DIR;
    const previousDemoMode = process.env.DEMO_MODE;
    process.env.DEMO_MODE = 'false';
    const registerPath = require.resolve('../../modules/ai-catalyst/server');
    delete require.cache[registerPath];
    const registerRoutes = require(registerPath);
    if (previousDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = previousDemoMode;
    const { clearCache } = require('../../modules/ai-catalyst/server/showcase/feed-sync');
    storage.initStorage({ dataDir });
    clearCache();
    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerRoutes(router, createTestContext({
      storage,
      secrets: { POC_EXPLORER_FEED_TOKEN: 'integration-dummy-token' },
      resolveSecret: key => key === 'POC_EXPLORER_ALLOW_LOOPBACK' ? '1' : undefined,
      requireAdmin: (req, res, next) => req.get('authorization') === 'Bearer integration-admin'
        ? next() : res.status(403).json({ error: 'Admin required' }),
    }));
    app.use('/api/modules/ai-catalyst', router);
    const server = http.createServer(app);
    let request;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const baseUrl = `http://127.0.0.1:${server.address().port}`;
      request = await playwright.request.newContext({
        baseURL: baseUrl, extraHTTPHeaders: { Authorization: 'Bearer integration-admin' },
      });
      await use({ request, baseUrl, dataDir });
    } finally {
      if (request) await request.dispose();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      clearCache();
      storage.initStorage({ dataDir: previousDataDir });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  },
  request: async ({ backend }, use) => use(backend.request),
  page: async ({ page, backend }, use) => {
    await page.route('**/api/modules/ai-catalyst/**', async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: backend.baseUrl + url.pathname + url.search });
      await route.fulfill({ response });
    });
    await use(page);
  },
});

const STUB_BOARD_MONTH = '2026-04';
const STUB_BOARD_PAYLOAD = {
  kind: 'board',
  name: `board-${STUB_BOARD_MONTH}`,
  count: 2,
  columns: ['title', 'unique_id', 'impact_score', 'gpu_required'],
  rows: [
    { title: 'Stub Board Candidate', unique_id: 'org/stub-candidate', source: 'github', category: 'model-inference', impact_score: '8.5', gpu_required: 'yes', has_dockerfile: 'yes' },
    { title: 'Second Stub Candidate', unique_id: 'org/stub-candidate-2', source: 'hn', category: 'agentic-ai', impact_score: '7', gpu_required: 'no' },
  ],
};

// Distinctive showcase entry served only by the stub, so rendering tests can
// prove the catalog displays data that round-tripped through the sync. It
// deliberately avoids the data-science-engineering pillar to stay compatible
// with the "No projects match your filters" test in ai-catalyst.spec.js.
const STUB_SHOWCASE_MARKER_ENTRY = {
  slug: 'stub-synced-entry',
  title: 'Stub Synced Showcase Entry',
  status: 'active',
  sort_order: 99,
  short_summary: 'Entry served by the local feed stub',
  strategy_pillar_key: 'model-inference',
};

const SHOWCASE_ENTRY_FEED_KEYS = {
  slug: 'slug', title: 'title', status: 'status', sort_order: 'sortOrder',
  short_summary: 'shortSummary', customer_problem: 'customerProblem',
  solution_summary: 'solutionSummary', capability_tags: 'capabilityTags',
  customer_need_tags: 'customerNeedTags', strategy_pillar_key: 'strategyPillarKey',
};
const SHOWCASE_PILLAR_FEED_KEYS = {
  pillar_key: 'pillarKey', title: 'title', short_title: 'shortTitle',
  summary: 'summary', sort_order: 'sortOrder', visual_url: 'visualUrl', color: 'color',
};

function toFeedRows(items, keyMap) {
  return items.map(item => Object.fromEntries(
    Object.entries(keyMap).map(([feedKey, prop]) => [feedKey, item[prop]]),
  ));
}

function loadFixtureShowcaseData() {
  return require('../../fixtures/ai-catalyst/showcase/showcase-data.json');
}

function startFeedStub() {
  const fixtureShowcase = loadFixtureShowcaseData();
  const defaultBoardName = `board-${STUB_BOARD_MONTH}`;
  const stub = {
    requests: [],
    malformedBoards: new Set(),
    showcasePayload: null,
    // Raw bytes (Buffer/string) served verbatim for /feed/showcase.json, so
    // tests can exercise the real streaming client against producer bytes.
    showcaseRaw: null,
    boards: new Map([[defaultBoardName, structuredClone(STUB_BOARD_PAYLOAD)]]),
    get boardPayload() {
      return this.boards.get(defaultBoardName);
    },
    set boardPayload(value) {
      this.boards.set(defaultBoardName, value);
    },
    baseUrl: null,
    server: null,
  };

  stub.server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    stub.requests.push({ path: req.url, auth: req.headers.authorization || '' });
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (!req.headers.authorization || !req.headers.authorization.startsWith('Bearer ')) {
      return send(401, { error: 'unauthorized' });
    }
    if (url.pathname === '/feed/boards.json') {
      return send(200, { boards: [...stub.boards.keys()] });
    }
    if (url.pathname === '/feed/board.json') {
      const board = url.searchParams.get('board');
      if (stub.malformedBoards.has(board)) return send(200, {});
      if (stub.boards.has(board)) return send(200, stub.boards.get(board));
      return send(404, { error: 'unknown board', known: [...stub.boards.keys()] });
    }
    if (url.pathname === '/feed/showcase.json') {
      if (url.searchParams.get('portal') !== '1') {
        return send(404, { error: 'not found' });
      }
      if (stub.showcaseRaw !== null) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(stub.showcaseRaw);
      }
      if (stub.showcasePayload) return send(200, stub.showcasePayload);
      return send(200, {
        showcase_entries: [...toFeedRows(fixtureShowcase.entries, SHOWCASE_ENTRY_FEED_KEYS), STUB_SHOWCASE_MARKER_ENTRY],
        strategy_pillars: toFeedRows(fixtureShowcase.pillars, SHOWCASE_PILLAR_FEED_KEYS),
        site_config: {},
        generated_at: new Date().toISOString(),
      });
    }
    return send(404, { error: 'not found' });
  });

  return new Promise(resolve => {
    stub.server.listen(0, '127.0.0.1', () => {
      stub.baseUrl = `http://127.0.0.1:${stub.server.address().port}`;
      resolve(stub);
    });
  });
}

test.describe('AI Catalyst feed sync (local stub) @ai-catalyst', () => {
  test.describe.configure({ mode: 'default' });

  let stub = null;

  test.beforeEach(async () => {
    stub = await startFeedStub();
  });

  test.afterEach(async () => {
    if (stub && stub.server.listening) await new Promise(resolve => stub.server.close(resolve));
  });

  // Seed helper: point the module at this test's own stub and run one
  // successful board sync, so every test starts from known state.
  async function seedSyncedBoard(request) {
    const saveRes = await request.post('/api/modules/ai-catalyst/board-config', {
      data: { feedUrl: stub.baseUrl },
    });
    expect(saveRes.ok()).toBe(true);
    // Board reads load pillar data through the showcase read path; point it
    // at the stub so board tests never depend on external network egress.
    const showcaseRes = await request.post('/api/modules/ai-catalyst/showcase/config', {
      data: { feedUrl: stub.baseUrl },
    });
    expect(showcaseRes.ok()).toBe(true);
    stub.malformedBoards.clear();
    const syncRes = await request.post('/api/modules/ai-catalyst/sync');
    expect(syncRes.ok()).toBe(true);
    expect(await syncRes.json()).toMatchObject({ status: 'ok', synced: 1, total: 1, failed: [] });
  }

  test('should save the stub feed URL through the board config API', async ({ request, backend }) => {
    const saveRes = await request.post('/api/modules/ai-catalyst/board-config', {
      data: { feedUrl: stub.baseUrl },
    });
    expect(saveRes.ok()).toBe(true);
    expect(await saveRes.json()).toEqual({ status: 'saved' });

    const configRes = await request.get('/api/modules/ai-catalyst/board-config');
    expect(await configRes.json()).toEqual({ feedUrl: stub.baseUrl });
    expect(JSON.parse(fs.readFileSync(path.join(backend.dataDir, 'ai-catalyst/board-config.json'), 'utf8')))
      .toEqual({ feedUrl: stub.baseUrl });

    const statusRes = await request.get('/api/modules/ai-catalyst/config');
    expect(await statusRes.json()).toMatchObject({ configured: true, demoMode: false });
  });

  test('should sync boards from the local feed stub', async ({ request }) => {
    await seedSyncedBoard(request);

    const boardRequests = stub.requests.filter(r => r.path.includes('/feed/board.json'));
    expect(boardRequests).toHaveLength(1);
    expect(boardRequests[0].auth).toBe('Bearer integration-dummy-token');

    const boardsRes = await request.get('/api/modules/ai-catalyst/boards');
    const { boards } = await boardsRes.json();
    const stubEntry = boards.find(b => b.month === STUB_BOARD_MONTH);
    expect(stubEntry).toMatchObject({ month: STUB_BOARD_MONTH, candidateCount: 2 });
    expect(stubEntry.lastSynced).toEqual(expect.any(String));
  });

  test('should expose persisted sync results through the module API', async ({ request }) => {
    await seedSyncedBoard(request);

    const res = await request.get(`/api/modules/ai-catalyst/boards/${STUB_BOARD_MONTH}`);
    expect(res.ok()).toBe(true);

    const data = await res.json();
    expect(data.month).toBe(STUB_BOARD_MONTH);
    expect(data.total).toBe(2);
    expect(data.candidates[0]).toMatchObject({
      title: 'Stub Board Candidate',
      uniqueId: 'org/stub-candidate',
      impactScore: 8.5,
      gpuRequired: true,
      hasDockerfile: true,
    });
  });

  test('should clear old candidates when the feed returns a valid empty snapshot', async ({ request }) => {
    await seedSyncedBoard(request);
    stub.boardPayload = { name: `board-${STUB_BOARD_MONTH}`, count: 0, rows: [] };

    const result = await request.post('/api/modules/ai-catalyst/sync');

    expect(await result.json()).toMatchObject({ synced: 1, failed: [] });
    const board = await request.get(`/api/modules/ai-catalyst/boards/${STUB_BOARD_MONTH}`);
    expect(await board.json()).toMatchObject({ total: 0, candidates: [] });
  });

  test('should preserve the requested month when the response names another board', async ({ request, backend }) => {
    await seedSyncedBoard(request);
    const boardFile = path.join(backend.dataDir, `ai-catalyst/boards/${STUB_BOARD_MONTH}.json`);
    const before = fs.readFileSync(boardFile);
    stub.boardPayload.name = 'board-2026-10';

    const result = await request.post('/api/modules/ai-catalyst/sync');

    expect(await result.json()).toMatchObject({ synced: 0, failed: [{ board: `board-${STUB_BOARD_MONTH}`, error: expect.stringContaining('board name') }] });
    expect(fs.readFileSync(boardFile)).toEqual(before);
  });

  test('should preserve usable candidates when a row has neither an ID nor source link', async ({ request }) => {
    await seedSyncedBoard(request);
    stub.boardPayload.rows[0].unique_id = '';
    stub.boardPayload.rows[0].link = '';

    const result = await request.post('/api/modules/ai-catalyst/sync');

    expect(await result.json()).toMatchObject({ synced: 0, failed: [{ error: expect.stringContaining('identity') }] });
    const board = await request.get(`/api/modules/ai-catalyst/boards/${STUB_BOARD_MONTH}`);
    expect((await board.json()).candidates[0].uniqueId).toBe('org/stub-candidate');
  });

  test('should open legacy candidates with no producer ID using their source link', async ({ page, request }) => {
    stub.boardPayload.rows[0].unique_id = '';
    stub.boardPayload.rows[0].link = 'https://github.com/org/legacy';
    await seedSyncedBoard(request);

    await page.goto('/#/ai-catalyst/board');
    await page.locator('main .grid h3').filter({ hasText: 'Stub Board Candidate' }).click();

    await expect(page.locator('main h1')).toHaveText('Stub Board Candidate');
    const detail = await request.get(`/api/modules/ai-catalyst/candidates/${encodeURIComponent('https://github.com/org/legacy')}`);
    expect(await detail.json()).toMatchObject({ uniqueId: '', link: 'https://github.com/org/legacy' });
  });

  test('should reject non-admin configuration and refresh requests', async ({ request }) => {
    for (const route of ['board-config', 'showcase/config', 'sync', 'showcase/refresh']) {
      const response = await request.post(`/api/modules/ai-catalyst/${route}`, {
        headers: { Authorization: 'Bearer integration-reader' }, data: { feedUrl: stub.baseUrl },
      });
      expect(response.status()).toBe(403);
    }
    expect(stub.requests).toHaveLength(0);
  });

  test('should keep synced board data when the feed serves a malformed 200', async ({ request }) => {
    await seedSyncedBoard(request);

    const boardsBefore = await (await request.get('/api/modules/ai-catalyst/boards')).json();
    const entryBefore = boardsBefore.boards.find(b => b.month === STUB_BOARD_MONTH);

    stub.malformedBoards.add(`board-${STUB_BOARD_MONTH}`);
    // Ensure a re-stamped timestamp would differ from the one captured above.
    await new Promise(resolve => setTimeout(resolve, 25));

    const syncRes = await request.post('/api/modules/ai-catalyst/sync');
    expect(syncRes.ok()).toBe(true);
    const syncBody = await syncRes.json();
    expect(syncBody).toMatchObject({ status: 'failed', synced: 0, total: 1 });
    expect(syncBody.failed).toHaveLength(1);
    expect(syncBody.failed[0].board).toBe(`board-${STUB_BOARD_MONTH}`);
    expect(syncBody.failed[0].error).toContain('rows');

    const boardRes = await request.get(`/api/modules/ai-catalyst/boards/${STUB_BOARD_MONTH}`);
    expect(boardRes.ok()).toBe(true);
    const boardData = await boardRes.json();
    expect(boardData.total).toBe(2);
    expect(boardData.candidates.map(c => c.uniqueId)).toEqual(['org/stub-candidate', 'org/stub-candidate-2']);

    const boardsAfter = await (await request.get('/api/modules/ai-catalyst/boards')).json();
    const entryAfter = boardsAfter.boards.find(b => b.month === STUB_BOARD_MONTH);
    expect(entryAfter.candidateCount).toBe(2);
    expect(entryAfter.lastSynced).toBe(entryBefore.lastSynced);
  });

  test('should render synced board data in the monthly board view', async ({ page, request }) => {
    // Vite compiles this route on demand; container runs (especially under
    // architecture emulation) need a patient first-render budget.
    test.setTimeout(120000);
    await seedSyncedBoard(request);

    setupErrorTracking(page);
    await page.goto('/#/ai-catalyst/board');
    await page.waitForLoadState('networkidle');

    // The default month is whatever the index holds (newest first) — derive
    // it from the synced state instead of assuming local data, then pick the
    // month this test synced.
    const boards = await (await request.get('/api/modules/ai-catalyst/boards')).json();
    const monthSelect = page.locator('select').first();
    await expect(monthSelect).toHaveValue(boards.boards[0].month, { timeout: 30000 });
    await monthSelect.selectOption(STUB_BOARD_MONTH);
    await page.waitForLoadState('networkidle');

    await expect(page.locator('main .grid h3').filter({ hasText: 'Stub Board Candidate' })).toBeVisible({ timeout: 30000 });
    await expect(page.locator('main .grid h3').filter({ hasText: 'Second Stub Candidate' })).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
    logCapturedErrors(page, { title: 'render synced board data' });
  });

  test('should sync the showcase from the stub and render it in the catalog', async ({ page, request, backend }) => {
    test.setTimeout(120000);
    setupErrorTracking(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const saveRes = await request.post('/api/modules/ai-catalyst/showcase/config', {
      data: { feedUrl: stub.baseUrl },
    });
    expect(saveRes.ok()).toBe(true);

    const refreshRes = await request.post('/api/modules/ai-catalyst/showcase/refresh');
    expect(refreshRes.ok()).toBe(true);
    expect(await refreshRes.json()).toMatchObject({ status: 'refreshed', entries: 5, pillars: 5 });
    expect(stub.requests.some(r => r.path.includes('/feed/showcase.json'))).toBe(true);

    const entriesRes = await request.get('/api/modules/ai-catalyst/showcase/entries');
    const entriesData = await entriesRes.json();
    expect(entriesData.entries.map(e => e.slug)).toContain('stub-synced-entry');

    const persisted = JSON.parse(fs.readFileSync(
      path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json'), 'utf-8',
    ));
    expect(persisted.entries.map(e => e.slug)).toContain('stub-synced-entry');

    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');

    await expect(page.locator('main .grid h3').filter({ hasText: 'Stub Synced Showcase Entry' })).toBeVisible({ timeout: 30000 });

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
    logCapturedErrors(page, { title: 'render synced showcase data' });
  });

  for (const [field, rows, detail = field] of [
    ['showcase_entries', [null]],
    ['slug', [{ slug: { broken: true } }]],
    ['blank Unicode slug', [{ slug: '\u0085' }], 'slug'],
    ['capability_tags', [{ slug: 'bad-tags', capability_tags: [{}] }]],
  ]) {
    test(`should preserve the showcase catalog when ${field} is malformed`, async ({ page, request, backend }) => {
      test.setTimeout(120000);

      const saveRes = await request.post('/api/modules/ai-catalyst/showcase/config', {
        data: { feedUrl: stub.baseUrl },
      });
      expect(saveRes.ok()).toBe(true);
      const refreshRes = await request.post('/api/modules/ai-catalyst/showcase/refresh');
      expect(refreshRes.ok()).toBe(true);
      expect(await refreshRes.json()).toMatchObject({ status: 'refreshed', entries: 5, pillars: 5 });

      const showcaseFile = path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json');
      const bytesBefore = fs.readFileSync(showcaseFile);
      stub.showcasePayload = { showcase_entries: rows, strategy_pillars: [] };
      // Make an accidental timestamp rewrite observable.
      await new Promise(resolve => setTimeout(resolve, 25));

      const failedRefresh = await request.post('/api/modules/ai-catalyst/showcase/refresh');
      expect(failedRefresh.status()).toBe(500);
      expect((await failedRefresh.json()).details).toContain(detail);
      expect(fs.readFileSync(showcaseFile)).toEqual(bytesBefore);

      const entriesRes = await request.get('/api/modules/ai-catalyst/showcase/entries');
      expect(entriesRes.ok()).toBe(true);
      expect((await entriesRes.json()).entries.map(e => e.slug)).toContain('stub-synced-entry');

      setupErrorTracking(page);
      await page.goto('/#/ai-catalyst/catalog');
      await page.waitForLoadState('networkidle');
      await expect(page.locator('main .grid h3').filter({ hasText: 'Stub Synced Showcase Entry' })).toBeVisible({ timeout: 30000 });

      const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
      expect(appErrors).toHaveLength(0);
      logCapturedErrors(page, { title: 'render preserved showcase data' });
    });
  }

  test('should reject feed URLs with unapproved origins at save time', async ({ request }) => {
    const saveRes = await request.post('/api/modules/ai-catalyst/board-config', {
      data: { feedUrl: 'https://evil.example.test' },
    });
    expect(saveRes.status()).toBe(400);
    expect((await saveRes.json()).error).toContain('not an approved origin');

    const configRes = await request.get('/api/modules/ai-catalyst/board-config');
    expect(await configRes.json()).toEqual({ feedUrl: '' });
    expect(stub.requests).toHaveLength(0);
  });

  test('should sync legacy, flag-only, and mixed boards and render verdicts across board and detail', async ({ page, request }) => {
    test.setTimeout(120000);
    stub.boards = new Map([
      ['board-2026-05', {
        kind: 'board',
        name: 'board-2026-05',
        count: 2,
        columns: ['title', 'unique_id', 'link', 'source', 'category', 'impact_score', 'feasibility_score', 'board_passes_gate', 'board_gate_reason'],
        rows: [
          {
            title: 'Legacy Link Candidate',
            unique_id: '',
            link: 'https://github.com/org/legacy-link-candidate',
            source: 'github',
            category: 'model-inference',
            impact_score: '8.2',
            feasibility_score: '8.9',
            board_passes_gate: 'yes',
            board_gate_reason: 'Repo feasibility 8.90 meets the >= 7 monthly board gate.',
          },
          {
            title: 'Top Impact Candidate',
            unique_id: 'org/top-not-feasible',
            link: 'https://github.com/org/top-not-feasible',
            source: 'github',
            category: 'model-inference',
            impact_score: '7.0',
            feasibility_score: '8.2',
            board_passes_gate: 'yes',
            board_gate_reason: 'Repo feasibility 8.20 meets the >= 7 monthly board gate.',
          },
        ],
      }],
      ['board-2026-06', {
        kind: 'board',
        name: 'board-2026-06',
        count: 2,
        columns: ['title', 'unique_id', 'link', 'source', 'category', 'impact_score', 'feasibility_score', 'feasible', 'feasibility_reason'],
        rows: [
          {
            title: 'Flag Only Runnable',
            unique_id: 'org/flag-runnable',
            link: 'https://github.com/org/flag-runnable',
            source: 'github',
            category: 'agentic-ai',
            impact_score: '8.8',
            feasibility_score: '',
            feasible: 'yes',
            feasibility_reason: 'Clean container build with reproducible demo.',
          },
          {
            title: 'Flag Only Unassessed',
            unique_id: 'org/flag-unassessed',
            link: 'https://github.com/org/flag-unassessed',
            source: 'hn',
            category: 'agentic-ai',
            impact_score: '7.1',
            feasibility_score: '',
            feasible: '',
            feasibility_reason: 'Queued for lab verification.',
          },
        ],
      }],
      ['board-2026-07', {
        kind: 'board',
        name: 'board-2026-07',
        count: 3,
        columns: ['title', 'unique_id', 'link', 'source', 'category', 'impact_score', 'feasibility_score', 'board_passes_gate', 'feasible', 'feasibility_reason'],
        rows: [
          {
            title: 'Low Impact High Legacy',
            unique_id: 'org/low-impact',
            link: 'https://github.com/org/low-impact',
            source: 'github',
            category: 'model-inference',
            impact_score: '6.0',
            feasibility_score: '9.8',
            board_passes_gate: 'yes',
            feasible: '',
            feasibility_reason: 'Still waiting on test run.',
          },
          {
            title: 'Mid Impact Candidate',
            unique_id: 'org/mid-feasible',
            link: 'https://github.com/org/mid-feasible',
            source: 'github',
            category: 'agentic-ai',
            impact_score: '7.5',
            feasibility_score: '',
            board_passes_gate: 'no',
            feasible: 'yes',
            problem_statement: 'n/a',
            classification_reason: 'Agent framework candidate with a verified demo.',
            feasibility_reason: 'Single-command demo verified on CPU.',
          },
          {
            title: 'Top Impact Candidate',
            unique_id: 'org/top-not-feasible',
            link: 'https://github.com/org/top-not-feasible',
            source: 'github',
            category: 'model-inference',
            impact_score: '9.4',
            feasibility_score: '9.2',
            board_passes_gate: 'yes',
            feasible: 'no',
            problem_statement: 'Customers need a runnable inference stack without proprietary weights.',
            classification_reason: 'Inference serving candidate.',
            feasibility_reason: 'Requires proprietary weights that cannot be packaged for deployment.',
          },
        ],
      }],
    ]);

    expect((await request.post('/api/modules/ai-catalyst/board-config', { data: { feedUrl: stub.baseUrl } })).ok()).toBe(true);
    expect((await request.post('/api/modules/ai-catalyst/showcase/config', { data: { feedUrl: stub.baseUrl } })).ok()).toBe(true);
    const syncRes = await request.post('/api/modules/ai-catalyst/sync');
    expect(syncRes.ok()).toBe(true);
    expect(await syncRes.json()).toMatchObject({ status: 'ok', synced: 3, total: 3, failed: [] });

    const flagStats = await (await request.get('/api/modules/ai-catalyst/stats?month=2026-06')).json();
    expect(flagStats.avgFeasibilityScore).toBeNull();

    setupErrorTracking(page);
    await page.goto('/#/ai-catalyst/board');
    await page.waitForLoadState('networkidle');

    const monthSelect = page.locator('select').first();
    await expect(monthSelect).toHaveValue('2026-07', { timeout: 30000 });

    const cardTitles = page.locator('main .grid h3');
    await expect(cardTitles).toHaveText([
      'Top Impact Candidate',
      'Mid Impact Candidate',
      'Low Impact High Legacy',
    ]);
    const cardFor = title => page.locator('main .grid > div').filter({ has: page.locator('h3', { hasText: title }) });
    await expect(cardFor('Top Impact Candidate').locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);
    await expect(cardFor('Top Impact Candidate')).toContainText('Gate: Pass');
    await expect(cardFor('Top Impact Candidate').locator('[data-testid="candidate-summary"]')).toHaveText('Customers need a runnable inference stack without proprietary weights.');
    await expect(cardFor('Mid Impact Candidate').locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);
    await expect(cardFor('Mid Impact Candidate')).toContainText('Gate: Fail');
    await expect(cardFor('Mid Impact Candidate').locator('[data-testid="candidate-summary"]')).toHaveText('Agent framework candidate with a verified demo.');
    await expect(cardFor('Low Impact High Legacy').locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);
    await expect(cardFor('Low Impact High Legacy')).toContainText('Gate: Pass');
    await expect(cardFor('Low Impact High Legacy').locator('[data-testid="candidate-summary"]')).toHaveText('Still waiting on test run.');
    await expect(page.locator('[data-testid="feasibility-reason"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);

    // Tier-2 fallback: detail shows the full classification reason the card clipped.
    await page.getByRole('button', { name: 'Mid Impact Candidate', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Mid Impact Candidate');
    await expect(page.locator('main')).toContainText('Classification Reason');
    await expect(page.locator('main')).toContainText('Agent framework candidate with a verified demo.');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).toHaveURL(/\/board\?month=2026-07$/);

    // Open the producer-ID candidate, then go back.
    const candidateButton = page.getByRole('button', { name: 'Top Impact Candidate', exact: true });
    await candidateButton.focus();
    await expect(candidateButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main h1')).toHaveText('Top Impact Candidate');
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveText('Not feasible');
    await expect(page.locator('[data-testid="feasibility-reason"]')).toContainText('Requires proprietary weights');
    await expect(page.locator('main')).toContainText('Gate: Pass');
    await expect(page.locator('main')).not.toContainText('Container Readiness');
    await expect(page.locator('main')).toContainText('Customers need a runnable inference stack without proprietary weights.');

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).toHaveURL(/\/board\?month=2026-07$/);
    await expect(page.locator('h1').filter({ hasText: 'Scout results' })).toBeVisible();
    await expect(page.locator('select').first()).toHaveValue('2026-07');

    // Switch to flag-only board.
    await page.locator('select').first().selectOption('2026-06');
    await expect(page.locator('main .grid h3')).toHaveText(['Flag Only Runnable', 'Flag Only Unassessed']);
    await expect(cardFor('Flag Only Runnable').locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);
    await expect(cardFor('Flag Only Runnable').locator('[data-testid="candidate-summary"]')).toHaveText('Clean container build with reproducible demo.');
    await expect(cardFor('Flag Only Unassessed').locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);

    await page.getByRole('button', { name: 'Flag Only Runnable', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Flag Only Runnable');
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveText('Feasible');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.locator('select').first()).toHaveValue('2026-06');

    // Switch to legacy board: open a candidate shared with 2026-07 to verify
    // detail stays scoped to 2026-05 (Unassessed) and omits numeric gate prose,
    // and Back returns directly to 2026-05.
    await page.locator('select').first().selectOption('2026-05');
    await expect(page.locator('main .grid h3')).toHaveText(['Legacy Link Candidate', 'Top Impact Candidate']);
    await expect(cardFor('Top Impact Candidate').locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);
    await page.locator('main .grid h3').filter({ hasText: 'Top Impact Candidate' }).click();
    await expect(page.locator('main h1')).toHaveText('Top Impact Candidate');
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveText('Unassessed');
    await expect(page.locator('main')).not.toContainText('Repo feasibility 8.20');

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.locator('select').first()).toHaveValue('2026-05');
    await page.locator('main .grid h3').filter({ hasText: 'Legacy Link Candidate' }).click();
    await expect(page.locator('main h1')).toHaveText('Legacy Link Candidate');
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveText('Unassessed');
    await expect(page.locator('main')).not.toContainText('Repo feasibility 8.90');

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
    logCapturedErrors(page, { title: 'multi-shape board verdicts and navigation' });
  });

  test('should preserve board file bytes and lastSynced when a malformed verdict arrives', async ({ request, backend }) => {
    stub.boards = new Map([
      ['board-2026-07', {
        kind: 'board',
        name: 'board-2026-07',
        count: 1,
        columns: ['title', 'unique_id', 'impact_score', 'feasible', 'feasibility_reason'],
        rows: [
          {
            title: 'Good Mixed Candidate',
            unique_id: 'org/good-mixed',
            impact_score: '8.5',
            feasible: 'yes',
            feasibility_reason: 'Verified runnable locally.',
          },
        ],
      }],
    ]);
    expect((await request.post('/api/modules/ai-catalyst/board-config', { data: { feedUrl: stub.baseUrl } })).ok()).toBe(true);
    expect((await request.post('/api/modules/ai-catalyst/showcase/config', { data: { feedUrl: stub.baseUrl } })).ok()).toBe(true);
    const firstSync = await (await request.post('/api/modules/ai-catalyst/sync')).json();
    expect(firstSync).toMatchObject({ status: 'ok', synced: 1, total: 1, failed: [] });

    const boardFile = path.join(backend.dataDir, 'ai-catalyst/boards/2026-07.json');
    const bytesBefore = fs.readFileSync(boardFile);
    const entryBefore = (await (await request.get('/api/modules/ai-catalyst/boards')).json()).boards
      .find(b => b.month === '2026-07');
    const configBefore = await (await request.get('/api/modules/ai-catalyst/config')).json();

    await new Promise(resolve => setTimeout(resolve, 25));

    stub.boards.set('board-2026-07', {
      kind: 'board',
      name: 'board-2026-07',
      count: 1,
      columns: ['title', 'unique_id', 'impact_score', 'feasible', 'feasibility_reason'],
      rows: [
        {
          title: 'Bad Verdict Candidate',
          unique_id: 'org/bad-verdict',
          impact_score: '8.5',
          feasible: 'unknown',
          feasibility_reason: 'Should fail validation.',
        },
      ],
    });

    const failedSync = await (await request.post('/api/modules/ai-catalyst/sync')).json();
    expect(failedSync).toMatchObject({
      status: 'failed',
      synced: 0,
      total: 1,
      failed: [{ board: 'board-2026-07', error: expect.stringContaining('feasible') }],
    });
    expect(fs.readFileSync(boardFile)).toEqual(bytesBefore);

    const entryAfter = (await (await request.get('/api/modules/ai-catalyst/boards')).json()).boards
      .find(b => b.month === '2026-07');
    expect(entryAfter.candidateCount).toBe(entryBefore.candidateCount);
    expect(entryAfter.lastSynced).toBe(entryBefore.lastSynced);

    const configAfter = await (await request.get('/api/modules/ai-catalyst/config')).json();
    expect(configAfter.lastSyncAttemptTime).not.toBe(configBefore.lastSyncAttemptTime);
    expect(configAfter.lastSyncError).toContain('board-2026-07');
    expect(configAfter.lastSyncError).toContain('feasible');
  });

  // --- Showcase portal v1 (producer bytes through the real client) ---

  const PRODUCER_PORTAL_FIXTURE = path.join(
    __dirname, '..', '..', 'modules', 'ai-catalyst', '__tests__', 'fixtures', 'showcase_portal_v1.json'
  );

  async function seedShowcaseFromProducer(request) {
    stub.showcaseRaw = fs.readFileSync(PRODUCER_PORTAL_FIXTURE);
    const saveRes = await request.post('/api/modules/ai-catalyst/showcase/config', {
      data: { feedUrl: stub.baseUrl },
    });
    expect(saveRes.ok()).toBe(true);
    const refreshRes = await request.post('/api/modules/ai-catalyst/showcase/refresh');
    expect(refreshRes.ok()).toBe(true);
    expect(await refreshRes.json()).toMatchObject({ status: 'refreshed', entries: 5, pillars: 5 });
    return refreshRes;
  }

  test('should sync the producer portal fixture and serve portal order, badge, and diagram', async ({ page, request, backend }) => {
    test.setTimeout(120000);
    await seedShowcaseFromProducer(request);

    const portalRequest = stub.requests.find(r => r.path.includes('/feed/showcase.json'));
    expect(portalRequest.path).toBe('/feed/showcase.json?portal=1');
    expect(portalRequest.auth).toBe('Bearer integration-dummy-token');

    const entriesRes = await request.get('/api/modules/ai-catalyst/showcase/entries');
    expect(entriesRes.ok()).toBe(true);
    const data = await entriesRes.json();
    expect(data.entries.map(e => e.slug)).toEqual([
      'openclaw-mcp', 'kagenti', 'vector-store-service', 'older-portal-tool',
    ]);
    expect(data.totalEntries).toBe(4);

    const bySlug = Object.fromEntries(data.entries.map(e => [e.slug, e]));
    expect(bySlug['openclaw-mcp'].publishedAt).toBe('2026-12-20T09:30:00Z');
    expect(bySlug.kagenti.publishedAt).toBe('2026-12-01T10:00:00Z');
    expect(bySlug['vector-store-service'].publishedAt).toBeNull();
    expect(bySlug['older-portal-tool']).toMatchObject({ featured: true, publishedAt: null });
    expect(data.entries.filter(e => e.featured)).toHaveLength(1);
    expect(data.entries.some(e => 'mermaidSource' in e)).toBe(false);
    expect(bySlug.kagenti.diagram).toMatchObject({
      description: 'Client calls the agent service on OpenShift',
      nodes: [{ id: 'client', label: 'Client' }, { id: 'agent', label: 'Agent service' }, { id: 'store', label: 'Vector store' }],
      edges: [
        { from: 'client', to: 'agent', label: 'HTTPS' },
        { from: 'agent', to: 'store', label: 'Embeddings' },
      ],
    });

    const detailRes = await request.get('/api/modules/ai-catalyst/showcase/entries/kagenti');
    expect(detailRes.ok()).toBe(true);
    expect(await detailRes.json()).toMatchObject({
      entry: expect.objectContaining({ slug: 'kagenti', featured: false, publishedAt: '2026-12-01T10:00:00Z' }),
      pillar: expect.objectContaining({ pillarKey: 'agentic-ai' }),
    });

    // Drafts stay invisible on detail even though they are stored.
    const draftRes = await request.get('/api/modules/ai-catalyst/showcase/entries/draft-idea');
    expect(draftRes.status()).toBe(404);

    const persisted = JSON.parse(fs.readFileSync(
      path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json'), 'utf-8',
    ));
    expect(persisted.featuredSlug).toBe('older-portal-tool');
    expect(persisted.portalV1.projects.map(p => p.slug)).toEqual([
      'openclaw-mcp', 'kagenti', 'vector-store-service', 'older-portal-tool',
    ]);
    expect(persisted.entries.map(e => e.slug)).toContain('draft-idea');

    // The loaded shell renders the portal order with the non-first badge.
    setupErrorTracking(page);
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');

    const cardTitles = page.locator('main .grid h3');
    await expect(cardTitles.first()).toBeVisible({ timeout: 30000 });
    await expect(cardTitles).toHaveText([
      'OpenClaw MCP', 'Kagenti', 'Vector Store Service', 'Older Portal Tool',
    ]);
    await expect(page.locator('main .grid')).not.toContainText('Draft Idea');
    // Exactly one badge, on the last (non-first) card, not the first.
    await expect(page.locator('main .grid').getByText('Featured')).toHaveCount(1);
    const featuredCard = page.locator('main .grid > div')
      .filter({ has: page.locator('h3', { hasText: 'Older Portal Tool' }) });
    await expect(featuredCard).toContainText('Featured');
    await expect(page.locator('main .grid > div').first()).not.toContainText('Featured');

    // Open Kagenti and verify the exact fixture prose and the plain-text
    // architecture flow reconstructed from the diagram.
    await page.locator('main .grid h3').filter({ hasText: 'Kagenti' }).click();
    await expect(page.locator('main h1')).toHaveText('Kagenti');
    await expect(page.locator('main')).toContainText('Published');
    await expect(page.locator('main')).toContainText('Multi-agent orchestration on OpenShift.');
    await expect(page.locator('main')).toContainText('Customers want sub-agents in separate pods.');
    await expect(page.locator('main')).toContainText('AI Catalyst packaged an agent orchestration POC.');
    await expect(page.locator('main')).toContainText('Runs across OpenShift workloads.');
    await expect(page.locator('main')).toContainText('Ships as a UBI-based image.');

    const flow = page.locator('[data-testid="architecture-flow"]');
    await expect(flow).toBeVisible();
    await expect(flow).toContainText('Client calls the agent service on OpenShift');
    await expect(flow.getByLabel('Architecture flow')).toBeVisible();
    await expect(flow.locator('li')).toHaveCount(2);
    await expect(flow.locator('li').nth(0))
      .toHaveAttribute('aria-label', 'Client connects to Agent service via HTTPS');
    await expect(flow.locator('li').nth(1))
      .toHaveAttribute('aria-label', 'Agent service connects to Vector store via Embeddings');
    await expect(flow).toContainText('Agent service');
    await expect(flow).toContainText('Vector store');

    // The Showcase permalink stays on the fixed production origin even
    // though the feed URL points at the local stub.
    await expect(page.getByRole('link', { name: 'View on the AI Catalyst Showcase' }))
      .toHaveAttribute('href', 'https://showcase.redhataicatalyst.com/p/kagenti');

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
    logCapturedErrors(page, { title: 'producer portal fixture catalog and detail' });
  });

  for (const [label, mutate] of [
    ['absent', payload => { delete payload.portal_v1; }],
    ['incomplete', payload => { payload.portal_v1.projects = payload.portal_v1.projects.slice(0, 3); }],
  ]) {
    test(`should fall back to legacy rank when the portal sequence is ${label} and keep the badge`, async ({ page, request }) => {
      test.setTimeout(120000);
      const producerPayload = JSON.parse(fs.readFileSync(PRODUCER_PORTAL_FIXTURE, 'utf-8'));
      mutate(producerPayload);
      stub.showcasePayload = producerPayload;

      expect((await request.post('/api/modules/ai-catalyst/showcase/config', {
        data: { feedUrl: stub.baseUrl },
      })).ok()).toBe(true);
      const refreshRes = await request.post('/api/modules/ai-catalyst/showcase/refresh');
      expect(refreshRes.ok()).toBe(true);

      const data = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
      // Legacy ascending sortOrder: Kagenti first; the badge never reorders.
      expect(data.entries.map(e => e.slug)).toEqual([
        'kagenti', 'openclaw-mcp', 'vector-store-service', 'older-portal-tool',
      ]);
      expect(data.entries.every(e => e.publishedAt === null && e.diagram === undefined)).toBe(true);
      expect(data.entries.at(-1).featured).toBe(true);
      expect(data.entries.filter(e => e.featured)).toHaveLength(1);

      // The loaded shell renders the same legacy order, badge last, and no
      // published dates from the unusable sequence.
      setupErrorTracking(page);
      await page.goto('/#/ai-catalyst/catalog');
      await page.waitForLoadState('networkidle');

      const cardTitles = page.locator('main .grid h3');
      await expect(cardTitles.first()).toBeVisible({ timeout: 30000 });
      await expect(cardTitles).toHaveText([
        'Kagenti', 'OpenClaw MCP', 'Vector Store Service', 'Older Portal Tool',
      ]);
      await expect(page.locator('main .grid')).not.toContainText('Published');
      await expect(page.locator('main .grid').getByText('Featured')).toHaveCount(1);
      await expect(page.locator('main .grid > div')
        .filter({ has: page.locator('h3', { hasText: 'Older Portal Tool' }) }))
        .toContainText('Featured');

      const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
      expect(appErrors).toHaveLength(0);
      logCapturedErrors(page, { title: `legacy rank fallback (${label} portal sequence)` });
    });
  }

  test('preserves exact node identities and omits only a dangling diagram', async ({ request, backend }) => {
    await seedShowcaseFromProducer(request);
    const payload = JSON.parse(stub.showcaseRaw);
    const graph = {
      description: 'Two services',
      nodes: [{ id: 'a', label: 'First' }, { id: ' a ', label: 'Second' }],
      edges: [{ from: ' a ', to: 'a', label: '' }],
    };
    const [first, second] = payload.portal_v1.projects;
    first.diagram = graph;
    second.diagram = { ...graph, nodes: graph.nodes.slice(0, 1) };
    stub.showcaseRaw = Buffer.from(JSON.stringify(payload));
    expect((await request.post('/api/modules/ai-catalyst/showcase/refresh')).ok()).toBe(true);
    const file = path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json');
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    const read = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
    for (const rows of [stored.portalV1.projects, stored.entries, read.entries]) {
      expect(rows.find(row => row.slug === first.slug).diagram).toEqual(graph);
      expect(rows.find(row => row.slug === second.slug).diagram).toBeUndefined();
    }
  });

  test('should preserve the stored showcase across failed refreshes, reads, and a restart', async ({ request, backend }) => {
    await seedShowcaseFromProducer(request);
    const showcaseFile = path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json');
    const goodBytes = fs.readFileSync(showcaseFile);

    stub.showcasePayload = { showcase_entries: [null], strategy_pillars: [] };
    stub.showcaseRaw = null;
    await new Promise(resolve => setTimeout(resolve, 25));

    const failedRefresh = await request.post('/api/modules/ai-catalyst/showcase/refresh');
    expect(failedRefresh.status()).toBe(500);
    expect(fs.readFileSync(showcaseFile)).toEqual(goodBytes);

    // Reads keep serving the preserved catalog from warm memory...
    const warm = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
    expect(warm.entries.map(e => e.slug)).toEqual([
      'openclaw-mcp', 'kagenti', 'vector-store-service', 'older-portal-tool',
    ]);

    // ...and after a restart (fresh module memory) from storage, without
    // rewriting the stored file on either read.
    const { clearCache } = require('../../modules/ai-catalyst/server/showcase/feed-sync');
    clearCache();
    const restarted = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
    expect(restarted.entries.map(e => e.slug)).toEqual([
      'openclaw-mcp', 'kagenti', 'vector-store-service', 'older-portal-tool',
    ]);
    expect((await request.get('/api/modules/ai-catalyst/showcase/entries/kagenti')).ok()).toBe(true);
    expect(fs.readFileSync(showcaseFile)).toEqual(goodBytes);

    // A repeat sync against a recovered feed publishes fresh data again.
    await seedShowcaseFromProducer(request);
    const repeat = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
    expect(repeat.entries.map(e => e.slug)).toEqual([
      'openclaw-mcp', 'kagenti', 'vector-store-service', 'older-portal-tool',
    ]);
  });

  test('keeps both stored rows in legacy order when a matched slug is blank', async ({ request, backend }) => {
    await seedShowcaseFromProducer(request);
    const file = path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json');
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.entries = [{ slug: '   ', sortOrder: 2 }, { slug: 'a', sortOrder: 1 }];
    stored.portalV1.projects = stored.entries.map(({ slug }) => ({ slug, published_at: '2026-12-01T00:00:00Z' }));
    const bytes = JSON.stringify(stored);
    fs.writeFileSync(file, bytes);
    stub.showcaseRaw = Buffer.from('{}');
    require('../../modules/ai-catalyst/server/showcase/feed-sync').clearCache();

    const { entries } = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
    expect(entries.map(e => [e.slug, e.publishedAt])).toEqual([['a', null], ['   ', null]]);
    expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
  });

  test('should reject an oversized showcase response through the real client', async ({ request, backend }) => {
    await seedShowcaseFromProducer(request);
    const showcaseFile = path.join(backend.dataDir, 'ai-catalyst/showcase/showcase-data.json');
    const goodBytes = fs.readFileSync(showcaseFile);

    stub.showcaseRaw = Buffer.from(JSON.stringify({
      showcase_entries: [], strategy_pillars: [], filler: 'x'.repeat(3 * 1024 * 1024),
    }));

    const failedRefresh = await request.post('/api/modules/ai-catalyst/showcase/refresh');
    expect(failedRefresh.status()).toBe(500);
    expect((await failedRefresh.json()).details).toContain('byte limit');
    expect(fs.readFileSync(showcaseFile)).toEqual(goodBytes);

    // The read path still serves the preserved catalog.
    const data = await (await request.get('/api/modules/ai-catalyst/showcase/entries')).json();
    expect(data.entries.map(e => e.slug)).toEqual([
      'openclaw-mcp', 'kagenti', 'vector-store-service', 'older-portal-tool',
    ]);
  });
});
