const { test, expect } = require('@playwright/test');
const express = require('express');
const registerBuildHealthRoutes = require('../../modules/releases/server/build-health/routes');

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
      }],
      passedCases: [{
        suite: 'A user can view subscriptions and manage API keys on the Keys and Subscriptions page',
        name: 'Verify subscriptions tab and API keys',
        status: 'PASSED',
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
    expect((await post('/runs', run, 'tt_invalid')).status).toBe(401);
    expect((await post('/runs', run, 'tt_read')).status).toBe(403);
    expect((await post('/runs', { ...run, reporting: { stream: 'unknown' } })).status).toBe(400);
    expect((await post('/runs', { ...run, release: { version: 'rhoai-nightly' } })).status).toBe(400);
    expect((await post('/runs/analysis', analysis)).status).toBe(404);
    const invalid = await post('/runs', {
      ...run,
      tests: {
        ...run.tests,
        failedCases: [{ ...run.tests.failedCases[0], filePath: 123, area: 456, tags: [''] }]
      }
    });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).details).toEqual([
      'tests.failedCases[0].filePath must be a string or null (up to 512 characters)',
      'tests.failedCases[0].area must be a string or null (up to 80 characters)',
      'tests.failedCases[0].tags[0] must be a non-empty string of at most 80 characters'
    ]);
    const invalidPassed = await post('/runs', {
      ...run,
      tests: {
        ...run.tests,
        passedCases: [{ ...run.tests.passedCases[0], filePath: 123, area: 456, tags: [''] }]
      }
    });
    expect(invalidPassed.status).toBe(400);
    expect((await invalidPassed.json()).details).toEqual([
      'tests.passedCases[0].filePath must be a string or null (up to 512 characters)',
      'tests.passedCases[0].area must be a string or null (up to 80 characters)',
      'tests.passedCases[0].tags[0] must be a non-empty string of at most 80 characters'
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
    expect(stored.runs[0].tests.passedCases[0]).toMatchObject({
      filePath: 'packages/cypress/cypress/tests/e2e/maas/testApiKeys.cy.ts',
      area: 'maas',
      tags: ['@MaaS', '@Dashboard']
    });
    expect(stored.runs[0].tests.passedCasesTruncated).toBe(false);

    const updated = await post('/runs/analysis', analysis);
    expect(updated.status).toBe(200);
    expect(stored.runs[0].agentAnalysis).toMatchObject({ source: 'agent', reviewStatus: 'unverified',
      findings: [{ id: 'serving', suggestedTeam: 'Model Serving' }] });
    expect((await post('/runs', run)).status).toBe(200);
    expect(stored.runs).toHaveLength(1);
    expect(stored.runs[0].agentAnalysis.summary).toBe('Model serving failed.');

    const truncated = {
      ...run,
      jenkins: { ...jenkins, buildNumber: 3426 },
      tests: {
        ...run.tests,
        counts: { passed: 501, failed: 1, skipped: 0 },
        passedCases: Array.from({ length: 501 }, (_value, index) => ({
          suite: 'maas',
          name: `passed case ${index}`
        }))
      }
    };
    expect((await post('/runs', truncated)).status).toBe(200);
    expect(stored.runs).toHaveLength(2);
    const truncatedRun = stored.runs.find(item => item.jenkins.buildNumber === 3426);
    expect(truncatedRun.tests.passedCases).toHaveLength(500);
    expect(truncatedRun.tests.passedCases[0].status).toBe('PASSED');
    expect(truncatedRun.tests.passedCasesTruncated).toBe(true);

    const odh = { ...run, jenkins: { ...jenkins, buildNumber: 3425 }, reporting: { stream: 'odh-nightly' },
      release: { version: null }, trigger: { causes: [{ kind: 'upstream', job: 'odh/odh-tier1' }] } };
    expect((await post('/runs', odh)).status).toBe(200);
    expect(stored.runs).toHaveLength(3);
    expect(stored.runs.find(item => item.reporting.stream === 'odh-nightly').release.version).toBeNull();

    // --- GET /build-health/runs ---
    const get = (path, token = 'tt_read') => fetch(`${base}${path}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    const listRes = await get('/runs');
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.runs.length).toBe(3);
    expect(listBody.runs[0].run.completedAt >= listBody.runs[1].run.completedAt).toBe(true);

    // stream filter
    const odhOnly = await (await get('/runs?stream=odh-nightly')).json();
    expect(odhOnly.runs.every(r => r.reporting.stream === 'odh-nightly')).toBe(true);

    // days filter — runs have completedAt from October, days=1 from now excludes them
    const recentRes = await (await get('/runs?days=1')).json();
    expect(recentRes.runs.length).toBe(0);

    // without days filter, all runs are returned
    const allRes = await (await get('/runs')).json();
    expect(allRes.runs.length).toBe(3);

    // GET single run by runKey
    const singleRes = await get(`/run?key=${encodeURIComponent(stored.runs[0].runKey)}`);
    expect(singleRes.status).toBe(200);
    const singleBody = await singleRes.json();
    expect(singleBody.runKey).toBe(stored.runs[0].runKey);

    // 404 for unknown runKey
    const notFoundRes = await get('/run?key=nonexistent/job%2399');
    expect(notFoundRes.status).toBe(404);

    // 400 for missing key
    const missingKey = await get('/run');
    expect(missingKey.status).toBe(400);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test.describe('Build Health report UI @releases', () => {
  let server;
  const fixture = require('../../fixtures/releases/build-health/runs.json');

  test.beforeAll(async () => {
    const app = express();
    const router = express.Router();
    const storage = {
      async readFromStorage() { return structuredClone(fixture); },
      async writeToStorage() {}
    };
    const requireAuth = (_req, _res, next) => next();
    const requireScope = () => (_req, _res, next) => next();
    registerBuildHealthRoutes(router, { storage, requireAuth, requireScope });
    app.use('/api/modules/releases', router);
    server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
  });

  test.afterAll(async () => {
    if (server) await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  });

  function apiBase() {
    return `http://127.0.0.1:${server.address().port}`;
  }

  test('GET /runs returns fixture runs with stream filter', async () => {
    const res = await fetch(`${apiBase()}/api/modules/releases/build-health/runs`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.runs.length).toBe(fixture.runs.length);

    const odhRes = await fetch(`${apiBase()}/api/modules/releases/build-health/runs?stream=odh-nightly`);
    const odhBody = await odhRes.json();
    expect(odhBody.runs.every(r => r.reporting.stream === 'odh-nightly')).toBe(true);
    expect(odhBody.runs.length).toBeGreaterThan(0);
  });

  test('GET /run?key= returns a specific run and 404 for missing', async () => {
    const runKey = fixture.runs[0].runKey;
    const res = await fetch(`${apiBase()}/api/modules/releases/build-health/run?key=${encodeURIComponent(runKey)}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.runKey).toBe(runKey);
    expect(body.jenkins.buildUrl).toBeTruthy();

    const notFound = await fetch(`${apiBase()}/api/modules/releases/build-health/run?key=nonexistent%2Fjob%2399`);
    expect(notFound.status).toBe(404);
  });

  test('fixture run with unavailable tests has null counts', async () => {
    const unavailableRun = fixture.runs.find(r => r.tests.collectionState === 'unavailable');
    expect(unavailableRun).toBeTruthy();
    expect(unavailableRun.tests.counts).toBeNull();
  });

  test('fixture run with agent analysis has unverified status', async () => {
    const analyzed = fixture.runs.find(r => r.agentAnalysis);
    expect(analyzed).toBeTruthy();
    expect(analyzed.agentAnalysis.reviewStatus).toBe('unverified');
    expect(analyzed.agentAnalysis.findings.length).toBeGreaterThan(0);
  });

  test('fixture has runs without analysis (missing analysis state)', async () => {
    const failedNoAnalysis = fixture.runs.find(r =>
      r.run.result === 'FAILURE' && !r.agentAnalysis
    );
    expect(failedNoAnalysis).toBeTruthy();
  });

  test('each run has a valid Jenkins build URL', async () => {
    for (const run of fixture.runs) {
      expect(run.jenkins.buildUrl).toMatch(/^https:\/\//);
      expect(run.jenkins.buildUrl).toContain(String(run.jenkins.buildNumber));
    }
  });

  test('stream filter correctly separates ODH and release runs', async () => {
    const odhRes = await fetch(`${apiBase()}/api/modules/releases/build-health/runs?stream=odh-nightly`);
    const releaseRes = await fetch(`${apiBase()}/api/modules/releases/build-health/runs?stream=release`);
    const odhBody = await odhRes.json();
    const releaseBody = await releaseRes.json();

    expect(odhBody.runs.length + releaseBody.runs.length).toBeLessThanOrEqual(fixture.runs.length);
    expect(odhBody.runs.every(r => r.reporting.stream === 'odh-nightly')).toBe(true);
    expect(releaseBody.runs.every(r => r.reporting.stream === 'release')).toBe(true);
  });
});
