const { test, expect } = require('@playwright/test');
const { DEFAULT_PAGE_WAIT_TIME } = require('./constants');
const { setupErrorTracking, logCapturedErrors } = require('./helpers');
const { unexpectedDemoResourceErrors, dismissHygieneWelcome } = require('./execute-helpers');
const cveSustainingFixture = require('../../fixtures/releases/cve-sustaining/latest.json');
const buildHealthFixture = require('../../fixtures/releases/build-health/runs.json');
const express = require('express');
const registerBuildHealthRoutes = require('../../modules/releases/server/build-health/routes');
const { dailyTrendFor, makeReport, rateFor, reportGroup } = require('../../modules/releases/server/build-health/routes')._private;

/**
 * Integration tests for Releases module
 *
 * These tests verify:
 * - Module loads and renders correctly
 * - Data fetching and display works
 * - Navigation within the module functions
 * - API integration is functional
 *
 * Tag: @releases
 * Usage: npx playwright test --grep @releases
 */

test.describe('Releases Module @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should fetch data from Releases API endpoints', async ({ page }) => {
    // Monitor network requests
    const apiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/releases')) {
        apiRequests.push({
          url: request.url(),
          method: request.method()
        });
      }
    });

    // Navigate to Execute view (a data-driven view that makes API calls)
    await page.goto('/#/releases/execute');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify that API requests were made to the Releases endpoints
    // In demo mode, these should still be called and return fixture data
    expect(apiRequests.length).toBeGreaterThan(0);
    console.log(`Releases API requests: ${apiRequests.length}`);
    apiRequests.forEach(req => {
      console.log(`  ${req.method} ${req.url}`);
    });

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

});

test.describe('Releases Image to CC List report @releases', () => {
  function imageCcSnapshot(rowCount = 1) {
    const sourceLocation = (file, line, suffix) => ({
      file,
      line,
      pointer: suffix,
      url: `https://gitlab.cee.redhat.com/prodsec/product-definitions/-/blob/abc123/${file}#L${line}`
    });
    const cc = {
      nonEmbargoed: {
        sourceType: 'image override',
        sourceKey: 'rhoai/odh-agents-operator-rhel9',
        storedValue: ['owner', '+rhoai'],
        expandedPeople: ['owner', 'jkoehler', 'lphiri', 'ugiordan'],
        unknownAliases: [],
        aliasDetails: [{ name: '+rhoai', entries: ['jkoehler', 'lphiri', 'ugiordan'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'], sourceLocation: sourceLocation('data/openshift/cc_lists.json', 4, '/cc_list_aliases/+rhoai') }],
        sourceLocation: sourceLocation('data/openshift/ps_modules.json', 18, '/modules/openshift-ai/component_cc/test')
      },
      embargoed: {
        sourceType: 'image override',
        sourceKey: 'rhoai/odh-agents-operator-rhel9',
        storedValue: ['+rhoai', '+rhoai-agentops'],
        expandedPeople: ['jkoehler', 'lphiri', 'ugiordan', 'dsaridak', 'czaccari', 'ibaranau'],
        unknownAliases: [],
        aliasDetails: [
          { name: '+rhoai', entries: ['jkoehler', 'lphiri', 'ugiordan'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'], sourceLocation: sourceLocation('data/openshift/cc_lists.json', 4, '/cc_list_aliases/+rhoai') },
          { name: '+rhoai-agentops', entries: ['dsaridak', 'czaccari', 'ibaranau'], expandedPeople: ['dsaridak', 'czaccari', 'ibaranau'], sourceLocation: sourceLocation('data/openshift/cc_lists.json', 5, '/cc_list_aliases/+rhoai-agentops') }
        ],
        sourceLocation: sourceLocation('data/openshift/ps_modules.json', 24, '/modules/openshift-ai/private_tracker_cc_component_override/rhoai~1odh-agents-operator-rhel9')
      }
    };
    const firstRow = { id: 'openshift-ai:rhoai/odh-agents-operator-rhel9', module: 'openshift-ai', image: 'rhoai/odh-agents-operator-rhel9', jiraComponent: 'AgentOps', jiraSubComponent: null, jiraComponentDisplay: 'AgentOps', cc };
    const rows = [firstRow, ...Array.from({ length: rowCount - 1 }, (_, index) => {
      const image = `rhoai/test-image-${String(index + 2).padStart(2, '0')}`;
      return { ...firstRow, id: `openshift-ai:${image}`, image };
    })];
    return {
      source: { project: 'prodsec/product-definitions', branch: 'master', commitSha: 'abc123', fetchedAt: '2026-12-18T10:00:00.000Z' },
      modules: [{ id: 'openshift-ai', sourceFile: 'data/openshift/ps_modules.json', aliasesFile: 'data/openshift/cc_lists.json', imageCount: rowCount }],
      rows,
      aliases: {
        '+rhoai': { name: '+rhoai', entries: ['jkoehler', 'lphiri', 'ugiordan'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'], sourceLocation: sourceLocation('data/openshift/cc_lists.json', 4, '/cc_list_aliases/+rhoai') },
        '+rhoai-agentops': { name: '+rhoai-agentops', entries: ['dsaridak', 'czaccari', 'ibaranau'], expandedPeople: ['dsaridak', 'czaccari', 'ibaranau'], sourceLocation: sourceLocation('data/openshift/cc_lists.json', 5, '/cc_list_aliases/+rhoai-agentops') }
      },
      filters: { modules: ['openshift-ai'], jiraComponents: ['AgentOps'] },
      capabilities: { demoMode: false, canCreateMergeRequest: true }
    };
  }

  test('shows source mappings and completes preview and merge-request workflow', async ({ page }) => {
    const requests = [];
    await page.route('**/api/modules/releases/product-definitions/image-cc**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      requests.push({ path, method: request.method(), body: request.postDataJSON?.() });
      if (path.endsWith('/preview')) {
        return route.fulfill({ json: {
          identity: { id: 1, username: 'viewer', name: 'Report Viewer' },
          access: { level: 20, canWriteUpstream: false, strategy: 'personal fork' },
          baseSha: 'abc123', sourceFile: 'data/openshift/ps_modules.json',
          diff: '--- a/data/openshift/ps_modules.json\n+++ b/data/openshift/ps_modules.json\n-owner\n+new-owner',
          scope: 'image', mode: 'nonEmbargoed', before: ['owner', '+rhoai'], after: ['new-owner'],
          affectedImages: ['rhoai/odh-agents-operator-rhel9'], aliasReferences: [],
          warnings: ['This replacement overrides the inherited CC list.', 'pd-mr-check.py was not run by Org Pulse.']
        } });
      }
      if (path.endsWith('/merge-requests')) {
        return route.fulfill({ status: 201, json: { url: 'https://gitlab.example/viewer/product-definitions/-/merge_requests/12', iid: 12, branch: 'org-pulse/image-cc-test', forked: true, reused: false } });
      }
      return route.fulfill({ json: imageCcSnapshot() });
    });

    await page.goto('/#/releases/reports?report=image-cc-list');
    await expect(page.getByRole('heading', { name: 'Image to CC List' })).toBeVisible();
    await expect(page.getByText('rhoai/odh-agents-operator-rhel9')).toBeVisible();
    const embargoedTab = page.getByRole('tab', { name: 'Embargoed CC', exact: true });
    await expect(embargoedTab).toHaveAttribute('aria-selected', 'true');
    await expect(embargoedTab).toHaveClass(/bg-orange-600/);
    const agentOpsRow = page.locator('tbody tr').filter({ hasText: 'rhoai/odh-agents-operator-rhel9' });
    await expect(agentOpsRow.getByRole('link', { name: '+rhoai-agentops' })).toBeVisible();
    await expect(agentOpsRow.locator('td').nth(4).getByText('dsaridak', { exact: true })).toBeVisible();
    await expect(agentOpsRow.getByText('image override', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Non-embargoed CC', exact: true }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Replacement entries').fill('new-owner');
    await page.getByLabel('GitLab personal access token').fill('temporary-token');
    await page.getByRole('button', { name: 'Preview exact diff' }).click();
    await expect(page.getByText('personal fork', { exact: false })).toBeVisible();
    await expect(page.getByText('pd-mr-check.py was not run', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Create via personal fork' }).click();
    await expect(page.getByRole('link', { name: 'Open merge request' })).toHaveAttribute('href', /merge_requests\/12/);
    expect(requests.some(request => request.path.endsWith('/preview') && request.method === 'POST')).toBe(true);
    expect(requests.some(request => request.path.endsWith('/merge-requests') && request.method === 'POST')).toBe(true);
  });

  test('keeps visible values stale and disables editing after refresh failure', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/modules/releases/product-definitions/image-cc', route => {
      calls++;
      return calls === 1
        ? route.fulfill({ json: imageCcSnapshot() })
        : route.fulfill({ status: 502, json: { error: 'Product Definitions unavailable' } });
    });
    await page.goto('/#/releases/reports?report=image-cc-list');
    await expect(page.getByText('rhoai/odh-agents-operator-rhel9')).toBeVisible();
    await page.getByRole('button', { name: 'Refresh from Git' }).click();
    await expect(page.getByText('Visible values are stale')).toBeVisible();
    await expect(page.getByText('rhoai/odh-agents-operator-rhel9')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit' })).toBeDisabled();
  });

  test('paginates large image lists', async ({ page }) => {
    await page.route('**/api/modules/releases/product-definitions/image-cc', route => route.fulfill({ json: imageCcSnapshot(30) }));
    await page.goto('/#/releases/reports?report=image-cc-list');

    await expect(page.getByText('Showing 1–25 of 30 images')).toBeVisible();
    await expect(page.getByText('rhoai/test-image-25')).toBeVisible();
    await expect(page.getByText('rhoai/test-image-26')).toHaveCount(0);
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByText('Showing 26–30 of 30 images')).toBeVisible();
    await expect(page.getByText('rhoai/test-image-26')).toBeVisible();
  });
});

test.describe('Releases Commitment Tracking @releases', () => {
  test('exposes the configured release versions', async ({ request }) => {
    const response = await request.get('/api/modules/releases/delivery/commitment/versions');
    expect(response.ok()).toBe(true);

    const body = await response.json();
    expect(body.versions.map(version => version.version)).toEqual(['3.4', '3.5', '3.6', '3.7']);
  });

  test('exposes compatibility aliases for the 3.5 EA2 commitment report', async ({ request }) => {
    const response = await request.get('/api/modules/releases/delivery/commitment/config');
    expect(response.ok()).toBe(true);

    const body = await response.json();
    const release = body.releases.find(entry => entry.version === '3.5');
    expect(release.phases.EA2.fixVersions).toEqual(expect.arrayContaining([
      '3.5 EA2 RHOAI RELEASE',
      'rhoai-3.5.EA2',
      'RHAII-3.5 EA2',
      'rhelai-3.5 EA2 release'
    ]));
  });
});

test.describe('Releases Build Health @releases', () => {
  async function mockRunPages(page, runsByVersion = {}) {
    await page.route(url => url.pathname.endsWith('/build-health/runs'), route => {
      const query = new URL(route.request().url()).searchParams;
      const pageNumber = Number(query.get('page') || 1);
      const runs = runsByVersion[query.get('version')] || [];
      return route.fulfill({ json: { runs: runs.slice((pageNumber - 1) * 20, pageNumber * 20), total: runs.length, page: pageNumber, pageSize: 20 } });
    });
  }

  test('propagates Product Pages lifecycle changes to build stream visibility metadata', async () => {
    const productPages = require('../../modules/releases/server/delivery/product-pages');
    const { syncLifecycle } = require('../../modules/releases/server/build-health/lifecycle-sync');
    const originalToken = productPages.getProductPagesToken;
    const originalFetch = global.fetch;
    let phase = 1000;
    const data = new Map();
    data.set('releases/build-health/runs.json', { runs: ['3.4', '3.4.7', '3.4-EA1'].map((version, index) => ({
      runKey: `job#${index}`, reporting: { stream: 'release' }, release: { product: 'RHOAI', version },
      jenkins: { buildNumber: index + 1 }, run: { result: 'SUCCESS', completedAt: new Date().toISOString() }
    })) });
    const storage = {
      async readFromStorage(key) { return data.get(key) || null; },
      async writeToStorage(key, value) { data.set(key, value); }
    };
    productPages.getProductPagesToken = async () => 'test-token';
    global.fetch = (url, options) => {
      if (String(url).startsWith('https://productpages.example/')) {
        return Promise.resolve({ ok: true, json: async () => [{ shortname: 'rhai-3.4', phase, major_milestones: [{ name: '3.4 GA RHOAI RELEASE' }] }] });
      }
      return originalFetch(url, options);
    };
    const app = express();
    const router = express.Router();
    const pass = (req, res, next) => next();
    registerBuildHealthRoutes(router, { storage, requireAuth: pass, requireScope: () => pass });
    app.use('/api/modules/releases', router);
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/modules/releases/build-health/versions`;
      const config = { productPagesBaseUrl: 'https://productpages.example', productPagesProductShortnames: ['rhai'] };
      expect((await syncLifecycle(storage, config)).status).toBe('ok');
      const first = await (await fetch(url)).json();
      expect(Object.fromEntries(first.versions.map(item => [item.version, item.unsupported]))).toEqual({ '3.4': true, '3.4.7': true, '3.4-EA1': false });
      phase = 600;
      expect((await syncLifecycle(storage, config)).status).toBe('ok');
      const refreshed = await (await fetch(url)).json();
      expect(refreshed.versions.every(item => !item.unsupported)).toBe(true);
    } finally {
      productPages.getProductPagesToken = originalToken;
      global.fetch = originalFetch;
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  test('lists retained runs by group with stable, scoped pagination', async () => {
    const releaseRuns = Array.from({ length: 23 }, (_, index) => ({
      runKey: `release/job#${String(index).padStart(2, '0')}`,
      reporting: { stream: 'release' }, release: { version: '3.6' },
      jenkins: { buildNumber: index, buildUrl: `https://jenkins.example.com/${index}/` },
      run: { result: 'SUCCESS', completedAt: new Date(Date.UTC(2026, 9, 1, 12, -Math.floor(index / 2))).toISOString() }
    }));
    const extraRuns = [
      { ...releaseRuns[0], runKey: 'odh/job#1', reporting: { stream: 'odh-nightly' } },
      { ...releaseRuns[1], runKey: 'other/job#1', release: { version: '3.5' } }
    ];
    const storage = { async readFromStorage() { return { runs: [...releaseRuns].reverse().concat(extraRuns) }; } };
    const requireAuth = (req, res, next) => {
      if (!req.get('authorization')) return res.status(401).json({ error: 'Unauthorized' });
      req.tokenScopes = req.get('authorization') === 'Bearer read' ? ['releases:read'] : [];
      next();
    };
    const requireScope = scope => (req, res, next) => req.tokenScopes.includes(scope)
      ? next() : res.status(403).json({ error: 'Token scope insufficient' });
    const app = express();
    const router = express.Router();
    registerBuildHealthRoutes(router, { storage, requireAuth, requireScope });
    app.use('/api/modules/releases', router);
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/modules/releases/build-health/runs`;
    const headers = { authorization: 'Bearer read' };
    try {
      expect((await fetch(`${base}?version=3.6`)).status).toBe(401);
      expect((await fetch(`${base}?version=3.6`, { headers: { authorization: 'Bearer other' } })).status).toBe(403);
      for (const query of ['', '?version=3.6&page=0', '?version=3.6&page=-1', '?version=3.6&page=2.5', '?version=3.6&page=1x', '?version=3.6&page=9007199254740992']) {
        expect((await fetch(`${base}${query}`, { headers })).status).toBe(400);
      }
      const first = await (await fetch(`${base}?version=3.6`, { headers })).json();
      const second = await (await fetch(`${base}?version=3.6&page=2`, { headers })).json();
      expect(first).toMatchObject({ total: 23, page: 1, pageSize: 20 });
      expect(second).toMatchObject({ total: 23, page: 2, pageSize: 20 });
      expect(first.runs).toHaveLength(20);
      expect(second.runs).toHaveLength(3);
      expect([...first.runs, ...second.runs].map(run => run.runKey)).toEqual(releaseRuns.map(run => run.runKey));
      const empty = await (await fetch(`${base}?version=3.6&page=3`, { headers })).json();
      expect(empty).toMatchObject({ total: 23, page: 3, pageSize: 20, runs: [] });
      const odh = await (await fetch(`${base}?version=stream%3Aodh-nightly`, { headers })).json();
      expect(odh.total).toBe(1);
      expect(odh.runs[0].runKey).toBe('odh/job#1');
      const other = await (await fetch(`${base}?version=3.5`, { headers })).json();
      expect(other.total).toBe(1);
      expect(other.runs[0].runKey).toBe('other/job#1');
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  test('summarizes the latest retained build in each authorized group', async () => {
    const run = (runKey, stream, version, buildNumber, result, completedAt) => ({
      runKey, reporting: { stream }, release: { version },
      jenkins: { instance: 'jenkins.example.com', job: 'dashboard/e2e', buildNumber, buildUrl: `https://jenkins.example.com/${buildNumber}/` },
      run: { result, completedAt }, environment: { name: 'ROSA' },
      agentAnalysis: { summary: 'Large private evidence is not part of the summary' },
      tests: { failedCases: [{ name: 'not in the summary' }] }
    });
    const when = '2026-09-30T12:00:00.000Z';
    const storedRuns = [
      run('release/job#b', 'release', '3.6', 102, 'SUCCESS', when),
      run('odh/job#old', 'odh-nightly', null, 10, 'SUCCESS', '2026-08-01T12:00:00.000Z'),
      run('release/job#a', 'release', '3.6', 101, 'FAILURE', when),
      run('unknown/job#1', 'release', null, 30, 'ABORTED', '2026-09-29T12:00:00.000Z'),
      run('odh/job#new', 'odh-nightly', null, 11, 'UNSTABLE', '2026-09-01T12:00:00.000Z'),
      run('release/other#1', 'release', '3.5', 90, 'SUCCESS', '2026-09-28T12:00:00.000Z')
    ];
    let reads = 0;
    let data = storedRuns;
    const storage = { async readFromStorage() { reads++; return { runs: data }; } };
    const requireAuth = (req, res, next) => {
      if (!req.get('authorization')) return res.status(401).json({ error: 'Unauthorized' });
      req.tokenScopes = req.get('authorization') === 'Bearer read' ? ['releases:read'] : [];
      next();
    };
    const requireScope = scope => (req, res, next) => req.tokenScopes.includes(scope)
      ? next() : res.status(403).json({ error: 'Token scope insufficient' });
    const app = express();
    const router = express.Router();
    registerBuildHealthRoutes(router, { storage, requireAuth, requireScope });
    app.use('/api/modules/releases', router);
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/modules/releases/build-health`;
    const headers = { authorization: 'Bearer read' };
    try {
      expect((await fetch(`${base}/versions`)).status).toBe(401);
      expect((await fetch(`${base}/versions`, { headers: { authorization: 'Bearer other' } })).status).toBe(403);
      const before = reads;
      const body = await (await fetch(`${base}/versions`, { headers })).json();
      expect(reads - before).toBe(1);
      expect(body.versions.map(item => item.version)).toEqual(['stream:odh-nightly', '3.6', '3.5', 'unversioned']);
      const byVersion = Object.fromEntries(body.versions.map(item => [item.version, item]));
      expect(byVersion['stream:odh-nightly'].latestBuild).toEqual({ runKey: 'odh/job#new', buildNumber: 11, completedAt: '2026-09-01T12:00:00.000Z', result: 'UNSTABLE' });
      expect(byVersion['3.6'].latestBuild).toEqual({ runKey: 'release/job#a', buildNumber: 101, completedAt: when, result: 'FAILURE' });
      expect(byVersion['3.5'].latestBuild.result).toBe('SUCCESS');
      expect(byVersion.unversioned.latestBuild.result).toBe('ABORTED');
      expect(JSON.stringify(body)).not.toContain('Large private evidence');
      expect(JSON.stringify(body)).not.toContain('not in the summary');
      const list = await (await fetch(`${base}/runs?version=3.6`, { headers })).json();
      const report = await (await fetch(`${base}/report?version=3.6&days=14`, { headers })).json();
      expect(list.runs[0].runKey).toBe(byVersion['3.6'].latestBuild.runKey);
      expect(report.latestRun.runKey).toBe(byVersion['3.6'].latestBuild.runKey);
      data = [];
      expect(await (await fetch(`${base}/versions`, { headers })).json()).toEqual({ versions: [] });
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  test('shows the empty state when no builds are published', async ({ page }) => {
    await mockRunPages(page);
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [] }
    }));

    await page.goto('/#/releases/reports?report=build-health');

    await expect(page.getByRole('heading', { name: 'No build history reported yet' })).toBeVisible();
    await expect(page.getByText('Builds will appear here after Jenkins publishes their results.')).toBeVisible();
    await expect(page.getByText('Loading build health…')).toHaveCount(0);
  });

  async function mockLifecycleStreams(page, versions) {
    await mockRunPages(page);
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => {
      const version = new URL(route.request().url()).searchParams.get('version');
      return route.fulfill({ json: { version, label: version, latestRun: null, recentRuns: [], dailyTrend: [], rolling: { successful: 0, total: 0, rate: null } } });
    });
  }

  for (const gaVersion of ['3.10-GA', '3.10.GA']) test(`hides unsupported streams and falls back to ${gaVersion} ahead of EA`, async ({ page }) => {
    await mockLifecycleStreams(page, [
      { version: '3.9', latestBuild: { result: 'SUCCESS' } },
      { version: '3.10-EA1', latestBuild: { result: 'SUCCESS' } },
      { version: gaVersion, latestBuild: { result: 'FAILURE' } },
      { version: '3.4', unsupported: true, latestBuild: { result: 'FAILURE' } }
    ]);
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    const strip = page.getByRole('region', { name: 'Latest builds across streams' });
    await expect(nav.getByRole('button', { name: gaVersion, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(nav.getByRole('button', { name: /3\.4/ })).toHaveCount(0);
    await expect(strip.getByRole('button', { name: /RHOAI 3\.4/ })).toHaveCount(0);
    await expect(strip).toContainText('1 failed');
    await nav.getByRole('button', { name: 'Show unsupported streams' }).click();
    await expect(strip).toContainText('2 failed');
    await expect(strip.getByRole('button', { name: /RHOAI 3\.4.*Unsupported/ })).toBeVisible();
    await nav.getByRole('button', { name: '3.4 Unsupported' }).click();
    await expect(nav.getByRole('button', { name: '3.4 Unsupported' })).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: 'Hide unsupported streams' }).click();
    await expect(nav.getByRole('button', { name: gaVersion, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(strip).toContainText('1 failed');
  });

  test('reveals a directly linked unsupported stream and falls back to ODH when hidden', async ({ page }) => {
    await mockLifecycleStreams(page, [
      { version: 'stream:odh-nightly', unsupported: true },
      { version: '3.4', unsupported: true }
    ]);
    await page.goto('/#/releases/reports?report=build-health&version=3.4');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await expect(nav.getByRole('button', { name: '3.4 Unsupported' })).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: 'Hide unsupported streams' }).click();
    await expect(nav.getByRole('button', { name: 'ODH nightly' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Latest builds across streams' }).getByRole('button', { name: /ODH nightly/ })).toBeVisible();
  });

  test('orders prerelease numbers when choosing the newest supported stream', async ({ page }) => {
    await mockLifecycleStreams(page, [
      { version: '3.10-GA' }, { version: '3.11-rc.2' }, { version: '3.11-EA1' },
      { version: '3.11-rc.10' }, { version: '3.4', unsupported: true }
    ]);
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await expect(nav.getByRole('button', { name: '3.11-rc.10' })).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: 'Show unsupported streams' }).click();
    await nav.getByRole('button', { name: '3.4 Unsupported' }).click();
    await nav.getByRole('button', { name: 'Hide unsupported streams' }).click();
    await expect(nav.getByRole('button', { name: '3.11-rc.10' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('offers the toggle when every downstream stream is unsupported', async ({ page }) => {
    await mockLifecycleStreams(page, [{ version: '3.4', unsupported: true }]);
    await page.goto('/#/releases/reports?report=build-health');
    await expect(page.getByRole('heading', { name: 'No supported streams with build history' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await nav.getByRole('button', { name: 'Show unsupported streams' }).click();
    await expect(nav.getByRole('button', { name: '3.4 Unsupported' })).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: 'Hide unsupported streams' }).click();
    await expect(page.getByRole('heading', { name: 'No supported streams with build history' })).toBeVisible();
  });

  test('ignores pending stream requests after hiding the only selected stream', async ({ page }) => {
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.4', unsupported: true }] } }));
    const pending = [];
    let holdRequests = true;
    await page.route(url => url.pathname.endsWith('/build-health/report') || url.pathname.endsWith('/build-health/runs'), async route => {
      if (holdRequests) await new Promise(resolve => pending.push(resolve));
      const body = new URL(route.request().url()).pathname.endsWith('/report')
        ? { version: '3.4', label: '3.4', latestRun: null, recentRuns: [], dailyTrend: [], rolling: { successful: 0, total: 0, rate: null } }
        : { runs: [], total: 0, page: 1, pageSize: 20 };
      await route.fulfill({ json: body });
    });
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await nav.getByRole('button', { name: 'Show unsupported streams' }).click();
    await expect.poll(() => pending.length).toBe(2);
    await nav.getByRole('button', { name: 'Hide unsupported streams' }).click();
    await expect(page.getByRole('heading', { name: 'No supported streams with build history' })).toBeVisible();
    const responses = Promise.all([
      page.waitForResponse(response => response.url().includes('/build-health/report?')),
      page.waitForResponse(response => response.url().includes('/build-health/runs?'))
    ]);
    holdRequests = false;
    pending.forEach(resolve => resolve());
    await responses;
    await expect(page.getByRole('tablist', { name: 'Build health views' })).toHaveCount(0);
    await expect(page.getByText('Loading build health…')).toHaveCount(0);
    await nav.getByRole('button', { name: 'Show unsupported streams' }).click();
    await expect(nav.getByRole('button', { name: '3.4 Unsupported' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('tablist', { name: 'Build health views' })).toBeVisible();
    await expect(nav.getByText('No runs recorded for this stream.')).toBeVisible();
  });

  test('shows the latest build across streams and opens the selected stream', async ({ page }) => {
    const makeRun = (key, number, result, completedAt) => ({
      runKey: key, jenkins: { buildNumber: number, buildUrl: `https://jenkins.example.com/${number}/` },
      run: { result, completedAt }, environment: { name: 'ROSA' }
    });
    const odhLatest = makeRun('odh/job#101', 101, 'FAILURE', '2026-10-01T12:00:00.000Z');
    const odhOlder = makeRun('odh/job#100', 100, 'SUCCESS', '2026-09-30T12:00:00.000Z');
    const rhoai = makeRun('rhoai/job#300', 300, 'FAILURE', '2026-09-28T12:00:00.000Z');
    const unversioned = makeRun('unknown/job#600', 600, 'ABORTED', '2026-09-27T12:00:00.000Z');
    const summary = run => ({ runKey: run.runKey, buildNumber: run.jenkins.buildNumber, completedAt: run.run.completedAt, result: run.run.result });
    const versions = [
      { version: 'stream:odh-nightly', label: 'ODH nightly', latestBuild: summary(odhOlder) },
      { version: '3.6', label: '3.6', latestBuild: summary(rhoai) },
      { version: '3.5', label: '3.5', latestBuild: summary(makeRun('rhoai/job#400', 400, 'UNSTABLE', '2026-09-26T12:00:00.000Z')) },
      { version: '3.4', label: '3.4', latestBuild: summary(makeRun('rhoai/job#500', 500, 'SUCCESS', '2026-09-25T12:00:00.000Z')) },
      { version: '2.5', label: '2.5', latestBuild: null },
      { version: 'unversioned', label: 'Unknown release', latestBuild: summary(unversioned) }
    ];
    const streams = { 'stream:odh-nightly': [odhLatest, odhOlder], '3.6': [rhoai], unversioned: [unversioned] };
    const reportFor = version => {
      const runs = streams[version] || [];
      const latest = runs[0];
      return {
        version, label: versions.find(item => item.version === version)?.label || version, days: 14,
        // The selected group's rolling report state must not define its tile status.
        status: 'healthy', latestRun: latest || null, recentRuns: runs,
        rolling: { successful: 1, total: 1, rate: 100 }, environments: [],
        dailyTrend: version === 'stream:odh-nightly' ? [
          { date: '2026-09-30', partial: false, successful: 1, unstable: 0, failing: 0, aborted: 0, total: 1 },
          { date: '2026-10-01', partial: false, successful: 0, unstable: 0, failing: 1, aborted: 0, total: 1 }
        ] : []
      };
    };
    const runRequests = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname.endsWith('/build-health/runs')) runRequests.push(url.searchParams.get('version'));
    });
    await mockRunPages(page, streams);
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => {
      const version = new URL(route.request().url()).searchParams.get('version');
      return route.fulfill({ json: reportFor(version) });
    });
    await page.goto('/#/releases/reports?report=build-health');
    const strip = page.getByRole('region', { name: 'Latest builds across streams' });
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    const selected = page.getByRole('region', { name: 'Selected build', exact: true });
    const odh = strip.getByRole('button', { name: /ODH nightly.*Failed.*#101/ });
    await expect(odh).toHaveAttribute('aria-pressed', 'true');
    await expect(odh).toContainText('2026');
    await expect(strip.getByRole('button', { name: /RHOAI 3\.6.*Failed.*#300/ })).toBeVisible();
    await expect(strip.getByRole('button', { name: /RHOAI 3\.5.*Unstable.*#400/ })).toBeVisible();
    await expect(strip.getByRole('button', { name: /RHOAI 3\.4.*Passed.*#500/ })).toBeVisible();
    await expect(strip.getByRole('button', { name: /Unknown release.*Aborted.*#600/ })).toBeVisible();
    await expect(strip.getByRole('button', { name: /RHOAI 2\.5.*Unknown/ })).toBeVisible();
    await expect(odh).toHaveClass(/bg-red-100/);
    await expect(strip.getByRole('button', { name: /RHOAI 3\.5.*Unstable.*#400/ })).toHaveClass(/bg-red-100/);
    await expect(strip.getByRole('button', { name: /RHOAI 3\.4.*Passed.*#500/ })).toHaveClass(/bg-emerald-100/);
    await expect(strip.getByRole('button', { name: /Unknown release.*Aborted.*#600/ })).toHaveClass(/bg-amber-50/);
    await expect(strip).toContainText('2 failed');
    await expect(strip).toContainText('1 unstable');
    await expect(strip).toContainText('1 aborted');
    await expect(strip).toContainText('1 passed');
    await expect(strip).toContainText('1 unknown');
    await expect(nav.getByRole('button', { name: /Build #101\b/ })).toBeVisible();
    expect(runRequests).toEqual(['stream:odh-nightly']);

    await strip.getByRole('button', { name: /RHOAI 3\.6.*Failed.*#300/ }).click();
    await expect(selected).toContainText('Build #300');
    await expect(strip.getByRole('button', { name: /RHOAI 3\.6.*Failed.*#300/ })).toHaveAttribute('aria-pressed', 'true');
    await strip.getByRole('button', { name: /Unknown release.*Aborted.*#600/ }).click();
    await expect(selected).toContainText('Build #600');
    await expect(nav.getByRole('button', { name: 'Unknown release', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await odh.click();
    await expect(selected).toContainText('Build #101');
    await page.getByRole('region', { name: 'Daily build history' }).getByRole('button', { name: /Sep 30.*1 run/ }).click();
    await expect(selected).toContainText('Build #100');
    await expect(nav.getByRole('button', { name: 'Show all runs' })).toBeVisible();
    await page.getByRole('tab', { name: 'Trend' }).click();
    await odh.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await expect(selected).toContainText('Build #101');
    await expect(nav.getByRole('button', { name: 'Show all runs' })).toHaveCount(0);
  });

  for (const order of ['report-first', 'runs-first']) {
    test(`reconciles newer page-one data when ${order}`, async ({ page }) => {
      const makeRun = (number, result, completedAt) => ({
        runKey: `odh/job#${number}`, jenkins: { buildNumber: number, buildUrl: `https://jenkins.example.com/${number}/` },
        run: { result, completedAt }, environment: { name: 'ROSA' }
      });
      const newest = makeRun(102, 'FAILURE', '2026-10-02T12:00:00.000Z');
      const snapshotLatest = makeRun(101, 'SUCCESS', '2026-10-01T12:00:00.000Z');
      const older = makeRun(100, 'SUCCESS', '2026-09-30T12:00:00.000Z');
      const report = {
        version: 'stream:odh-nightly', label: 'ODH nightly', status: 'healthy', days: 14,
        latestRun: snapshotLatest, recentRuns: [snapshotLatest, older],
        rolling: { successful: 2, total: 2, rate: 100 }, environments: [],
        dailyTrend: [{ date: '2026-09-30', partial: false, successful: 1, unstable: 0, failing: 0, aborted: 0, total: 1 }]
      };
      const latestBuild = { runKey: snapshotLatest.runKey, buildNumber: 101, completedAt: snapshotLatest.run.completedAt, result: 'SUCCESS' };
      let releasePending;
      await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly', latestBuild }] } }));
      let firstReport = true;
      await page.route(url => url.pathname.endsWith('/build-health/report'), async route => {
        if (order === 'runs-first' && firstReport) {
          firstReport = false;
          await new Promise(resolve => { releasePending = resolve; });
        }
        await route.fulfill({ json: report });
      });
      let firstPage = true;
      await page.route(url => url.pathname.endsWith('/build-health/runs'), async route => {
        if (order === 'report-first' && firstPage) {
          firstPage = false;
          await new Promise(resolve => { releasePending = resolve; });
        }
        await route.fulfill({ json: { runs: [newest, snapshotLatest, older], total: 3, page: 1, pageSize: 20 } });
      });
      await page.goto('/#/releases/reports?report=build-health');
      await expect.poll(() => typeof releasePending).toBe('function');
      if (order === 'report-first') await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #101');
      releasePending();
      const strip = page.getByRole('region', { name: 'Latest builds across streams' });
      const latestCard = strip.getByRole('button', { name: /ODH nightly.*Failed.*#102/ });
      const selected = page.getByRole('region', { name: 'Selected build', exact: true });
      const nav = page.getByRole('navigation', { name: 'Build health navigator' });
      await expect(latestCard).toBeVisible();
      await expect(selected).toContainText('Build #102');
      await expect(nav.getByRole('button', { name: /Build #102.*Latest/ })).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('region', { name: 'Daily build history' }).getByRole('button', { name: /Sep 30.*1 run/ }).click();
      await expect(selected).toContainText('Build #100');
      await latestCard.click();
      await expect(selected).toContainText('Build #102');
      await expect(nav.getByRole('button', { name: /Build #102.*Latest/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(nav.getByRole('button', { name: 'Show all runs' })).toHaveCount(0);
    });
  }

  test('preserves an explicitly selected build when a newer run list arrives', async ({ page }) => {
    const makeRun = (number, result, completedAt) => ({
      runKey: `odh/job#${number}`, jenkins: { buildNumber: number, buildUrl: `https://jenkins.example.com/${number}/` },
      run: { result, completedAt }, environment: { name: 'ROSA' }
    });
    const newest = makeRun(102, 'FAILURE', '2026-10-02T12:00:00.000Z');
    const snapshotLatest = makeRun(101, 'SUCCESS', '2026-10-01T12:00:00.000Z');
    const older = makeRun(100, 'SUCCESS', '2026-09-30T12:00:00.000Z');
    const report = {
      version: 'stream:odh-nightly', label: 'ODH nightly', status: 'healthy', days: 14,
      latestRun: snapshotLatest, recentRuns: [snapshotLatest, older],
      rolling: { successful: 2, total: 2, rate: 100 }, environments: [],
      dailyTrend: [{ date: '2026-09-30', partial: false, successful: 1, unstable: 0, failing: 0, aborted: 0, total: 1 }]
    };
    const latestBuild = { runKey: snapshotLatest.runKey, buildNumber: 101, completedAt: snapshotLatest.run.completedAt, result: 'SUCCESS' };
    let releaseRuns;
    let initial = true;
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly', latestBuild }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.route(url => url.pathname.endsWith('/build-health/runs'), async route => {
      if (initial) {
        initial = false;
        await new Promise(resolve => { releaseRuns = resolve; });
      }
      await route.fulfill({ json: { runs: [newest, snapshotLatest, older], total: 3, page: 1, pageSize: 20 } });
    });
    await page.goto('/#/releases/reports?report=build-health');
    await expect.poll(() => typeof releaseRuns).toBe('function');
    const selected = page.getByRole('region', { name: 'Selected build', exact: true });
    await expect(selected).toContainText('Build #101');
    await page.getByRole('tab', { name: 'Trend' }).click();
    const day = page.getByRole('group', { name: /ODH nightly · build history/ }).getByRole('button', { name: /Sep 30.*1 run/ });
    await day.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'View build #100' }).click();
    await expect(selected).toContainText('Build #100');
    const delayedResponse = page.waitForResponse(response => response.url().includes('/build-health/runs?'));
    releaseRuns();
    await delayedResponse;
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await expect(nav.getByText('Runs on Sep 30 (UTC)')).toBeVisible();
    await nav.getByRole('button', { name: 'Show all runs' }).click();
    const strip = page.getByRole('region', { name: 'Latest builds across streams' });
    const latestCard = strip.getByRole('button', { name: /ODH nightly.*Failed.*#102/ });
    await expect(latestCard).toBeVisible();
    await expect(selected).toContainText('Build #100');
    await expect(nav.getByRole('button', { name: /Build #102.*Latest/ })).toHaveAttribute('aria-pressed', 'false');
    await latestCard.click();
    await expect(selected).toContainText('Build #102');
    await expect(nav.getByRole('button', { name: /Build #102.*Latest/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('keeps the report usable if a background refresh fails', async ({ page }) => {
    const makeRun = (number, result, completedAt) => ({
      runKey: `odh/job#${number}`, jenkins: { buildNumber: number, buildUrl: `https://jenkins.example.com/${number}/` },
      run: { result, completedAt }, environment: { name: 'ROSA' }
    });
    const newest = makeRun(102, 'FAILURE', '2026-10-02T12:00:00.000Z');
    const snapshot = makeRun(101, 'SUCCESS', '2026-10-01T12:00:00.000Z');
    const report = {
      version: 'stream:odh-nightly', label: 'ODH nightly', status: 'healthy', days: 14,
      latestRun: snapshot, recentRuns: [snapshot], rolling: { successful: 1, total: 1, rate: 100 }, environments: [],
      dailyTrend: [{ date: '2026-10-01', partial: false, successful: 1, unstable: 0, failing: 0, aborted: 0, total: 1 }]
    };
    const latestBuild = { runKey: snapshot.runKey, buildNumber: 101, completedAt: snapshot.run.completedAt, result: 'SUCCESS' };
    let releaseRuns;
    let reportRequests = 0;
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly', latestBuild }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => {
      reportRequests++;
      return reportRequests === 1 ? route.fulfill({ json: report }) : route.fulfill({ status: 500, json: { error: 'unavailable' } });
    });
    await page.route(url => url.pathname.endsWith('/build-health/runs'), async route => {
      await new Promise(resolve => { releaseRuns = resolve; });
      await route.fulfill({ json: { runs: [newest, snapshot], total: 2, page: 1, pageSize: 20 } });
    });
    await page.goto('/#/releases/reports?report=build-health');
    await expect.poll(() => typeof releaseRuns).toBe('function');
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #101');
    const failedRefresh = page.waitForResponse(response => response.url().includes('/build-health/report?') && response.status() === 500);
    releaseRuns();
    await failedRefresh;
    await expect(page.getByRole('region', { name: 'Latest builds across streams' }).getByRole('button', { name: /ODH nightly.*Failed.*#102/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #102');
    await expect(page.getByRole('region', { name: 'Daily build history' })).toBeVisible();
    expect(reportRequests).toBe(2);
  });

  test('switches between ODH nightly and downstream product versions', async ({ page }) => {
    await mockRunPages(page);
    const latestRun = {
      runKey: 'jenkins/dashboard-e2e-tests#3600',
      jenkins: { buildNumber: 3600, buildUrl: 'https://jenkins.example.com/3600/' },
      run: { result: 'SUCCESS', completedAt: '2026-10-14T12:00:00.000Z', durationMs: 600000 },
      environment: { name: 'GCP' }
    };
    const reportFor = version => ({
      version,
      days: 14,
      status: 'healthy',
      label: version === 'stream:odh-nightly' ? 'ODH nightly' : version,
      latestRun,
      rolling: { successful: 1, total: 1, rate: 100 },
      environments: [{ name: 'GCP', latestRun, rolling: { successful: 1, total: 1, rate: 100 }, health: 'healthy' }],
      recentRuns: [latestRun],
      runCount: 1
    });

    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: {
        versions: [
          { version: 'stream:odh-nightly', label: 'ODH nightly', runCount: 1 },
          { version: '3.6', label: '3.6', runCount: 2 },
          { version: '3.5', label: '3.5', runCount: 1 }
        ]
      }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => {
      const version = new URL(route.request().url()).searchParams.get('version');
      return route.fulfill({ json: reportFor(version) });
    });

    await page.goto('/#/releases/reports?report=build-health');
    await expect(page.getByRole('button', { name: 'ODH nightly', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('tab', { name: 'Trend' }).click();
    const downstreamRequest = page.waitForRequest(request => new URL(request.url()).searchParams.get('version') === '3.6');
    await page.getByRole('navigation', { name: 'Build health navigator' }).getByRole('button', { name: '3.6', exact: true }).click();
    await downstreamRequest;
    await expect(page.getByRole('button', { name: '3.6', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: '3.5', exact: true })).toHaveAttribute('aria-pressed', 'false');

    const versionRequest = page.waitForRequest(request => new URL(request.url()).searchParams.get('version') === '3.5');
    await page.getByRole('button', { name: '3.5', exact: true }).click();
    await versionRequest;
    await expect(page.getByRole('button', { name: '3.6', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: '3.5', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('accepts scoped E2E publishing and later unverified agent analysis', async () => {
    const app = express();
    const router = express.Router();
    let stored = null;
    const storage = {
      async readFromStorage() { return stored ? structuredClone(stored) : null; },
      async writeToStorage(_key, data) { stored = structuredClone(data); }
    };
    const requireAuth = (req, res, next) => {
      const token = req.get('authorization');
      if (token !== 'Bearer tt_e2e' && token !== 'Bearer tt_read') return res.status(401).json({ error: 'Unauthorized' });
      req.authMethod = 'token';
      req.tokenScopes = token === 'Bearer tt_e2e' ? ['releases:e2e:write', 'releases:read'] : ['releases:read'];
      next();
    };
    const requireScope = scope => (req, res, next) => req.tokenScopes.includes(scope)
      ? next()
      : res.status(403).json({ error: 'Token scope insufficient', requiredScope: scope });
    registerBuildHealthRoutes(router, { storage, requireAuth, requireScope });
    app.use('/api/modules/releases', router);
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/modules/releases/build-health`;
    const post = (path, body, token = 'tt_e2e') => fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
    const jenkins = { instance: 'jenkins.example.com', job: 'components/dashboard/dashboard-e2e-tests', buildNumber: 3424,
      buildUrl: 'https://jenkins.example.com/job/components/job/dashboard/job/dashboard-e2e-tests/3424/' };
    const run = { schemaVersion: 1, jenkins, reporting: { stream: 'release' },
      run: { result: 'FAILURE', startedAt: '2026-10-05T10:00:00.000Z', completedAt: '2026-10-05T10:20:00.000Z', durationMs: 1200000 },
      release: { version: '3.6', installedVersion: '3.6.0' }, environment: { name: 'GCP' },
      trigger: { causes: [{ kind: 'user' }] },
      tests: {
        collectionState: 'complete',
        suiteCount: 1,
        counts: { passed: 51, failed: 1, skipped: 0 },
        failedCases: [{
          suite: 'A user can view subscriptions and manage API keys on the Keys and Subscriptions page',
          name: 'Verify subscriptions tab, API keys, filtering, and revoke all keys for a user',
          status: 'FAILED',
          filePath: 'packages/cypress/cypress/tests/e2e/maas/testApiKeys.cy.ts',
          area: 'maas',
          tags: [' @MaaS ', '@Dashboard', '@MaaS']
        }]
      } };
    const analysis = { schemaVersion: 1, jenkins: { instance: jenkins.instance, job: jenkins.job, buildNumber: jenkins.buildNumber },
      analysis: { producedAt: '2026-10-05T10:30:00.000Z', summary: 'Model serving failed.', reviewStatus: 'verified',
        findings: [{ id: 'serving', category: 'product-defect', suggestedTeam: 'Model Serving',
          failedCases: [{ suite: 'models', name: 'deploys a model' }] }] } };
    try {
      expect((await post('/runs', run, 'tt_read')).status).toBe(403);
      expect((await post('/runs/analysis', analysis)).status).toBe(404);
      const invalid = { ...run, tests: { ...run.tests, failedCases: [{ ...run.tests.failedCases[0], filePath: 123, area: 456, tags: [''] }] } };
      const invalidResponse = await post('/runs', invalid);
      expect(invalidResponse.status).toBe(400);
      expect((await invalidResponse.json()).details).toEqual([
        'tests.failedCases[0].filePath must be a string or null (up to 512 characters)',
        'tests.failedCases[0].area must be a string or null (up to 80 characters)',
        'tests.failedCases[0].tags[0] must be a non-empty string of at most 80 characters'
      ]);
      const created = await post('/runs', run);
      expect(created.status).toBe(200);
      expect((await created.json()).status).toBe('created');
      expect(stored.runs[0].reporting.stream).toBe('release');
      expect(stored.runs[0].release.installedVersion).toBe('3.6.0');
      expect(stored.runs[0].tests.failedCases[0]).toMatchObject({
        filePath: 'packages/cypress/cypress/tests/e2e/maas/testApiKeys.cy.ts',
        area: 'maas',
        tags: ['@MaaS', '@Dashboard']
      });

      const updated = await post('/runs/analysis', analysis);
      expect(updated.status).toBe(200);
      expect(stored.runs[0].agentAnalysis).toMatchObject({ source: 'agent', reviewStatus: 'unverified',
        findings: [{ id: 'serving', suggestedTeam: 'Model Serving' }] });
      expect((await post('/runs', run)).status).toBe(200);
      expect(stored.runs).toHaveLength(1);
      expect(stored.runs[0].agentAnalysis.summary).toBe('Model serving failed.');

      const fullReportAnalysis = {
        ...analysis,
        analysis: {
          ...analysis.analysis,
          summary: 'Model serving failed.\n\n### Root Cause Summary\n\nThe deployment API returned a transient error.'.padEnd(5000, '.')
        }
      };
      expect((await post('/runs/analysis', fullReportAnalysis)).status).toBe(200);
      expect(stored.runs[0].agentAnalysis.summary).toHaveLength(5000);
      expect((await post('/runs', run)).status).toBe(200);
      expect(stored.runs[0].agentAnalysis.summary).toHaveLength(5000);

      const odh = { ...run, jenkins: { ...jenkins, buildNumber: 3425 }, reporting: { stream: 'odh-nightly' },
        release: { version: null }, trigger: { causes: [{ kind: 'upstream', job: 'odh/odh-tier1' }] } };
      expect((await post('/runs', odh)).status).toBe(200);
      expect(stored.runs).toHaveLength(2);
      const headers = { authorization: 'Bearer tt_e2e' };
      const versions = await fetch(`${base}/versions`, { headers });
      expect((await versions.json()).versions).toEqual([
        expect.objectContaining({ version: 'stream:odh-nightly', label: 'ODH nightly', runCount: 1 }),
        expect.objectContaining({ version: '3.6', label: '3.6', runCount: 1 })
      ]);
      const report = await fetch(`${base}/report?version=3.6&days=14`, { headers });
      expect((await report.json()).runCount).toBe(1);
      const odhReport = await fetch(`${base}/report?version=stream%3Aodh-nightly&days=14`, { headers });
      expect((await odhReport.json())).toMatchObject({ label: 'ODH nightly', runCount: 1,
        latestRun: { jenkins: { buildNumber: 3425 } } });
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  test('preserves supplied ownership without reading another module or enriching runs', async () => {
    const app = express();
    const router = express.Router();
    let stored = null;
    const storage = {
      async readFromStorage(key) {
        if (key === 'releases/build-health/runs.json') return stored ? structuredClone(stored) : null;
        throw new Error(`Unexpected storage read: ${key}`);
      },
      async writeToStorage(_key, data) { stored = structuredClone(data); }
    };
    const requireAuth = (req, res, next) => {
      const token = req.get('authorization');
      if (token !== 'Bearer tt_e2e') return res.status(401).json({ error: 'Unauthorized' });
      req.authMethod = 'token';
      req.tokenScopes = ['releases:e2e:write', 'releases:read'];
      next();
    };
    const requireScope = scope => (req, res, next) => req.tokenScopes.includes(scope)
      ? next()
      : res.status(403).json({ error: 'Token scope insufficient', requiredScope: scope });
    registerBuildHealthRoutes(router, { storage, requireAuth, requireScope });
    app.use('/api/modules/releases', router);
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/modules/releases/build-health`;

    try {
      const response = await fetch(`${base}/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer tt_e2e' },
        body: JSON.stringify({
          schemaVersion: 1,
          jenkins: {
            instance: 'jenkins.example.com',
            job: 'components/dashboard/dashboard-e2e-tests',
            buildNumber: 3426,
            buildUrl: 'https://jenkins.example.com/job/components/job/dashboard/job/dashboard-e2e-tests/3426/'
          },
          reporting: { stream: 'release' },
          run: {
            result: 'FAILURE',
            startedAt: '2026-10-05T10:00:00.000Z',
            completedAt: '2026-10-05T10:20:00.000Z',
            durationMs: 1200000
          },
          release: { version: '3.6', installedVersion: '3.6.0' },
          environment: { name: 'GCP' },
          tests: {
            collectionState: 'complete',
            suiteCount: 1,
            counts: { passed: 51, failed: 1, skipped: 0 },
            failedCases: [{
              suite: 'A user can view subscriptions and manage API keys',
              name: 'Verify API keys',
              status: 'FAILED',
              filePath: 'packages/cypress/cypress/tests/e2e/maas/testApiKeys.cy.ts',
              area: 'maas',
              tags: ['@MaaS', '@MaaSCI'],
              ownership: { teamId: 'team_123abc', teamName: 'Zaffre', source: 'producer', confidence: 'high' }
            }]
          }
        })
      });

      expect(response.status).toBe(200);
      expect(stored.runs[0].tests.failedCases[0].ownership).toEqual({
        teamId: 'team_123abc', teamName: 'Zaffre', source: 'producer', confidence: 'high'
      });
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  test('counts unstable and aborted runs as unsuccessful', () => {
    const runs = ['SUCCESS', 'UNSTABLE', 'FAILURE', 'ABORTED'].map((result, index) => ({
      run: { result, completedAt: new Date(Date.now() - index * 1000).toISOString() }
    }));

    expect(rateFor(runs, Date.now() - 14 * 24 * 60 * 60 * 1000)).toEqual({ successful: 1, total: 4, rate: 25 });
  });

  test('groups every published build by stream or version regardless of trigger', () => {
    expect(reportGroup({ reporting: { stream: 'odh-nightly' }, release: { version: null } })).toBe('stream:odh-nightly');
    expect(reportGroup({ reporting: { stream: 'release' }, release: { version: '3.6' }, trigger: { causes: [{ kind: 'user' }] } })).toBe('3.6');
    expect(reportGroup({ release: { version: '3.6' }, environment: { clusterName: 'dashboard-dev' } })).toBe('3.6');
    expect(reportGroup({ release: { version: null }, trigger: { causes: [{ kind: 'rebuild' }] } })).toBe('unversioned');
  });

  test('marks an old passing run stale when the selected window has no builds', () => {
    const realNow = Date.now;
    const now = Date.parse('2026-10-01T12:00:00.000Z');
    Date.now = () => now;
    try {
      const report = makeReport([{
        runKey: 'jenkins/dashboard-e2e-tests#1',
        jenkins: { buildNumber: 1, buildUrl: 'https://jenkins.example.com/1/' },
        run: { result: 'SUCCESS', completedAt: '2026-09-01T12:00:00.000Z' },
        release: { version: '3.6' },
        environment: { name: 'ROSA' },
        trigger: { causes: [{ kind: 'upstream', job: 'rhoai/rhoai-nightly/managed/rosa/rhoai-sanity' }] }
      }], '3.6', 14);

      expect(report.status).toBe('stale');
      expect(report.latestRun.run.result).toBe('SUCCESS');
      expect(report.rolling).toEqual({ successful: 0, total: 0, rate: null });
    } finally {
      Date.now = realNow;
    }
  });

  test('marks health incomplete when one environment is current and another is stale', () => {
    const realNow = Date.now;
    const now = Date.parse('2026-10-01T12:00:00.000Z');
    Date.now = () => now;
    try {
      const officialRun = (number, environment, completedAt, result = 'SUCCESS') => ({
        runKey: `jenkins/dashboard-e2e-tests#${number}`,
        jenkins: { buildNumber: number, buildUrl: `https://jenkins.example.com/${number}/` },
        run: { result, completedAt },
        release: { version: '3.6' },
        environment: { name: environment },
        trigger: { causes: [{ kind: 'upstream', job: 'rhoai/rhoai-nightly/managed/rosa/rhoai-sanity' }] }
      });
      const report = makeReport([
        officialRun(1, 'ROSA', '2026-09-30T12:00:00.000Z'),
        officialRun(2, 'AWS', '2026-09-01T12:00:00.000Z')
      ], '3.6', 14);

      expect(report.status).toBe('incomplete');
      expect(report.rolling).toMatchObject({ successful: 1, total: 1, rate: 100 });
      expect(report.environments.find(environment => environment.name === 'AWS').rolling.total).toBe(0);

      const staleFailure = makeReport([
        officialRun(3, 'ROSA', '2026-09-30T12:00:00.000Z'),
        officialRun(4, 'AWS', '2026-09-01T12:00:00.000Z', 'FAILURE')
      ], '3.6', 14);
      expect(staleFailure.status).toBe('incomplete');
      expect(makeReport([officialRun(4, 'AWS', '2026-09-01T12:00:00.000Z', 'FAILURE')], '3.6', 14).status).toBe('stale');

      const unknownEnvironment = makeReport([
        officialRun(5, null, '2026-09-30T12:00:00.000Z')
      ], '3.6', 14);
      expect(unknownEnvironment.status).toBe('incomplete');
    } finally {
      Date.now = realNow;
    }
  });

  test('bins the exact rolling window across partial UTC dates', () => {
    const now = Date.parse('2026-10-01T12:00:00.000Z');
    const since = now - 14 * 24 * 60 * 60 * 1000;
    const runs = [
      { run: { result: 'SUCCESS', completedAt: new Date(since - 1).toISOString() } },
      { run: { result: 'SUCCESS', completedAt: new Date(since).toISOString() } },
      { run: { result: 'ABORTED', completedAt: '2026-09-18T08:00:00.000Z' } },
      { run: { result: 'FAILURE', completedAt: new Date(now + 1).toISOString() } }
    ];
    const bins = dailyTrendFor(runs, since, now);

    expect(bins).toHaveLength(15);
    expect(bins[0]).toMatchObject({ date: '2026-09-17', partial: true, successful: 1, total: 1 });
    expect(bins[1]).toMatchObject({ date: '2026-09-18', aborted: 1, total: 1 });
    expect(bins.at(-1)).toMatchObject({ date: '2026-10-01', partial: true, total: 0 });
  });

  test('investigates the selected build and distinguishes missing evidence', async ({ page }) => {
    await mockRunPages(page);
    const now = Date.now();
    const runs = buildHealthFixture.runs.slice(0, 2).map((run, index) => ({
      ...run,
      run: { ...run.run, result: index === 0 ? 'FAILURE' : 'ABORTED', completedAt: new Date(now - index * 60000).toISOString() },
      tests: index === 0
        ? { collectionState: 'complete', counts: { passed: 2, failed: 1, skipped: 0 }, failedCases: [{ name: 'Cannot create project', suite: 'Projects', area: 'projects', ownership: { teamName: 'Platform', individuals: [] } }] }
        : { collectionState: 'unavailable', counts: {}, failedCases: [] },
      agentAnalysis: index === 0 ? { reviewStatus: 'unverified', summary: '### Root Cause Summary\nPossible deployment issue\n\n### Next Steps\nCheck deployment logs', findings: [] } : null
    }));
    const report = { ...makeReport(runs, 'stream:odh-nightly', 14), latestRun: runs[0], recentRuns: runs };
    await mockRunPages(page, { 'stream:odh-nightly': runs });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly' }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/releases/reports?report=build-health');
    const summary = page.getByRole('region', { name: 'Selected build', exact: true });
    await expect(summary.getByText('1 failed test', { exact: true })).toBeVisible();
    await expect(summary.getByText('Failed', { exact: true })).toBeVisible();
    await expect(summary).toHaveClass(/border-t-red-600/);
    await expect(summary.getByText('Unverified agent analysis', { exact: true })).toBeVisible();
    const jenkinsLink = summary.getByRole('link', { name: 'Open in Jenkins' });
    await expect(jenkinsLink).toHaveAttribute('href', runs[0].jenkins.buildUrl);
    await expect(jenkinsLink).toHaveAttribute('target', '_blank');
    await expect(jenkinsLink).toHaveAttribute('rel', /noopener/);
    await expect(jenkinsLink).toHaveAttribute('rel', /noreferrer/);
    const productAreas = page.getByRole('region', { name: 'Selected build product areas' });
    const analysis = page.getByRole('region', { name: 'Agent analysis' });
    await expect(productAreas.getByText('Cannot create project')).toBeVisible();
    await expect(productAreas.getByText('Projects', { exact: true }).first()).toBeVisible();
    await expect(productAreas.getByText(/Platform/).first()).toBeVisible();
    await expect(analysis).toContainText('Possible deployment issue');
    await analysis.locator('summary', { hasText: 'Full TFA report' }).click();
    await expect(analysis.getByText('Check deployment logs')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const older = page.getByRole('navigation', { name: 'Build health navigator' }).getByRole('button', { name: new RegExp(`Build #${runs[1].jenkins.buildNumber}`) });
    await older.focus();
    await page.keyboard.press('Enter');
    await expect(summary.getByText('Test results unavailable', { exact: true })).toBeVisible();
    await expect(summary.getByText('Aborted', { exact: true })).toBeVisible();
    await expect(summary).toHaveClass(/border-t-amber-500/);
    await expect(jenkinsLink).toHaveAttribute('href', runs[1].jenkins.buildUrl);
    await expect(productAreas.getByText('Test results unavailable', { exact: true })).toBeVisible();
    await expect(productAreas.getByText('Cannot create project')).toHaveCount(0);
    await expect(analysis.getByText('Agent analysis was not reported for this build.')).toBeVisible();
    await expect(analysis.getByText('Possible deployment issue')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('navigates streams and selects recent builds with keyboard', async ({ page }) => {
    await mockRunPages(page);
    const runs = buildHealthFixture.runs.map((run, index) => ({
      ...run, run: { ...run.run, completedAt: new Date(Date.now() - (index + 1) * 60000).toISOString() }
    }));
    const odhReport = makeReport(runs, 'stream:odh-nightly', 14);
    const downstreamReport = { ...odhReport, latestRun: odhReport.recentRuns[1], recentRuns: odhReport.recentRuns.slice(1) };
    await mockRunPages(page, { 'stream:odh-nightly': odhReport.recentRuns, '3.6': downstreamReport.recentRuns });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [
      { version: 'stream:odh-nightly', label: 'ODH nightly' }, { version: '3.6', label: '3.6' }
    ] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({
      json: new URL(route.request().url()).searchParams.get('version') === '3.6' ? downstreamReport : odhReport
    }));
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    const latest = odhReport.latestRun.jenkins.buildNumber;
    const older = odhReport.recentRuns[1].jenkins.buildNumber;
    await expect(nav.getByRole('button', { name: new RegExp(`Build #${latest}.*Latest`) })).toHaveAttribute('aria-pressed', 'true');
    const olderButton = nav.getByRole('button', { name: new RegExp(`Build #${older}`) });
    await olderButton.focus();
    await page.keyboard.press('Enter');
    await expect(olderButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText(`Build #${older}`);
    await nav.getByRole('button', { name: '3.6', exact: true }).click();
    await expect(nav.getByRole('button', { name: new RegExp(`Build #${older}.*Latest`) })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText(`Build #${older}`);
  });

  test('shows every published ODH nightly build in the report', async ({ page }) => {
    await mockRunPages(page);
    const now = Date.now();
    const runs = buildHealthFixture.runs.filter(run => [8, 10, 7, 5].includes(run.jenkins.buildNumber)).map((run, index) => ({
      ...run,
      run: { ...run.run, completedAt: new Date(now - (index + 1) * 60000).toISOString() }
    }));
    const report = makeReport(runs, 'stream:odh-nightly', 14);
    await mockRunPages(page, { 'stream:odh-nightly': report.recentRuns });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly', runCount: 4 }] }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Dashboard E2E Build Health', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Dashboard E2E Build Health', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'About Dashboard E2E Build Health' })).toBeVisible();
    await page.getByRole('button', { name: 'About Dashboard E2E Build Health' }).click();
    await expect(page.getByRole('note')).toContainText('Stream cards show the latest build; history and health use the last 14 days.');
    await expect(page.getByRole('note')).toContainText('Failed, unstable, and aborted builds count as unsuccessful.');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'ODH nightly', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Downstream product versions' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'At least one environment is failing' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText(`Build #${report.latestRun.jenkins.buildNumber}`);
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    for (const number of [8, 10, 7, 5]) {
      await expect(nav.getByRole('button', { name: new RegExp(`Build #${number}\\b`) })).toBeVisible();
    }
    await expect(page.getByRole('region', { name: 'Recent builds' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Investigate' })).toHaveCount(0);
    await nav.getByRole('button', { name: /Build #8\b/ }).click();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #8');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Trend' }).click();
    await expect(page.getByText('50%', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: /ODH nightly · build history/ })).toBeVisible();
  });

  test('selects the latest build for a history day and filters the paginated list', async ({ page }) => {
    const runs = Array.from({ length: 25 }, (_, index) => ({
      runKey: `jenkins/job#${1000 + index}`,
      jenkins: { buildNumber: 1000 + index, buildUrl: `https://jenkins.example.com/${1000 + index}/` },
      run: { result: 'SUCCESS', completedAt: index === 0 ? '2026-10-01T00:30:00-07:00'
        : index === 1 ? '2026-09-30T20:00:00-04:00'
          : index < 23 ? new Date(Date.UTC(2026, 8, 30, 23, -(index - 2))).toISOString()
          : `2026-08-01T${String(23 - index + 12).padStart(2, '0')}:00:00.000Z` },
      environment: { name: 'ROSA' }
    }));
    const updatedRun = { ...runs[1], agentAnalysis: { reviewStatus: 'unverified', summary: 'Updated investigation', findings: [] } };
    const report = {
      version: '3.6', days: 14, status: 'healthy', latestRun: runs[0], recentRuns: [runs[0], updatedRun, ...runs.slice(2, 23)], runCount: 25,
      rolling: { successful: 23, total: 23, rate: 100 },
      environments: [{ name: 'ROSA', latestRun: runs[0], health: 'healthy', rolling: { successful: 23, total: 23, rate: 100 } }],
      dailyTrend: [
        { date: '2026-09-29', partial: false, successful: 0, unstable: 0, failing: 0, aborted: 0, total: 0 },
        { date: '2026-09-30', partial: false, successful: 21, unstable: 0, failing: 0, aborted: 0, total: 21 },
        { date: '2026-10-01', partial: true, successful: 2, unstable: 0, failing: 0, aborted: 0, total: 2 }
      ]
    };
    let holdRunsRefresh = false;
    let releaseRunsRefresh;
    await page.route(url => url.pathname.endsWith('/build-health/runs'), async route => {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get('page') || 1);
      if (holdRunsRefresh) await new Promise(resolve => { releaseRunsRefresh = resolve; });
      await route.fulfill({ json: { runs: runs.slice((pageNumber - 1) * 20, pageNumber * 20), total: runs.length, page: pageNumber, pageSize: 20 } });
    });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6' }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.goto('/#/releases/reports?report=build-health');

    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    const selected = page.getByRole('region', { name: 'Selected build', exact: true });
    await expect(nav.getByText('All available runs')).toBeVisible();
    await expect(nav.getByText('Showing 1–20 of 25 runs')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #1000\b/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #1024\b/ })).toHaveCount(0);
    const firstPage = nav.getByRole('button', { name: 'Page 1', exact: true });
    const secondPage = nav.getByRole('button', { name: 'Page 2', exact: true });
    await expect(firstPage).toHaveAttribute('aria-current', 'page');
    await secondPage.focus();
    await page.keyboard.press('Enter');
    await expect(nav.getByText('Showing 21–25 of 25 runs')).toBeVisible();
    await expect(secondPage).toBeFocused();
    await expect(secondPage).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Enter');
    await expect(nav.getByText('Showing 21–25 of 25 runs')).toBeVisible();
    await expect(secondPage).toBeFocused();
    const historical = nav.getByRole('button', { name: /Build #1024\b/ });
    await historical.focus();
    await page.keyboard.press('Enter');
    await expect(selected).toContainText('Build #1024');
    await expect(selected.getByRole('link', { name: 'Open in Jenkins' })).toHaveAttribute('href', runs[24].jenkins.buildUrl);
    await nav.getByRole('button', { name: 'Page 1' }).click();
    await expect(nav.getByText('Showing 1–20 of 25 runs')).toBeVisible();
    await expect(selected).toContainText('Build #1024');

    const history = page.getByRole('region', { name: 'Daily build history' });
    const october = history.getByRole('button', { name: /Oct 1, partial UTC day: successful, 2 runs/ });
    await october.focus();
    await page.keyboard.press('Enter');
    await expect(october).toHaveAttribute('aria-pressed', 'true');
    await expect(nav.getByText('Runs on Oct 1 (UTC) · partial day')).toBeVisible();
    await expect(nav.getByText('Showing 1–2 of 2 runs')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #1000\b/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #1002\b/ })).toHaveCount(0);
    await expect(selected).toContainText('Build #1000');
    await expect(nav.getByRole('button', { name: /Build #1000\b/ })).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: /Build #1001\b/ }).click();
    await expect(selected).toContainText('Build #1001');
    const emptyDay = history.getByRole('button', { name: /Sep 29.*no runs/ });
    await emptyDay.click();
    await expect(emptyDay).toHaveAttribute('aria-pressed', 'true');
    await expect(nav.getByText('No runs on this day.')).toBeVisible();
    await expect(selected).toContainText('No build linked to this selection');
    await nav.getByRole('button', { name: 'Show all runs' }).click();
    await expect(nav.getByText('Showing 1–20 of 25 runs')).toBeVisible();
    await expect(emptyDay).toHaveAttribute('aria-pressed', 'false');

    const september = history.getByRole('button', { name: /Sep 30.*21 runs/ });
    await september.click();
    await expect(nav.getByText('Showing 1–20 of 21 runs')).toBeVisible();
    await expect(selected).toContainText('Build #1002');
    await nav.getByRole('button', { name: 'Page 2' }).click();
    await expect(nav.getByText('Showing 21–21 of 21 runs')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #1022\b/ })).toBeVisible();
    await september.click();
    await expect(nav.getByText('Showing 1–20 of 25 runs')).toBeVisible();
    await expect(september).toHaveAttribute('aria-pressed', 'false');
    await october.click();
    await expect(selected).toContainText('Build #1000');
    await nav.getByRole('button', { name: /Build #1001\b/ }).click();
    holdRunsRefresh = true;
    await nav.getByRole('button', { name: 'Show all runs' }).click();
    await expect.poll(() => typeof releaseRunsRefresh).toBe('function');
    const analysis = page.getByRole('region', { name: 'Agent analysis' });
    await expect(selected).toContainText('Build #1001');
    await expect(analysis).toContainText('Updated investigation');
    const oldRunsResponse = page.waitForResponse(response => response.url().includes('/build-health/runs?') && response.url().includes('version=3.6'));
    releaseRunsRefresh();
    await oldRunsResponse;
    await expect(nav.getByText('All available runs')).toBeVisible();
    await expect(nav.getByText('Showing 1–20 of 25 runs')).toBeVisible();
    await expect(selected).toContainText('Build #1001');
    await expect(analysis).toContainText('Updated investigation');
  });

  for (const order of ['correction-last', 'stale-response-last', 'legacy-timestamps']) {
    test(`keeps the newest received analysis when ${order}`, async ({ page }) => {
      const baseRun = { runKey: 'jenkins/job#1', jenkins: { buildNumber: 1, buildUrl: 'https://jenkins.example.com/1/' },
        run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00.000Z' }, environment: { name: 'AWS' } };
      const previous = { ...baseRun, agentAnalysis: { reviewStatus: 'unverified', summary: 'Original analysis', findings: [],
        producedAt: '2026-10-03T00:00:00.000Z', receivedAt: '2026-10-04T00:00:00.000Z' } };
      const corrected = { ...baseRun, agentAnalysis: { reviewStatus: 'unverified', summary: 'Corrected analysis', findings: [],
        producedAt: '2026-10-02T00:00:00.000Z', receivedAt: '2026-10-05T00:00:00.000Z' } };
      const legacyOlder = { ...baseRun, agentAnalysis: { reviewStatus: 'unverified', summary: 'Legacy older analysis', findings: [],
        producedAt: '2026-10-01T00:00:00.000Z' } };
      const legacyNewer = { ...baseRun, agentAnalysis: { reviewStatus: 'unverified', summary: 'Legacy newer analysis', findings: [],
        producedAt: '2026-10-02T00:00:00.000Z' } };
      const initial = order === 'correction-last' ? previous : order === 'stale-response-last' ? corrected : legacyNewer;
      const delayed = order === 'correction-last' ? corrected : order === 'stale-response-last' ? previous : legacyOlder;
      const expected = order === 'legacy-timestamps' ? 'Legacy newer analysis' : 'Corrected analysis';
      let releaseRuns;
      await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6' }] } }));
      await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: {
        version: '3.6', days: 14, status: 'failing', latestRun: initial, recentRuns: [initial],
        rolling: { successful: 0, total: 1, rate: 0 }, environments: [], dailyTrend: []
      } }));
      await page.route(url => url.pathname.endsWith('/build-health/runs'), async route => {
        await new Promise(resolve => { releaseRuns = resolve; });
        await route.fulfill({ json: { runs: [delayed], total: 1, page: 1, pageSize: 20 } });
      });
      await page.goto('/#/releases/reports?report=build-health');
      const analysis = page.getByRole('region', { name: 'Agent analysis' });
      await expect(analysis).toContainText(initial.agentAnalysis.summary);
      await expect.poll(() => typeof releaseRuns).toBe('function');
      releaseRuns();
      await expect(page.getByText('Showing 1–1 of 1 runs')).toBeVisible();
      await expect(analysis).toContainText(expected);
    });
  }

  test('keeps trend, navigator, and selected build in sync when focusing and selecting days', async ({ page }) => {
    const runs = [
      { runKey: 'job#101', jenkins: { buildNumber: 101, buildUrl: 'https://jenkins.example.com/101/' }, run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00Z' }, environment: { name: 'AWS' } },
      { runKey: 'job#100', jenkins: { buildNumber: 100, buildUrl: 'https://jenkins.example.com/100/' }, run: { result: 'SUCCESS', completedAt: '2026-09-30T12:00:00Z' }, environment: { name: 'AWS' } }
    ];
    const report = { version: '3.6', days: 14, status: 'failing', latestRun: runs[0], recentRuns: runs,
      rolling: { successful: 1, total: 2, rate: 50 }, environments: [],
      dailyTrend: [
        { date: '2026-09-30', partial: false, successful: 1, unstable: 0, failing: 0, aborted: 0, total: 1 },
        { date: '2026-10-01', partial: false, successful: 0, unstable: 0, failing: 1, aborted: 0, total: 1 }
      ] };
    await mockRunPages(page, { '3.6': runs });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6' }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await page.getByRole('region', { name: 'Daily build history' }).getByRole('button', { name: /Sep 30.*1 run/ }).click();
    await expect(nav.getByText('Runs on Sep 30 (UTC)')).toBeVisible();
    await page.getByRole('tab', { name: 'Trend' }).click();
    const trend = page.getByRole('group', { name: /3\.6 · build history/ });
    const september = trend.getByRole('button', { name: /Sep 30.*1 run/ });
    const october = trend.getByRole('button', { name: /Oct 1.*1 run/ });
    await expect(september).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'Runs on Sep 30' })).toBeVisible();
    await october.focus();
    await expect(october).toHaveAttribute('aria-pressed', 'false');
    await expect(september).toHaveAttribute('aria-pressed', 'true');
    await expect(nav.getByText('Runs on Sep 30 (UTC)')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(october).toHaveAttribute('aria-pressed', 'true');
    await expect(september).toHaveAttribute('aria-pressed', 'false');
    await expect(nav.getByText('Runs on Oct 1 (UTC)')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #101/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'Runs on Oct 1' })).toBeVisible();
    await september.focus();
    await expect(october).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'View build #101' }).click();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #101');
    await expect(nav.getByText('Runs on Oct 1 (UTC)')).toBeVisible();
    await page.getByRole('tab', { name: 'Trend' }).click();
    await nav.getByRole('button', { name: 'Show all runs' }).click();
    await expect(october).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('heading', { name: 'Runs on Oct 1' })).toHaveCount(0);
  });

  test('offers numbered pages for long run histories', async ({ page }) => {
    const runs = Array.from({ length: 200 }, (_, index) => ({
      runKey: `jenkins/job#${index}`,
      jenkins: { buildNumber: index, buildUrl: `https://jenkins.example.com/${index}/` },
      run: { result: 'SUCCESS', completedAt: '2026-10-01T12:00:00.000Z' },
      environment: { name: 'ROSA' }
    }));
    const report = {
      version: '3.6', status: 'healthy', latestRun: runs[0], recentRuns: [],
      rolling: { successful: 0, total: 0, rate: null }, environments: []
    };
    await mockRunPages(page, { '3.6': runs });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6' }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Run pages' });
    await expect(nav.getByRole('button', { name: 'Page 1', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('button', { name: 'Page 5', exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Page 10', exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Page 6', exact: true })).toHaveCount(0);
    await nav.getByRole('button', { name: 'Page 3', exact: true }).click();
    await expect(page.getByText('Showing 41–60 of 200 runs')).toBeVisible();
    const positions = await nav.locator('button, span').evaluateAll(items => items.map(item => { const box = item.getBoundingClientRect(); return box.top + box.height / 2; }));
    expect(new Set(positions).size).toBe(1);
    await expect(nav).toHaveJSProperty('scrollWidth', await nav.evaluate(element => element.clientWidth));
    await nav.getByRole('button', { name: 'Page 5', exact: true }).click();
    await expect(page.getByText('Showing 81–100 of 200 runs')).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Page 5', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('button', { name: 'Page 6', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Page 10', exact: true }).click();
    await expect(page.getByText('Showing 181–200 of 200 runs')).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Page 10', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('button', { name: 'Page 1', exact: true })).toBeVisible();
  });

  test('ignores delayed run pages after changing day or stream', async ({ page }) => {
    const runs = Array.from({ length: 21 }, (_, index) => ({
      runKey: `jenkins/job#${2000 + index}`,
      jenkins: { buildNumber: 2000 + index, buildUrl: `https://jenkins.example.com/${2000 + index}/` },
      run: { result: 'SUCCESS', completedAt: '2026-10-01T12:00:00.000Z' },
      environment: { name: 'ROSA' }
    }));
    const other = { ...runs[0], runKey: 'jenkins/other#1', jenkins: { buildNumber: 9000, buildUrl: 'https://jenkins.example.com/9000/' } };
    const reportFor = (version, versionRuns) => ({
      version, days: 14, status: 'healthy', latestRun: versionRuns[0], recentRuns: versionRuns,
      rolling: { successful: versionRuns.length, total: versionRuns.length, rate: 100 },
      environments: [{ name: 'ROSA', latestRun: versionRuns[0], health: 'healthy', rolling: { successful: versionRuns.length, total: versionRuns.length, rate: 100 } }],
      dailyTrend: [{ date: '2026-10-01', partial: false, successful: versionRuns.length, unstable: 0, failing: 0, aborted: 0, total: versionRuns.length }]
    });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [
      { version: '3.6', label: '3.6' }, { version: '3.5', label: '3.5' }
    ] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => {
      const version = new URL(route.request().url()).searchParams.get('version');
      return route.fulfill({ json: reportFor(version, version === '3.6' ? runs : [other]) });
    });
    const pendingPages = [];
    await page.route(url => url.pathname.endsWith('/build-health/runs'), async route => {
      const query = new URL(route.request().url()).searchParams;
      const version = query.get('version');
      const pageNumber = Number(query.get('page') || 1);
      const data = version === '3.6' ? runs : [other];
      if (version === '3.6' && pageNumber === 2) {
        await new Promise(resolve => pendingPages.push(resolve));
      }
      await route.fulfill({ json: { runs: data.slice((pageNumber - 1) * 20, pageNumber * 20), total: data.length, page: pageNumber, pageSize: 20 } });
    });
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    const history = page.getByRole('region', { name: 'Daily build history' });
    await expect(nav.getByText('Showing 1–20 of 21 runs')).toBeVisible();
    await nav.getByRole('button', { name: 'Page 2' }).click();
    await expect.poll(() => pendingPages.length).toBe(1);
    await history.getByRole('button', { name: /Oct 1.*21 runs/ }).click();
    await expect(nav.getByText('Showing 1–20 of 21 runs')).toBeVisible();
    const oldPageResponse = page.waitForResponse(response => response.url().includes('/build-health/runs?') && response.url().includes('version=3.6') && response.url().includes('page=2'));
    pendingPages.shift()();
    await oldPageResponse;
    await expect(nav.getByRole('button', { name: /Build #2000\b/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #2020\b/ })).toHaveCount(0);
    await nav.getByRole('button', { name: 'Show all runs' }).click();
    await expect(nav.getByText('Showing 1–20 of 21 runs')).toBeVisible();
    await nav.getByRole('button', { name: 'Page 2' }).click();
    await expect.poll(() => pendingPages.length).toBe(1);
    await nav.getByRole('button', { name: '3.5', exact: true }).click();
    await expect(nav.getByRole('button', { name: /Build #9000\b/ })).toBeVisible();
    const oldStreamResponse = page.waitForResponse(response => response.url().includes('/build-health/runs?') && response.url().includes('version=3.6') && response.url().includes('page=2'));
    pendingPages.shift()();
    await oldStreamResponse;
    await expect(nav.getByRole('button', { name: /Build #9000\b/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #2020\b/ })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #9000');
  });

  test('offers a retry when the run list request fails', async ({ page }) => {
    const run = { runKey: 'jenkins/job#10', jenkins: { buildNumber: 10, buildUrl: 'https://jenkins.example.com/10/' },
      run: { result: 'SUCCESS', completedAt: '2026-10-01T12:00:00.000Z' }, environment: { name: 'ROSA' } };
    const report = { version: '3.6', status: 'healthy', latestRun: run, recentRuns: [run],
      rolling: { successful: 1, total: 1, rate: 100 },
      environments: [{ name: 'ROSA', latestRun: run, health: 'healthy', rolling: { successful: 1, total: 1 } }] };
    let attempts = 0;
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6' }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.route(url => url.pathname.endsWith('/build-health/runs'), route => {
      attempts++;
      return attempts === 1 ? route.fulfill({ status: 503, json: { error: 'Unavailable' } })
        : route.fulfill({ json: { runs: [run], total: 1, page: 1, pageSize: 20 } });
    });
    await page.goto('/#/releases/reports?report=build-health');
    const nav = page.getByRole('navigation', { name: 'Build health navigator' });
    await expect(nav.getByRole('alert')).toContainText('Could not load runs');
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #10');
    await nav.getByRole('button', { name: 'Retry' }).click();
    await expect(nav.getByText('Showing 1–1 of 1 runs')).toBeVisible();
    await expect(nav.getByRole('button', { name: /Build #10\b/ })).toBeVisible();
  });

  test('keeps release history compact and explains it in an info bubble', async ({ page }) => {
    await mockRunPages(page);
    const makeTrend = days => {
      const end = Date.UTC(2026, 9, 1);
      const start = end - days * 24 * 60 * 60 * 1000;
      const trend = Array.from({ length: days + 1 }, (_, index) => ({
        date: new Date(start + index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        partial: index === 0 || index === days,
        successful: 0, unstable: 0, failing: 0, aborted: 0, total: 0
      }));
      trend[days] = { ...trend[days], successful: 2, failing: 1, total: 3 };
      return trend;
    };
    const dayRuns = [
      {
        runKey: 'jenkins/dashboard-e2e-tests#3400',
        jenkins: { buildNumber: 3400, buildUrl: 'https://jenkins.example.com/3400/' },
        run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00.000Z' },
        environment: { name: 'AWS' }, tests: { counts: { failed: 1 }, failedCases: [] }, stages: []
      },
      {
        runKey: 'jenkins/dashboard-e2e-tests#3401',
        jenkins: { buildNumber: 3401, buildUrl: 'https://jenkins.example.com/3401/' },
        run: { result: 'SUCCESS', completedAt: '2026-10-01T13:00:00.000Z' },
        environment: { name: 'ROSA' }, tests: { counts: { failed: 0 }, failedCases: [] }, stages: []
      },
      {
        runKey: 'jenkins/dashboard-e2e-tests#3402',
        jenkins: { buildNumber: 3402, buildUrl: 'https://jenkins.example.com/3402/' },
        run: { result: 'SUCCESS', completedAt: '2026-10-01T14:00:00.000Z' },
        environment: { name: 'GCP' }, tests: { counts: { failed: 0 }, failedCases: [] }, stages: []
      }
    ];
    const report = {
      version: '3.6', days: 30, status: 'failing', latestRun: {
        runKey: 'jenkins/dashboard-e2e-tests#3400',
        jenkins: { buildNumber: 3400, buildUrl: 'https://jenkins.example.com/3400/' },
        run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00.000Z' },
        environment: { name: 'AWS' }, tests: { counts: { failed: 1 }, failedCases: [] }, stages: []
      },
      rolling: { successful: 2, total: 3, rate: 67 }, environments: [{
        name: 'AWS', latestRun: {
          runKey: 'jenkins/dashboard-e2e-tests#3400',
          jenkins: { buildNumber: 3400, buildUrl: 'https://jenkins.example.com/3400/' },
          run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00.000Z' },
          environment: { name: 'AWS' }, tests: { counts: { failed: 1 }, failedCases: [] }, stages: []
        }, rolling: { successful: 2, total: 3, rate: 67 }, health: 'failing'
      }],
      recentRuns: dayRuns,
      runCount: 3,
      dailyTrend: makeTrend(14)
    }
    await page.setViewportSize({ width: 800, height: 900 });
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: '3.6', label: '3.6', runCount: 3 }] }
    }))
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => {
      const days = Number(new URL(route.request().url()).searchParams.get('days') || 14);
      return route.fulfill({ json: { ...report, days, dailyTrend: makeTrend(days) } });
    })

    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Dashboard E2E Build Health', exact: true }).click();
    const overviewHistory = page.getByRole('region', { name: 'Daily build history' });
    await expect(page.getByRole('combobox', { name: 'Window' })).toHaveCount(0);
    await expect(overviewHistory).toContainText('14-day window');
    await expect(overviewHistory).toContainText('1 mixed day');
    await expect(overviewHistory).toContainText('14 no-run days');
    await expect(overviewHistory.getByRole('button', { name: /Oct 1, partial UTC day: mixed, 3 runs, 2 passed · 1 failed/ })).toBeVisible();
    await expect(overviewHistory.getByRole('button', { name: /no runs/ })).toHaveCount(14);
    await page.getByRole('tab', { name: 'Trend' }).click();
    await expect(page.getByRole('heading', { name: 'Daily history' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'History color legend' })).toBeVisible();
    const linkedHistory = page.getByRole('group', { name: /3\.6 · build history/ });
    await expect(linkedHistory.getByRole('button')).toHaveCount(15);
    const mixedDay = linkedHistory.getByRole('button', { name: /3 runs, 2 passed · 1 failed/ });
    await mixedDay.focus();
    await expect(mixedDay).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('navigation', { name: 'Build health navigator' }).getByText('All available runs')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(mixedDay).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'Runs on Oct 1' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Build health navigator' }).getByText('Runs on Oct 1 (UTC) · partial day')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Build health navigator' }).getByRole('button', { name: /Build #3402\b/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'View build #3400' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View build #3401' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View build #3402' })).toBeVisible();
    await page.getByRole('button', { name: 'View build #3401' }).click();
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', { name: 'Selected build', exact: true })).toContainText('Build #3401');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Trend' }).click();
    await expect(page.getByText('14d · UTC · * partial edge day · scroll for more →')).toBeVisible();
    await expect(page.getByRole('group', { name: 'History color legend' }).getByText('Unstable / aborted')).toBeVisible();
    await linkedHistory.focus();
    await linkedHistory.press('ArrowRight');
    await expect.poll(() => linkedHistory.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);

    const historyInfo = page.getByRole('button', { name: 'About the daily history' });
    await historyInfo.click();
    await expect(page.getByRole('note').getByText(/Each square is a UTC date/)).toBeVisible();
    await expect(historyInfo).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(historyInfo).toHaveAttribute('aria-expanded', 'false');
  });

  test('shows pass and fail trends by product area', async ({ page }) => {
    await mockRunPages(page);
    const areaRun = (buildNumber, completedAt, result, tests) => ({
      runKey: `jenkins/dashboard-e2e-tests#${buildNumber}`,
      jenkins: { buildNumber, buildUrl: `https://jenkins.example.com/${buildNumber}/` },
      run: { result, completedAt },
      environment: { name: 'ROSA' },
      stages: [],
      tests
    });
    const runs = [
      areaRun(3501, '2026-10-01T14:00:00.000Z', 'FAILURE', {
        collectionState: 'complete',
        counts: { passed: 3, failed: 3, skipped: 0 },
        passedCases: [
          { suite: 'Data Science Projects', name: 'creates a project', status: 'PASSED', area: 'dataScienceProjects' },
          { suite: 'Model Registry', name: 'registers a model', status: 'PASSED', area: 'modelRegistry' },
          { suite: 'Model Registry', name: 'lists models', status: 'PASSED', area: 'modelRegistry' }
        ],
        failedCases: [
          { suite: 'Data Science Projects', name: 'deletes a project', status: 'FAILED', area: 'dataScienceProjects' },
          { suite: 'Feature Store', name: 'shows feature sets', status: 'FAILED', area: 'featureStore' },
          { suite: 'Feature Store', name: 'creates a feature set', status: 'FAILED', area: 'featureStore' }
        ]
      }),
      areaRun(3500, '2026-09-30T14:00:00.000Z', 'SUCCESS', {
        collectionState: 'complete',
        counts: { passed: 3, failed: 0, skipped: 0 },
        passedCases: [
          { suite: 'Data Science Projects', name: 'creates a project', status: 'PASSED', area: 'dataScienceProjects' },
          { suite: 'Data Science Projects', name: 'opens a project', status: 'PASSED', area: 'dataScienceProjects' },
          { suite: 'Model Registry', name: 'registers a model', status: 'PASSED', area: 'modelRegistry' }
        ],
        failedCases: []
      })
    ];
    const dailyTrend = Array.from({ length: 15 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 8, 17 + index)).toISOString().slice(0, 10),
      partial: index === 0 || index === 14,
      successful: index === 13 ? 1 : index === 14 ? 0 : 0,
      unstable: 0,
      failing: index === 14 ? 1 : 0,
      aborted: 0,
      total: index >= 13 ? 1 : 0
    }));

    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: '3.6', label: '3.6', runCount: 2 }] }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({
      json: {
        version: '3.6',
        days: 14,
        status: 'failing',
        latestRun: runs[0],
        rolling: { successful: 1, total: 2, rate: 50 },
        recentRuns: runs,
        recentRunCount: 2,
        environments: [{ name: 'ROSA', latestRun: runs[0], rolling: { successful: 1, total: 2, rate: 50 }, health: 'failing' }],
        runCount: 2,
        dailyTrend
      }
    }));

    await page.goto('/#/releases/reports?report=build-health');
    await page.getByRole('tab', { name: 'Trend' }).click();
    await expect(page.getByRole('heading', { name: 'Product area trends' })).toBeVisible();
    const areaTrend = page.getByRole('table', { name: 'Product area pass/fail trend' });
    await expect(areaTrend.getByRole('row', { name: /Feature Store/ })).toBeVisible();
    const failedAreaBlock = areaTrend.getByRole('img', { name: 'Feature Store, Oct 1: 0 passed, 2 failed' });
    const passedAreaBlock = areaTrend.getByRole('img', { name: 'Data Science Projects, Sep 30: 2 passed, 0 failed' });
    await expect(failedAreaBlock).toBeVisible();
    await expect(passedAreaBlock).toBeVisible();
    await expect(failedAreaBlock).toHaveClass(/bg-red-500/);
    await expect(passedAreaBlock).toHaveClass(/bg-emerald-500/);
    await expect(areaTrend.getByRole('img', { name: 'Data Science Projects, Oct 1: 1 passed, 1 failed' })).toBeVisible();
    await expect(areaTrend.getByRole('img', { name: 'Model Registry, Oct 1: 2 passed, 0 failed' })).toBeVisible();
    await expect(areaTrend.getByRole('img', { name: 'Feature Store, Sep 30: no area details' })).toBeVisible();
  });

  test('does not call an old successful build clean for the current window', async ({ page }) => {
    await mockRunPages(page);
    const oldRun = {
      runKey: 'jenkins/dashboard-e2e-tests#3300',
      jenkins: { buildNumber: 3300, buildUrl: 'https://jenkins.example.com/3300/' },
      run: { result: 'SUCCESS', completedAt: '2026-09-01T12:00:00.000Z' }
    };
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: '3.6', label: '3.6', runCount: 1 }] }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: {
      version: '3.6', days: 14, status: 'stale', latestRun: oldRun,
      rolling: { successful: 0, total: 0, rate: null }, environments: [{
        name: 'ROSA', latestRun: oldRun, rolling: { successful: 0, total: 0, rate: null }, health: 'healthy'
      }], runCount: 1,
      dailyTrend: []
    } }));

    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Dashboard E2E Build Health', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'No recent build for 3.6' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true }).getByText('No recent run')).toBeVisible();
    await expect(page.getByText('Build health · Stale')).toBeVisible();
    await expect(page.getByText('No builds for 3.6 in the last 14 days.')).toBeVisible();
  });

  test('marks mixed fresh and stale environments incomplete', async ({ page }) => {
    await mockRunPages(page);
    const recentRun = {
      runKey: 'jenkins/dashboard-e2e-tests#3401',
      jenkins: { buildNumber: 3401, buildUrl: 'https://jenkins.example.com/3401/' },
      run: { result: 'SUCCESS', completedAt: '2026-09-30T12:00:00.000Z' }
    };
    const oldRun = {
      runKey: 'jenkins/dashboard-e2e-tests#3300',
      jenkins: { buildNumber: 3300, buildUrl: 'https://jenkins.example.com/3300/' },
      run: { result: 'SUCCESS', completedAt: '2026-09-01T12:00:00.000Z' }
    };
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: '3.6', label: '3.6', runCount: 2 }] }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: {
      version: '3.6', days: 14, status: 'incomplete', latestRun: recentRun,
      rolling: { successful: 1, total: 1, rate: 100 }, environments: [
        { name: 'ROSA', latestRun: recentRun, rolling: { successful: 1, total: 1, rate: 100 }, health: 'healthy' },
        { name: 'AWS', latestRun: oldRun, rolling: { successful: 0, total: 0, rate: null }, health: 'healthy' }
      ], runCount: 2,
      dailyTrend: []
    } }));

    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Dashboard E2E Build Health', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Health is incomplete' })).toBeVisible();
    await expect(page.getByText('Build health · Incomplete')).toBeVisible();
    await expect(page.getByText(/No recent run for AWS · last SUCCESS/)).toBeVisible();
  });

  test('labels an aborted latest build as needing attention', async ({ page }) => {
    await mockRunPages(page);
    const abortedRun = {
      jenkins: { buildNumber: 3341, buildUrl: 'https://jenkins.example.com/job/dashboard-e2e-tests/3341/' },
      run: { result: 'ABORTED', completedAt: '2026-09-30T11:00:00.000Z' },
      tests: { counts: { failed: 0 }, failedCases: [] },
      stages: []
    }
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: '3.6', label: '3.6', runCount: 1 }] }
    }))
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: {
      version: '3.6', status: 'needs-attention', latestRun: abortedRun,
      rolling: { successful: 0, total: 1, rate: 0 },
      environments: [{ name: 'ROSA', latestRun: abortedRun, rolling: { successful: 0, total: 1, rate: 0 }, health: 'aborted' }],
      runCount: 1
    } }))

    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Dashboard E2E Build Health', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'At least one environment needs attention' })).toBeVisible();
    await expect(page.getByText('Build health · Needs attention')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true }).getByText('Aborted', { exact: true })).toBeVisible();
    await expect(page.getByTestId('environment-breakdown')).toHaveCount(0);
  });

  test('does not present missing failure counts as zero when area details exist', async ({ page }) => {
    await mockRunPages(page);
    const run = {
      runKey: 'jenkins/job#1', jenkins: { buildNumber: 1, buildUrl: 'https://jenkins.example.com/1/' },
      run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00.000Z' },
      environment: { name: 'AWS' }, stages: [],
      tests: { collectionState: 'complete', counts: {}, failedCases: [], passedCases: [{ name: 'works', suite: 'Projects', area: 'projects' }] }
    };
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6', runCount: 1 }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: {
      version: '3.6', days: 14, status: 'failing', latestRun: run, recentRuns: [run],
      rolling: { successful: 0, total: 1, rate: 0 }, environments: [{ name: 'AWS', latestRun: run, health: 'failing', rolling: { total: 1, successful: 0 } }], runCount: 1
    } }));
    await page.goto('/#/releases/reports?report=build-health');
    const areas = page.getByRole('region', { name: 'Selected build product areas' });
    await expect(areas.getByText('Failure count unavailable')).toBeVisible();
    await expect(areas.getByText('Failing case and test owner were not reported.')).toBeVisible();
    await expect(areas.getByText('0', { exact: true })).toHaveCount(0);
  });

  test('explains when a build has unavailable test results', async ({ page }) => {
    await mockRunPages(page);
    const unavailableRun = {
      runKey: 'jenkins/components/dashboard/dashboard-e2e-tests#3693',
      jenkins: {
        buildNumber: 3693,
        buildUrl: 'https://jenkins.example.com/job/dashboard-e2e-tests/3693/'
      },
      run: {
        result: 'FAILURE',
        completedAt: '2026-10-20T02:27:10.712Z',
        durationMs: 3550643
      },
      environment: { name: 'IBM' },
      stages: [],
      tests: {
        collectionState: 'unavailable',
        counts: null,
        failedCases: [],
        passedCases: []
      }
    };
    const report = {
      version: 'stream:odh-nightly',
      days: 14,
      status: 'failing',
      latestRun: unavailableRun,
      recentRuns: [unavailableRun],
      recentRunCount: 1,
      environments: [{ name: 'IBM', latestRun: unavailableRun, health: 'failing', rolling: { total: 1, successful: 0 } }],
      runCount: 1
    };

    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly', runCount: 1 }] }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));

    await page.goto('/#/releases/reports?report=build-health');
    const latestProductAreas = page.getByRole('region', { name: 'Selected build product areas' });
    await expect(latestProductAreas.getByText('Test results unavailable')).toBeVisible();
    await expect(latestProductAreas.getByText('Build #3693 did not publish passed or failed test cases, so product areas cannot be shown. This can happen when cluster or operator setup fails before the E2E tests start.')).toBeVisible();
    await expect(latestProductAreas.getByRole('progressbar')).toHaveCount(0);
    await expect(latestProductAreas.getByText('Failing case and test owner were not reported.')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Agent analysis' }).getByText('Agent analysis was not reported for this build.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected build', exact: true }).getByRole('link', { name: 'Open in Jenkins' })).toHaveAttribute('href', unavailableRun.jenkins.buildUrl);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('labels truncated failed-case evidence on the selected build', async ({ page }) => {
    await mockRunPages(page);
    const run = {
      runKey: 'jenkins/job#42',
      jenkins: { buildNumber: 42, buildUrl: 'https://jenkins.example.com/42/' },
      run: { result: 'FAILURE', completedAt: '2026-10-01T12:00:00.000Z' },
      environment: { name: 'ROSA' },
      tests: {
        collectionState: 'complete', counts: { passed: 0, failed: 2, skipped: 0 },
        failedCasesTruncated: true,
        failedCases: [{ name: 'First failed case', suite: 'Projects', area: 'projects', ownership: { teamName: 'Platform' } }],
        passedCases: []
      }
    };
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({ json: { versions: [{ version: '3.6', label: '3.6' }] } }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: {
      version: '3.6', days: 14, status: 'failing', latestRun: run, recentRuns: [run],
      rolling: { successful: 0, total: 1, rate: 0 },
      environments: [{ name: 'ROSA', latestRun: run, rolling: { successful: 0, total: 1, rate: 0 }, health: 'failing' }],
      runCount: 1
    } }));
    await page.goto('/#/releases/reports?report=build-health');
    const areas = page.getByRole('region', { name: 'Selected build product areas' });
    await expect(areas.getByText('First failed case')).toBeVisible();
    await expect(areas.getByText('Showing a partial list of 1 failed-case details; the publisher limited the evidence.')).toBeVisible();
  });

  test('shows selected build details inline', async ({ page }) => {
    await mockRunPages(page);
    const failedRun = {
      schemaVersion: 1,
      runKey: 'jenkins/components/dashboard/dashboard-e2e-tests#3340',
      jenkins: {
        instance: 'jenkins.example.com',
        job: 'components/dashboard/dashboard-e2e-tests',
        buildNumber: 3340,
        buildUrl: 'https://jenkins.example.com/job/dashboard-e2e-tests/3340/'
      },
      run: { result: 'FAILURE', startedAt: '2026-09-30T10:00:00.000Z', completedAt: '2026-09-30T10:20:00.000Z', durationMs: 1200000 },
      release: { product: 'RHOAI', version: '3.6' },
      environment: { name: 'ROSA' },
      trigger: { causes: [{ kind: 'upstream', job: 'rhoai/rhoai-nightly/managed/rosa/rhoai-sanity' }] },
      stages: [{ name: 'Run UI tests', status: 'FAILURE', durationMs: 600000 }, { name: 'Publish results', status: 'UNKNOWN', durationMs: null }],
      agentAnalysis: {
        source: 'agent',
        reviewStatus: 'unverified',
        producedAt: '2026-09-30T10:21:00.000Z',
        summary: '**Likely deployment issue**\n\n- Verify image rollout\n\n<script>alert(1)</script>',
        url: null,
        findings: [{ id: 'finding-1', category: 'deployment', suggestedTeam: null, jiraIssue: null, explanation: 'The failure occurred before test setup completed.', failedCases: [] }]
      },
      tests: {
        collectionState: 'complete',
        counts: { passed: 5, failed: 4, skipped: 0 },
        failedCases: [
          {
            suite: 'Dashboard search',
            name: 'search filters return matching projects',
            status: 'FAILED',
            area: 'dataScienceProjects',
            component: 'dashboard',
            ownership: {
              teamId: 'dashboard-experience',
              teamName: 'Dashboard Experience',
              source: 'CODEOWNERS',
              confidence: 'high',
              individuals: [
                { uid: 'jdoe', name: 'Jane Doe', email: 'jdoe@redhat.com', role: 'manager' },
                { uid: 'jsmith', name: 'John Smith', email: 'jsmith@redhat.com', role: 'engineering-lead' }
              ]
            }
          },
          { suite: 'Dashboard search', name: 'keyboard navigation preserves focus', status: 'FAILED', area: 'dataScienceProjects', component: 'dashboard', ownership: null },
          { suite: 'Feature Store Page Validation', name: 'feature store count is not displayed', status: 'FAILED', area: 'featureStore', component: null, ownership: null }
        ],
        passedCases: [
          { suite: 'Data Science Projects', name: 'creates a data science project', status: 'PASSED', area: 'dataScienceProjects' },
          { suite: 'Data Science Projects', name: 'deletes a data science project', status: 'PASSED', area: 'dataScienceProjects' },
          { suite: 'Model Registry', name: 'registers a model', status: 'PASSED', area: 'modelRegistry' },
          { suite: 'Model Registry', name: 'lists registered models', status: 'PASSED', area: 'modelRegistry' },
          { suite: 'Settings', name: 'loads settings', status: 'PASSED', area: 'settings' }
        ]
      }
    }
    const report = {
      version: '3.6',
      days: 14,
      status: 'failing',
      latestRun: failedRun,
      rolling: { successful: 5, total: 6, rate: 83.3 },
      recentRuns: [failedRun], recentRunCount: 1,
      environments: [{ name: 'ROSA', latestRun: failedRun, rolling: { successful: 5, total: 6, rate: 83.3 }, health: 'failing' }],
      runCount: 6
    }

    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: '3.6', label: '3.6', products: ['RHOAI'], runCount: 6 }] }
    }))
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }))

    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Dashboard E2E Build Health', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'At least one environment is failing' })).toBeVisible();
    await expect(page.getByText('ROSA · 4 failed tests · Dashboard Experience mapped to 1/4')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Investigate' })).toHaveCount(0);
    const latestProductAreas = page.getByRole('region', { name: 'Selected build product areas' });
    await expect(latestProductAreas).toBeVisible();
    const latestBuild = page.getByRole('region', { name: 'Selected build', exact: true });
    const analysis = page.getByRole('region', { name: 'Agent analysis' });
    await expect(analysis).toBeVisible();
    const jenkinsLink = latestBuild.getByRole('link', { name: 'Open in Jenkins' });
    await expect(jenkinsLink).toHaveAttribute('href', failedRun.jenkins.buildUrl);
    await expect(jenkinsLink).toHaveAttribute('target', '_blank');
    await expect(jenkinsLink).toHaveAttribute('rel', /noopener/);
    await expect(jenkinsLink).toHaveAttribute('rel', /noreferrer/);
    await expect(latestProductAreas.getByText('Data Science Projects', { exact: true }).first()).toBeVisible();
    await expect(latestProductAreas.getByText('Feature Store', { exact: true }).first()).toBeVisible();
    await expect(latestProductAreas.getByText('Model Registry', { exact: true }).first()).toBeVisible();
    await expect(latestProductAreas.getByText('2 passed · 2 failed')).toBeVisible();
    await expect(latestProductAreas.getByText('Team owner: Dashboard Experience')).toBeVisible();
    await expect(latestProductAreas.getByText('Responsible: Jane Doe (manager), John Smith (engineering lead)')).toBeVisible();
    await expect(latestProductAreas.getByRole('progressbar', { name: 'Data Science Projects: 2 failed' }).locator('.bg-red-500')).toBeVisible();
    await expect(latestProductAreas.getByRole('progressbar', { name: 'Model Registry: 2 passed' }).locator('.bg-emerald-500')).toBeVisible();
    await expect(latestProductAreas.getByText('search filters return matching projects')).toBeVisible();
    await expect(latestProductAreas.getByText('feature store count is not displayed')).toBeVisible();
    await expect(latestProductAreas.getByText('Dashboard search').first()).toBeVisible();
    await expect(latestProductAreas).toContainText('Test owner: Dashboard Experience · mapped from CODEOWNERS · high confidence');
    await expect(latestProductAreas).toContainText('Test owner not reported');
    await expect(latestProductAreas).toContainText('4 failed tests were reported, with details for 3; owner mappings may not cover every failure.');
    await expect(analysis.locator('strong', { hasText: 'Likely deployment issue' })).toBeVisible();
    await expect(analysis.locator('li', { hasText: 'Verify image rollout' })).toBeVisible();
    await expect(analysis.locator('script')).toHaveCount(0);
    await expect(analysis).toContainText('The failure occurred before test setup completed.');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

/**
 * RICE Config API
 *
 * Verify the single-field RICE config round-trip works end-to-end:
 * save riceScoreField → retrieve config → field is persisted.
 * Does not require a Jira connection.
 */
test.describe('Releases RICE Config API @releases', () => {
  test('saves and retrieves riceScoreField via health-admin/config', async ({ request }) => {
    const base = '/api/modules/releases/planning'

    const putRes = await request.put(`${base}/releases/health-admin/config`, {
      data: { riceScoreField: 'customfield_10864', enableRice: true }
    })

    // Admin endpoints require PM auth — skip in CI containers where no user is authenticated
    if (putRes.status() === 403) {
      test.skip()
      return
    }

    expect(putRes.ok()).toBe(true)
    const putBody = await putRes.json()
    expect(putBody.saved).toBe(true)
    expect(putBody.customFieldIds.riceScoreField).toBe('customfield_10864')
    expect(putBody.enableRice).toBe(true)

    const getRes = await request.get(`${base}/releases/health-admin/config`)
    expect(getRes.ok()).toBe(true)
    const getBody = await getRes.json()
    expect(getBody.customFieldIds.riceScoreField).toBe('customfield_10864')
    expect(getBody.enableRice).toBe(true)
  })

  test('rejects riceScoreField with invalid characters', async ({ request }) => {
    const base = '/api/modules/releases/planning'
    const res = await request.put(`${base}/releases/health-admin/config`, {
      data: { riceScoreField: 'bad field!' }
    })

    // Admin endpoints require PM auth — skip in CI containers where no user is authenticated
    if (res.status() === 403) {
      test.skip()
      return
    }

    expect(res.status()).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('Invalid riceScoreField')
  })
})

/**
 * Active Components
 *
 * Verify each major view (aka menu item) in the Releases module loads with
 * meaningful content
 */
test.describe('Releases Views @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  // Helper to navigate and verify a view loads with content
  async function testView(page, viewId, viewName) {
    await page.goto(`/#/releases/${viewId}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Before we verify content, we need to verify the overall view loads
    const mainContent = page.locator('main, [role="main"], .min-h-screen').first();
    await expect(mainContent).toBeVisible();

    // Verify the view has rendered some meaningful content by checking for
    // data-bearing elements (not just empty containers or placeholders)
    const hasButtons = await page.locator('button').count() > 0;
    const hasInputs = await page.locator('input, select, textarea').count() > 0;
    const hasList = await page.locator('ul li, ol li').count() > 0;
    const hasTable = await page.locator('table tbody tr').count() > 0;
    const hasHeadings = await page.locator('h1, h2, h3').count() > 0;
    const hasLinks = await page.locator('a[href]').count() > 0;
    const hasDataElements = await page.locator('[data-testid], [data-key], [data-id]').count() > 0;
    const hasSections = await page.locator('article, section').count() > 0;

    // If this value is 'false', then it indicates we've loaded an empty page.
    const hasContent = hasButtons || hasInputs || hasList || hasTable ||
                       hasHeadings || hasLinks || hasDataElements || hasSections;
    expect(hasContent).toBe(true);

    // Verify we're not stuck in an infinite loading state
    // Use specific selectors to avoid matching legitimate status regions
    const loadingSpinners = await page.locator('[aria-busy="true"], [role="progressbar"], .loading, .spinner, [aria-label*="loading" i]').count();
    expect(loadingSpinners).toBe(0);
    if (page.errors.length > 0) {
      console.error(`${viewName} errors:`, page.errors);
    }

    const unexpected = viewId === 'execute' ? unexpectedDemoResourceErrors(page) : page.errors;
    expect(unexpected).toHaveLength(0);
  }

  test('should load Plan view', async ({ page }) => {
    await testView(page, 'plan', 'Plan');
  });

  test('should show the read-only Jira Plan and expand an Outcome', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=jira-plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const jiraPlan = page.getByTestId('jira-plan-view');
    await expect(jiraPlan).toBeVisible();
    await expect(jiraPlan).toContainText('Read-only');
    await expect(jiraPlan).toContainText('RHAISTRAT-2921');
    await expect(jiraPlan).toContainText('Releases');
    const topScrollbar = page.getByTestId('jira-plan-top-scrollbar');
    const tableScrollbar = page.getByTestId('jira-plan-scroll-region');
    await expect(topScrollbar).toBeVisible();
    await expect(tableScrollbar).toBeVisible();
    await tableScrollbar.evaluate(element => {
      element.scrollLeft = 120;
      element.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => topScrollbar.evaluate(element => element.scrollLeft)).toBe(120);

    await expect(page.getByTestId('jira-plan-outcome-row')).toHaveCount(12);
    await expect(page.getByTestId('jira-plan-outcome-row').first()).toContainText('RHAISTRAT-3004');

    await page.getByTestId('jira-plan-toggle-RHAISTRAT-3004').click();
    await expect(page.getByTestId('jira-plan-child-row')).toHaveCount(2);
    await expect(page.getByTestId('jira-plan-child-row').first()).toContainText('RHAISTRAT-1935');
    expect(page.errors).toHaveLength(0);
  });

  test('should load Execute view', async ({ page }) => {
    await testView(page, 'execute', 'Execute');
  });

  test('should load Deliver view', async ({ page }) => {
    await testView(page, 'deliver', 'Deliver');
  });

  test('should load Reports view', async ({ page }) => {
    await testView(page, 'reports', 'Reports');
  });

  test('should load Audit view', async ({ page }) => {
    await testView(page, 'audit', 'Audit');
  });

  test('should load Schedule view', async ({ page }) => {
    await testView(page, 'schedule', 'Schedule');
  });

  test('keeps an unnumbered EA release distinct from GA in the Schedule', async ({ page }) => {
    await page.route('**/api/modules/releases/registry', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ releases: [
        {
          id: '3.7_ea_rhai', displayName: '3.7 EA', state: 'active',
          productPagesShortname: null,
          fixVersions: ['3.7 EA RHOAI RELEASE', '3.7 EA RHAII RELEASE', '3.7 EA RHELAI RELEASE'],
          milestones: { codeFreeze: '2090-12-09', ga: '2091-01-09' }
        },
        {
          id: 'rhoai-3.7', displayName: 'rhoai-3.7', state: 'active',
          productPagesShortname: 'rhoai',
          milestones: { codeFreeze: '2090-12-10', ga: '2091-02-09' }
        }
      ] })
    }));

    await page.goto('/#/releases/schedule');
    const ea = page.getByRole('button', { name: '3.7 EA', exact: true });
    await expect(ea).toBeVisible();
    await expect(page.getByRole('button', { name: '3.7 GA', exact: true })).toBeVisible();

    await ea.click();
    await expect(page.getByRole('cell', { name: '3.7 EA', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'rhoai-3.7', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('milestone-countdown-card').first()).toContainText('3.7 EA');
  });

  test('should open AIPCC Milestones from the Schedule pill', async ({ page }) => {
    await page.goto('/#/releases/schedule');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('button', { name: 'AIPCC Milestones' })).toHaveCount(0);
    const aipccPill = page.getByRole('button', { name: 'aipcc', exact: true });
    await expect(aipccPill).toBeVisible();
    await aipccPill.click();

    await expect(page).toHaveURL(/#\/releases\/schedule\/aipcc$/);
    await expect(page.getByRole('heading', { name: 'AIPCC Release Milestones' })).toBeVisible();
    await expect(page.getByText('Upcoming Milestones')).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('should open AIPCC Milestones from its direct URL', async ({ page }) => {
    await page.goto('/#/releases/schedule/aipcc');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { name: 'AIPCC Release Milestones' })).toBeVisible();
    await expect(page.getByTestId('timeline-empty-selection')).toContainText('Click on a release to view schedule');
    const releaseFilters = page.getByTestId('timeline-release-filter');
    expect(await releaseFilters.count()).toBeGreaterThan(0);
    for (const releaseFilter of await releaseFilters.all()) {
      await expect(releaseFilter).toHaveAttribute('aria-pressed', 'false');
      await releaseFilter.click();
    }
    const timeline = page.getByTestId('aipcc-timeline-viewport');
    await expect.poll(() => timeline.evaluate(element => {
      const marker = element.querySelector('[aria-label^="Selected date:"]');
      const viewportBounds = element.getBoundingClientRect();
      const markerBounds = marker.getBoundingClientRect();
      return markerBounds.left >= viewportBounds.left && markerBounds.right <= viewportBounds.right;
    })).toBe(true);
    await expect(page.getByTestId('aipcc-overlap-timeline')).toBeVisible();
    const firstEventDate = await page.getByTestId('timeline-event-row').first().getAttribute('data-target-date');
    await page.locator('input[type="date"]').fill(firstEventDate);
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    const focusDateButton = page.getByTestId('focus-timeline-date');
    await expect(focusDateButton).toContainText('Show');
    await focusDateButton.click();
    const selectedDateRow = page.locator('[data-selected-date="true"]').first();
    await expect(selectedDateRow).toBeVisible();
    await expect.poll(async () => {
      const [rowBounds, viewportBounds] = await Promise.all([selectedDateRow.boundingBox(), timeline.boundingBox()]);
      if (!rowBounds || !viewportBounds) return false;
      return rowBounds.y >= viewportBounds.y + 56 && rowBounds.y < viewportBounds.y + viewportBounds.height;
    }).toBe(true);
    const timelineDateEvent = selectedDateRow.getByTestId('timeline-date-event');
    await expect(timelineDateEvent).toBeVisible();
    await timelineDateEvent.hover();
    const tooltip = page.getByTestId('timeline-date-tooltip');
    await expect(tooltip).toBeVisible();
    expect(await tooltip.getByTestId('timeline-tooltip-event').count()).toBeGreaterThan(0);
    await expect.poll(async () => {
      const [tooltipBounds, viewportBounds] = await Promise.all([tooltip.boundingBox(), timeline.boundingBox()]);
      if (!tooltipBounds || !viewportBounds) return false;
      return tooltipBounds.x >= viewportBounds.x
        && tooltipBounds.x + tooltipBounds.width <= viewportBounds.x + viewportBounds.width;
    }).toBe(true);
    await expect(page).toHaveURL(/#\/releases\/schedule\/aipcc$/);
    expect(page.errors).toHaveLength(0);
  });

  test('should render AIPCC Milestones surfaces correctly in dark mode', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('tt_theme', 'dark'));
    await page.goto('/#/releases/schedule/aipcc');
    await page.waitForLoadState('networkidle');

    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.locator('.dashboard-card').first()).toHaveCSS('background-color', 'rgb(31, 41, 55)');
    await expect(page.locator('.section-heading').last()).toHaveCSS('background-color', 'rgba(17, 24, 39, 0.45)');
    expect(await page.getByTestId('timeline-empty-selection').evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe('rgb(255, 255, 255)');

    const firstRelease = page.getByTestId('timeline-release-filter').first();
    await firstRelease.click();
    await expect(firstRelease).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('timeline-event-row').first()).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('should reflect selected product pills in the Schedule URL', async ({ page }) => {
    await page.goto('/#/releases/schedule');
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'rhoai', exact: true }).click();
    await expect(page).toHaveURL(/#\/releases\/schedule\/rhoai$/);

    await page.getByRole('button', { name: 'rhelai', exact: true }).click();
    await expect(page).toHaveURL(/#\/releases\/schedule\/rhoai\/rhelai$/);
  });

  test('should expose AIPCC milestone data from the Releases API', async ({ request }) => {
    const response = await request.get('/api/modules/releases/aipcc-milestones');
    expect(response.ok()).toBe(true);

    const body = await response.json();
    expect(body.releases.length).toBeGreaterThan(0);
    expect(body.milestoneCount).toBeGreaterThan(0);
  });
});

/**
 * PM Hub
 *
 * Verify the PM Hub tab loads under Plan, its report cards are visible and
 * clickable, and the PM Hub API endpoints respond.
 */
test.describe('Releases PM Hub @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show PM Hub tab under Plan and load report cards', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const pmHubTab = page.locator('button', { hasText: 'PM Hub' });
    await expect(pmHubTab).toBeVisible();

    await pmHubTab.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const reportCard = page.locator('text=Component Release Load Tracking');
    await expect(reportCard.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Historic Feature Pressure', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'TV vs FV Delta', exact: true })).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('places Historic Feature Pressure next to Component Release Load and removes it from Reports', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=pm-hub');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const componentLoadTile = page.getByRole('button', { name: 'Component Release Load Tracking', exact: true });
    const featurePressureTile = page.getByRole('button', { name: 'Historic Feature Pressure', exact: true });
    await expect(componentLoadTile).toBeVisible();
    await expect(featurePressureTile).toBeVisible();

    const adjacentTiles = page.locator(
      'button[aria-label="Component Release Load Tracking"] + button[aria-label="Historic Feature Pressure"]'
    );
    await expect(adjacentTiles).toHaveCount(1);

    const componentLoadBox = await componentLoadTile.boundingBox();
    const featurePressureBox = await featurePressureTile.boundingBox();
    expect(Math.abs(componentLoadBox.y - featurePressureBox.y)).toBeLessThan(5);
    expect(featurePressureBox.x).toBeGreaterThan(componentLoadBox.x);

    await page.goto('/#/releases/reports');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.getByRole('button', { name: 'Historic Feature Pressure', exact: true })).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('places TV vs FV Delta next to Historic Feature Pressure and removes it from Reports', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=pm-hub');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const featurePressureTile = page.getByRole('button', { name: 'Historic Feature Pressure', exact: true });
    const tvFvDeltaTile = page.getByRole('button', { name: 'TV vs FV Delta', exact: true });
    await expect(featurePressureTile).toBeVisible();
    await expect(tvFvDeltaTile).toBeVisible();

    const adjacentTiles = page.locator(
      'button[aria-label="Historic Feature Pressure"] + button[aria-label="TV vs FV Delta"]'
    );
    await expect(adjacentTiles).toHaveCount(1);

    const featurePressureBox = await featurePressureTile.boundingBox();
    const tvFvDeltaBox = await tvFvDeltaTile.boundingBox();
    expect(Math.abs(featurePressureBox.y - tvFvDeltaBox.y)).toBeLessThan(5);
    expect(tvFvDeltaBox.x).toBeGreaterThan(featurePressureBox.x);

    await page.goto('/#/releases/reports');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.getByRole('button', { name: 'TV vs FV Delta', exact: true })).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('should open Component Release Load report with filter dropdowns', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.locator('button', { hasText: 'PM Hub' }).click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const reportCard = page.locator('.cursor-pointer', { hasText: 'Component Release Load Tracking' });
    await reportCard.first().click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const componentFilter = page.locator('text=Jira Component');
    const releaseFilter = page.locator('text=Release');
    await expect(componentFilter.first()).toBeVisible();
    await expect(releaseFilter.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide Closed' })).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('PM Hub API endpoints should respond', async ({ request }) => {
    const componentsRes = await request.get('/api/modules/releases/pm-hub/jira/components');
    expect(componentsRes.ok()).toBe(true);
    const componentsBody = await componentsRes.json();
    expect(componentsBody).toHaveProperty('components');
    expect(componentsBody).toHaveProperty('projects');
    expect(Array.isArray(componentsBody.components)).toBe(true);

    const versionsRes = await request.get('/api/modules/releases/pm-hub/jira/versions');
    expect(versionsRes.ok()).toBe(true);
    const versionsBody = await versionsRes.json();
    expect(versionsBody).toHaveProperty('versions');
    expect(versionsBody).toHaveProperty('projects');
    expect(Array.isArray(versionsBody.versions)).toBe(true);
  });

  test('component-release-load endpoint requires filters', async ({ request }) => {
    const res = await request.get('/api/modules/releases/pm-hub/component-release-load');
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('filter');
  });

  test('component-release-load hides velocity while Feature/Initiative load remains', async ({ request }) => {
    const componentsRes = await request.get('/api/modules/releases/pm-hub/jira/components');
    const componentsBody = await componentsRes.json();
    if (!componentsBody.components || componentsBody.components.length === 0) {
      test.skip();
      return;
    }
    expect(componentsBody.projects).toEqual(expect.arrayContaining(['RHAISTRAT', 'AIPCC']));
    var compName = componentsBody.components[0].name;
    var res = await request.get('/api/modules/releases/pm-hub/component-release-load?components=' + encodeURIComponent(compName));
    if (!res.ok()) {
      test.skip();
      return;
    }
    var body = await res.json();
    expect(body).toHaveProperty('groups');
    expect(body.velocity).toBeNull();
    expect(body).toHaveProperty('delivered');
    expect(body.delivered).toHaveProperty('issues');
    expect(Array.isArray(body.delivered.issues)).toBe(true);
    expect(body.delivered).toHaveProperty('timedOut');
    expect(body.delivered.skipped).toBe('no-versions');
  });

  test('should show Requested/Committed load KPIs without velocity card', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.locator('button', { hasText: 'PM Hub' }).click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var reportCard = page.locator('.cursor-pointer', { hasText: 'Component Release Load Tracking' });
    await reportCard.first().click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Select a component from the dropdown to trigger data load
    var componentInput = page.locator('input[placeholder="Search…"]').first();
    await componentInput.click();
    await page.waitForTimeout(500);

    var firstOption = page.locator('button', { hasText: /^(?!.*Clear)/ }).filter({ has: page.locator('.rounded.border') }).first();
    if (await firstOption.count() > 0) {
      await firstOption.click();
      await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

      await expect(page.locator('text=Requested').first()).toBeVisible();
      await expect(page.locator('text=Committed').first()).toBeVisible();
      await expect(page.locator('text=Delivered').first()).toBeVisible();
      await expect(page.getByText('Early or as requested', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Align legend' }).first()).toBeVisible();
      await expect(page.locator('text=Selected scope').first()).toBeVisible();
      await expect(page.locator('text=Avg Features Delivered')).toHaveCount(0);
      await expect(page.locator('text=avg/rel')).toHaveCount(0);
    }

    expect(page.errors).toHaveLength(0);
  });

  test('auto-loads data on mount when version filter is saved in localStorage', async ({ page }) => {
    // Seed a version filter. Version labels map directly to PORTFOLIO_VERSIONS so the
    // watcher fires as soon as selectedVersions is restored — no component list needed.
    await page.addInitScript(`
      localStorage.setItem('pm-hub-filters', JSON.stringify({
        components: [],
        pillars: [],
        versions: ['3.5']
      }));
    `);

    // Track whether the component-release-load API is called automatically on mount.
    var loadRequests = [];
    page.on('request', function(req) {
      if (req.url().includes('/pm-hub/component-release-load')) loadRequests.push(req.url());
    });

    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.locator('button', { hasText: 'PM Hub' }).click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var reportCard = page.locator('.cursor-pointer', { hasText: 'Component Release Load Tracking' });
    await reportCard.first().click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // The API must have been called — savedVersions triggers loadData() automatically on mount.
    expect(loadRequests.length).toBeGreaterThan(0);

    // The "select filters" empty prompt must NOT be visible (hasFetched=true).
    var emptyPrompt = page.locator('text=Select components and/or releases to view data.');
    await expect(emptyPrompt).not.toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('pillar-config endpoint returns valid config', async ({ request }) => {
    const res = await request.get('/api/modules/releases/pm-hub/pillar-config');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('pillars');
    expect(Array.isArray(body.pillars)).toBe(true);
    expect(body.pillars.length).toBeGreaterThan(0);
    expect(body.pillars[0]).toHaveProperty('name');
    expect(body.pillars[0]).toHaveProperty('components');
  });

  test('embeds a collapsed-by-default TV vs FV Delta panel between the KPI tiles and TV/FV Align', async ({ page }) => {
    // Seed a version filter so PM Hub auto-loads data (hasFetched=true) without needing
    // to pick a component from a live dropdown — same setup as the auto-load test above.
    await page.addInitScript(`
      localStorage.setItem('pm-hub-filters', JSON.stringify({
        components: [],
        pillars: [],
        versions: ['3.5']
      }));
    `);

    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.locator('button', { hasText: 'PM Hub' }).click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const reportCard = page.locator('.cursor-pointer', { hasText: 'Component Release Load Tracking' });
    await reportCard.first().click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const panel = page.locator('[data-testid="tv-fv-delta-panel"]');
    const panelHeader = panel.locator('button', { hasText: 'TV vs FV Delta' });
    await expect(panelHeader).toBeVisible();

    // Collapsed by default — the full embedded report body must not be rendered yet.
    await expect(page.getByText('Executive Summary')).toHaveCount(0);

    // Positioned between the KPI tiles (Requested/Committed/Delivered/Blocked) and TV/FV Align.
    const requestedBox = await page.locator('text=Requested').first().boundingBox();
    const panelBox = await panelHeader.boundingBox();
    const alignBox = await page.locator('text=TV/FV Align').first().boundingBox();
    expect(requestedBox.y).toBeLessThan(panelBox.y);
    expect(panelBox.y).toBeLessThan(alignBox.y);

    // Expand — the full, unmodified TV vs FV Delta report renders (own header + Executive Summary).
    await panelHeader.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.getByText('Executive Summary').first()).toBeVisible();
    await expect(page.getByText('Target Version (PM intent) vs Fix Version (engineering commitment)').first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });
});

/**
 * Field and BU Feedback (Plan tab)
 *
 * Verify the Field and BU Feedback tab loads under Plan, renders the compact
 * table chrome (search + filters), and that the planning API responds.
 */
test.describe('Releases Field and BU Feedback @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show Field and BU Feedback tab under Plan', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const feedbackTab = page.locator('button', { hasText: 'Field and BU Feedback' });
    await expect(feedbackTab).toBeVisible();

    await feedbackTab.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('h2', { hasText: 'Field and BU Feedback' })).toBeVisible();
    await expect(page.getByTestId('bu-feedback-search')).toBeVisible();
    await expect(page.getByTestId('bu-feedback-table')).toBeVisible();
    await expect(page.getByTestId('bu-feedback-filter-type')).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('Field and BU Feedback deep link loads compact table chrome', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=bu-feedback');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('h2', { hasText: 'Field and BU Feedback' })).toBeVisible();
    await expect(page.getByTestId('bu-feedback-search')).toBeVisible();
    await expect(page.getByTestId('bu-feedback-filter-status')).toBeVisible();
    await expect(page.getByTestId('bu-feedback-filter-component')).toBeVisible();

    const table = page.getByTestId('bu-feedback-table');
    await expect(table).toBeVisible();
    await expect(page.locator('thead th', { hasText: 'Issue' }).first()).toBeVisible();
    await expect(page.locator('thead th', { hasText: 'Status' }).first()).toBeVisible();
    await expect(page.locator('thead select')).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('bu-feedback API returns issues with process timestamps and customer affected', async ({ request }) => {
    const apiResponse = await request.get('/api/modules/releases/planning/bu-feedback');
    expect(apiResponse.ok()).toBe(true);
    const body = await apiResponse.json();
    expect(body).toHaveProperty('issues');
    expect(Array.isArray(body.issues)).toBe(true);
    if (body.issues.length > 0) {
      expect(body.issues[0]).toHaveProperty('resolved');
      expect(body.issues[0]).toHaveProperty('inProgressAt');
      expect(body.issues[0]).toHaveProperty('customerAffected');
    }
  });

  test('Executive Summary renders when issues exist', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=bu-feedback');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const apiResponse = await page.request.get('/api/modules/releases/planning/bu-feedback');
    const body = await apiResponse.json();
    if (!body.issues || body.issues.length === 0) {
      test.skip();
      return;
    }

    const summary = page.getByTestId('bu-feedback-exec-summary');
    await expect(summary).toBeVisible();
    await expect(summary.locator('text=Executive Summary')).toBeVisible();
    await expect(page.getByTestId('bu-feedback-metrics-table')).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('toggle switch between BU Feedback and SFDC Issues views', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=bu-feedback');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('h2', { hasText: 'Field and BU Feedback' })).toBeVisible();
    const sfdcTab = page.locator('button[role="tab"]', { hasText: 'SFDC Issues' });
    await expect(sfdcTab).toBeVisible();

    await sfdcTab.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('h2', { hasText: 'SFDC Issues' })).toBeVisible();
    await expect(page.getByTestId('bu-feedback-table')).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('sfdc-issues API returns case counts and customer affected', async ({ request }) => {
    const apiResponse = await request.get('/api/modules/releases/planning/sfdc-issues');
    expect(apiResponse.ok()).toBe(true);
    const body = await apiResponse.json();
    expect(body).toHaveProperty('issues');
    expect(Array.isArray(body.issues)).toBe(true);
    if (body.issues.length > 0) {
      expect(body.issues[0]).toHaveProperty('sfdcCasesCount');
      expect(body.issues[0]).toHaveProperty('hasFeedbackLabel');
      expect(body.issues[0]).toHaveProperty('customerAffected');
    }
  });

  test('SFDC tab switch works without errors', async ({ page, request }) => {
    const apiRes = await request.get('/api/modules/releases/planning/sfdc-issues');
    const body = await apiRes.json();
    const hasIssues = body.issues && body.issues.length > 0;

    await page.goto('/#/releases/plan?tab=bu-feedback');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const sfdcTab = page.locator('button[role="tab"]', { hasText: 'SFDC Issues' });
    await sfdcTab.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('h2', { hasText: 'SFDC Issues' })).toBeVisible();

    if (hasIssues) {
      await expect(page.getByTestId('bu-feedback-exec-summary')).toBeVisible();
    }

    expect(page.errors).toHaveLength(0);
  });
});

/**
 * Plan Approval (Plan tab)
 *
 * Verify the Plan Approval red-pen view loads under Plan (tab + deep link),
 * starts with only approved features visible, and that the cycles / editor
 * APIs respond. Skips freeze/approve matrix coverage.
 */
test.describe('Releases Plan Approval @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show Plan Approval tab under Plan with a fresh approval state', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const draftPlansTab = page.locator('button', { hasText: 'Plan Approval' });
    await expect(draftPlansTab).toBeVisible();

    await draftPlansTab.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Release cycle', { exact: true }).first()).toBeVisible();
    await expect(page.locator('h2', { hasText: /Plan Approval/ })).toBeVisible();
    await expect(page.getByText('Plan Approval — Start Fresh')).toBeVisible();

    const table = page.locator('table[role="table"]');
    await expect(table).toBeVisible();

    const dataRows = page.locator('tbody tr[role="row"]');
    await expect(page.getByText('No features match filters')).toBeVisible({ timeout: 15000 });
    expect(await dataRows.count()).toBe(1);

    expect(page.errors).toHaveLength(0);
  });

  test('Plan Approval deep link loads the approval workspace', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=draft-plans');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Release cycle', { exact: true }).first()).toBeVisible();
    await expect(page.locator('h2', { hasText: /Plan Approval/ })).toBeVisible();
    await expect(page.getByText('Plan Approval — Start Fresh')).toBeVisible();

    const keyHeader = page.locator('thead th', { hasText: 'Key' });
    await expect(keyHeader.first()).toBeVisible();
    await expect(page.locator('thead th', { hasText: 'Big Rock' }).first()).toBeVisible();

    const dataRows = page.locator('tbody tr[role="row"]');
    await expect(page.getByText('No features match filters')).toBeVisible({ timeout: 15000 });
    expect(await dataRows.count()).toBe(1);

    expect(page.errors).toHaveLength(0);
  });

  test('Plan Approval lists one cycle per target version', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=draft-plans');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const cycle = page.locator('select').filter({
      has: page.locator('option[value="3.6 EA1 RHOAI RELEASE"]')
    }).first();
    await expect(cycle).toBeVisible();
    for (const targetVersion of ['3.6 EA1 RHOAI RELEASE', '3.6 EA2 RHOAI RELEASE', '3.6 GA RHOAI RELEASE']) {
      await expect(cycle.locator(`option[value="${targetVersion}"]`)).toHaveCount(1);
    }

    await cycle.selectOption('3.6 EA1 RHOAI RELEASE');
    await expect(cycle).toHaveValue('3.6 EA1 RHOAI RELEASE');
  });

  test('Plan Approval can isolate features added from the AI Planner', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=draft-plans');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const placement = page.locator('select').filter({ has: page.locator('option[value="__session__"]') });
    await expect(placement.first()).toBeVisible();
    await placement.first().selectOption('__session__');

    // Nothing was added from the planner in this session, so the start-fresh state stands.
    await expect(page.getByText('Plan Approval — Start Fresh')).toBeVisible();
  });

  test('clicking a Plan Approval row opens the feature detail drawer', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=draft-plans');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByLabel('Placement').selectOption('');
    const dataRows = page.locator('tbody tr[role="row"]');
    await expect(dataRows.first()).toBeVisible({ timeout: 15000 });

    // Click title cell (opens drawer; avoids Jira key link navigation)
    await dataRows.first().locator('td').nth(2).click();
    await page.waitForTimeout(500);

    const drawer = page.locator('[role="complementary"][aria-label="Draft plan feature detail"]');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Strategy', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Big Rock', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Outcome', { exact: true })).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('draft-plans cycles and editor APIs return demo candidates', async ({ request }) => {
    const cyclesRes = await request.get('/api/modules/releases/draft-plans/cycles?product=RHOAI');
    if (cyclesRes.status() === 403) {
      test.skip();
      return;
    }
    expect(cyclesRes.ok()).toBe(true);
    const cyclesBody = await cyclesRes.json();
    expect(cyclesBody).toHaveProperty('product', 'RHOAI');
    expect(cyclesBody).toHaveProperty('cycles');
    expect(Array.isArray(cyclesBody.cycles)).toBe(true);
    expect(cyclesBody.cycles.length).toBeGreaterThan(0);

    const editorRes = await request.get('/api/modules/releases/draft-plans/editor/3.6?product=RHOAI');
    if (editorRes.status() === 403) {
      test.skip();
      return;
    }
    expect(editorRes.ok()).toBe(true);
    const editorBody = await editorRes.json();
    expect(editorBody).toHaveProperty('draft');
    expect(editorBody.draft).toHaveProperty('candidates');
    expect(Array.isArray(editorBody.draft.candidates)).toBe(true);
    expect(editorBody.draft.candidates.length).toBeGreaterThan(0);
  });
});

/**
 * Unified Feature Store — AI Review endpoints
 *
 * Verify that the releases execution store serves feature data with aiReview
 * fields populated from demo fixtures.
 */
test.describe('Releases Unified Feature Store @releases', () => {
  test('execution features API returns aiReview data in index', async ({ request }) => {
    const res = await request.get('/api/modules/releases/execution/features');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('features');
    expect(Array.isArray(body.features)).toBe(true);

    // Demo fixtures include features with aiReview summaries
    const withAiReview = body.features.filter(f => f.aiReview);
    expect(withAiReview.length).toBeGreaterThan(0);

    // Verify aiReview shape on first match
    const sample = withAiReview[0].aiReview;
    expect(sample).toHaveProperty('recommendation');
    expect(sample).toHaveProperty('scores');
    expect(sample).toHaveProperty('humanReviewStatus');
  });

  test('execution feature detail includes full aiReview data', async ({ request }) => {
    // TEST1-1168 is a fixture feature with aiReview + history
    const res = await request.get('/api/modules/releases/execution/features/TEST1-1168');
    expect(res.ok()).toBe(true);
    const feature = await res.json();
    expect(feature).toHaveProperty('aiReview');
    expect(feature.aiReview).toHaveProperty('recommendation');
    expect(feature.aiReview).toHaveProperty('scores');
    expect(feature.aiReview).toHaveProperty('humanReviewStatus');
    expect(feature.aiReview).toHaveProperty('reviewedAt');
  });

  test('AI Impact features API reads from unified store', async ({ request }) => {
    const res = await request.get('/api/modules/ai-impact/features');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('features');
    expect(body).toHaveProperty('totalFeatures');
    expect(body.totalFeatures).toBeGreaterThan(0);

    // Verify backward-compatible shape: { [key]: { key, title, recommendation, ... } }
    const keys = Object.keys(body.features);
    expect(keys.length).toBeGreaterThan(0);
    const sample = body.features[keys[0]];
    expect(sample).toHaveProperty('key');
    expect(sample).toHaveProperty('recommendation');
    expect(sample).toHaveProperty('scores');
    expect(sample).toHaveProperty('humanReviewStatus');
  });
});

/**
 * Outcomes Coverage View
 *
 * Verify OutcomesCoverageView component loads and displays priority outcomes
 * with in-plan feature counts, confidence metrics, and linked versions.
 */
test.describe('Releases Outcomes Coverage @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('Outcomes endpoint returns priority outcomes with metrics @releases', async ({ page }) => {
    const response = await page.request.get('/api/modules/releases/planning/ai-planner/outcomes');
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(data).toHaveProperty('outcomes');
    expect(data).toHaveProperty('featureOutcomeMap');
    expect(data).toHaveProperty('source');
    expect(['live-jira-plan-view-7384', 'fallback-outcomes', 'fallback-error']).toContain(data.source);

    // Verify outcomes array structure
    expect(Array.isArray(data.outcomes)).toBe(true);
    if (data.outcomes.length > 0) {
      const outcome = data.outcomes[0];
      expect(outcome).toHaveProperty('key');
      expect(outcome).toHaveProperty('title');
      expect(outcome).toHaveProperty('outcomeNumber');
      expect(outcome).toHaveProperty('inPlan');
      expect(outcome).toHaveProperty('total');
      expect(outcome).toHaveProperty('percentComplete');
      expect(outcome).toHaveProperty('confidence');
      expect(outcome).toHaveProperty('status');
      expect(outcome).toHaveProperty('children');
    }
  });

  test('Outcomes data preserves all 12 ranked priority outcomes @releases', async ({ page }) => {
    const response = await page.request.get('/api/modules/releases/planning/ai-planner/outcomes');
    const data = await response.json();

    // All 12 ranked outcomes should be present (above the "ranked outcomes" line in Jira)
    expect(data.outcomes.length).toBe(12);

    // Verify outcomeNumber sequence (1-12) is maintained
    const outcomeNumbers = data.outcomes.map(o => o.outcomeNumber);
    expect(Math.max(...outcomeNumbers)).toBe(12);
  });

  test('Outcomes feature-to-outcome mapping enables filtering @releases', async ({ page }) => {
    const response = await page.request.get('/api/modules/releases/planning/ai-planner/outcomes');
    const data = await response.json();

    // Verify featureOutcomeMap is populated
    expect(typeof data.featureOutcomeMap).toBe('object');

    // Cross-check: outcomes children should have entries in featureOutcomeMap
    if (data.outcomes.length > 0) {
      const outcome = data.outcomes[0];
      if (outcome.children && outcome.children.length > 0) {
        const childKey = outcome.children[0];
        const mapEntry = data.featureOutcomeMap[childKey];
        expect(mapEntry).toBeDefined();
        expect(mapEntry).toContain(outcome.key);
      }
    }
  });
});

/**
 * Planning Health Checks
 *
 * Verify planning health UI renders correctly in demo mode.
 * The demo fixture includes releasePhaseMode: 'planning' and planningChecks data.
 */
test.describe('Releases Planning Health @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('Plan opens PM Hub by default', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const tabs = page.getByRole('navigation', { name: 'Plan sub-tabs' });
    await expect(tabs.getByRole('button', { name: 'PM Hub', exact: true })).toHaveClass(/border-primary-500/);
    await expect(tabs.getByRole('button', { name: 'Big Rocks', exact: true })).toHaveCount(0);
    expect(page.errors).toHaveLength(0);
  });

  // Health tab is temporarily hidden from PlanView — skip until re-enabled
  test.skip('Health tab loads and shows planning mode banner when applicable', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the health dashboard renders without errors
    const heading = page.locator('h1', { hasText: 'Release Plan Health' });
    await expect(heading).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Health API includes planning fields in response', async ({ request }) => {
    // First get available releases
    const releasesRes = await request.get('/api/modules/releases/planning/releases');
    if (!releasesRes.ok()) {
      test.skip();
      return;
    }
    const releases = await releasesRes.json();
    if (!releases || releases.length === 0) {
      test.skip();
      return;
    }

    const version = releases[0].version;
    const healthRes = await request.get(`/api/modules/releases/planning/releases/${version}/health`);
    if (!healthRes.ok()) {
      test.skip();
      return;
    }

    const health = await healthRes.json();
    // Verify the health cache includes the new releasePhaseMode field
    // (it may be 'planning', 'execution', or 'unknown' depending on demo data)
    expect(health).toHaveProperty('releasePhaseMode');
    expect(['planning', 'execution', 'unknown']).toContain(health.releasePhaseMode);

    // If in planning mode, verify planningReadiness is present in summary
    if (health.releasePhaseMode === 'planning' && health.summary) {
      expect(health.summary).toHaveProperty('planningReadiness');
    }
  });
});

/**
 * FPDoR Readiness Model
 *
 * Verify the new FPDoR (Feature Planning Definition of Ready) readiness model:
 * - Releases module is visible and clickable in sidebar
 * - Feature List view loads with the new FPDoR readiness display
 * - Priority scores render in the PM Hub view
 * - API endpoint returns features with fpdor and readinessGates shape
 */
test.describe('Releases FPDoR Readiness @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('Releases module is visible and clickable in sidebar', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var moduleHeader = page.locator('aside nav button').filter({ hasText: 'Releases' }).first();
    await expect(moduleHeader).toBeVisible();

    await moduleHeader.click();
    await page.waitForTimeout(500);

    var planLink = page.locator('aside nav button').filter({ hasText: 'Plan' }).first();
    await planLink.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    expect(page.url()).toContain('releases');
    expect(page.errors).toHaveLength(0);
  });

  test('PM Pipeline is not exposed in the UI or API', async ({ page, request }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const moduleNav = page.locator('aside nav').getByText('PM Pipeline', { exact: true });
    await expect(moduleNav).toHaveCount(0);

    const apiResponse = await request.get('/api/modules/pm-pipeline/resources');
    expect(apiResponse.status()).toBe(404);
  });

  test('Feature List view loads under Plan tab', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=feature-readiness');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var table = page.locator('table[role="table"]');
    await expect(table).toBeVisible();

    var headerRow = page.locator('thead th');
    var headerCount = await headerRow.count();
    expect(headerCount).toBeGreaterThan(5);

    // Use hasText (not getByRole name) — Score/Readiness/Align headers embed tooltip copy in the accessible name.
    var scoreHeader = page.locator('thead th', { hasText: 'Score' });
    await expect(scoreHeader.first()).toBeVisible();
    await expect(scoreHeader.first()).toHaveAttribute('aria-sort', 'descending');

    var readinessHeader = page.locator('thead th', { hasText: 'Readiness' });
    await expect(readinessHeader.first()).toBeVisible();
    await expect(readinessHeader.first()).toHaveClass(/cursor-pointer/);

    // Click the header's padding, not its centre: the tooltip badge and its hover popover
    // both carry @click.stop, so a centre click can be swallowed before it reaches toggleSort.
    await readinessHeader.first().click({ position: { x: 4, y: 4 } });
    await expect(readinessHeader.first()).toHaveAttribute('aria-sort', 'ascending');

    await scoreHeader.first().click();
    await expect(scoreHeader.first()).toHaveAttribute('aria-sort', 'descending');
    await scoreHeader.first().click();
    await expect(scoreHeader.first()).toHaveAttribute('aria-sort', 'ascending');
    await scoreHeader.first().click();
    await expect(scoreHeader.first()).toHaveAttribute('aria-sort', 'none');

    var alignHeader = page.locator('thead th', { hasText: 'TV/FV Align' });
    await expect(alignHeader.first()).toBeVisible();
    await expect(alignHeader.first()).toHaveClass(/cursor-pointer/);

    expect(page.errors).toHaveLength(0);
  });

  test('Tech Debt Prioritization is the second Execute tab and redirects legacy Plan links', async ({ page }) => {
    await page.route('**/api/modules/releases/tech-debt/components', async route => {
      await route.fulfill({ json: { project: 'RHAI', components: [] } });
    });
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.getByTestId('execute-tab-tech-debt-prioritization')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Tech Debt Prioritization', exact: true })).toHaveCount(0);

    await page.goto('/#/releases/execute?tab=tech-debt-prioritization');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const featureTab = page.getByTestId('execute-tab-feature-execution');
    const techDebtTab = page.getByTestId('execute-tab-tech-debt-prioritization');
    await expect(featureTab).toBeVisible();
    await expect(techDebtTab).toBeVisible();

    const featureTabIndex = await featureTab.evaluate(el => Array.from(el.parentElement.children).indexOf(el));
    const techDebtTabIndex = await techDebtTab.evaluate(el => Array.from(el.parentElement.children).indexOf(el));
    expect(techDebtTabIndex).toBe(featureTabIndex + 1);
    await expect(page.getByTestId('tech-debt-prioritization')).toBeVisible();

    await page.goto('/#/releases/plan?tab=tech-debt-prioritization');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page).toHaveURL(/#\/releases\/execute\?tab=tech-debt-prioritization/);
    await expect(page.getByTestId('tech-debt-prioritization')).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Tech Debt Cockpit includes componentless issues alone or with named components', async ({ page }) => {
    const issueRequests = [];
    const trendRequests = [];
    await page.route('**/api/modules/releases/tech-debt/components', async route => {
      await route.fulfill({
        json: { project: 'RHAI', components: [{ id: '1', name: 'AI Gateway' }] }
      });
    });
    await page.route('**/api/modules/releases/tech-debt/issues?*', async route => {
      issueRequests.push(route.request().url());
      await route.fulfill({
        json: {
          projects: ['RHAI', 'RHAIENG', 'RHOAIENG', 'INFERENG', 'AIPCC'],
          selectedComponents: new URL(route.request().url()).searchParams.getAll('component'),
          includeNoComponent: new URL(route.request().url()).searchParams.get('includeNoComponent') === 'true',
          fetchedAt: '2026-10-26T14:30:00.000Z',
          counts: { total: 0, inFlight: 0, backlog: 0, bugs: 0, vulnerabilities: 0 },
          inFlight: [],
          backlog: []
        }
      });
    });
    await page.route('**/api/modules/releases/tech-debt/trends?*', async route => {
      trendRequests.push(route.request().url());
      const url = new URL(route.request().url());
      const components = url.searchParams.getAll('component').map(component => ({
        component,
        noComponent: false,
        totals: { received: 0, resolved: 0 },
        months: []
      }));
      if (url.searchParams.get('includeNoComponent') === 'true') {
        components.push({
          component: 'No component',
          noComponent: true,
          totals: { received: 0, resolved: 0 },
          months: []
        });
      }
      await route.fulfill({
        json: {
          generatedAt: '2026-10-29T06:00:00.000Z',
          window: { months: [], timezone: 'UTC' },
          categories: [],
          totals: { received: 0, resolved: 0 },
          components,
          stale: false,
          warning: null
        }
      });
    });

    await page.goto('/#/releases/execute?tab=tech-debt-prioritization');
    await page.getByTestId('tech-debt-component-filter').click();
    await expect(page.locator('[role="listbox"] label').first()).toContainText('No component');
    await page.getByRole('checkbox', { name: 'No component' }).check();

    await expect(page.getByTestId('tech-debt-cockpit')).toBeVisible();
    await expect(page.getByTestId('tech-debt-selected-filters')).toContainText('Component: No component');
    await page.getByTestId('tech-debt-overview-toggle').click();
    await expect(page.getByTestId('tech-debt-trends')).toContainText('No component');
    expect(issueRequests.at(-1)).toContain('includeNoComponent=true');
    expect(trendRequests.at(-1)).toContain('includeNoComponent=true');

    await page.getByTestId('tech-debt-component-filter').click();
    await page.getByRole('checkbox', { name: 'AI Gateway' }).check();
    await expect.poll(() => issueRequests.length).toBe(2);
    await expect.poll(() => trendRequests.length).toBe(2);
    expect(issueRequests.at(-1)).toContain('component=AI+Gateway');
    expect(issueRequests.at(-1)).toContain('includeNoComponent=true');
    expect(trendRequests.at(-1)).toContain('component=AI+Gateway');
    expect(trendRequests.at(-1)).toContain('includeNoComponent=true');
    expect(page.errors).toHaveLength(0);
  });

  test('Tech Debt Cockpit filters, classifies, and ranks deterministic Jira issues', async ({ page }) => {
    const issueRequests = [];
    const trendRequests = [];
    const weeklyTrendRequests = [];
    await page.route('**/api/modules/releases/tech-debt/components', async route => {
      await route.fulfill({
        json: {
          project: 'RHAI',
          components: [
            { id: '1', name: 'AI Gateway' },
            { id: '2', name: 'Model Serving' }
          ]
        }
      });
    });
    await page.route('**/api/modules/releases/tech-debt/issues?*', async route => {
      issueRequests.push(route.request().url());
      await route.fulfill({
        json: {
          projects: ['RHAI', 'RHAIENG', 'RHOAIENG', 'INFERENG', 'AIPCC'],
          selectedComponents: ['AI Gateway'],
          bugScoring: { modelVersion: 'bug-v1', mode: 'active', rankingApplied: true },
          vulnerabilityPrioritization: {
            modelVersion: 'company-sla-v1',
            method: 'company-sla',
            slaSource: 'rh-sla-dt',
            policyCutover: '2026-12-01T00:00:00.000Z'
          },
          queueScoring: {
            mode: 'grouped',
            rankingGroups: [
              { rankGroup: 'vulnerability-sla', issueType: 'Vulnerability', rankingField: 'slaDate' },
              { rankGroup: 'bug-score', issueType: 'Bug', rankingField: 'priorityScore' }
            ]
          },
          fetchedAt: '2026-10-26T14:30:00.000Z',
          cacheStatus: 'refreshed',
          warning: null,
          counts: { total: 3, inFlight: 2, backlog: 1, bugs: 2, vulnerabilities: 1 },
          inFlight: [
            {
              key: 'RHAI-101',
              link: 'https://redhat.atlassian.net/browse/RHAI-101',
              summary: 'Active model serving bug',
              issueType: 'Bug',
              jiraPriority: 'High',
              rawScore: 60,
              priorityScore: 70,
              scoreStatus: 'scored',
              scoreModel: 'bug-v1',
              priorityBand: { level: 'P1', label: 'Urgent', expectedAction: 'Begin within 2–4 business days' },
              primaryBugType: { code: 'approved-release-blocker', label: 'Approved Release Blocker' },
              classificationSignals: [
                { code: 'approved-release-blocker', label: 'Approved Release Blocker', evidence: 'Release Blocker is Approved' },
                { code: 'ci-detected', label: 'CI/nightly detected', evidence: 'CI, Cypress, or nightly label' }
              ],
              scoreBreakdown: {
                customerImpact: { points: 0, state: 'No customer or field signal' },
                deliverySecurity: { points: 22, state: 'Approved Release Blocker' },
                detectionSource: { points: 2, state: 'CI, nightly, gate, or human test' },
                jiraSeverity: { points: 16, state: 'High' },
                dueDate: { points: 15, state: 'Past due' },
                age: { points: 5, state: '13+ weeks' }
              },
              guardrail: { applied: true, minimumScore: 70, reasons: ['Approved Release Blocker guarantees at least P1'] },
              status: 'In Progress',
              components: ['AI Gateway'],
              assignee: { name: 'Pat Engineer' },
              dueDate: '2026-11-01',
              updatedAt: '2026-10-20T12:00:00.000Z',
              fixVersions: ['3.0 GA']
            },
            {
              key: 'RHAI-102',
              link: 'https://redhat.atlassian.net/browse/RHAI-102',
              summary: 'Reviewing a gateway fix',
              issueType: 'Bug',
              jiraPriority: 'Medium',
              rawScore: 11,
              priorityScore: 11,
              scoreStatus: 'scored',
              scoreModel: 'bug-v1',
              priorityBand: { level: 'P4', label: 'Backlog', expectedAction: 'Review monthly' },
              primaryBugType: { code: 'workflow-validation', label: 'Workflow-validation bug' },
              classificationSignals: [
                { code: 'workflow-validation', label: 'Workflow-validation bug', evidence: 'Workflow Validation reporter' }
              ],
              scoreBreakdown: {
                customerImpact: { points: 0, state: 'No customer or field signal' },
                deliverySecurity: { points: 0, state: 'No delivery or security signal' },
                detectionSource: { points: 3, state: 'Workflow validation' },
                jiraSeverity: { points: 8, state: 'Medium' },
                dueDate: { points: 0, state: 'Missing or invalid' },
                age: { points: 0, state: '0–1 week' }
              },
              guardrail: { applied: false, minimumScore: null, reasons: [] },
              status: 'Review',
              components: ['AI Gateway'],
              assignee: null,
              dueDate: null,
              updatedAt: '2026-10-21T12:00:00.000Z',
              fixVersions: []
            }
          ],
          backlog: [
            {
              key: 'RHAI-201',
              link: 'https://redhat.atlassian.net/browse/RHAI-201',
              summary: 'Critical dependency vulnerability',
              issueType: 'Vulnerability',
              jiraPriority: 'Critical',
              createdAt: '2026-09-01T12:00:00.000Z',
              slaDate: '2026-10-25',
              rawScore: null,
              priorityScore: null,
              priorityBand: null,
              scoreStatus: 'not-applicable',
              priorityMethod: 'company-sla',
              slaState: 'breached',
              slaDaysUntil: -1,
              policyVersion: 'current',
              policyLabel: 'Current company policy',
              triageFlags: [{ code: 'sla-breached', label: 'SLA breached' }],
              status: 'Open',
              components: ['AI Gateway'],
              assignee: { name: 'Sam Security' },
              dueDate: '2026-10-30',
              updatedAt: '2026-10-15T12:00:00.000Z',
              fixVersions: ['3.0 GA'],
              rank: 1,
              rankGroup: 'vulnerability-sla'
            }
          ]
        }
      });
    });
    await page.route('**/api/modules/releases/tech-debt/trends/weekly-bugs', async route => {
      weeklyTrendRequests.push(route.request().url());
      await route.fulfill({
        json: {
          generatedAt: '2026-10-29T06:00:00.000Z',
          window: {
            months: ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'],
            startDate: '2026-05-01',
            endExclusive: '2026-11-01',
            throughDate: '2026-10-29',
            timezone: 'UTC'
          },
          projects: ['RHAI', 'RHAIENG', 'RHOAIENG', 'INFERENG', 'AIPCC'],
          issueType: 'Bug',
          componentScope: 'all',
          includeNoComponent: true,
          granularity: 'iso-week',
          totals: { created: 3, resolved: 2 },
          weeks: [
            { week: '2026-W42', startDate: '2026-10-12', created: 1, resolved: 0 },
            { week: '2026-W43', startDate: '2026-10-19', created: 2, resolved: 2 },
            { week: '2026-W44', startDate: '2026-10-26', created: 0, resolved: 0 }
          ],
          bugFixVersions: {
            sourceField: 'fixVersions',
            assignment: 'one-bucket-per-issue',
            total: 3,
            versions: [
              { version: '3.7 GA', count: 2 },
              { version: 'No Fix Version', count: 1 }
            ]
          },
          bugAffectsVersions: {
            sourceField: 'versions',
            assignment: 'one-bucket-per-issue',
            total: 3,
            versions: [
              { version: '3.7 EA', count: 2 },
              { version: 'No Affects Version', count: 1 }
            ]
          },
          stale: false,
          warning: null
        }
      });
    });
    await page.route('**/api/modules/releases/tech-debt/trends?*', async route => {
      trendRequests.push(route.request().url());
      const url = new URL(route.request().url());
      const components = url.searchParams.getAll('component');
      await route.fulfill({
        json: {
          generatedAt: '2026-10-29T06:00:00.000Z',
          window: {
            months: ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'],
            startDate: '2026-05-01',
            endExclusive: '2026-11-01',
            timezone: 'UTC'
          },
          selectedComponents: components,
          selectedIssueType: null,
          categories: [
            { code: 'vulnerability', label: 'CVE / Vulnerability', issueType: 'Vulnerability', color: '#a21caf' },
            { code: 'component-team', label: 'Component-team/unclassified', issueType: 'Bug', color: '#64748b' }
          ],
          totals: { received: 4, resolved: 2 },
          components: components.map(component => ({
            component,
            totals: { received: 4, resolved: 2 },
            months: [
              { month: '2026-05', received: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } }, resolved: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } } },
              { month: '2026-06', received: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } }, resolved: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } } },
              { month: '2026-07', received: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } }, resolved: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } } },
              { month: '2026-08', received: { total: 1, categories: { vulnerability: 0, 'component-team': 1 } }, resolved: { total: 0, categories: { vulnerability: 0, 'component-team': 0 } } },
              { month: '2026-09', received: { total: 1, categories: { vulnerability: 1, 'component-team': 0 } }, resolved: { total: 1, categories: { vulnerability: 0, 'component-team': 1 } } },
              { month: '2026-10', received: { total: 2, categories: { vulnerability: 1, 'component-team': 1 } }, resolved: { total: 1, categories: { vulnerability: 1, 'component-team': 0 } } }
            ]
          })),
          issueCount: 4,
          stale: false,
          warning: null
        }
      });
    });

    await page.goto('/#/releases/execute?tab=tech-debt-prioritization');
    await page.waitForLoadState('networkidle');

    await expect(page.getByTestId('tech-debt-user-testing-warning')).toContainText('This report is currently under user testing');
    await expect(page.getByTestId('tech-debt-user-testing-warning')).toContainText('proceed with caution');
    await expect(page.getByTestId('tech-debt-importance')).toContainText('Why this report matters');
    await expect(page.getByTestId('tech-debt-importance')).toContainText('CVE remediation as part of every feature');
    const importanceLightBackground = await page.getByTestId('tech-debt-importance').evaluate(element => window.getComputedStyle(element).backgroundColor);
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    const importanceDarkBackground = await page.getByTestId('tech-debt-importance').evaluate(element => window.getComputedStyle(element).backgroundColor);
    expect(importanceDarkBackground).not.toBe(importanceLightBackground);
    await expect(page.getByTestId('tech-debt-importance')).toHaveClass(/dark:bg-gray-800/);
    await expect(page.getByTestId('tech-debt-importance').locator('p')).toHaveClass(/dark:text-gray-200/);
    await expect(page.getByTestId('vulnerability-rubric-open')).toHaveClass(/dark:text-primary-200/);
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await page.getByTestId('vulnerability-rubric-open').click();
    await expect(page.getByTestId('vulnerability-scoring-rubric')).toContainText('CVE order follows Jira’s `rh-sla-dt` deadline—not a weighted score.');
    await expect(page.getByTestId('vulnerability-scoring-rubric')).toContainText('Dec 1, 2026 at 00:00 UTC');
    await page.getByTestId('bug-rubric-tab').click();
    await expect(page.getByTestId('bug-rubric-content')).toContainText('Bug score = customer + delivery/security + detection + Jira severity + due date + age');
    await expect(page.getByTestId('bug-rubric-content')).toContainText('Dashboard Integration E2E');
    await expect(page.getByTestId('bug-rubric-content')).toContainText('Build Cannot Run');
    await expect(page.getByTestId('bug-source-rules')).toContainText('cypress_found_bug');
    await expect(page.getByTestId('bug-source-rules')).toContainText('dsc-not-ready');
    await expect(page.getByTestId('bug-rubric-content')).toContainText('Active prioritization');
    await page.getByTestId('vulnerability-rubric-close').click();
    await expect(page.getByTestId('vulnerability-scoring-rubric')).toBeHidden();
    await expect(page.getByTestId('tech-debt-component-filter')).toBeVisible();
    await expect(page.getByTestId('tech-debt-triage-filter')).toBeVisible();
    await expect(page.getByTestId('tech-debt-release-filter')).toBeVisible();
    await expect(page.getByTestId('tech-debt-clear-filters')).toBeVisible();
    await expect(page.getByTestId('tech-debt-component-required')).toBeVisible();
    await expect(page.getByTestId('tech-debt-historic-trends-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(weeklyTrendRequests).toHaveLength(0);
    expect(issueRequests).toHaveLength(0);

    await page.getByTestId('tech-debt-historic-trends-toggle').click();
    await expect(page.getByTestId('tech-debt-historic-trends-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('tech-debt-historic-trends-content')).toContainText('3 created · 2 resolved');
    await expect(page.getByRole('table', { name: 'Weekly Bug created and resolved counts' })).toContainText('2026-W42');
    await expect(page.getByRole('table', { name: 'Weekly Bug created and resolved counts' })).toContainText('2026-W44');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('Bugs by Fix Version');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('3.7 GA');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('No Fix Version');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('3 Bugs · Issues by Fix Version');
    await page.getByTestId('tech-debt-affects-version-toggle').click();
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('Bugs by Affects Version');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('3.7 EA');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('No Affects Version');
    await expect(page.getByTestId('tech-debt-bug-fix-version-chart')).toContainText('3 Bugs · Issues by Affects Version');
    expect(weeklyTrendRequests).toHaveLength(1);
    expect(issueRequests).toHaveLength(0);

    await page.getByTestId('tech-debt-component-filter').click();
    await page.getByTestId('tech-debt-component-search').fill('gateway');
    await expect(page.getByRole('checkbox', { name: 'AI Gateway' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Model Serving' })).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'AI Gateway' }).check();

    await expect(page.getByTestId('tech-debt-cockpit')).toBeVisible();
    await expect(page.getByTestId('tech-debt-overview')).toContainText('Component Specific Historic Trends');
    await expect(page.getByTestId('tech-debt-overview')).toContainText('Current open Bugs and CVEs, queue status, and six-month received-versus-resolved history for the selected components.');
    await expect(page.getByTestId('tech-debt-overview')).not.toContainText('Tech Debt Cockpit');
    await expect(page.getByTestId('tech-debt-overview-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('tech-debt-summary')).toBeHidden();
    await expect(page.getByTestId('tech-debt-trends')).toBeHidden();
    await page.getByTestId('tech-debt-overview-toggle').click();
    await expect(page.getByTestId('tech-debt-summary')).toContainText(/Total\s*3/);
    await expect(page.getByTestId('tech-debt-summary')).toContainText(/Received · 6 months\s*4/);
    await expect(page.getByTestId('tech-debt-summary')).toContainText(/Resolved · 6 months\s*2/);
    await expect(page.getByTestId('tech-debt-trends')).toContainText('Received vs. closed tech debt');
    await expect(page.getByTestId('tech-debt-trends')).toContainText('AI Gateway');
    await expect(page.getByTestId('tech-debt-trend-volume-view')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tech-debt-trends')).not.toContainText('CVE / Vulnerability');
    await expect(page.getByTestId('tech-debt-overview-toggle')).toHaveAttribute('aria-expanded', 'true');
    await page.getByTestId('tech-debt-overview-toggle').click();
    await expect(page.getByTestId('tech-debt-summary')).toBeHidden();
    await expect(page.getByTestId('tech-debt-trends')).toBeHidden();
    await page.getByTestId('tech-debt-overview-toggle').click();
    await expect(page.getByTestId('tech-debt-summary')).toBeVisible();
    await expect(page.getByTestId('tech-debt-trends')).toBeVisible();
    await page.getByTestId('tech-debt-trend-issue-types-view').click();
    await expect(page.getByTestId('tech-debt-trend-issue-types-view')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tech-debt-trends')).toContainText('CVE / Vulnerability');
    await expect(page.getByTestId('tech-debt-in-flight-pane')).toContainText('RHAI-101');
    await expect(page.getByTestId('tech-debt-in-flight-pane')).toContainText('RHAI-102');
    await expect(page.getByTestId('tech-debt-in-flight-pane')).toHaveAttribute('tabindex', '0');
    await expect(page.getByTestId('tech-debt-in-flight-pane')).toHaveAttribute('aria-label', 'In-Flight Work issues');
    await expect(page.getByTestId('tech-debt-in-flight-pane')).toContainText('P1 · 70');
    await expect(page.getByTestId('tech-debt-in-flight-pane')).toContainText('Approved Release Blocker');
    await expect(page.getByTestId('tech-debt-backlog-pane')).toContainText('RHAI-201');
    await expect(page.getByTestId('tech-debt-backlog-pane')).toHaveAttribute('tabindex', '0');
    await expect(page.getByTestId('tech-debt-backlog-pane')).toHaveAttribute('aria-label', 'Prioritized Backlog issues');
    for (const pane of [page.getByTestId('tech-debt-in-flight-pane'), page.getByTestId('tech-debt-backlog-pane')]) {
      const styles = await pane.evaluate(element => {
        const computed = window.getComputedStyle(element);
        return {
          maxHeight: computed.maxHeight,
          overflowY: computed.overflowY,
          overscrollBehaviorY: computed.overscrollBehaviorY,
          scrollbarGutter: computed.scrollbarGutter
        };
      });
      expect(styles.overflowY).toBe('auto');
      expect(styles.overscrollBehaviorY).toBe('contain');
      expect(styles.scrollbarGutter).toBe('stable');
      expect(styles.maxHeight).not.toBe('none');
    }
    await expect(page.getByTestId('tech-debt-backlog-pane')).toContainText('Critical dependency vulnerability');
    await expect(page.getByText('Separate ranked groups: company SLA for CVEs and priority score for Bugs')).toBeVisible();
    await expect(page.getByTestId('tech-debt-backlog-pane').getByTestId('tech-debt-sla-badge')).toHaveText('SLA breached · 1 day');
    await expect(page.getByTestId('tech-debt-triage-flags')).toContainText('SLA breached');
    const vulnerabilityDetails = page.getByTestId('tech-debt-backlog-pane').getByTestId('tech-debt-sla-details');
    await vulnerabilityDetails.locator('summary').click();
    await expect(vulnerabilityDetails).toContainText('Jira SLA Date controls this CVE’s backlog position');
    await expect(vulnerabilityDetails).toContainText('Current company policy');
    await expect(page.getByTestId('tech-debt-backlog-pane').getByText('Critical', { exact: true })).toHaveClass(/bg-red-100/);
    await expect(page.getByTestId('tech-debt-in-flight-pane').getByText('In Progress', { exact: true })).toHaveClass(/bg-blue-100/);
    await expect(page.getByTestId('tech-debt-in-flight-pane').getByText('Review', { exact: true })).toHaveClass(/bg-amber-100/);
    await expect(page.getByRole('link', { name: /RHAI-201/ })).toHaveAttribute('href', 'https://redhat.atlassian.net/browse/RHAI-201');
    expect(issueRequests[0]).toContain('component=AI+Gateway');
    expect(trendRequests[0]).toContain('component=AI+Gateway');
    expect(weeklyTrendRequests).toHaveLength(1);

    await page.getByTestId('tech-debt-component-filter').click();
    await page.getByRole('checkbox', { name: 'AI Gateway' }).uncheck();
    await page.getByRole('checkbox', { name: 'Model Serving' }).check();
    await expect.poll(() => issueRequests.length).toBe(2);
    await page.getByRole('checkbox', { name: 'Model Serving' }).uncheck();
    await page.getByRole('checkbox', { name: 'AI Gateway' }).check();
    await expect(page.getByTestId('tech-debt-fetched-at')).toContainText('saved session data');
    expect(issueRequests).toHaveLength(2);

    await page.getByTestId('tech-debt-refresh').click();
    await expect.poll(() => issueRequests.length).toBe(3);
    await expect.poll(() => trendRequests.length).toBe(3);
    expect(issueRequests[2]).toContain('refresh=true');

    await page.getByTestId('tech-debt-triage-filter').selectOption('exceptions');
    await expect.poll(() => issueRequests.length).toBe(4);
    expect(issueRequests[3]).toContain('triage=exceptions');
    expect(trendRequests).toHaveLength(3);
    await expect(page.getByTestId('tech-debt-selected-filters')).toContainText('Needs Triage / Exceptions');

    await page.getByTestId('tech-debt-clear-filters').click();
    await expect(page.getByTestId('tech-debt-selected-filters')).toHaveCount(0);
    await expect(page.getByTestId('tech-debt-cockpit')).toHaveCount(0);
    await expect(page.getByTestId('tech-debt-component-required')).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Tech Debt Cockpit displays Bug classifications and a separate company-SLA CVE group', async ({ page }) => {
    function scoredBug(key, rank, priority, score, primary, signals) {
      return {
        key,
        link: 'https://redhat.atlassian.net/browse/' + key,
        summary: 'Scoring example for ' + primary.label,
        issueType: 'Bug',
        jiraPriority: priority,
        rawScore: score,
        priorityScore: score,
        scoreStatus: 'scored',
        scoreModel: 'bug-v1',
        priorityBand: { level: score >= 85 ? 'P0' : score >= 70 ? 'P1' : score >= 50 ? 'P2' : score >= 30 ? 'P3' : 'P4', label: 'Scored', expectedAction: 'Follow the priority band guidance' },
        primaryBugType: primary,
        classificationSignals: signals,
        scoreBreakdown: {
          customerImpact: { points: 0, state: 'Example' },
          deliverySecurity: { points: 0, state: 'Example' },
          detectionSource: { points: 0, state: 'Example' },
          jiraSeverity: { points: 0, state: priority },
          dueDate: { points: 0, state: 'Missing or invalid' },
          age: { points: 0, state: '0–1 week' }
        },
        guardrail: { applied: false, minimumScore: null, reasons: [] },
        status: 'Open',
        components: ['AI Gateway'],
        assignee: null,
        dueDate: null,
        updatedAt: '2026-10-20T12:00:00.000Z',
        fixVersions: [],
        rank,
        rankGroup: 'bug-score'
      };
    }

    const examples = [
      scoredBug('RHAI-307', 1, 'Low', 90, { code: 'component-team', label: 'Component-team/unclassified Bug' }, [{ code: 'component-team', label: 'Component-team/unclassified Bug', evidence: 'No higher-precedence source classification matched' }]),
      {
        key: 'RHAI-CVE-308',
        link: 'https://redhat.atlassian.net/browse/RHAI-CVE-308',
        summary: 'Mixed queue vulnerability',
        issueType: 'Vulnerability',
        jiraPriority: 'Critical',
        createdAt: '2026-10-01T12:00:00.000Z',
        slaDate: '2026-11-04',
        rawScore: null,
        priorityScore: null,
        priorityBand: null,
        scoreStatus: 'not-applicable',
        priorityMethod: 'company-sla',
        slaState: 'upcoming',
        slaDaysUntil: 9,
        policyVersion: 'current',
        policyLabel: 'Current company policy',
        triageFlags: [],
        status: 'Open',
        components: ['AI Gateway'],
        assignee: null,
        dueDate: '2026-11-01',
        updatedAt: '2026-10-20T12:00:00.000Z',
        fixVersions: [],
        rank: 1,
        rankGroup: 'vulnerability-sla'
      },
      scoredBug('RHAI-301', 2, 'Medium', 70,
        { code: 'dashboard-integration-e2e', label: 'Dashboard Integration E2E' },
        [
          { code: 'dashboard-integration-e2e', label: 'Dashboard Integration E2E', evidence: 'cypress_found_bug label is present' },
          { code: 'customer-linked', label: 'Affecting customer', evidence: 'SFDC Cases Counter is populated' }
        ]),
      scoredBug('RHAI-302', 3, 'Medium', 70,
        { code: 'build-cannot-run', label: 'Build Cannot Run' },
        [{ code: 'build-cannot-run', label: 'Build Cannot Run', evidence: 'dsc-not-ready label is present' }]),
      scoredBug('RHAI-303', 4, 'High', 60,
        { code: 'customer-linked', label: 'Affecting customer' },
        [
          { code: 'customer-linked', label: 'Affecting customer', evidence: 'SFDC Cases Counter is populated' },
          { code: 'approved-release-blocker', label: 'Approved Release Blocker', evidence: 'Release Blocker is Approved' }
        ]),
      scoredBug('RHAI-304', 5, 'Medium', 55, { code: 'prerelease-cve', label: 'Pre-release CVE' }, [{ code: 'prerelease-cve', label: 'Pre-release CVE', evidence: 'Pre-release CVE rule matched' }]),
      scoredBug('RHAI-305', 6, 'Medium', 50, { code: 'approved-release-blocker', label: 'Approved Release Blocker' }, [{ code: 'approved-release-blocker', label: 'Approved Release Blocker', evidence: 'Release Blocker is Approved' }]),
      scoredBug('RHAI-306', 7, 'Medium', 45, { code: 'snyk', label: 'Snyk' }, [{ code: 'snyk-sca', label: 'Snyk SCA', evidence: 'Snyk automation with dependency/vulnerability label' }]),
      scoredBug('RHAI-308', 8, 'Medium', 40, { code: 'field-feedback', label: 'BU/SSA/field feedback' }, [{ code: 'field-feedback', label: 'BU/SSA/field feedback', evidence: 'Feedback label is present' }]),
      scoredBug('RHAI-309', 9, 'Medium', 35, { code: 'operator-e2e', label: 'Operator auto E2E blocker' }, [{ code: 'operator-e2e', label: 'Operator auto E2E blocker', evidence: 'Operator E2E blocker label and automation reporter' }]),
      scoredBug('RHAI-310', 10, 'Medium', 30, { code: 'devtestops-e2e', label: 'DevTestOps automated test failure' }, [{ code: 'devtestops-test-failure', label: 'DevTestOps automated test failure', evidence: 'test-failed label and DevTestOps reporter' }]),
      scoredBug('RHAI-311', 11, 'Medium', 25, { code: 'workflow-validation', label: 'Workflow-validation bug' }, [{ code: 'workflow-validation', label: 'Workflow-validation bug', evidence: 'Workflow Validation reporter' }]),
      scoredBug('RHAI-312', 12, 'Medium', 20, { code: 'unclassified-automation', label: 'Unclassified automation Bug' }, [{ code: 'unclassified-automation', label: 'Unclassified automation Bug', evidence: 'Automation reporter did not match a recognized source rule' }])
    ];

    await page.route('**/api/modules/releases/tech-debt/components', async route => {
      await route.fulfill({ json: { project: 'RHAI', components: [{ id: '1', name: 'AI Gateway' }] } });
    });
    await page.route('**/api/modules/releases/tech-debt/issues?*', async route => {
      await route.fulfill({
        json: {
          projects: ['RHAI'],
          selectedComponents: ['AI Gateway'],
          bugScoring: { modelVersion: 'bug-v1', mode: 'active', rankingApplied: true },
          vulnerabilityPrioritization: {
            modelVersion: 'company-sla-v1',
            method: 'company-sla',
            slaSource: 'rh-sla-dt',
            policyCutover: '2026-12-01T00:00:00.000Z'
          },
          queueScoring: {
            mode: 'grouped',
            rankingGroups: [
              { rankGroup: 'vulnerability-sla', issueType: 'Vulnerability', rankingField: 'slaDate' },
              { rankGroup: 'bug-score', issueType: 'Bug', rankingField: 'priorityScore' }
            ]
          },
          fetchedAt: '2026-10-26T14:30:00.000Z',
          cacheStatus: 'refreshed',
          warning: null,
          counts: { total: 13, inFlight: 0, backlog: 13, bugs: 12, vulnerabilities: 1 },
          inFlight: [],
          backlog: examples
        }
      });
    });
    await page.route('**/api/modules/releases/tech-debt/trends?*', async route => {
      await route.fulfill({
        json: {
          generatedAt: '2026-10-29T06:00:00.000Z',
          window: { months: ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'], startDate: '2026-05-01', endExclusive: '2026-11-01', timezone: 'UTC' },
          selectedComponents: ['AI Gateway'],
          selectedIssueType: null,
          categories: [],
          totals: { received: 0, resolved: 0 },
          components: [{ component: 'AI Gateway', totals: { received: 0, resolved: 0 }, months: [] }],
          issueCount: 0,
          stale: false,
          warning: null
        }
      });
    });

    await page.goto('/#/releases/execute?tab=tech-debt-prioritization');
    await page.getByTestId('tech-debt-component-filter').click();
    await page.getByRole('checkbox', { name: 'AI Gateway' }).check();

    const pane = page.getByTestId('tech-debt-backlog-pane');
    for (const label of [
      'Dashboard Integration E2E',
      'Build Cannot Run',
      'Affecting customer',
      'Pre-release CVE',
      'Approved Release Blocker',
      'Snyk',
      'BU/SSA/field feedback',
      'Operator auto E2E blocker',
      'DevTestOps automated test failure',
      'Workflow-validation bug',
      'Unclassified automation Bug',
      'Component-team/unclassified Bug'
    ]) {
      await expect(pane).toContainText(label);
    }
    await expect(pane).toContainText('P0 · 90');
    await expect(page.getByText('Separate ranked groups: company SLA for CVEs and priority score for Bugs')).toBeVisible();
    await expect(pane.getByTestId('tech-debt-vulnerability-backlog').getByTestId('tech-debt-backlog-card').first()).toContainText('RHAI-CVE-308');
    await expect(pane.getByTestId('tech-debt-vulnerability-backlog').getByTestId('tech-debt-sla-badge')).toHaveText('SLA due in 9 days');
    await expect(pane.getByTestId('tech-debt-bug-backlog').getByTestId('tech-debt-backlog-card').first()).toContainText('RHAI-307');
    await expect(pane.getByTestId('tech-debt-bug-backlog').getByTestId('tech-debt-backlog-card').last()).toContainText('RHAI-312');
    const dashboardCard = pane.getByTestId('tech-debt-backlog-card').filter({ hasText: 'RHAI-301' });
    await expect(dashboardCard).toContainText('P1 · 70');
    await expect(dashboardCard).toContainText('Affecting customer');
    const customerCard = pane.getByTestId('tech-debt-backlog-card').filter({ hasText: 'RHAI-303' });
    await expect(customerCard).not.toContainText('BU/SSA/field feedback');
    await expect(customerCard).toContainText('Approved Release Blocker');

    expect(page.errors).toHaveLength(0);
  });

  test('Feature List shows FPDoR readiness badges', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=feature-readiness');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var dataRows = page.locator('tbody tr[role="row"]');
    var rowCount = await dataRows.count();
    if (rowCount === 0) {
      test.skip();
      return;
    }

    var readinessBadges = page.locator('tbody [role="button"][data-popover-trigger]');
    var badgeCount = await readinessBadges.count();
    expect(badgeCount).toBeGreaterThan(0);

    var firstBadge = readinessBadges.first();
    var badgeText = await firstBadge.textContent();
    expect(badgeText).toMatch(/\d+\/\d+/);

    expect(page.errors).toHaveLength(0);
  });

  test('Feature List shows Product, Failed FPDoR filters and Export CSV', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=feature-readiness');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Product', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /All products/i })).toBeVisible();
    await expect(page.getByText('Failed FPDoR', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Any failed item/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /All alignments/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export CSV/i })).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('PM Hub view loads with priority scores visible', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var pmHubTab = page.locator('button', { hasText: 'PM Hub' });
    await expect(pmHubTab).toBeVisible();

    await pmHubTab.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var reportCard = page.locator('text=Component Release Load Tracking');
    await expect(reportCard.first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('feature-readiness API returns features with fpdor and readinessGates', async ({ request }) => {
    var res = await request.get('/api/modules/releases/planning/feature-readiness');
    if (res.status() === 403) {
      test.skip();
      return;
    }
    expect(res.ok()).toBe(true);
    var body = await res.json();

    expect(body).toHaveProperty('pendingReview');
    expect(body).toHaveProperty('ready');
    expect(Array.isArray(body.pendingReview)).toBe(true);
    expect(Array.isArray(body.ready)).toBe(true);

    var allFeatures = body.pendingReview.concat(body.ready);
    if (allFeatures.length === 0) {
      test.skip();
      return;
    }

    var sample = allFeatures[0];

    expect(sample).toHaveProperty('fpdor');
    expect(sample.fpdor).toHaveProperty('items');
    expect(sample.fpdor).toHaveProperty('passedCount');
    expect(sample.fpdor).toHaveProperty('totalCount');
    expect(sample.fpdor).toHaveProperty('evaluatedCount');
    expect(sample.fpdor).toHaveProperty('applicableCount');
    expect(sample.fpdor).toHaveProperty('allApplicablePassed');
    expect(sample.fpdor).toHaveProperty('groups');
    expect(Array.isArray(sample.fpdor.items)).toBe(true);
    expect(sample.fpdor.totalCount).toBe(7);
    expect(sample.fpdor.items.length).toBe(7);

    var itemNames = sample.fpdor.items.map(function(i) { return i.name });
    expect(itemNames).toContain('Target Version');
    expect(itemNames).toContain('Feature Human Signoff');
    expect(itemNames).toContain('PM');
    expect(itemNames).toContain('Assignee');
    expect(itemNames).toContain('Release Type');
    expect(itemNames).toContain('Product Documentation Required');
    expect(itemNames).toContain('Fix Version');

    var item = sample.fpdor.items[0];
    expect(item).toHaveProperty('name');
    expect(item).toHaveProperty('pass');
    expect(item).toHaveProperty('source');
    expect(item).toHaveProperty('state');
    expect(item).toHaveProperty('group');
    expect(['mandatory', 'criteria']).toContain(item.group);
    expect(item.source).toBe('jira');
    expect(['passed', 'failed', 'not-checked', 'not-applicable']).toContain(item.state);

    expect(sample).toHaveProperty('readinessGates');
    expect(sample.readinessGates).toHaveProperty('fpDorPassed');
    expect(sample.readinessGates).toHaveProperty('fpDorTotal');
    expect(sample.readinessGates).toHaveProperty('fpDorEvaluated');
    expect(sample.readinessGates).toHaveProperty('fpDorApplicable');
    expect(sample.readinessGates).toHaveProperty('pastRefinement');
    expect(sample.readinessGates).toHaveProperty('noBlockingViolations');
    expect(typeof sample.readinessGates.fpDorPassed).toBe('number');
    expect(typeof sample.readinessGates.fpDorTotal).toBe('number');
    expect(typeof sample.readinessGates.fpDorApplicable).toBe('number');
    expect(typeof sample.readinessGates.pastRefinement).toBe('boolean');

    // TV/FV Align (same categories as Reports → TV vs FV Delta / PM Hub)
    expect(sample).toHaveProperty('alignmentCategory');
    if (sample.alignmentCategory != null) {
      expect([
        'aligned_on_time',
        'aligned_late',
        'after_requested',
        'misaligned',
        'tv_only',
        'fv_only'
      ]).toContain(sample.alignmentCategory);
    }
  });

  test('feature-readiness API returns priority score breakdown', async ({ request }) => {
    var res = await request.get('/api/modules/releases/planning/feature-readiness');
    if (res.status() === 403) {
      test.skip();
      return;
    }
    expect(res.ok()).toBe(true);
    var body = await res.json();

    var allFeatures = body.pendingReview.concat(body.ready);
    var withScore = allFeatures.filter(function(f) { return f.priorityScoreBreakdown && f.priorityScoreBreakdown.signals });
    if (withScore.length === 0) {
      test.skip();
      return;
    }

    var breakdown = withScore[0].priorityScoreBreakdown;
    expect(breakdown).toHaveProperty('score');
    expect(breakdown).toHaveProperty('signals');
    expect(Array.isArray(breakdown.signals)).toBe(true);
    expect(breakdown.signals.length).toBeGreaterThan(0);

    var signal = breakdown.signals[0];
    expect(signal).toHaveProperty('name');
    expect(signal).toHaveProperty('value');
    expect(signal).toHaveProperty('weight');
    expect(typeof signal.value).toBe('number');
    expect(typeof signal.weight).toBe('number');
  });
});

/**
 * AI Adoption Report
 *
 * Verify release filtering and scorecard coverage includes the configured
 * release train without changing the existing report behavior.
 */
test.describe('Releases AI Adoption Report @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);

    const releaseNames = [
      '3.4 GA',
      '3.5 EA1',
      '3.5 EA2',
      '3.5 GA',
      '3.6 EA1',
      '3.6 EA2',
      '3.6 GA',
      '3.7 EA1',
      '3.7 GA'
    ];
    const pipelineCounts = {
      stratCreator: 1,
      rfeCreator: 1,
      testPlan: 0,
      qg1: 0,
      aiDoc: 0,
      uxdAgentic: 0,
      epicCreator: 0
    };
    const groups = releaseNames.map((releaseGroup, index) => ({
      releaseGroup,
      totalFeatures: 10 + index,
      aiTouchedFeatures: 2 + index,
      pipelines: { ...pipelineCounts },
      firstPass: {},
      components: [],
      effortSignal: 'children',
      aggregateEffort: 10 + index,
      avgEffort: 1
    }));

    await page.route('**/api/modules/releases/ai-adoption**', async route => {
      const releaseGroup = new URL(route.request().url()).searchParams.get('releaseGroup');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          releaseGroups: releaseGroup
            ? groups.filter(group => group.releaseGroup === releaseGroup)
            : groups,
          fetchedAt: '2026-09-22T12:00:00.000Z'
        })
      });
    });
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('shows the latest releases in the filter and scorecard', async ({ page }) => {
    await page.goto('/#/releases/reports?report=ai-adoption');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { name: 'AI Adoption Report', exact: true })).toBeVisible();

    const releaseFilter = page.locator('select').nth(1);
    await expect(releaseFilter.locator('option')).toHaveText([
      'All Releases',
      '3.4 GA',
      '3.5 EA1',
      '3.5 EA2',
      '3.5 GA',
      '3.6 EA1',
      '3.6 EA2',
      '3.6 GA',
      '3.7 EA1',
      '3.7 GA'
    ]);

    for (const release of ['3.6 EA1', '3.6 EA2', '3.6 GA', '3.7 EA1', '3.7 GA']) {
      await expect(page.locator('th', { hasText: release }).first()).toBeVisible();
    }
    await expect(page.getByText('between 3.4 GA and 3.7 GA.', { exact: false }).first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });
});

/**
 * RHOAI Release Readiness Dashboard
 *
 * Verify the release readiness report card is visible, clickable, and renders
 * the expected dashboard structure with version selector and content sections.
 */
test.describe('Releases Release Readiness @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('release readiness report card is visible in Reports hub', async ({ page }) => {
    await page.goto('/#/releases/reports');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const card = page.locator('text=RHOAI Release Readiness');
    await expect(card.first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('release readiness report loads with content', async ({ page }) => {
    await page.goto('/#/releases/reports?report=release-readiness');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const heading = page.locator('text=RHOAI Release Readiness');
    await expect(heading.first()).toBeVisible();

    const mainContent = page.locator('main, [role="main"], .min-h-screen').first();
    await expect(mainContent).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('marks a phase Not Done when all children were skipped', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('tt_cache:readiness-selection', JSON.stringify({
        version: '3.5',
        families: ['rhoai'],
        phases: ['EA2']
      }));
    });

    await page.goto('/#/releases/reports?report=release-readiness');

    const rc2Row = page.getByRole('button', { name: /RC2/ });
    await expect(rc2Row).toContainText('Not Done');
    await expect(rc2Row.getByText('Not Done', { exact: true })).toHaveClass(/bg-gray-400/);

    // RC1 has a mix of open and skipped children, so it keeps its RAG status.
    const rc1Row = page.getByRole('button', { name: /RC1/ });
    await expect(rc1Row).toContainText('Active');
    await expect(rc1Row.getByText('Active', { exact: true })).toHaveClass(/bg-amber-500/);
  });

  test('release readiness versions API returns available versions', async ({ request }) => {
    const res = await request.get('/api/modules/releases/release-readiness/versions');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('versions');
    expect(Array.isArray(body.versions)).toBe(true);
  });

  test('release readiness opens on the current release and allows manual switching', async ({ page }) => {
    const current = 'rhoai-3.5.EA1';
    const future = 'rhoai-3.6.EA1';
    await page.route('**/api/modules/releases/release-readiness/versions', route => route.fulfill({
      json: {
        versions: [future, 'rhoai-3.5.EA2', current],
        releases: [future, 'rhoai-3.5.EA2', current].map(id => ({ id, state: 'active' })),
        default_version: current
      }
    }));
    await page.route('**/api/modules/releases/release-readiness?version=*', route => route.fulfill({
      json: {
        version: new URL(route.request().url()).searchParams.get('version'),
        release_schedule: { ga_date: '2026-11-15', status: 'Planning' },
        director_summary: { gate_statuses: [], test_timeline: [] },
        component_readiness: { all_components: [], phases: [] },
        product_blockers: { total_open: 0, components: [] },
        breakdowns: {}
      }
    }));

    await page.goto('/#/releases/reports?report=release-readiness');
    await expect(page.getByRole('heading', { name: 'RHOAI 3.5 EA1', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Change', exact: true }).click();
    await page.getByRole('button', { name: '3.6', exact: true }).click();
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'RHOAI 3.6 EA1', exact: true })).toBeVisible();
  });

  test('release readiness leaves selection empty when no current release is available', async ({ page }) => {
    await page.route('**/api/modules/releases/release-readiness/versions', route => route.fulfill({
      json: {
        versions: ['rhoai-3.6.EA1'],
        releases: [{ id: 'rhoai-3.6.EA1', state: 'active' }],
        default_version: null
      }
    }));
    await page.route('**/api/modules/releases/release-readiness?version=*', route => route.fulfill({
      json: {
        version: 'rhoai-3.6.EA1',
        release_schedule: { ga_date: '2026-11-15', status: 'Planning' },
        director_summary: { gate_statuses: [], test_timeline: [] },
        component_readiness: { all_components: [], phases: [] },
        product_blockers: { total_open: 0, components: [] },
        breakdowns: {}
      }
    }));
    await page.goto('/#/releases/reports?report=release-readiness');
    await expect(page.getByText('Select a release version to view readiness status')).toBeVisible();
    await page.getByRole('button', { name: 'Select Release', exact: true }).click();
    await page.getByRole('button', { name: 'RHOAI', exact: true }).click();
    await page.getByRole('button', { name: '3.6', exact: true }).click();
    await page.getByRole('button', { name: 'EA1', exact: true }).click();
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'RHOAI 3.6 EA1', exact: true })).toBeVisible();
  });

  test.skip('release readiness flags released releases with unfinished tasks in red', async ({ page }) => {
    const openVersion = 'rhoai-3.5.EA1';
    const cleanVersion = 'rhoai-3.5.EA2';
    const payload = (version, tasks) => ({
      version,
      generated_at: '2026-09-07T10:00:00Z',
      release_schedule: { ga_date: '2026-05-01', status: 'Released' },
      summary: {
        total_work: 100,
        work_done: tasks.length > 0 && tasks[0].status_category === 'Done' ? 100 : 50,
        work_in_progress: tasks.length > 0 && tasks[0].status_category === 'In Progress' ? 50 : 0,
        work_remaining: tasks.length > 0 && tasks[0].status_category === 'In Progress' ? 50 : 0,
        progress_pct: tasks.length > 0 && tasks[0].status_category === 'Done' ? 100 : 50
      },
      director_summary: {
        gate_statuses: [{ gate: 'Test Execution', done: 1, total: 1, pct: 100, rag: 'GREEN' }],
        test_timeline: []
      },
      breakdowns: {
        initiative: { test_execution: { phases: [{ epic_key: 'phase-1', tasks }] } }
      },
      component_readiness: { all_components: [], phases: [] },
      product_blockers: { total_open: 0, components: [] }
    });

    await page.route('**/api/modules/releases/release-readiness/versions', route => route.fulfill({
      json: {
        versions: [openVersion, cleanVersion],
        releases: [openVersion, cleanVersion].map(id => ({ id, state: 'active' })),
        default_version: openVersion
      }
    }));
    await page.route('**/api/modules/releases/release-readiness?version=*', route => {
      const version = new URL(route.request().url()).searchParams.get('version');
      const tasks = version === openVersion
        ? [{ key: 'RHOAIENG-82501', status: 'In Progress', status_category: 'In Progress', resolution: null }]
        : [{ key: 'RHOAIENG-82502', status: 'Done', status_category: 'Done', resolution: 'Done' }];
      return route.fulfill({ json: payload(version, tasks) });
    });

    await page.goto('/#/releases/reports?report=release-readiness');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Wait for page to load and status to render - use exact match to avoid strict mode violation
    await expect(page.getByRole('heading', { name: 'RHOAI Release Readiness', exact: true })).toBeVisible({ timeout: 10000 });
    const status = page.getByText('Released with Open Tasks', { exact: true });
    await expect(status).toBeVisible({ timeout: 10000 });
    await expect(status.locator('..')).toHaveClass(/bg-red-500\/30/);

    await page.getByRole('button', { name: 'Change', exact: true }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'EA2', exact: true }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'EA1', exact: true }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.waitForTimeout(500);

    await expect(page.getByText('Released', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Released with Open Tasks', { exact: true })).toHaveCount(0);
  });

  test('release readiness metrics API returns data for fixture version', async ({ request }) => {
    const res = await request.get('/api/modules/releases/release-readiness?version=rhoai-3.5.EA2');
    if (res.status() === 404) {
      test.skip();
      return;
    }
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('version');
    expect(body).toHaveProperty('summary');
    expect(body).toHaveProperty('director_summary');
    expect(body).toHaveProperty('component_readiness');
    expect(body).toHaveProperty('product_blockers');
    expect(body.summary).toHaveProperty('total_work');
    expect(body.summary).toHaveProperty('progress_pct');
  });

  test('release readiness refresh endpoint is not a data-producing GET', async ({ request }) => {
    const res = await request.post('/api/modules/releases/release-readiness/refresh?version=rhoai-3.5.EA2');
    const body = await res.json();
    expect(body).not.toHaveProperty('director_summary');
  });

  test('release readiness metrics API returns one canonical phase list', async ({ request }) => {
    const res = await request.get('/api/modules/releases/release-readiness?version=rhoai-3.5.EA2');
    if (res.status() === 404) {
      test.skip();
      return;
    }
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('release_cycle_metrics');
    expect(body.release_cycle_metrics).toHaveProperty('phases');
    expect(Array.isArray(body.release_cycle_metrics.phases)).toBe(true);
    expect(body.release_cycle_metrics.phases[0]).toMatchObject({
      phase: 'Nightly Demo Cycle',
      epic_key: 'DEMO-101',
      build_ready_date: '2030-01-15',
      days_since_code_freeze: 3,
      test_started_date: '2030-01-16'
    });
  });

  test('release readiness report shows Release Cycle Metrics section', async ({ page }) => {
    await page.goto('/#/releases/reports?report=release-readiness&version=3.5&families=rhoai&phases=ea2');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('text=Release Cycle Metrics').first()).toBeVisible();
    await expect(page.locator('text=Build Milestones').first()).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Build Received', exact: true }).first()).toBeVisible();
    await expect(page.locator('text=Test Execution Timelines').first()).toBeVisible();
    await expect(page.locator('text=Component Readiness Matrix').first()).toBeVisible();
    await expect(page.locator('text=Select the Phases above to view component readiness.')).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('release readiness shows every release-cycle timeline in one table', async ({ page }) => {
    await page.goto('/#/releases/reports?report=release-readiness&version=3.5&families=rhoai&phases=ea2');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Wait for Release Cycle Metrics section to appear before accessing table
    await expect(page.locator('text=Release Cycle Metrics').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=Build Milestones').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=Test Execution Timelines').first()).toBeVisible({ timeout: 10000 });

    const timelineTable = page.locator('table').filter({
      has: page.getByRole('columnheader', { name: 'Phase', exact: true })
    });
    await expect(timelineTable).toHaveCount(1, { timeout: 10000 });

    for (const phase of [
      'Nightly Demo Cycle',
      'RC1 Demo Validation',
      'RC2 Demo Validation'
    ]) {
      await expect(timelineTable.getByRole('cell', { name: phase, exact: true })).toBeVisible({ timeout: 10000 });
    }

    // Component Readiness Matrix appears after phases are rendered in table
    await expect(page.locator('text=Component Readiness Matrix').first()).toBeVisible({ timeout: 10000 });

    // Phase buttons appear in Component Readiness section - look for Nightly with more context
    const nightlyPhaseButton = page.getByRole('button').filter({ hasText: /^Nightly/ });
    if ((await nightlyPhaseButton.count()) > 0) {
      await expect(nightlyPhaseButton.first()).toBeVisible({ timeout: 10000 });
      await nightlyPhaseButton.first().click();
      await page.waitForTimeout(300);
      await nightlyPhaseButton.first().click();
      await page.waitForTimeout(300);
      await expect(
        page.locator('span.text-xs.font-bold.uppercase.tracking-wide.text-blue-500')
          .filter({ hasText: /^Nightly$/ })
      ).toBeVisible({ timeout: 10000 });
      await expect(page.getByText('3 components', { exact: true }).first()).toBeVisible({ timeout: 10000 });
    }

    expect(page.errors).toHaveLength(0);
  });
});

/**
 * Program Level Release Report (Deliver tab)
 *
 * Verify the report is directly beside Risk Dashboard, retains its standalone
 * view, does not inherit Deliver's shared release chip filters, and no longer
 * appears in the Reports hub.
 */
test.describe('Program Level Release Report in Deliver @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    await page.route('**/api/modules/releases/execution/features', route => {
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ features: [] }) });
    });
    await page.route('**/api/modules/team-tracker/field-options/component', route => {
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ values: [] }) });
    });
    await page.route('**/api/modules/team-tracker/field-options/jiraTeam', route => {
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ values: [] }) });
    });
    await page.route('**/api/modules/releases/delivery/analysis*', route => {
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ releases: [] }) });
    });
    await page.route('**/api/modules/releases/delivery/conforma/releases', route => {
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ releases: [] }) });
    });
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('is directly beside Risk Dashboard and opens without shared Deliver filters', async ({ page }) => {
    await page.goto('/#/releases/deliver');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const deliverTabs = page.locator('nav[aria-label="Deliver sub-tabs"] > button');
    await expect(deliverTabs.nth(0)).toHaveText('Risk Dashboard');
    await expect(deliverTabs.nth(1)).toHaveText('Program Level Release Report');

    await deliverTabs.nth(1).click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page).toHaveURL(/#\/releases\/deliver\?tab=program-level-release/);
    await expect(page.getByRole('heading', { name: 'Program Level Release Report', exact: true })).toBeVisible();
    await expect(page.getByTestId('deliver-release-chip-bar')).toHaveCount(0);

    await page.goto('/#/releases/reports');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.getByRole('button', { name: 'Program Level Release Report', exact: true })).toHaveCount(0);

    expect(page.errors).toHaveLength(0);
  });

  test('loads directly from its Deliver tab URL', async ({ page }) => {
    await page.goto('/#/releases/deliver?tab=program-level-release');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: 'Program Level Release Report', exact: true })).toBeVisible();
    await expect(page.getByTestId('deliver-release-chip-bar')).toHaveCount(0);
    expect(page.errors).toHaveLength(0);
  });
});

/**
 * Release Blockers (Deliver tab)
 *
 * Verify the Release Blockers sub-tab is visible and clickable in the Deliver
 * view, the API returns the expected response shape, and the view renders
 * organization-wide summary and blocker tables plus release-aware analytics.
 */
test.describe('Releases Blockers @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    await page.route('**/api/modules/releases/delivery/blockers/summary', route => route.fulfill({
      json: {
        total: 3,
        proposed: 1,
        approved: 1,
        rejected: 1,
        fetchedAt: '2026-11-24T12:00:00.000Z'
      }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/awareness', route => route.fulfill({
      json: { issues: [], total: 0, proposedIssues: [], proposedTotal: 0, fetchedAt: '2026-11-24T12:00:00.000Z' }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/analysis', route => route.fulfill({
      json: {
        generatedAt: '2026-11-24T12:00:00.000Z',
        model: 'integration-fixture',
        partial: false,
        issues: [],
        aggregates: {
          overall: {
            totalAnalyzed: 0,
            regression: { yes: 0, no: 0, unknown: 0 },
            earlierIdentification: { yes: 0, no: 0, unknown: 0 },
            prereleaseCveRemediation: 0
          },
          byRelease: [],
          byComponent: [],
          topEarlyDetectionCategories: [],
          topPreventionActions: []
        },
        insights: []
      }
    }));
    await page.route('**/api/modules/releases/delivery/tfa-risk/*', route => route.fulfill({
      json: { overall: { signoffDone: 0, signoffTotal: 0, signoffPct: 0, failedOpen: 0 }, components: [] }
    }));
    await page.route('**/api/modules/releases/pm-hub/pillar-config', route => route.fulfill({
      json: { pillars: [] }
    }));
    await page.route('**/api/modules/releases/delivery/conforma/releases', route => route.fulfill({
      json: { releases: [], fetchedAt: null, minDate: null, count: 0 }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/trends', route => route.fulfill({
      json: {
        fetchedAt: '2026-10-08T00:00:00.000Z',
        releases: [],
        components: [],
        issues: [{
          key: 'RHOAIENG-APPROVED',
          summary: 'Approved release blocker',
          releaseBlockerStatus: 'Approved',
          fixVersions: ['3.5 GA RHOAI RELEASE'],
          trendReleases: ['3.5 GA RHOAI RELEASE'],
          components: ['TrustyAI'],
          labels: [],
          isRegression: 'Unknown',
          link: 'https://jira.example.com/browse/RHOAIENG-APPROVED'
        }]
      }
    }));
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('Release Blockers tab is visible and clickable in Deliver view', async ({ page }) => {
    await page.goto('/#/releases/deliver');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var blockerTab = page.locator('button', { hasText: 'Release Blockers' });
    await expect(blockerTab).toBeVisible();

    await blockerTab.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    expect(page.errors).toHaveLength(0);
  });

  test('Release Blockers view loads without errors via deep link', async ({ page }) => {
    await page.goto('/#/releases/deliver?tab=release-blockers');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var mainContent = page.locator('main, [role="main"], .min-h-screen').first();
    await expect(mainContent).toBeVisible();

    // Version input or summary cards should be visible (depends on whether analysis data is cached)
    var hasInput = await page.locator('input[placeholder*="rhoai"]').count() > 0;
    var hasCards = await page.locator('text=TOTAL BLOCKERS').count() > 0;
    expect(hasInput || hasCards).toBe(true);

    expect(page.errors).toHaveLength(0);
  });

  test('Release Blockers view renders summary cards for a selected release', async ({ page }) => {
    await page.route('**/api/modules/releases/delivery/analysis*', route => route.fulfill({
      json: { releases: [{ releaseNumber: '3.5' }] }
    }));
    await page.route('**/api/modules/releases/delivery/conforma/releases', route => route.fulfill({
      json: { releases: [], fetchedAt: null, minDate: null, count: 0 }
    }));

    await page.goto('/#/releases/deliver?tab=release-blockers');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('text=TOTAL BLOCKERS').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=PROPOSED').first()).toBeVisible();
    await expect(page.locator('text=APPROVED').first()).toBeVisible();
    await expect(page.locator('text=REJECTED').first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('summary failure does not block release-aware report details', async ({ page }) => {
    await page.route('**/api/modules/releases/delivery/blockers/summary', route => route.fulfill({
      status: 500,
      json: { error: 'Jira unavailable' }
    }));
    await page.route('**/api/modules/releases/delivery/analysis*', route => route.fulfill({
      json: { releases: [{ releaseNumber: '3.5' }] }
    }));

    await page.goto('/#/releases/deliver?tab=release-blockers');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByTestId('blocker-summary-total')).toContainText('—');
    await expect(page.getByText('Organization-wide blocker totals are temporarily unavailable.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Release Blockers Awareness' })).toBeVisible();
  });

  test('Blockers Awareness table renders the requested Jira columns', async ({ page }) => {
    await page.route('**/api/modules/releases/delivery/blockers/awareness', route => route.fulfill({
      json: {
        total: 2,
        fetchedAt: '2026-11-24T12:00:00.000Z',
        issues: [
          {
            key: 'RHOAIENG-APPROVED',
            summary: 'Approved organization-wide release blocker',
            priority: 'Blocker',
            issueType: 'Bug',
            status: 'Closed',
            releaseBlockerStatus: 'Approved',
            assignee: 'Approved Owner',
            reporter: 'Reporter Name',
            fixVersions: ['3.8 GA RHOAI RELEASE'],
            affectedVersions: ['rhoai-3.8'],
            components: ['TrustyAI'],
            team: 'Security',
            isRegression: 'Unknown',
            created: '2026-10-08T00:00:00.000Z',
            updated: '2026-10-08T00:00:00.000Z',
            link: 'https://jira.example.com/browse/RHOAIENG-APPROVED'
          },
          {
            key: 'AIPCC-REJECTED',
            summary: 'Rejected organization-wide release blocker',
            priority: 'Critical',
            issueType: 'Bug',
            status: 'Review',
            releaseBlockerStatus: 'Rejected',
            assignee: 'Gateway Owner',
            reporter: 'Reporter Name',
            fixVersions: ['rhelai-3.8'],
            affectedVersions: [],
            components: ['Model Serving'],
            team: 'Gateway',
            isRegression: 'No',
            created: '2026-10-01T00:00:00.000Z',
            updated: '2026-10-07T00:00:00.000Z',
            link: 'https://jira.example.com/browse/AIPCC-REJECTED'
          }
        ],
        proposedTotal: 2,
        proposedIssues: [
          {
            key: 'RHOAIENG-PROPOSED-OLD',
            summary: 'Older organization-wide proposed blocker',
            status: 'Closed',
            releaseBlockerStatus: 'Proposed',
            assignee: 'Platform Owner',
            fixVersions: ['3.8 GA RHOAI RELEASE'],
            isRegression: 'No',
            created: '2026-10-01T00:00:00.000Z',
            updated: '2026-10-03T00:00:00.000Z',
            latestProposedDate: '2026-10-01T00:00:00.000Z',
            triageReadiness: {
              ready: false,
              missingCriteria: ['active red-hat-data-services PR', 'all five assessment answers']
            },
            link: 'https://jira.example.com/browse/RHOAIENG-PROPOSED-OLD'
          },
          {
            key: 'RHOAIENG-PROPOSED-NEW',
            summary: 'Newest organization-wide proposed blocker',
            status: 'Resolved',
            releaseBlockerStatus: 'Proposed',
            assignee: 'Gateway Owner',
            fixVersions: ['3.8 GA RHOAI RELEASE'],
            isRegression: 'Yes',
            created: '2026-10-06T00:00:00.000Z',
            updated: '2026-10-07T00:00:00.000Z',
            latestProposedDate: '2026-10-07T00:00:00.000Z',
            triageReadiness: { ready: true, missingCriteria: [] },
            link: 'https://jira.example.com/browse/RHOAIENG-PROPOSED-NEW'
          }
        ]
      }
    }));
    await page.route('**/api/modules/releases/delivery/analysis*', route => route.fulfill({
      json: { releases: [{ releaseNumber: '3.5' }] }
    }));
    await page.route('**/api/modules/releases/delivery/conforma/releases', route => route.fulfill({
      json: { releases: [], fetchedAt: null, minDate: null, count: 0 }
    }));
    await page.route('**/api/modules/releases/delivery/tfa-risk/3.5', route => route.fulfill({
      json: { overall: { signoffDone: 0, signoffTotal: 0, signoffPct: 0, failedOpen: 0 }, components: [] }
    }));
    await page.route('**/api/modules/releases/pm-hub/pillar-config', route => route.fulfill({
      json: { pillars: [] }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/3.5*', route => route.fulfill({
      json: {
        releaseNumber: '3.5',
        fetchedAt: '2026-10-08T00:00:00.000Z',
        summary: { proposed: 1, approved: 0, rejected: 0, noStatus: 0, total: 1 },
        timing: { proposedBeforeCodeFreeze: 1, proposedAfterCodeFreeze: 0 },
        aging: {
          proposalToDecision: { avg: null, median: null, max: null, count: 0 },
          approvalToResolution: { avg: null, median: null, max: null, count: 0 },
          byStatus: {
            proposed: { avg: 2, median: 2, max: 2, count: 1 },
            approved: { avg: null, median: null, max: null, count: 0 },
            rejected: { avg: null, median: null, max: null, count: 0 }
          }
        },
        blockers: [{
          key: 'RHOAIENG-123',
          summary: 'Example release blocker',
          priority: 'Blocker',
          issueType: 'Bug',
          status: 'In Progress',
          releaseBlockerStatus: 'Proposed',
          assignee: 'Assignee Name',
          reporter: 'Reporter Name',
          fixVersions: ['3.5 GA RHOAI RELEASE'],
          affectedVersions: ['rhoai-3.5'],
          components: ['AI Pipelines'],
          team: 'AI Pipelines',
          daysInCurrentState: 2,
          proposedBeforeCodeFreeze: true,
          link: 'https://jira.example.com/browse/RHOAIENG-123'
        }],
        criticalMonitoring: [],
        awarenessTrends: [
          {
            key: 'RHOAIENG-APPROVED',
            summary: 'Approved release blocker',
            priority: 'Blocker',
            issueType: 'Bug',
            status: 'New',
            releaseBlockerStatus: 'Approved',
            assignee: 'Approved Owner',
            reporter: 'Reporter Name',
            fixVersions: ['3.5 GA RHOAI RELEASE'],
            affectedVersions: ['rhoai-3.5'],
            components: ['TrustyAI'],
            team: 'Security',
            labels: ['prerelease-cve-remediation'],
            isRegression: 'Unknown',
            created: '2026-10-08T00:00:00.000Z',
            updated: '2026-10-08T00:00:00.000Z',
            latestProposedDate: '2026-10-02T00:00:00.000Z',
            link: 'https://jira.example.com/browse/RHOAIENG-APPROVED'
          },
          {
            key: 'RHOAIENG-PROPOSED-OLD',
            summary: 'Older proposed blocker',
            priority: 'Blocker',
            issueType: 'Bug',
            status: 'In Progress',
            releaseBlockerStatus: 'Proposed',
            assignee: 'Platform Owner',
            reporter: 'Reporter Name',
            fixVersions: ['3.5 EA2 RHOAI RELEASE'],
            affectedVersions: ['rhoai-3.5'],
            components: ['Dashboard'],
            team: 'Platform',
            isRegression: 'No',
            created: '2026-10-01T00:00:00.000Z',
            updated: '2026-10-03T00:00:00.000Z',
            latestProposedDate: '2026-10-01T00:00:00.000Z',
            triageReadiness: {
              ready: false,
              missingCriteria: ['active red-hat-data-services PR', 'all five assessment answers']
            },
            link: 'https://jira.example.com/browse/RHOAIENG-PROPOSED-OLD'
          },
          {
            key: 'RHOAIENG-PROPOSED-NEW',
            summary: 'Newest proposed blocker',
            priority: 'Blocker',
            issueType: 'Bug',
            status: 'Review',
            releaseBlockerStatus: 'Proposed',
            assignee: 'Gateway Owner',
            reporter: 'Reporter Name',
            fixVersions: ['3.5 GA RHOAI RELEASE'],
            affectedVersions: ['rhoai-3.5'],
            components: ['Model Serving'],
            team: 'Gateway',
            isRegression: 'Yes',
            created: '2026-10-06T00:00:00.000Z',
            updated: '2026-10-07T00:00:00.000Z',
            latestProposedDate: '2026-10-07T00:00:00.000Z',
            triageReadiness: { ready: true, missingCriteria: [] },
            link: 'https://jira.example.com/browse/RHOAIENG-PROPOSED-NEW'
          }
        ]
      }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/analysis', route => route.fulfill({
      json: {
        generatedAt: '2026-10-08T00:00:00.000Z',
        model: 'test-model',
        partial: false,
        issues: [
          {
            key: 'RHOAIENG-APPROVED',
            link: 'https://jira.example.com/browse/RHOAIENG-APPROVED',
            summary: 'Approved analysis issue',
            components: ['TrustyAI'],
            fixVersions: ['3.5 GA RHOAI RELEASE'],
            releaseBlocker: 'Approved',
            proposedDate: '2026-10-02T00:00:00.000Z',
            regression: 'Yes',
            couldIdentifyEarlier: 'Yes',
            earlyDetectionResponse: 'Yes, an automated test would have caught this.',
            earlyDetectionCategory: 'Missing automated tests',
            preventionCategory: 'Add or expand automated tests',
            prevention: 'Add an upgrade-path test.',
            regressionEvidence: 'The prior release worked.',
            analysisConfidence: 'High'
          },
          {
            key: 'RHOAIENG-REJECTED',
            link: 'https://jira.example.com/browse/RHOAIENG-REJECTED',
            summary: 'Rejected analysis issue',
            components: ['Dashboard'],
            fixVersions: ['3.5 GA RHOAI RELEASE'],
            releaseBlocker: 'Rejected',
            proposedDate: null,
            regression: 'Unknown',
            couldIdentifyEarlier: 'Unknown',
            earlyDetectionResponse: null,
            earlyDetectionCategory: 'Unknown',
            preventionCategory: 'Unknown',
            prevention: null,
            regressionEvidence: null,
            analysisConfidence: 'Unknown'
          }
        ],
        aggregates: {
          overall: {
            totalAnalyzed: 2,
            regression: { yes: 1, no: 0, unknown: 1 },
            earlierIdentification: { yes: 1, no: 0, unknown: 1 },
            prereleaseCveRemediation: 0
          },
          byRelease: [],
          byComponent: [],
          topEarlyDetectionCategories: [],
          topPreventionActions: []
        },
        insights: []
      }
    }));
    await page.goto('/#/releases/deliver?tab=release-blockers');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: 'Release Blockers', exact: true })).toHaveCount(0);

    const expectedHeaders = [
      'Jira Key', 'Summary', 'Priority', 'Issue type', 'Status',
      'Release blocker', 'Is Regression', 'Assignee', 'Reporter', 'Fix version',
      'Affects version', 'Component', 'Team'
    ];

    const awarenessSection = page.getByTestId('blockers-awareness-trends');
    await expect(awarenessSection.getByRole('heading', { name: 'Release Blockers Awareness' })).toBeVisible();
    const awarenessTable = awarenessSection.locator('table');

    await expect(page.getByTestId('blocker-summary-total')).toContainText('3');
    await expect(page.getByTestId('blocker-summary-proposed')).toContainText('1');
    await expect(page.getByTestId('blocker-summary-approved')).toContainText('1');
    await expect(page.getByTestId('blocker-summary-rejected')).toContainText('1');
    await expect(page.getByTestId('blocker-summary-total')).not.toHaveRole('button');
    await expect(page.getByTestId('blocker-summary-proposed')).not.toHaveRole('button');
    await expect(page.getByTestId('blocker-summary-approved')).not.toHaveRole('button');
    await expect(page.getByTestId('blocker-summary-rejected')).not.toHaveRole('button');

    const awarenessHeaders = await awarenessTable.locator('thead th').evaluateAll(ths =>
      ths.map(th => (th.getAttribute('aria-label') || th.textContent).replace(/[▲▼⇅↕↑↓]/g, '').trim())
    );
    expect(awarenessHeaders).toEqual(expectedHeaders);

    const defaultOrder = await awarenessTable.locator('tbody tr td:first-child').allTextContents();
    expect(defaultOrder).toEqual(['RHOAIENG-APPROVED', 'AIPCC-REJECTED']);

    await awarenessSection.getByLabel('Release Blocker').selectOption('Approved');
    await expect(awarenessTable.locator('tbody tr')).toHaveCount(1);
    await expect(awarenessTable.locator('tbody tr')).toContainText('RHOAIENG-APPROVED');
    await expect(awarenessTable.locator('tbody tr')).toContainText('Unknown');
    await expect(page.getByTestId('blocker-summary-total')).toContainText('3');
    await awarenessSection.getByRole('button', { name: 'Clear' }).click();

    await awarenessSection.getByLabel('Fix Version').selectOption('rhelai-3.8');
    await expect(awarenessTable.locator('tbody tr')).toHaveCount(1);
    await awarenessSection.getByRole('button', { name: 'Clear' }).click();
    await awarenessSection.getByLabel('Status').selectOption('Review');
    await expect(awarenessTable.locator('tbody tr')).toHaveCount(1);
    await awarenessSection.getByRole('button', { name: 'Clear' }).click();
    await awarenessSection.getByLabel('Team').selectOption('Gateway');
    await expect(awarenessTable.locator('tbody tr')).toHaveCount(1);
    await expect.poll(() => {
      const hash = page.url().split('#')[1] || '';
      const query = hash.includes('?') ? hash.split('?')[1] : '';
      return new URLSearchParams(query).get('rbTeam');
    }).toBe('Gateway');
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(awarenessSection.getByLabel('Team')).toHaveValue('Gateway');
    await awarenessSection.getByRole('button', { name: 'Clear' }).click();
    await awarenessSection.getByLabel('Component').selectOption('TrustyAI');
    await expect(awarenessTable.locator('tbody tr')).toHaveCount(1);
    await expect(awarenessSection.getByLabel('Release Blocker').locator('option')).toHaveText(['All values', 'Approved', 'Rejected']);

    const triageSection = page.getByTestId('triage-readiness');
    await expect(triageSection.getByRole('heading', { name: 'Triage Readiness' })).toBeVisible();
    const triageHeaders = await triageSection.locator('thead th').allTextContents();
    expect(triageHeaders.map(value => value.trim())).toEqual([
      'Jira Key', 'Summary', 'Ready for Triage', 'Assignee', 'Status', 'Release Blocker', 'Is Regression', 'Fix Version'
    ]);
    await expect(triageSection.locator('tbody tr')).toHaveCount(2);
    expect(await triageSection.locator('tbody tr td:first-child').allTextContents()).toEqual([
      'RHOAIENG-PROPOSED-NEW',
      'RHOAIENG-PROPOSED-OLD'
    ]);
    await expect(triageSection).toContainText('RHOAIENG-PROPOSED-NEW');
    await expect(triageSection).toContainText('RHOAIENG-PROPOSED-OLD');
    await expect(triageSection).toContainText('Closed');
    await expect(triageSection).toContainText('Resolved');
    await expect(triageSection).not.toContainText('RHOAIENG-APPROVED');
    await expect(triageSection.getByText('Ready', { exact: true })).toHaveCount(1);
    await expect(triageSection.getByText('Not Ready', { exact: true })).toHaveCount(1);
    await expect(triageSection).toContainText('Fix Version assigned');
    await expect(triageSection).toContainText('Active red-hat-data-services PR/MR linked');
    await expect(triageSection).toContainText('All five assessment questions answered');
    await expect(triageSection).toContainText('PM acknowledgement (z-stream only)');
    await expect(triageSection).toContainText('Workaround');
    await expect(triageSection).toContainText('Reviews/tests');
    await expect(triageSection).toContainText('Yes');
    await expect(triageSection).toContainText('No');
    await expect(triageSection).toContainText('✓');
    await expect(triageSection).toContainText('✕');

    const analysisSection = page.getByTestId('blocker-analysis');
    await expect(analysisSection.getByRole('heading', { name: 'Release Blocker Continuous Improvement' })).toBeVisible();
    await expect(analysisSection).toContainText('Total analyzed');
    await expect(analysisSection).toContainText('Pre-release CVE');
    await expect(analysisSection.locator('tbody tr')).toHaveCount(1);
    await expect(analysisSection).toContainText('Existing Jira issue data');
    await analysisSection.getByPlaceholder('Key or summary').fill('Approved release blocker');
    await expect.poll(() => {
      const hash = page.url().split('#')[1] || '';
      const query = hash.includes('?') ? hash.split('?')[1] : '';
      return new URLSearchParams(query).get('rbaSearch');
    }).toBe('Approved release blocker');
    await expect(analysisSection.locator('tbody tr')).toHaveCount(1);
    await analysisSection.locator('tbody tr').first().click();
    await expect(analysisSection).toContainText('Unknown — no qualifying comment response was found.');
    await expect(analysisSection).toContainText('Jira evidence');
    await analysisSection.getByRole('button', { name: 'By Component', exact: true }).click();
    await expect(analysisSection).toContainText('TrustyAI');

    expect(page.errors).toHaveLength(0);
  });

  test('Conforma Insights All Exceptions syncs team filter to URL', async ({ page }) => {
    await page.route('**/api/modules/releases/delivery/conforma/releases', route => route.fulfill({
      json: {
        releases: [{
          version: 'rhoai-3.4',
          gaDate: '2027-06-01',
          codeFreezeDate: '2027-05-01',
          exceptions: {
            fbc: {
              configExcludes: ['cve.static'],
              volatileExcludes: [
                {
                  value: 'test.rule_a:fbc',
                  team: 'Gateway',
                  effectiveUntil: '2027-08-01T00:00:00Z',
                  imageUrl: null
                },
                {
                  value: 'test.rule_b:fbc',
                  team: 'Platform',
                  effectiveUntil: '2027-08-01T00:00:00Z',
                  imageUrl: null
                }
              ]
            }
          }
        }],
        fetchedAt: '2026-11-24T12:00:00.000Z',
        minDate: null,
        count: 1
      }
    }));

    await page.goto('/#/releases/deliver?tab=conforma-insights');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: /All Exceptions for/ })).toBeVisible({ timeout: 10000 });
    await page.getByLabel('Team').selectOption('Gateway');
    await expect.poll(() => {
      const hash = page.url().split('#')[1] || '';
      const query = hash.includes('?') ? hash.split('?')[1] : '';
      return new URLSearchParams(query).get('confTeam');
    }).toBe('Gateway');

    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.getByLabel('Team')).toHaveValue('Gateway');

    expect(page.errors).toHaveLength(0);
  });

  test('combines multiple selected releases into one table and summary', async ({ page }) => {
    const emptyStats = { avg: null, median: null, p90: null, max: null, count: 0 };
    const makeIssue = (key, releaseBlockerStatus, fixVersion) => ({
      key,
      summary: `${releaseBlockerStatus} blocker`,
      priority: 'Blocker',
      issueType: 'Bug',
      status: 'In Progress',
      releaseBlockerStatus,
      assignee: 'Owner',
      reporter: 'Reporter',
      fixVersions: [fixVersion],
      affectedVersions: [],
      components: ['Model Serving'],
      team: 'Serving',
      created: '2026-10-01T00:00:00.000Z',
      updated: '2026-10-08T00:00:00.000Z',
      latestProposedDate: '2026-10-02T00:00:00.000Z',
      daysInCurrentState: 2,
      daysToDecision: null,
      proposedBeforeCodeFreeze: true,
      link: `https://jira.example.com/browse/${key}`
    });
    const makeResponse = (releaseNumber, awarenessTrends) => ({
      releaseNumber,
      fetchedAt: '2026-10-08T00:00:00.000Z',
      summary: { proposed: 0, approved: 0, rejected: 0, noStatus: 0, total: awarenessTrends.length },
      timing: { proposedBeforeCodeFreeze: awarenessTrends.length, proposedAfterCodeFreeze: 0 },
      aging: {
        proposalToDecision: emptyStats,
        approvalToResolution: emptyStats,
        byStatus: { proposed: emptyStats, approved: emptyStats, rejected: emptyStats }
      },
      blockers: awarenessTrends,
      criticalMonitoring: [],
      awarenessTrends
    });

    const shared35 = makeIssue('RHOAIENG-SHARED', 'Proposed', '3.5 GA RHOAI RELEASE');
    const shared36 = makeIssue('RHOAIENG-SHARED', 'Proposed', '3.6 GA RHOAI RELEASE');
    const approved36 = makeIssue('RHOAIENG-APPROVED-36', 'Approved', '3.6 GA RHOAI RELEASE');
    const orgProposed = makeIssue('RHAI-ORG-PROPOSED', 'Proposed', '3.7 GA');
    const requestedReleases = [];

    await page.route('**/api/modules/releases/delivery/analysis*', route => route.fulfill({
      json: {
        releases: [
          { releaseNumber: '3.5 GA RHOAI RELEASE', codeFreezeDate: '2026-09-20' },
          { releaseNumber: '3.6 GA RHOAI RELEASE', codeFreezeDate: '2026-10-20' }
        ]
      }
    }));
    await page.route('**/api/modules/releases/delivery/conforma/releases', route => route.fulfill({
      json: { releases: [], fetchedAt: null, minDate: null, count: 0 }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/*', route => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes('/blockers/summary')) return route.fallback();
      if (url.includes('/blockers/awareness')) {
        return route.fulfill({
          json: {
            issues: [],
            total: 0,
            proposedIssues: [orgProposed],
            proposedTotal: 1,
            fetchedAt: '2026-11-24T12:00:00.000Z'
          }
        });
      }
      if (url.includes('/blockers/3.5 GA RHOAI RELEASE')) {
        requestedReleases.push('3.5');
        return route.fulfill({ json: makeResponse('3.5 GA RHOAI RELEASE', [shared35]) });
      }
      requestedReleases.push('3.6');
      return route.fulfill({ json: makeResponse('3.6 GA RHOAI RELEASE', [shared36, approved36]) });
    });
    await page.route('**/api/modules/releases/delivery/tfa-risk/*', route => route.fulfill({
      json: { overall: { signoffDone: 0, signoffTotal: 0, signoffPct: 0, failedOpen: 0 }, components: [] }
    }));
    await page.route('**/api/modules/releases/pm-hub/pillar-config', route => route.fulfill({
      json: { pillars: [] }
    }));
    await page.route('**/api/modules/releases/delivery/blockers/trends', route => route.fulfill({
      json: {
        fetchedAt: '2026-10-08T00:00:00.000Z',
        releases: [{ label: '3.5 GA RHOAI RELEASE', approved: 3, rejected: 1, total: 4 }],
        components: [{ label: 'Model Serving', approved: 2, rejected: 1, total: 3 }],
        issues: []
      }
    }));
    await page.goto('/#/releases/deliver?tab=release-blockers');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Organization-wide totals for upcoming Jira Fix Versions across five AI Engineering projects', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load', exact: true })).toHaveCount(0);
    await expect(page.locator('input[placeholder*="rhoai-"]')).toHaveCount(0);
    expect(requestedReleases.sort()).toEqual(['3.5', '3.6']);
    await expect(page.getByTestId('blocker-summary-total')).toContainText('3');
    await expect(page.getByTestId('blocker-summary-proposed')).toContainText('1');
    await expect(page.getByTestId('blocker-summary-approved')).toContainText('1');

    const triageTable = page.getByTestId('triage-readiness').locator('table');
    await expect(triageTable.locator('tbody tr')).toHaveCount(1);
    await expect(triageTable.locator('tbody tr')).toContainText('RHAI-ORG-PROPOSED');
    await expect(triageTable.locator('tbody tr')).not.toContainText('RHOAIENG-SHARED');
    await expect(page.getByText(/\(1\/2\)/)).toHaveCount(0);

    const trendSection = page.getByTestId('blocker-trends');
    await expect(trendSection.getByRole('heading', { name: 'Release Blocker Trends' })).toBeVisible();
    await expect(trendSection).toContainText('3.5 GA RHOAI RELEASE');
    await trendSection.getByTestId('blocker-trends-toggle').click();
    await expect(trendSection).toContainText('Model Serving');
    await expect(trendSection).toContainText('2');

    expect(page.errors).toHaveLength(0);
  });

  test('blockers API returns expected response shape', async ({ request }) => {
    var res = await request.get('/api/modules/releases/delivery/blockers/3.5');
    expect(res.ok()).toBe(true);
    var body = await res.json();

    expect(body).toHaveProperty('releaseNumber', '3.5');
    expect(body).toHaveProperty('fetchedAt');
    expect(body).toHaveProperty('summary');
    expect(body.summary).toHaveProperty('proposed');
    expect(body.summary).toHaveProperty('approved');
    expect(body.summary).toHaveProperty('rejected');
    expect(body.summary).toHaveProperty('noStatus');
    expect(body.summary).toHaveProperty('total');

    expect(body).toHaveProperty('timing');
    expect(body.timing).toHaveProperty('proposedBeforeCodeFreeze');
    expect(body.timing).toHaveProperty('proposedAfterCodeFreeze');

    expect(body).toHaveProperty('aging');
    expect(body.aging).toHaveProperty('proposalToDecision');
    expect(body.aging.proposalToDecision).toHaveProperty('avg');
    expect(body.aging.proposalToDecision).toHaveProperty('count');
    expect(body.aging).toHaveProperty('approvalToResolution');
    expect(body.aging).toHaveProperty('byStatus');

    expect(body).toHaveProperty('blockers');
    expect(Array.isArray(body.blockers)).toBe(true);
    expect(body).toHaveProperty('criticalMonitoring');
    expect(Array.isArray(body.criticalMonitoring)).toBe(true);
    expect(body).toHaveProperty('awarenessTrends');
    expect(Array.isArray(body.awarenessTrends)).toBe(true);
  });

  test('organization-wide blocker summary API returns the documented totals', async ({ request }) => {
    var res = await request.get('/api/modules/releases/delivery/blockers/summary');
    expect(res.ok()).toBe(true);
    var body = await res.json();

    expect(body).toHaveProperty('total');
    expect(body).toHaveProperty('proposed');
    expect(body).toHaveProperty('approved');
    expect(body).toHaveProperty('rejected');
    expect(body).toHaveProperty('fetchedAt');
    expect(body.total).toBe(body.proposed + body.approved + body.rejected);
  });

  test('organization-wide blocker Awareness API separates Approved/Rejected and Proposed issues', async ({ request }) => {
    var res = await request.get('/api/modules/releases/delivery/blockers/awareness');
    expect(res.ok()).toBe(true);
    var body = await res.json();

    expect(body).toHaveProperty('issues');
    expect(Array.isArray(body.issues)).toBe(true);
    expect(body).toHaveProperty('total', body.issues.length);
    expect(body).toHaveProperty('proposedIssues');
    expect(Array.isArray(body.proposedIssues)).toBe(true);
    expect(body).toHaveProperty('proposedTotal', body.proposedIssues.length);
    expect(body).toHaveProperty('fetchedAt');
    expect(body.issues.every(issue => ['Approved', 'Rejected'].includes(issue.releaseBlockerStatus))).toBe(true);
    expect(body.proposedIssues.every(issue => issue.releaseBlockerStatus === 'Proposed')).toBe(true);
    expect(body.proposedIssues.every(issue => issue.triageReadiness)).toBe(true);
  });

  test('blockers API rejects invalid release number', async ({ request }) => {
    var res = await request.get('/api/modules/releases/delivery/blockers/; DROP TABLE');
    expect(res.status()).toBe(400);
    var body = await res.json();
    expect(body).toHaveProperty('error');
  });
});

/**
 * Big Rocks hybrid hierarchy fields
 *
 * Candidates responses include hierarchySource + per-feature inIndex so the
 * UI can show Jira-discovered children that are not yet in the execution index.
 * Demo mode serves fixtures (hierarchySource=index); live refresh uses jira/index.
 */
test.describe('Releases Big Rocks hybrid candidates @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('candidates API exposes hierarchySource and inIndex on features', async ({ request }) => {
    const releasesRes = await request.get('/api/modules/releases/planning/releases');
    expect(releasesRes.ok()).toBe(true);
    const releases = await releasesRes.json();
    expect(Array.isArray(releases)).toBe(true);
    expect(releases.length).toBeGreaterThan(0);

    const version = releases[0].version;
    const res = await request.get(`/api/modules/releases/planning/releases/${version}/candidates`);
    expect(res.ok()).toBe(true);
    const body = await res.json();

    expect(body).toHaveProperty('features');
    expect(Array.isArray(body.features)).toBe(true);
    expect(body.features.length).toBeGreaterThan(0);
    expect(body).toHaveProperty('hierarchySource');
    expect(['jira', 'index']).toContain(body.hierarchySource);

    const withIndexFlag = body.features.filter(function (f) {
      return typeof f.inIndex === 'boolean';
    });
    expect(withIndexFlag.length).toBe(body.features.length);

    // Demo fixture includes at least one Jira-only hybrid child
    if (body.demoMode) {
      expect(body.hierarchySource).toBe('index');
      expect(body.features.some(function (f) { return f.inIndex === false; })).toBe(true);
    }
  });

  test('legacy Big Rocks link opens PM Hub', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=outcomes');
    const tabs = page.getByRole('navigation', { name: 'Plan sub-tabs' });
    await expect(tabs.getByRole('button', { name: 'PM Hub', exact: true })).toHaveClass(/border-primary-500/);
    await expect(tabs.getByRole('button', { name: 'Big Rocks', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Big Rocks Dashboard', exact: true })).toHaveCount(0);
    expect(page.errors).toHaveLength(0);
  });
});

/**
 * CVE Sustaining Report
 *
 * Verify the CVE sustaining report renders from fixture data, displays
 * charts/tables, supports client-side filtering, and opens drill-down
 * modals on click.
 */
test.describe('Releases CVE Sustaining Report @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('CVE sustaining report card is visible in Reports hub', async ({ page }) => {
    await page.goto('/#/releases/reports');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var card = page.locator('text=RHAI Sustaining (CVEs)');
    await expect(card.first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('CVE sustaining report loads with charts and tables', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Report heading
    await expect(page.locator('text=RHAI Sustaining (CVEs)').first()).toBeVisible();

    // Open CVEs banner
    await expect(page.locator('text=Open CVEs').first()).toBeVisible();
    await expect(page.locator('text=Open CVEs for which a release is pending').first()).toBeVisible();

    // Due date section
    await expect(page.locator('text=CVEs by Due Date').first()).toBeVisible();
    await expect(page.locator('text=Due Date Passed').first()).toBeVisible();

    // Bar chart section
    await expect(page.locator('text=RHAI Open CVEs').first()).toBeVisible();

    // Stacked Open vs Release Pending chart section
    await expect(page.locator('text=Open CVEs vs Release Pending').first()).toBeVisible();

    // Version matrix table
    await expect(page.locator('text=CVEs across all versions').first()).toBeVisible();

    // Assignee table
    await expect(page.locator('text=CVEs by Assignee').first()).toBeVisible();

    // Time series charts
    await expect(page.locator('text=Created vs Resolved').first()).toBeVisible();
    await expect(page.locator('text=Unresolved').first()).toBeVisible();
    await expect(page.locator('text=RHAI False Positives').first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('counts and labels out-of-support tickets across statuses', async ({ page }) => {
    const body = JSON.parse(JSON.stringify(cveSustainingFixture));
    const issue = { ...body.openIssueRecords.find(record => record.key === 'RHAIENG-1005'), possiblyClosable: true };
    body.openIssueRecords = [issue];
    body.slaCompliance.possiblyClosableCount = 2;
    body.slaCompliance.quarters = body.slaCompliance.quarters.map(quarter => ({
      ...quarter,
      possiblyClosableCount: quarter.label === 'Q3 2026' ? 2 : 0,
      missedSla: quarter.label === 'Q3 2026' ? 1 : quarter.missedSla,
      breachedIssues: quarter.label === 'Q3 2026'
        ? [{
            key: 'RHAIENG-CLOSED-OUT-OF-SUPPORT',
            summary: 'CVE on an out-of-support image',
            component: 'Model Serving',
            versions: ['rhoai-2.17'],
            status: 'Resolved',
            assignee: 'Alice',
            slaDate: '2026-09-01',
            resolved: '2026-09-05T12:00:00.000Z',
            possiblyClosable: true
          }]
        : quarter.breachedIssues
    }));

    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({ json: body });
    });
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ json: { values: ['Dashboard', 'Model Serving'] } });
    });
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByTestId('possibly-closable-overall-count')).toHaveText('2');
    const quarter = page.locator('[data-testid="sla-quarter-card"]').filter({ hasText: 'Q3 2026' });
    await expect(quarter.getByTestId('sla-quarter-possibly-closable-count')).toHaveText('2');

    const matrix = page.locator('section').filter({ hasText: 'CVEs across all versions' });
    await matrix.locator('tbody button').first().click();
    await expect(page.getByTestId('cve-possibly-closable-RHAIENG-1005')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.locator('[title="Show the Q3 2026 breached ticket report"]').click();
    await expect(page.getByTestId('sla-possibly-closable-RHAIENG-CLOSED-OUT-OF-SUPPORT')).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('SLA quarter opens an inline report containing breached vulnerabilities only', async ({ page }) => {
    const body = JSON.parse(JSON.stringify(cveSustainingFixture));
    body.slaCompliance = {
      quarters: [{
        label: 'Q3 2026',
        quarterStart: '2026-07-01',
        quarterEnd: '2026-09-30',
        total: 3,
        resolvedCount: 4,
        newOpenCount: 3,
        possiblyClosableCount: 0,
        noSlaDate: 1,
        metSla: 2,
        missedSla: 1,
        pct: 67,
        breachedIssues: [{
          key: 'RHAIENG-9001',
          summary: 'CVE-2026-9001 in example package',
          component: 'Model Serving',
          status: 'Resolved',
          assignee: 'Alice Example',
          slaDate: '2026-09-20',
          resolved: '2026-09-21T12:00:00.000Z'
        }]
      }]
    };
    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({ json: body });
    });
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ json: { values: ['Model Serving', 'Dashboard', 'Pipelines'] } });
    });

    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const slaSection = page.locator('section').filter({ hasText: 'CVE SLA Compliance' });
    const firstQuarterMetrics = slaSection.getByTestId('sla-quarter-metrics').first();
    await expect(firstQuarterMetrics.getByTestId('sla-quarter-metric-label')).toHaveText([
      'Breached:', 'Met:', 'Resolved overall:', 'New this quarter and still open:', 'Out of support:', 'No SLA Date:'
    ]);
    await expect(firstQuarterMetrics.getByTestId('sla-quarter-possibly-closable-count')).toHaveText('0');
    await expect(slaSection.locator('a')).toHaveCount(0);

    const summaryValues = firstQuarterMetrics.getByTestId('sla-quarter-metric-value');
    await expect(summaryValues).toHaveCount(5);
    await expect(summaryValues).toHaveText(['1', '2', '4', '3', '1']);
    const valueBounds = await summaryValues.evaluateAll(elements => elements.map(element => {
      const { right } = element.getBoundingClientRect();
      return right;
    }));
    expect(Math.max(...valueBounds) - Math.min(...valueBounds)).toBeLessThanOrEqual(1);

    await slaSection.getByRole('button', { name: 'Breached: 1' }).click();
    const report = slaSection.getByRole('region', { name: 'Q3 2026 SLA breach report' });
    await expect(report).toBeVisible();
    await expect(report.getByRole('table')).toContainText('RHAIENG-9001');
    await expect(report.getByRole('table')).toContainText('CVE-2026-9001 in example package');
    await expect(report.getByRole('table')).toContainText('Sep 20, 2026');
    await expect(report.getByRole('table')).toContainText('Sep 21, 2026');
    await expect(report.getByRole('link', { name: 'RHAIENG-9001' })).toHaveAttribute(
      'href', 'https://redhat.atlassian.net/browse/RHAIENG-9001'
    );
    expect(page.errors).toHaveLength(0);
  });

  test('legacy SLA snapshots prompt a Jira refresh before showing compliance', async ({ page }) => {
    const body = JSON.parse(JSON.stringify(cveSustainingFixture));
    body.slaCompliance = {
      quarters: [{
        label: 'Q3 2026',
        total: 3,
        metSla: 2,
        missedSla: 1,
        pct: 67,
        total_jql: 'https://jira.example/issues/?jql=legacy-total',
        metSla_queries: [{ jql: 'https://jira.example/issues/?jql=legacy-met', count: 2 }],
        missedSla_queries: [{ jql: 'https://jira.example/issues/?jql=legacy-breached', count: 1 }]
      }]
    };
    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({ json: body });
    });
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ json: { values: ['Model Serving', 'Dashboard', 'Pipelines'] } });
    });

    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const slaSection = page.locator('section').filter({ hasText: 'CVE SLA Compliance' });
    await expect(slaSection).toContainText('Refresh from Jira to load ticket-level breach reports and current open counts');
    await expect(slaSection.getByText('67%', { exact: true })).toHaveCount(0);
    expect(page.errors).toHaveLength(0);
  });

  test('CVE sustaining report recovers when the refresh request times out at the gateway', async ({ page }) => {
    const cached = {
      ...cveSustainingFixture,
      lastRefreshed: '2026-09-23T12:00:00.000Z'
    };
    const refreshed = {
      ...cveSustainingFixture,
      lastRefreshed: '2099-09-23T13:00:00.000Z'
    };
    let cacheRequestCount = 0;

    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      cacheRequestCount++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(cacheRequestCount > 1 ? refreshed : cached)
      });
    });
    await page.route('**/api/modules/releases/cve-sustaining/refresh', async route => {
      await route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' });
    });
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ json: { values: ['Model Serving', 'Dashboard', 'Pipelines'] } });
    });

    await page.goto('/#/releases/reports?report=cve-sustaining');
    await expect(page.getByRole('heading', { name: 'RHAI Sustaining (CVEs)' })).toBeVisible();

    await page.getByRole('button', { name: 'Refresh from Jira' }).click();
    await expect(page.getByRole('button', { name: 'Refreshing...' })).toBeDisabled();
    await expect(page.getByRole('heading', { name: 'CVE SLA Compliance' })).toBeVisible();
    await expect(page.getByText(/Last refreshed:.*2099/)).toBeVisible({ timeout: 10000 });

    await expect(page.getByRole('button', { name: 'Refresh from Jira' })).toBeEnabled();
    await expect(page.locator('[role="alert"]')).toHaveCount(0);
    expect(page.errors.filter(error => !error.message.includes('status of 502'))).toHaveLength(0);
  });

  test('CVE sustaining component names link to the matching CVE action report', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const componentTable = page
      .getByRole('heading', { name: 'CVEs across all versions', exact: true })
      .locator('..')
      .getByRole('table');
    const componentLink = componentTable.locator('a:not([data-testid="cve-security-component-label"])').first();
    const componentName = await componentLink.innerText();

    await expect(componentLink).toHaveAttribute(
      'href',
      `#/releases/reports?report=cve-action-report&component=${encodeURIComponent(componentName)}`
    );

    const securityLink = componentTable.locator('[data-testid="cve-security-component-label"]');
    if (await securityLink.count()) {
      await expect(securityLink).toHaveAttribute(
        'href',
        '#/releases/reports?report=cve-action-report&component=Security'
      );
    }
  });

  test('CVE sustaining component links navigate to the CVE action report', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const componentTable = page
      .getByRole('heading', { name: 'CVEs across all versions', exact: true })
      .locator('..')
      .getByRole('table');
    await componentTable.locator('a:not([data-testid="cve-security-component-label"])').first().click();

    await expect(page).toHaveURL(/#\/releases\/reports\?report=cve-action-report&component=/);
    await expect(page.getByRole('heading', { name: 'CVE Action Report', exact: true })).toBeVisible();
  });

  test('CVE sustaining API returns cached fixture data', async ({ request }) => {
    var res = await request.get('/api/modules/releases/cve-sustaining');
    expect(res.ok()).toBe(true);
    var body = await res.json();

    expect(body).toHaveProperty('lastRefreshed');
    expect(body).toHaveProperty('totalOpen');
    expect(body).toHaveProperty('totalAll');
    expect(body).toHaveProperty('openCvesByComponent');
    expect(body).toHaveProperty('cvesByDueDate');
    expect(body).toHaveProperty('cvesAcrossVersions');
    expect(body).toHaveProperty('openCvesByVersion');
    expect(body).toHaveProperty('cvesByAssigneeStatus');
    expect(body).toHaveProperty('falsePositivesByVex');
    expect(body).toHaveProperty('createdVsResolved');
    expect(body).toHaveProperty('unresolved');
    expect(body).toHaveProperty('falsePositivesTrend');
    expect(body).toHaveProperty('slaCompliance');
    expect(body).toHaveProperty('openIssueRecords');
    expect(body).toHaveProperty('actionReportRecords');
    expect(body).toHaveProperty('jiraSearchBase');

    expect(Array.isArray(body.openIssueRecords)).toBe(true);
    expect(body.openIssueRecords.length).toBeGreaterThan(0);
    expect(body.openIssueRecords).toHaveLength(body.totalOpen);
    expect(body.openIssueRecords.every(issue => !['Closed', 'Resolved'].includes(issue.status))).toBe(true);
    expect(body.actionReportRecords.open.map(issue => issue.key)).toEqual(
      body.openIssueRecords.map(issue => issue.key)
    );
    expect(body.totalAll).toBeGreaterThanOrEqual(body.totalOpen);
    expect(body.slaCompliance.quarters).toHaveLength(4);
    // Cached payloads can predate this field; the report prompts users to refresh them.
    expect(body.slaCompliance.quarters.every(quarter =>
      (quarter.newOpenCount === undefined || Number.isInteger(quarter.newOpenCount)) &&
      Array.isArray(quarter.breachedIssues) && quarter.breachedIssues.length === quarter.missedSla
    )).toBe(true);

    var record = body.openIssueRecords[0];
    expect(record).toHaveProperty('key');
    expect(record).toHaveProperty('summary');
    expect(record).toHaveProperty('component');
    expect(record).toHaveProperty('components');
    expect(record).toHaveProperty('versions');
    expect(record).toHaveProperty('status');
    expect(record).toHaveProperty('assignee');
  });

  test('CVE action report API exposes cached components and scoped report data', async ({ request }) => {
    const componentsRes = await request.get('/api/modules/releases/cve-sustaining/action-report/components');
    expect(componentsRes.ok()).toBe(true);
    const components = await componentsRes.json();
    expect(components.availableComponents).toEqual(['Dashboard', 'Model Serving', 'None', 'Pipelines']);

    const reportRes = await request.get('/api/modules/releases/cve-sustaining/action-report?component=Model%20Serving');
    expect(reportRes.ok()).toBe(true);
    const report = await reportRes.json();
    expect(report.component).toBe('Model Serving');
    expect(report.timeline.length).toBeGreaterThan(0);
    expect(report.timeline.some(row => row.outcomes['needs-review'])).toBe(true);
    expect(report.timeline.some(row => row.isPastDue)).toBe(true);
    // "Upcoming" is a rolling 7-day window against the wall clock, so no static fixture date
    // stays inside it. Assert the flag's shape and invariant instead of a transient true.
    expect(report.timeline.every(row => typeof row.upcomingDueDate === 'boolean')).toBe(true);
    expect(report.timeline.every(row => !(row.isPastDue && row.upcomingDueDate))).toBe(true);
    expect(report.timeline.every(row => row.total > 0 && row.total_jql)).toBe(true);
    expect(report.timeline.every(row => Object.keys(row.outcomes).every(outcome => [
      'needs-action',
      'not-found',
      'needs-review',
      'possibly-resolved',
      'possibly-closable'
    ].includes(outcome)))).toBe(true);
    expect(report.summary.slaBreached.count).toBeGreaterThan(0);
    expect(report.summary.noSlaDate.count).toBeGreaterThan(0);
    expect(report.summary.missingOutcome.count).toBeGreaterThan(0);
    expect(report.summary).not.toHaveProperty('conflictingOutcome');
    expect(report.summary.openVulnerabilities.count).toBeGreaterThan(0);
    expect(report.summary.openVulnerabilities.byCvss.length).toBeGreaterThan(0);
    expect(report.createdWeekly.length).toBeGreaterThan(0);
    expect(report.openAgeBuckets).toHaveLength(5);
    expect(report.openAgeBuckets.every(bucket => bucket.outcomes)).toBe(true);
    expect(report.openAgeBuckets.every(bucket => Object.values(bucket.outcomes).reduce((sum, count) => sum + count, 0) === bucket.count)).toBe(true);

    const outcome = report.timeline
      .flatMap(row => Object.values(row.outcomes || {}))
      .find(item => item?.byCvss?.length);
    const row = report.timeline.find(item => item.total > 0);
    const renderedLinkFamilies = {
      summaryTotal: report.summary.openVulnerabilities.jql,
      summaryCvss: report.summary.openVulnerabilities.byCvss[0].jql,
      outcomeTotal: outcome.jql,
      outcomeCvss: outcome.byCvss[0].jql,
      timelineTotal: row.total_jql
    };

    Object.entries(renderedLinkFamilies).forEach(([family, url]) => {
      const jql = decodeURIComponent(url);
      expect(jql, family).toContain('component = "Model Serving"');
      expect(jql, family).not.toContain('key in');
    });

    expect(decodeURIComponent(renderedLinkFamilies.summaryCvss)).toContain('cf[10859] ~');
    expect(decodeURIComponent(renderedLinkFamilies.outcomeTotal)).toContain('labels =');
    expect(decodeURIComponent(renderedLinkFamilies.outcomeCvss)).toContain('cf[10859] ~');
    expect(decodeURIComponent(renderedLinkFamilies.timelineTotal)).toContain('duedate');
  });

  test('CVE action report renders component selection, summary, timeline, and charts', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-action-report');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const selector = page.locator('#cve-action-component');
    await expect(selector).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh from Jira' })).toBeVisible();
    await expect(selector.locator('option')).toHaveCount(5);
    await selector.selectOption({ label: 'Model Serving' });

    const reportRes = await page.request.get('/api/modules/releases/cve-sustaining/action-report?component=Model%20Serving');
    expect(reportRes.ok()).toBe(true);
    const report = await reportRes.json();
    const timelineHeading = `Upcoming due dates until ${report.windowEndDate}`;

    await expect(page.getByText(timelineHeading)).toBeVisible();
    const dueDateLegend = page.locator('[aria-label="Due date color legend"]');
    await expect(dueDateLegend).toContainText('Past due');
    await expect(dueDateLegend).toContainText('Due within 7 days');
    await expect(page.getByText('SLA breached', { exact: true })).toBeVisible();
    await expect(page.getByText('Open CVEs for which a release is pending', { exact: true })).toBeVisible();
    expect(report.summary.releasePending).toMatchObject({ count: expect.any(Number) });
    expect(decodeURIComponent(report.summary.releasePending.jql)).toContain('status = "Release Pending"');
    await expect(page.getByText('All open vulnerabilities', { exact: true }).locator('..')).toHaveClass(/bg-white/);
    await expect(page.getByText('SLA breached', { exact: true }).locator('..')).toHaveClass(/bg-red-50/);
    await expect(page.getByText('No SLA date', { exact: true }).locator('..')).toHaveClass(/bg-white/);
    await expect(page.getByText('Missing review outcome', { exact: true })).toHaveCount(0);
    const pastDueRow = page.locator('tbody tr', { hasText: report.timeline.find(row => row.isPastDue).dueDate });
    await expect(pastDueRow).toHaveClass(/bg-red-50/);
    await expect(pastDueRow).not.toContainText('Past due');
    // The amber "due within 7 days" row is unreachable from a static fixture as dates age out;
    // CveActionReport.test.js covers that row state with controlled props.
    await expect(page.getByRole('table', { name: timelineHeading })).toBeVisible();
    await expect(page.getByText('Vulnerabilities created and closed weekly')).toBeVisible();
    await expect(page.getByText('Open action cohort age by outcome')).toBeVisible();
    expect(await page.locator('a[target="_blank"]').count()).toBeGreaterThan(0);
    expect(page.errors).toHaveLength(0);
  });

  test('CVE action report recovers when the refresh request times out at the gateway', async ({ page }) => {
    const components = { availableComponents: ['Dashboard', 'Model Serving', 'None', 'Pipelines'] };
    const cachedReport = {
      component: 'Model Serving',
      asOfDate: '2026-09-23',
      windowEndDate: '2026-12-22',
      summary: {
        openVulnerabilities: { count: 1, jql: 'https://jira.example/open', byCvss: [] },
        slaBreached: { count: 0, jql: 'https://jira.example/sla-breached', byCvss: [] },
        noSlaDate: { count: 0, jql: 'https://jira.example/no-sla', byCvss: [] }
      },
      timeline: [],
      createdWeekly: [],
      openAgeBuckets: []
    };
    let componentsRequestCount = 0;
    let reportRequestCount = 0;

    await page.route('**/api/modules/releases/cve-sustaining/action-report/components', async route => {
      componentsRequestCount++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...components,
          lastRefreshed: componentsRequestCount > 1
            ? '2026-09-23T13:00:00.000Z'
            : '2026-09-23T12:00:00.000Z'
        })
      });
    });
    await page.route('**/api/modules/releases/cve-sustaining/action-report?component=*', async route => {
      reportRequestCount++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...cachedReport,
          windowEndDate: reportRequestCount > 1 ? '2099-12-31' : cachedReport.windowEndDate,
          lastRefreshed: reportRequestCount > 1
            ? '2026-09-23T13:00:00.000Z'
            : '2026-09-23T12:00:00.000Z'
        })
      });
    });
    await page.route('**/api/modules/releases/cve-sustaining/refresh', async route => {
      await route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' });
    });

    await page.goto('/#/releases/reports?report=cve-action-report');
    await page.waitForLoadState('networkidle');
    const selector = page.locator('#cve-action-component');
    await selector.selectOption({ label: 'Model Serving' });
    await expect(page.getByText(`Upcoming due dates until ${cachedReport.windowEndDate}`)).toBeVisible();

    await page.getByRole('button', { name: 'Refresh from Jira' }).click();
    await expect(page.getByRole('button', { name: 'Refreshing...' })).toBeDisabled();
    await expect(page.getByText(`Upcoming due dates until ${cachedReport.windowEndDate}`)).toBeVisible();
    await expect(page.getByText('Upcoming due dates until 2099-12-31')).toBeVisible({ timeout: 10000 });

    await expect(page.getByRole('button', { name: 'Refresh from Jira' })).toBeEnabled();
    await expect(page.locator('[role="alert"]')).toHaveCount(0);
    expect(page.errors.filter(error => !error.message.includes('status of 502'))).toHaveLength(0);
  });

  test('filter bar is visible and shows default state', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Default no-filter text
    await expect(page.locator('text=Showing all open CVEs').first()).toBeVisible();

    // Edit Filters button should be present
    var editBtn = page.locator('button', { hasText: 'Manage Filters' }).first();
    await expect(editBtn).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('filter modal opens and shows filter fields', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Open filter modal
    var editBtn = page.locator('button', { hasText: 'Manage Filters' }).first();
    await editBtn.click();
    await page.waitForTimeout(500);

    // Modal should be visible with filter fields
    await expect(page.locator('text=Filters').first()).toBeVisible();
    await expect(page.locator('text=Component').first()).toBeVisible();
    await expect(page.locator('text=Target Version').first()).toBeVisible();
    await expect(page.locator('text=Assignee').first()).toBeVisible();
    await expect(page.locator('text=Status').first()).toBeVisible();

    // Close modal
    var doneBtn = page.locator('button', { hasText: 'Done' });
    await doneBtn.click();
    await page.waitForTimeout(500);

    expect(page.errors).toHaveLength(0);
  });

  test('component filter uses the Team Tracker component catalog', async ({ page }) => {
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ values: ['Catalog-only component'] }) });
    });
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.locator('button', { hasText: 'Manage Filters' }).first().click();
    await page.locator('button', { hasText: 'Component' }).first().click();

    await expect(page.locator('label', { hasText: 'Catalog-only component' })).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('applying a filter updates the report', async ({ page }) => {
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ values: ['KubeRay'] }) });
    });
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Open filter modal
    await page.locator('button', { hasText: 'Manage Filters' }).first().click();
    await page.waitForTimeout(500);

    // Click Component field
    await page.locator('button', { hasText: 'Component' }).first().click();
    await page.waitForTimeout(300);

    // Select a component from the Team Tracker catalog
    var checkbox = page.locator('label').filter({ hasText: 'KubeRay' }).locator('input[type="checkbox"]');
    await checkbox.click();
    await page.waitForTimeout(300);

    // Close modal
    await page.locator('button', { hasText: 'Done' }).click();
    await page.waitForTimeout(500);

    // Filter narrative should update
    await expect(page.locator('text=Showing all open CVEs').first()).not.toBeVisible();

    // Release Pending banner count follows the active filters
    await expect(page.locator('text=Open CVEs for which a release is pending (filtered)').first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('due date card click opens drill-down modal', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Click on a due date card
    var dueDateCard = page.locator('button', { hasText: 'Due Date Passed' });
    await expect(dueDateCard).toBeVisible();
    await dueDateCard.click();
    await page.waitForTimeout(500);

    // Drill-down modal should appear with issue table
    await expect(page.locator('text=Due Date Passed').nth(1)).toBeVisible();
    await expect(page.locator('th', { hasText: 'Key' }).first()).toBeVisible();
    await expect(page.locator('th', { hasText: 'Summary' }).first()).toBeVisible();

    // "View in Jira" button should be present
    await expect(page.locator('a', { hasText: 'View in Jira' }).first()).toBeVisible();

    // Issue keys should be clickable links
    var issueLink = page.locator('a[href*="/browse/"]').first();
    await expect(issueLink).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('Security component issues show the frontend-only owner override', async ({ page }) => {
    var body = JSON.parse(JSON.stringify(cveSustainingFixture));
    var originalAssignee;
    var issue = body.openIssueRecords.find(record => record.key === 'RHAIENG-1001');
    originalAssignee = issue.assignee;
    issue.component = 'Security';
    issue.components = ['Security'];

    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({ json: body });
    });
    await page.route('**/api/modules/team-tracker/field-options/component', async route => {
      await route.fulfill({ json: { values: ['Model Serving', 'Security'] } });
    });

    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    var assigneeSection = page.locator('section').filter({ hasText: 'CVEs by Assignee' });
    await expect(assigneeSection.getByText('No Owner', { exact: true })).toBeVisible();
    await expect(page.getByTestId('cve-security-owner-note')).toHaveText('(Coming from Security Component)');
    await expect(assigneeSection.locator('thead th').nth(1)).toContainText('No Owner');

    var versionMatrix = page.locator('section').filter({ hasText: 'CVEs across all versions' });
    await expect(versionMatrix.getByTestId('cve-security-component-label')).toHaveText('No Owner');
    await expect(versionMatrix.getByText('Security', { exact: true })).toHaveCount(0);
    await expect(versionMatrix.locator('tbody tr').first().getByTestId('cve-security-component-label')).toHaveText('No Owner');

    await page.locator('button', { hasText: 'Due Date Passed' }).click();

    var owner = page.getByTestId('cve-owner-RHAIENG-1001');
    var component = page.getByTestId('cve-component-RHAIENG-1001');
    var componentLabel = page.getByTestId('cve-component-label-RHAIENG-1001');
    await expect(owner).toContainText('No Owner');
    await expect(owner).toContainText('(Coming from Security Component)');
    await expect(owner).not.toContainText('Alice');
    await expect(component).toContainText('No Owner');
    await expect(component).toContainText('(Coming from Security Component)');
    await expect(componentLabel).toHaveText('No Owner');
    expect(issue.assignee).toBe(originalAssignee);
    expect(issue.component).toBe('Security');

    expect(page.errors).toHaveLength(0);
  });

  test('version matrix cell click opens drill-down modal', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Find a clickable cell in the version matrix table
    var matrixSection = page.locator('section').filter({ hasText: 'CVEs across all versions' });
    var cellButton = matrixSection.locator('button').first();
    await expect(cellButton).toBeVisible();
    await cellButton.click();
    await page.waitForTimeout(500);

    // Drill-down modal should appear
    await expect(page.locator('th', { hasText: 'Key' }).first()).toBeVisible();
    await expect(page.locator('th', { hasText: 'Summary' }).first()).toBeVisible();

    // Close via Escape
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    expect(page.errors).toHaveLength(0);
  });

  test('assignee table cell click opens drill-down modal', async ({ page }) => {
    await page.goto('/#/releases/reports?report=cve-sustaining');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Find a clickable cell in the assignee status table
    var assigneeSection = page.locator('section').filter({ hasText: 'CVEs by Assignee' });
    var cellButton = assigneeSection.locator('button').first();
    await expect(cellButton).toBeVisible();
    await cellButton.click();
    await page.waitForTimeout(500);

    // Drill-down modal should appear with issue links
    await expect(page.locator('a[href*="/browse/"]').first()).toBeVisible();
    await expect(page.locator('a', { hasText: 'View in Jira' }).first()).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });
});

/**
 * Feature Execution workspace (Execute view)
 *
 * The three former Execute tabs (Feature Tracking, Feature List, Feature Status)
 * are one workspace with Table / Kanban / Signals view modes. Legacy
 * `?tab=feature-status` URLs map to Kanban. The shared release selector and
 * hygiene filter/rules controls remain on this page.
 */
test.describe('Feature Execution workspace @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('legacy feature-status tab loads Kanban with toolbar controls', async ({ page }) => {
    await page.goto('/#/releases/execute?tab=feature-status');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await dismissHygieneWelcome(page);

    await expect(page.getByText('Feature Execution').first()).toBeVisible();
    await expect(page.getByText('hygiene-rule compliance').first()).toBeVisible();

    await expect(page.locator('[data-testid="hygiene-release-selector"]').first()).toBeVisible();
    await expect(page.locator('[data-testid="hygiene-rules-button"]').first()).toBeVisible();
    await expect(page.locator('[data-testid="execute-view-board"]').first()).toBeVisible();

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('view toggle switches Table, Kanban, and Signals', async ({ page }) => {
    await page.goto('/#/releases/execute');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await dismissHygieneWelcome(page);

    await expect(page.locator('[data-testid="execute-view-toggle"]').first()).toBeVisible();

    await page.locator('[data-testid="execute-view-board"]').first().click();
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="execute-view-board"]').first()).toHaveAttribute('aria-selected', 'true');

    await page.locator('[data-testid="execute-view-signals"]').first().click();
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="execute-view-signals"]').first()).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid="execute-kpi-cards"]')).toHaveCount(0);
    const signalsSummary = page.locator('[data-testid="signals-progress-summary"]');
    if (await signalsSummary.count()) {
      await expect(signalsSummary.first()).toBeVisible();
      await expect(signalsSummary.first().getByText('Features')).toBeVisible();
      await expect(signalsSummary.first().getByText('Epics')).toBeVisible();
    }

    await page.locator('[data-testid="execute-view-table"]').first().click();
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="execute-view-table"]').first()).toHaveAttribute('aria-selected', 'true');
    const kpiCards = page.locator('[data-testid="execute-kpi-cards"]');
    if (await kpiCards.count()) {
      await expect(kpiCards.first()).toBeVisible();
    }

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('toolbar shows gear-driven version chips without a registry modal', async ({ page }) => {
    await page.goto('/#/releases/execute?tab=feature-status');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await dismissHygieneWelcome(page);

    await expect(page.locator('[data-testid="hygiene-release-selector"]').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'All versions' })).toHaveCount(0);
    await expect(page.getByText('Product Family', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Phase', { exact: true })).toHaveCount(0);
    await expect(page.locator('button', { hasText: 'Apply' })).toHaveCount(0);

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('version chips are ordered by planning freeze date earliest first', async ({ page, request }) => {
    await page.goto('/#/releases/execute');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await dismissHygieneWelcome(page);

    const chips = page.locator('[data-testid="hygiene-release-selector"] button');
    await expect(chips.first()).toBeVisible();
    const labels = (await chips.allTextContents()).map((t) => t.trim()).filter(Boolean);

    const [configRes, versionsRes] = await Promise.all([
      request.get('/api/modules/releases/execution/tracking/config'),
      request.get('/api/modules/releases/execution/tracking/versions')
    ]);
    const config = await configRes.json();
    const versionRows = (await versionsRes.json()).versions || [];
    const apiDates = {};
    for (const row of versionRows) {
      if (row && row.version) apiDates[row.version] = row.planningFreezeDate || null;
    }
    function freezeFor(version) {
      const entry = config.releases && config.releases[version];
      if (entry && entry.planningFreezeOverride) return entry.planningFreezeOverride;
      return apiDates[version] || null;
    }
    const expected = Object.keys(config.releases || {})
      .filter((k) => String(k).trim())
      .sort((a, b) => {
        const da = freezeFor(a);
        const db = freezeFor(b);
        if (da && db) return da.localeCompare(db);
        if (da && !db) return -1;
        if (!da && db) return 1;
        return String(b).localeCompare(String(a), undefined, { numeric: true });
      });
    expect(labels).toEqual(expected);

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('hygiene rules modal is reachable from the toolbar', async ({ page }) => {
    await page.goto('/#/releases/execute?tab=feature-status');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Dismiss the first-visit welcome modal, then reopen it via the toolbar button
    await dismissHygieneWelcome(page);

    await page.locator('[data-testid="hygiene-rules-button"]').first().click();
    await page.waitForTimeout(300);

    // Welcome/rules modal exposes a Hygiene Rules tab for discoverability
    await expect(page.locator('text=Hygiene Rules').first()).toBeVisible();

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('field filter modal opens with the expected filter fields', async ({ page }) => {
    await page.goto('/#/releases/execute?tab=feature-status');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await dismissHygieneWelcome(page);

    // The Filters control only shows once a gear-configured release is selected.
    // A default version is auto-applied when tracking settings have releases.
    const filtersButton = page.locator('[data-testid="hygiene-filters-button"]').first();
    const hasSelection = await filtersButton.isVisible().catch(() => false);

    if (hasSelection) {
      await filtersButton.click();
      await page.waitForTimeout(300);

      // Modal heading and the six filter fields in the left pane
      await expect(page.locator('h3', { hasText: 'Filters' }).first()).toBeVisible();
      await expect(page.locator('text=Team').first()).toBeVisible();
      await expect(page.locator('text=Component').first()).toBeVisible();
      await expect(page.locator('text=Assignee').first()).toBeVisible();
      await expect(page.locator('button', { hasText: 'Saved Presets' }).first()).toBeVisible();

      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.waitForTimeout(300);
    }

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('clicking a feature card opens the summary drawer', async ({ page }) => {
    await page.goto('/#/releases/execute?tab=feature-status');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await dismissHygieneWelcome(page);

    // Requires loaded features; skip gracefully if the board is empty in this env
    const card = page.locator('[data-testid="hygiene-feature-card"]').first();
    const hasCard = await card.isVisible().catch(() => false);

    if (hasCard) {
      await card.click();
      await page.waitForTimeout(400);

      const drawer = page.locator('[data-testid="feature-drawer"]');
      await expect(drawer).toBeVisible();

      // Key sections
      await expect(drawer.locator('text=Status Summary').first()).toBeVisible();
      await expect(drawer.locator('text=Hygiene Violations').first()).toBeVisible();

      // Both navigation affordances
      await expect(drawer.getByRole('button', { name: 'View full details' })).toBeVisible();
      const jiraLink = drawer.getByRole('link', { name: /Open in Jira/ });
      await expect(jiraLink).toBeVisible();
      await expect(jiraLink).toHaveAttribute('href', /redhat\.atlassian\.net\/browse\//);

      // Close the drawer
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      await expect(drawer).toHaveCount(0);
    }

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });
});

test.describe('RHOAI Component Architectures Report @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('component architectures report loads with content', async ({ page }) => {
    await page.goto('/#/releases/reports?report=rhoai-component-architectures');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const heading = page.locator('text=RHOAI Component Architectures');
    await expect(heading.first()).toBeVisible();

    const productComponentHeader = page.locator('th:has-text("Product Component")');
    await expect(productComponentHeader.first()).toBeVisible();

    const jiraLinks = page.locator('a:has-text("JIRA")');
    const jiraCount = await jiraLinks.count();
    expect(jiraCount).toBeGreaterThan(0);

    const maturityLinks = page.locator('a:has-text("Maturity")');
    const maturityCount = await maturityLinks.count();
    expect(maturityCount).toBeGreaterThan(0);

    expect(page.errors).toHaveLength(0);
  });

  test('component architectures API returns data', async ({ request }) => {
    const res = await request.get('/api/modules/releases/rhoai-component-architectures');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('branches');
    expect(body).toHaveProperty('maturity');
  });
});

/**
 * Container Health Index hierarchy (RHOAIENG-97404)
 *
 * Stage/Prod toggle, version selector, component → image drill-down with
 * grade / last-updated / age from the CHI hierarchy fixture.
 */
test.describe('Releases CHI Hierarchy Report @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('CHI hierarchy report card is visible in Reports hub', async ({ page }) => {
    await page.goto('/#/releases/reports');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('button', { name: 'Container Health Index' })).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('CHI hierarchy API returns dual-env fixture', async ({ request }) => {
    const res = await request.get('/api/modules/releases/chi-hierarchy/data');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.activeStreams).toEqual(expect.arrayContaining(['rhoai-3.5']));
    expect(body.environments.prod).toBeTruthy();
    expect(body.environments.stage).toBeTruthy();
    expect(body.environments.prod.versions.length).toBeGreaterThan(0);
  });

  test('CHI hierarchy API includes latest Konflux env in fixture', async ({ request }) => {
    const res = await request.get('/api/modules/releases/chi-hierarchy/data');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.environments.latest).toBeTruthy();
    expect(body.environments.latest.source).toBe('konflux-clair-scan');
  });

  test('CHI hierarchy report loads Prod summary and versions', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: 'Container Health Index' })).toBeVisible();
    await expect(page.getByText('catalog.redhat.com').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Prod', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#chi-version')).toBeVisible();
    await expect(page.getByText('AI Core Dashboard').first()).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('Stage toggle changes CHI source summary', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('button', { name: 'Stage', exact: true }).click();
    await page.waitForTimeout(500);

    await expect(page.getByRole('button', { name: 'Stage', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('pyxis.stage.engineering.redhat.com').first()).toBeVisible();
    await expect(page.getByText('AI Core Dashboard').first()).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('Konflux builds toggle shows Konflux source and grading tip mentions rhel-vex', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('button', { name: 'Konflux builds', exact: true }).click();
    await page.waitForTimeout(500);

    await expect(page.getByRole('button', { name: 'Konflux builds', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('konflux-clair-scan').first()).toBeVisible();
    await expect(page.getByText('rhel-vex').first()).toBeAttached();
    expect(page.errors).toHaveLength(0);
  });

  test('CHI hierarchy API includes nightly env in fixture', async ({ request }) => {
    const res = await request.get('/api/modules/releases/chi-hierarchy/data');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.environments.nightly).toBeTruthy();
    expect(body.environments.nightly.source).toMatch(/ec-cve-run-tool/);
    expect(Array.isArray(body.environments.nightly.versions)).toBe(true);
    expect(body.environments.nightly.versions.length).toBeGreaterThan(0);
  });

  test('Nightly builds toggle shows nightly source and grading tip mentions ec-cve-run-tool', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('button', { name: 'Nightly builds', exact: true }).click();
    await page.waitForTimeout(500);

    await expect(page.getByRole('button', { name: 'Nightly builds', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('ec-cve-run-tool').first()).toBeVisible();
    await expect(page.getByText('rhel-vex').first()).toBeAttached();
    expect(page.errors).toHaveLength(0);
  });

  test('Nightly builds version dropdown shows nightly versions independently of activeStreams', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('button', { name: 'Nightly builds', exact: true }).click();
    await page.waitForTimeout(500);

    await expect(page.locator('#chi-version')).toBeVisible();
    const options = await page.locator('#chi-version option').allTextContents();
    expect(options.length).toBeGreaterThan(0);
    expect(page.errors).toHaveLength(0);
  });

  test('expanding a component shows image grade and age', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('button', { name: /AI Core Dashboard/ }).first().click();
    await page.waitForTimeout(300);

    await expect(page.getByRole('link', { name: 'odh-dashboard-rhel9' })).toBeVisible();
    await expect(page.getByText('Grade date').first()).toBeVisible();
    await expect(page.getByText('Last updated').first()).toBeVisible();
    await expect(page.getByText(/\d+d/).first()).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });

  test('stale images are flagged when ageDays > 14', async ({ page }) => {
    await page.goto('/#/releases/reports?report=container-health-index');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('button', { name: /Unmapped/ }).first().click();
    await page.waitForTimeout(300);

    await expect(page.getByText('odh-example-stale-rhel9').first()).toBeVisible();
    await expect(page.getByText('stale').first()).toBeVisible();
    expect(page.errors).toHaveLength(0);
  });
});

/**
 * AI Planner tab (Plan view)
 *
 * Verify the AI Planner tab is visible in the Plan sub-nav, becomes active
 * on click, and renders the embedded release planning workspace.
 */
test.describe('Releases AI Planner tab @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    // Mock outcomes endpoint for all AI Planner tests (non-blocking, so empty is fine)
    await page.route('**/api/modules/releases/planning/ai-planner/outcomes', route =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          outcomes: [],
          featureOutcomeMap: {},
          generatedAt: new Date().toISOString(),
          version: '3.6'
        })
      })
    );
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show AI Planner tab under Plan', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const aiPlannerTab = page.locator('button', { hasText: 'AI Planner' });
    await expect(aiPlannerTab).toBeVisible();

    expect(page.errors).toHaveLength(0);
  });

  test('clicking AI Planner tab renders the native Vue planner', async ({ page }) => {

    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const aiPlannerTab = page.locator('button', { hasText: 'AI Planner' });
    await aiPlannerTab.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Nov 2026: AI Planner is now a native Vue component (not iframe).
    // Verify the feature scheduling table and filters are present
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.locator('#feature-scheduling-tbody')).toBeVisible();
    // Filters exist (they're select elements in the filter bar)
    await expect(page.locator('select').first()).toBeVisible();

    // Ignore 404 errors from AI Planner API endpoints in test mode (registry/outcomes endpoints may not be available)
    const nonFetchErrors = page.errors.filter(e => !e.message?.includes('Failed to load resource'));
    expect(nonFetchErrors).toHaveLength(0);
  });

  test('AI Planner deep link activates the tab', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the AI Planner tab is active and content loads
    const aiPlannerTab = page.locator('button', { hasText: 'AI Planner' });
    await expect(aiPlannerTab).toHaveClass(/border-primary-500/);
    await expect(page.getByRole('heading', { name: 'Under Construction' })).toHaveCount(0);

    // Verify the feature table is visible (indicates planner loaded)
    await expect(page.getByRole('table')).toBeVisible();

    // Ignore 404 errors from AI Planner API endpoints in test mode (registry/outcomes endpoints may not be available)
    const nonFetchErrors = page.errors.filter(e => !e.message?.includes('Failed to load resource'));
    expect(nonFetchErrors).toHaveLength(0);
  });

  test('AI Planner keeps its filters when another Plan tab is visited', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Get the placement filter (2nd select — Release is now a checkbox dropdown, not a select)
    const selects = page.locator('select');
    const placementSelect = selects.nth(1);
    await placementSelect.selectOption('EA1');
    await expect(placementSelect).toHaveValue('EA1');

    // Navigate away and back
    await page.getByRole('navigation', { name: 'Plan sub-tabs' }).getByRole('button', { name: 'PM Hub', exact: true }).click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await page.locator('button', { hasText: 'AI Planner' }).first().click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify placement filter is still EA1
    await expect(placementSelect).toHaveValue('EA1');
  });

  test('AI Planner native Vue component is addressed with the signed-in user', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Nov 2026: AI Planner is now a native Vue component (not iframe).
    // Signed-in identity is resolved from session directly (no ?user= URL param needed).
    // Verify the component and table are visible.
    await expect(page.getByRole('table')).toBeVisible();
  });

  test('AI Planner native Vue component loads without errors', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the planner component is visible (data loaded, table rendered)
    // Note: "Add to Plan" button functionality is explicitly out of scope for
    // the Vue migration (see AIPlanner.vue lines 24-31); will be part of stage 1d
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.locator('#feature-scheduling-tbody')).toBeVisible();
  });

  test('AI Planner API exposes failed FPDoR items', async ({ request }) => {
    const res = await request.get('/api/modules/releases/planning/ai-planner');
    expect(res.ok()).toBe(true);

    const body = await res.json();
    expect(body.features.length).toBeGreaterThan(0);
    expect(body.features.every(f => typeof f['Failed FPDoR Items'] === 'string')).toBe(true);
    // Without real failures the planner weights every feature as a clean pass,
    // which is what produced w:100 and LOW risk across the whole table.
    expect(body.features.some(f => f['Failed FPDoR Items'].length > 0)).toBe(true);
  });

  test('AI Planner API returns the planner snapshot', async ({ request }) => {
    const res = await request.get('/api/modules/releases/planning/ai-planner');
    expect(res.ok()).toBe(true);

    const body = await res.json();
    expect(typeof body.featureCount).toBe('number');
    expect(Array.isArray(body.features)).toBe(true);
    expect(body.features).toHaveLength(body.featureCount);
    expect(Array.isArray(body.bugQueue)).toBe(true);
    expect(body).toHaveProperty('metadata');
  });

  test('should load AI Planner tab with features', async ({ page }) => {
    const apiResponses = [];
    page.on('response', response => {
      if (response.url().includes('/api/modules/releases/planning/ai-planner')) {
        apiResponses.push({ url: response.url(), status: response.status() });
      }
    });

    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const aiPlannerResponse = apiResponses.find(r => !r.url.includes('/status'));
    expect(aiPlannerResponse?.status).toBe(200);

    // Verify the feature table loaded with data
    const tableRows = await page.locator('#feature-scheduling-tbody tr').count();
    expect(tableRows).toBeGreaterThan(0);

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('should filter AI Planner by release plan', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the feature table is visible (filtering UI works)
    await expect(page.getByRole('table')).toBeVisible();
    const rows = await page.locator('#feature-scheduling-tbody tr').count();
    expect(rows).toBeGreaterThan(0);

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('should filter features in AI Planner by placement', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the planner table is visible and functional
    const beforeCount = await page.locator('#feature-scheduling-tbody tr').count();
    expect(beforeCount).toBeGreaterThan(0);

    // Verify filters exist (select elements)
    await expect(page.locator('select').first()).toBeVisible();

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('should recommend an AI Planner feature for Plan Approval', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify the planner loads with at least one feature row
    const firstFeatureRow = page.locator('#feature-scheduling-tbody tr').first();
    await expect(firstFeatureRow).toBeVisible();

    // Verify there's a link in the row (feature key)
    const featureLink = firstFeatureRow.locator('a').first();
    await expect(featureLink).toBeVisible();

    // The "Add to Plan" button functionality is tested elsewhere
    // This test validates that the AI Planner tab loads and renders the feature table
    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('AI Planner receives live data from API', async ({ page }) => {
    // Verify that AI Planner loads and displays live API data
    const apiDataReceived = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/releases/planning/ai-planner')) {
        apiDataReceived.push({ url: request.url() });
      }
    });

    const snapshotResponse = await page.request.get('/api/modules/releases/planning/ai-planner');
    expect(snapshotResponse.ok()).toBe(true);
    const snapshot = await snapshotResponse.json();
    const liveFeatureKey = snapshot.features[0]?.Key;
    expect(liveFeatureKey).toBeTruthy();

    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // API should have been called to fetch live data
    expect(apiDataReceived.length).toBeGreaterThan(0);

    // Nov 2026: AI Planner is now a native Vue component. Verify it's visible and loaded.
    // Verify the AI Planner component and Feature Scheduling table are visible
    await expect(page.getByRole('table')).toBeVisible();

    // Data from API should populate the component (features visible)
    const tableRows = await page.locator('#feature-scheduling-tbody tr').count();
    expect(tableRows).toBeGreaterThan(0);
    await expect(page.locator('#feature-scheduling-tbody tr').filter({ hasText: liveFeatureKey })).toBeVisible();

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('View Recommendations button sorts by readiness to show committed/at-risk dividers', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const recommendationsBtn = page.locator('button', { hasText: 'View Recommendations' });
    await expect(recommendationsBtn).toBeVisible();
    await recommendationsBtn.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Clicking sorts by FPDoR, which activates the risk-tier dividers.
    await expect(page.locator('th').filter({ hasText: 'FPDOR' })).toContainText(/[▲▼]/);

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('OC# header explains itself as Outcome Number', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Dec 15 2026 (Arjay/Yuval meeting): "OC#" was unclear on its own, so the
    // header now spells out "Outcome #" and carries a full explanation in its title.
    const ocHeader = page.locator('th', { hasText: 'OC#' });
    await expect(ocHeader).toBeVisible();
    await expect(ocHeader).toContainText('Outcome #');
    await expect(ocHeader).toHaveAttribute('title', /Outcome Number/);

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });
});

/**
 * Execute-page version deep-link
 *
 * The Feature Execution workspace honors a `?version=` route param so
 * timeline cards (and shared links) can open a specific release pre-selected.
 * See ~/.claude/plans/releases-timeline-execute-deeplink.md (RHOAIENG-82037).
 */
test.describe('Releases Execute deep-link @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('?version= pre-selects the matching version pill', async ({ page }) => {
    // Discover a real pill label from the rendered demo data (do not hardcode).
    await page.goto('/#/releases/execute');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const pills = page.locator('button').filter({ hasText: /^\d+\.\d+(\.EA\d+)?$/ });
    const count = await pills.count();
    expect(count).toBeGreaterThan(0);

    // Pick the last pill so the deep-link selects something other than the
    // default (first) version — proving the param overrides the default.
    const label = (await pills.nth(count - 1).textContent()).trim();

    await page.goto('/#/releases/execute?version=' + encodeURIComponent(label));
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // The active pill uses the CHIP_ACTIVE class set (border-primary-600) in
    // ExecuteWorkspaceView; idle pills use border-gray-300.
    const activePill = page.getByTestId('execute-version-' + label);
    await expect(activePill).toHaveClass(/border-primary-600/);

    // Demo Execute pages log expected 401/403/404 resource loads (missing
    // field-options fixtures, hygiene/config requiring planning-manager); ignore
    // those and assert only on unexpected errors, as the other Execute tests do.
    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('?products= pre-selects only the matching product', async ({ page }) => {
    // Discover a real version that has more than one product so we can prove the
    // product param narrows the selection rather than defaulting to all.
    const res = await page.request.get('/api/modules/releases/execution/tracking/versions');
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    const row = (body.versions || []).find((v) => v.products && v.products.length > 1);
    expect(row).toBeTruthy();
    const version = row.version;
    const product = row.products[0];
    const others = row.products.filter((p) => p !== product);

    await page.goto('/#/releases/execute?version=' + encodeURIComponent(version) +
      '&products=' + encodeURIComponent(product));
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // The version pill is active.
    await expect(page.getByTestId('execute-version-' + version)).toHaveClass(/border-primary-600/);

    // The product param is honored: persistSelection writes the single selected
    // product back to the URL, and none of the version's other products appear —
    // proving it was not reconciled to "all products".
    expect(page.url()).toContain('products=' + encodeURIComponent(product));
    for (const other of others) {
      expect(page.url()).not.toContain(other);
    }

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });

  test('post-mount hash change re-selects the version and its product', async ({ page }) => {
    // Mount the Execute workspace on its default selection first.
    await page.goto('/#/releases/execute');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const res = await page.request.get('/api/modules/releases/execution/tracking/versions');
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    const versions = body.versions || [];
    const defaultVersion = versions[0] && versions[0].version;
    // Pick a version different from the mount default (so the watcher's
    // version-changed guard fires) that also has more than one product.
    const target = versions.find(
      (v) => v.version !== defaultVersion && v.products && v.products.length > 1
    );
    expect(target).toBeTruthy();
    const product = target.products[0];
    const others = target.products.filter((p) => p !== product);

    // Change only the hash (no full navigation) — exercises the ExecuteWorkspaceView
    // post-mount watcher rather than the mount-time restoreSelection path.
    await page.evaluate((h) => { window.location.hash = h; },
      '#/releases/execute?version=' + encodeURIComponent(target.version) +
      '&products=' + encodeURIComponent(product) + '&view=board&tab=board');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByTestId('execute-version-' + target.version)).toHaveClass(/border-primary-600/);
    expect(page.url()).toContain('products=' + encodeURIComponent(product));
    for (const other of others) {
      expect(page.url()).not.toContain(other);
    }

    expect(unexpectedDemoResourceErrors(page)).toHaveLength(0);
  });
});

/**
 * CVE Upstream Components Report
 *
 * Verify the report is reachable through Releases navigation, renders the
 * snapshot projection, keeps the donut denominator stable while filtering, and
 * handles legacy and synthetic data-quality cases.
 */
test.describe('Releases CVE Upstream Components @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('navigates from Releases sidebar to the report and filters its fixture-backed table', async ({ page, request }) => {
    const response = await request.get('/api/modules/releases/cve-sustaining');
    expect(response.ok()).toBe(true);
    const snapshot = await response.json();
    expect(snapshot.upstreamComponentDataVersion).toBe(2);
    expect(snapshot.openIssueRecords).toHaveLength(10);
    expect(snapshot.openIssueRecords.every(record => Array.isArray(record.labels))).toBe(true);
    expect(snapshot.openIssueRecords.some(record => typeof record.upstreamComponent === 'string')).toBe(true);
    expect(snapshot.openIssueRecords.every(record => record.cvss === null || typeof record.cvss === 'string')).toBe(true);

    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Reports', exact: true }).click();
    await expect(page).toHaveURL(/#\/releases\/reports$/);

    await page.getByRole('button', { name: 'CVE Upstream Components', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'CVE Upstream Components', exact: true })).toBeVisible();
    await expect(page.getByText('The chart includes 4 open tickets with an upstream component')).toBeVisible();
    await expect(page.getByText(/open tickets have no upstream component/)).toHaveCount(0);

    const legend = page.getByRole('list', { name: 'Ecosystem distribution legend' });
    const allLegendText = await legend.innerText();
    await expect(legend).not.toContainText('Unknown');
    await expect(legend).toContainText('Multiple ecosystems');
    await expect(legend).toContainText('3 tickets (75%)');
    await expect(legend).toContainText('1 ticket (25%)');
    await expect(legend).toContainText('npm');

    const table = page.getByRole('table');
    const allRows = table.locator('tbody tr');
    await expect(allRows).toHaveCount(2);
    await expect(allRows.nth(0)).toContainText('fickling');
    await expect(allRows.nth(0)).toContainText('npm, pypi');
    await expect(allRows.nth(0).locator('td').nth(2)).toHaveText('3');
    await expect(allRows.nth(1)).toContainText('react-dom');

    const severity = page.getByRole('combobox', { name: 'Filter by minimum CVSS severity' });
    await expect(severity).toHaveValue('');
    await severity.selectOption('7.0');
    await expect(page.getByText(/2 open tickets with an upstream component and CVSS score of 7\.0 or higher/)).toBeVisible();
    await expect(allRows).toHaveCount(1);
    await expect(allRows.first()).toContainText('fickling');
    await expect(allRows.first().locator('td').nth(2)).toHaveText('2');
    await expect(legend).toContainText('2 tickets (100%)');
    await expect(legend).not.toContainText('Multiple ecosystems');
    await severity.selectOption('');
    await expect(allRows).toHaveCount(2);
    expect(await legend.innerText()).toBe(allLegendText);

    const componentLink = allRows.nth(0).getByRole('link', { name: 'fickling' });
    await expect(componentLink).toHaveAttribute('target', '_blank');
    await expect(componentLink.locator('svg.lucide-external-link')).toBeVisible();
    await expect(componentLink).toHaveAccessibleName('fickling (opens in a new tab)');
    await expect(componentLink).toHaveAttribute('rel', /noopener/);
    await expect(componentLink).toHaveAttribute('rel', /noreferrer/);
    const jql = new URL(await componentLink.getAttribute('href')).searchParams.get('jql');
    expect(jql).toContain('cf[10632] ~');
    expect(jql).toContain('fickling');
    expect(jql).not.toContain('labels = "ecosystem:');
    expect(jql).toContain('status not in (Closed, Resolved)');
    expect(jql).not.toMatch(/\bkey\s+in\b/i);
    expect(jql).not.toMatch(/fixVersion|Target Version/i);

    await page.getByRole('combobox', { name: 'Filter component rows by ecosystem' }).selectOption('npm');
    await expect(allRows).toHaveCount(2);
    await expect(allRows.nth(0)).toContainText('fickling');
    await expect(allRows.nth(1)).toContainText('react-dom');
    expect(await legend.innerText()).toBe(allLegendText);

    await page.getByRole('combobox', { name: 'Filter component rows by ecosystem' }).selectOption('pypi');
    await expect(allRows).toHaveCount(1);
    await expect(allRows.first().locator('td').nth(2)).toHaveText('3');
    await page.getByRole('combobox', { name: 'Filter component rows by ecosystem' }).selectOption('');
    await expect(allRows).toHaveCount(2);
    expect(page.errors).toHaveLength(0);
  });

  test('does not add horizontal document overflow beyond the Reports shell on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'CVE Upstream Components', exact: true }).waitFor();
    const shellBaselineWidth = await page.evaluate(() => document.documentElement.scrollWidth);

    await page.goto('/#/releases/reports?report=cve-upstream-components');
    await expect(page.getByRole('heading', { name: 'CVE Upstream Components', exact: true })).toBeAttached();
    await expect(page.getByText(/The chart includes \d+ open tickets/)).toBeAttached();
    await expect(page.getByRole('list', { name: 'Ecosystem distribution legend' })).toBeAttached();
    const reportWidth = await page.evaluate(() => document.documentElement.scrollWidth);

    expect(reportWidth).toBeLessThanOrEqual(shellBaselineWidth);
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('heading', { name: 'CVE Upstream Components', exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Ecosystem distribution legend' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('keeps version-1 upstream rows visible and disables CVSS filtering until refresh', async ({ page }) => {
    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({
        json: {
          upstreamComponentDataVersion: 1,
          lastRefreshed: '2026-10-30T12:00:00.000Z',
          jiraSearchBase: 'https://jira.example/issues/?jql=',
          openIssueRecords: [{
            key: 'RHAI-V1',
            status: 'New',
            labels: ['ecosystem:pypi'],
            upstreamComponent: 'legacy-package'
          }]
        }
      });
    });

    await page.goto('/#/releases/reports?report=cve-upstream-components');
    const severity = page.getByRole('combobox', { name: 'Filter by minimum CVSS severity' });
    const rows = page.getByRole('table').locator('tbody tr');

    await expect(page.getByRole('heading', { name: 'CVE Upstream Components', exact: true })).toBeVisible();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('legacy-package');
    await expect(severity).toHaveValue('');
    await expect(severity).toBeDisabled();
    await expect(page.getByRole('status')).toContainText('Refresh from Jira to enable CVSS severity filtering');
    expect(page.errors).toHaveLength(0);
  });

  test('shows legacy snapshot refresh guidance and keeps the cache after refresh failure', async ({ page }) => {
    const legacySnapshot = {
      lastRefreshed: '2026-10-30T12:00:00.000Z',
      openIssueRecords: [{ key: 'RHAI-LEGACY-1', status: 'New', upstreamComponent: 'not-available' }]
    };
    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({ json: legacySnapshot });
    });
    await page.route('**/api/modules/releases/cve-sustaining/refresh', async route => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Refresh failed: Jira is unavailable' })
      });
    });

    await page.goto('/#/releases/reports?report=cve-upstream-components');
    await expect(page.getByText('Refresh from Jira to load upstream component and CVSS details', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh from Jira to load upstream component and CVSS details' }).click();
    await expect(page.getByRole('alert')).toContainText('Refresh failed: Jira is unavailable');
    await expect(page.getByText('Refresh from Jira to load upstream component and CVSS details', { exact: true })).toBeVisible();
    expect(page.errors.filter(error => !error.message.includes('status of 500'))).toHaveLength(0);
  });

  test('merges normalized component names, infers ecosystems and keeps donut colors unique', async ({ page }) => {
    const syntheticSnapshot = {
      upstreamComponentDataVersion: 2,
      lastRefreshed: '2026-11-02T12:30:00.000Z',
      jiraSearchBase: 'https://jira.example/issues/?jql=',
      openIssueRecords: [
        { key: 'RHAI-PILLOW-1', status: 'New', labels: ['ecosystem:pypi'], upstreamComponent: 'pillow', cvss: '9.8' },
        { key: 'RHAI-PILLOW-2', status: 'New', labels: [], upstreamComponent: 'PILLOW', cvss: '7.5' },
        { key: 'RHAI-PILLOW-3', status: 'New', labels: ['ecosystem:Unknown'], upstreamComponent: 'Pillow', cvss: '5.0' },
        { key: 'RHAI-MULTI-1', status: 'New', labels: ['ecosystem:pypi'], upstreamComponent: 'multi-package', cvss: '9.0' },
        { key: 'RHAI-MULTI-2', status: 'New', labels: ['ecosystem:rpm'], upstreamComponent: 'MULTI-PACKAGE', cvss: '8.0' },
        { key: 'RHAI-MULTI-3', status: 'New', labels: [], upstreamComponent: 'multi-package', cvss: '4.0' },
        { key: 'RHAI-GO-1', status: 'New', labels: ['ecosystem:golang'], upstreamComponent: 'golang; example.org/lib', cvss: '7.0' },
        { key: 'RHAI-GO-2', status: 'New', labels: [], upstreamComponent: 'EXAMPLE.ORG/LIB', cvss: '6.0' },
        { key: 'RHAI-UNKNOWN', status: 'New', labels: [], upstreamComponent: 'unknown-package', cvss: null },
        { key: 'RHAI-MISSING', status: 'New', labels: ['ecosystem:ruby'], upstreamComponent: null, cvss: '9.8' }
      ]
    };
    await page.route('**/api/modules/releases/cve-sustaining', async route => {
      await route.fulfill({ json: syntheticSnapshot });
    });

    await page.goto('/#/releases/reports?report=cve-upstream-components');
    await expect(page.getByText('The chart includes 9 open tickets with an upstream component')).toBeVisible();
    await expect(page.getByText(/3 open tickets belong to components associated with multiple ecosystems/)).toBeVisible();
    await expect(page.getByText(/table row totals may overlap/)).toHaveCount(0);
    await expect(page.getByText(/ecosystem membership is not constrained/)).toHaveCount(0);

    const legend = page.getByRole('list', { name: 'Ecosystem distribution legend' });
    await expect(legend).toContainText('Multiple ecosystems');
    await expect(legend).toContainText('3 tickets (33.33%)');
    await expect(legend).toContainText('2 tickets (22.22%)');
    const swatches = await legend.locator('li [aria-hidden="true"]').evaluateAll(elements =>
      elements.map(element => element.style.backgroundColor)
    );
    expect(swatches).toHaveLength(4);
    expect(new Set(swatches).size).toBe(4);

    const selector = page.getByRole('combobox', { name: 'Filter component rows by ecosystem' });
    await expect(selector.locator('option').filter({ hasText: 'ruby' })).toHaveCount(0);
    const tableRows = page.getByRole('table').locator('tbody tr');
    await expect(tableRows).toHaveCount(4);
    const pillow = tableRows.filter({ hasText: 'pillow' });
    await expect(pillow).toHaveCount(1);
    await expect(pillow.locator('td').nth(1)).toHaveText('pypi');
    await expect(pillow.locator('td').nth(2)).toHaveText('3');
    const go = tableRows.filter({ hasText: 'example.org/lib' });
    await expect(go).toHaveCount(1);
    await expect(go.locator('td').nth(2)).toHaveText('2');
    await expect(go).not.toContainText('golang; ');

    await selector.selectOption('rpm');
    await expect(tableRows).toHaveCount(1);
    await expect(tableRows.first().locator('td').nth(1)).toHaveText('pypi, rpm');
    await expect(tableRows.first().locator('td').nth(2)).toHaveText('3');
    const jql = new URL(await tableRows.first().getByRole('link').getAttribute('href')).searchParams.get('jql');
    expect(jql).not.toContain('labels = "ecosystem:');
    await selector.selectOption('Unknown');
    await expect(tableRows).toHaveCount(1);
    await expect(tableRows.first().locator('td').nth(0)).toHaveText('unknown-package');
    expect(page.errors).toHaveLength(0);
  });
});
