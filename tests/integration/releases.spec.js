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
  test('shows the empty state when no builds are published', async ({ page }) => {
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [] }
    }));

    await page.goto('/#/releases/reports?report=build-health');

    await expect(page.getByRole('heading', { name: 'No build history reported yet' })).toBeVisible();
    await expect(page.getByText('Builds will appear here after Jenkins publishes their results.')).toBeVisible();
    await expect(page.getByText('Loading build health…')).toHaveCount(0);
  });

  test('switches between ODH nightly and downstream product versions', async ({ page }) => {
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

  test('enriches failed cases with runtime dashboard ownership and responsible individuals', async () => {
    const app = express();
    const router = express.Router();
    let stored = null;
    const teamOwnership = {
      teams: [{
        name: 'Zaffre',
        ci_tags: ['MaaSCI'],
        path_patterns: ['maas/'],
        slack_handle: '@openshift-ai-dashboard-zaffre-scrum'
      }]
    };
    const teamsData = {
      teams: {
        team_123abc: {
          id: 'team_123abc',
          name: 'Zaffre',
          managers: ['jhuff', 'dgutride'],
          metadata: {
            field_pm: ['abellusc'],
            field_lead: ['aballant']
          }
        }
      }
    };
    const registryData = {
      people: {
        jhuff: { uid: 'jhuff', name: 'Jessie Kaempf', email: 'jhuff@redhat.com' },
        dgutride: { uid: 'dgutride', name: 'Dana Gutride', email: 'dgutride@redhat.com' },
        abellusc: { uid: 'abellusc', name: 'Adam Bellusci', email: 'abellusc@redhat.com' },
        aballant: { uid: 'aballant', name: 'Andrew Ballantyne', email: 'aballant@redhat.com' }
      }
    };
    const fieldDefinitions = {
      teamFields: [
        { id: 'field_pm', label: 'Product Manager', deleted: false },
        { id: 'field_lead', label: 'Engineering Lead', deleted: false }
      ]
    };
    const storage = {
      async readFromStorage(key) {
        if (key === 'releases/build-health/runs.json') return stored ? structuredClone(stored) : null;
        if (key === 'team-data/teams.json') return structuredClone(teamsData);
        if (key === 'team-data/registry.json') return structuredClone(registryData);
        if (key === 'team-data/field-definitions.json') return structuredClone(fieldDefinitions);
        return null;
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
    let fetchCount = 0;
    const fetchTeamOwnership = async () => {
      fetchCount++;
      return structuredClone(teamOwnership);
    };
    registerBuildHealthRoutes(router, { storage, requireAuth, requireScope, fetchTeamOwnership });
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
              tags: ['@MaaS', '@MaaSCI']
            }]
          }
        })
      });

      expect(response.status).toBe(200);
      expect(fetchCount).toBe(1);
      expect(stored.runs[0].tests.failedCases[0].ownership).toMatchObject({
        teamId: 'team_123abc',
        teamName: 'Zaffre',
        source: 'dashboard-team-ownership',
        confidence: 'high',
        matchedBy: 'area',
        slackHandle: '@openshift-ai-dashboard-zaffre-scrum',
        individuals: [
          { uid: 'jhuff', name: 'Jessie Kaempf', email: 'jhuff@redhat.com', role: 'manager' },
          { uid: 'dgutride', name: 'Dana Gutride', email: 'dgutride@redhat.com', role: 'manager' },
          { uid: 'abellusc', name: 'Adam Bellusci', email: 'abellusc@redhat.com', role: 'product-manager' },
          { uid: 'aballant', name: 'Andrew Ballantyne', email: 'aballant@redhat.com', role: 'engineering-lead' }
        ]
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
      expect(staleFailure.status).toBe('failing');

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

  test('navigates streams and selects recent builds with keyboard', async ({ page }) => {
    const runs = buildHealthFixture.runs.map((run, index) => ({
      ...run, run: { ...run.run, completedAt: new Date(Date.now() - (index + 1) * 60000).toISOString() }
    }));
    const odhReport = makeReport(runs, 'stream:odh-nightly', 14);
    const downstreamReport = { ...odhReport, latestRun: odhReport.recentRuns[1], recentRuns: odhReport.recentRuns.slice(1) };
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
    await expect(page.getByRole('region', { name: 'Selected build' })).toContainText(`Build #${older}`);
    await nav.getByRole('button', { name: '3.6', exact: true }).click();
    await expect(nav.getByRole('button', { name: new RegExp(`Build #${older}.*Latest`) })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Selected build' })).toContainText(`Build #${older}`);
  });

  test('shows every published ODH nightly build in the report', async ({ page }) => {
    const now = Date.now();
    const runs = buildHealthFixture.runs.map((run, index) => ({
      ...run,
      run: { ...run.run, completedAt: new Date(now - (index + 1) * 60000).toISOString() }
    }));
    const report = makeReport(runs, 'stream:odh-nightly', 14);
    await page.route(url => url.pathname.endsWith('/build-health/versions'), route => route.fulfill({
      json: { versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly', runCount: 4 }] }
    }));
    await page.route(url => url.pathname.endsWith('/build-health/report'), route => route.fulfill({ json: report }));
    await page.goto('/#/releases/reports');
    await page.getByRole('button', { name: 'Build Health' }).click();

    await expect(page.getByRole('heading', { name: 'Build health' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'How build health is measured' })).toBeVisible();
    await page.getByRole('button', { name: 'How build health is measured' }).click();
    await expect(page.getByRole('note')).toContainText('Health summarizes published builds');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'ODH nightly', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Downstream product versions' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'At least one environment is failing' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected build' })).toContainText('Build #8');
    await expect(page.getByText('50%', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open details for build #8' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open details for build #10' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open details for build #7' })).toBeVisible();
    await page.getByText('Show all 4 builds').click();
    await expect(page.getByRole('button', { name: 'Open details for build #5' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Investigate' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Open details for build #8' }).click();
    await expect(page.getByRole('dialog', { name: 'Build #8' })).toBeVisible();
    await page.getByRole('button', { name: 'Close build details' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Trend' }).click();
    await expect(page.getByRole('group', { name: /ODH nightly · build history/ })).toBeVisible();
  });

  test('keeps release history compact and explains it in an info bubble', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Build Health' }).click();
    await page.getByRole('tab', { name: 'Trend' }).click();
    await expect(page.getByRole('heading', { name: 'Daily history' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'History color legend' })).toBeVisible();
    const linkedHistory = page.getByRole('group', { name: /3\.6 · build history/ });
    await expect(linkedHistory.getByRole('button')).toHaveCount(15);
    const mixedDay = linkedHistory.getByRole('button', { name: /3 runs, 2 passed · 1 failed/ });
    await mixedDay.focus();
    await expect(mixedDay).toHaveAttribute('aria-pressed', 'true');
    await mixedDay.click();
    await expect(page.getByRole('heading', { name: 'Runs on Oct 1' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open details for build #3400' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open details for build #3401' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open details for build #3402' })).toBeVisible();
    await page.getByRole('button', { name: 'Open details for build #3401' }).click();
    await expect(page.getByRole('dialog', { name: 'Build #3401' })).toBeVisible();
    await page.getByRole('button', { name: 'Close build details' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('14d · UTC · * partial edge day · scroll for more →')).toBeVisible();
    await expect(page.getByRole('group', { name: 'History color legend' }).getByText('Unstable / aborted')).toBeVisible();
    await linkedHistory.focus();
    await linkedHistory.press('ArrowRight');
    await expect.poll(() => linkedHistory.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);

    await page.getByRole('combobox', { name: 'Window' }).selectOption('30');
    await expect(page.getByRole('heading', { name: 'Runs on Oct 1' })).toHaveCount(0);
    await expect(linkedHistory.getByRole('button')).toHaveCount(31);
    await expect(linkedHistory.getByRole('button').first()).toHaveAccessibleName(/partial UTC day/);
    await expect(linkedHistory.getByRole('button').last()).toHaveAccessibleName(/partial UTC day/);
    await expect(page.getByText('30d · UTC · * partial edge day · scroll for more →')).toBeVisible();
    await linkedHistory.focus();
    await expect(linkedHistory).toBeFocused();
    await linkedHistory.evaluate(element => { element.scrollLeft = 0; });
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
    await page.getByRole('button', { name: 'Build Health' }).click();

    await expect(page.getByRole('heading', { name: 'No recent build for 3.6' })).toBeVisible();
    await expect(page.getByLabel('No recent build for 3.6').getByText('No recent run')).toBeVisible();
    await expect(page.getByText('Build health · Stale')).toBeVisible();
    await expect(page.getByText('No builds for 3.6 in the last 14 days.')).toBeVisible();
    await page.getByTestId('environment-breakdown').locator('summary').first().click();
    await expect(page.getByText('Outside 14-day window')).toBeVisible();
  });

  test('marks mixed fresh and stale environments incomplete', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Build Health' }).click();

    await expect(page.getByRole('heading', { name: 'Health is incomplete' })).toBeVisible();
    await expect(page.getByText('Build health · Incomplete')).toBeVisible();
    await expect(page.getByText(/No recent run for AWS · last SUCCESS/)).toBeVisible();
    await page.getByTestId('environment-breakdown').locator('summary').first().click();
    await expect(page.getByText('Outside 14-day window')).toBeVisible();
  });

  test('labels an aborted latest build as needing attention', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Build Health' }).click();

    await expect(page.getByRole('heading', { name: 'At least one environment needs attention' })).toBeVisible();
    await expect(page.getByText('Build health · Needs attention')).toBeVisible();
    await expect(page.getByTestId('environment-breakdown').locator('summary svg')).toBeVisible();
    await page.getByTestId('environment-breakdown').locator('summary').first().click();
    const abortedStatus = page.getByTestId('environment-breakdown').getByText('ABORTED', { exact: true });
    await expect(abortedStatus).toBeVisible();
    await expect(abortedStatus).toHaveClass(/bg-amber-100/);
  });

  test('explains when a build has unavailable test results', async ({ page }) => {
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
      environments: [{ name: 'IBM', latestRun: unavailableRun, health: 'failing' }],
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
    await latestProductAreas.getByRole('button', { name: 'Investigate build #3693' }).click();

    const dialog = page.getByRole('dialog', { name: 'Build #3693' });
    await expect(dialog.getByRole('link', { name: 'Open in Jenkins' })).toBeVisible();
    await expect(dialog.getByRole('tab', { name: 'Agent analysis' })).toHaveAttribute('aria-selected', 'false');
    await expect(dialog.getByRole('tab', { name: 'Product areas' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('heading', { name: 'Product area results' })).toBeVisible();
    await expect(dialog.getByText('Test results were not collected for this build.')).toBeVisible();
    await expect(dialog.getByText('This build did not publish passed or failed test cases. Check whether setup completed before the E2E tests started.')).toBeVisible();
    await expect(dialog.getByText('Failing case and test owner were not reported.')).toHaveCount(0);
    await expect(dialog.getByRole('progressbar')).toHaveCount(0);
    await dialog.getByRole('tab', { name: 'Agent analysis' }).click();
    await expect(dialog.getByText('Agent analysis was not reported for this build.')).toBeVisible();
  });

  test('opens build details from recent builds and environment breakdown', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Build Health' }).click();

    await expect(page.getByRole('heading', { name: 'At least one environment is failing' })).toBeVisible();
    await expect(page.getByText('ROSA · 4 failed tests · Dashboard Experience mapped to 1/4')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Investigate' })).toHaveCount(0);
    const latestProductAreas = page.getByRole('region', { name: 'Selected build product areas' });
    await expect(latestProductAreas).toBeVisible();
    const latestBuild = page.locator('section[aria-labelledby="release-health-title"]');
    const recentBuilds = page.getByRole('region', { name: 'Recent builds' });
    await expect(recentBuilds).toBeVisible();
    const latestBuildBox = await latestBuild.boundingBox();
    const recentBuildsBox = await recentBuilds.boundingBox();
    const latestProductAreasBox = await latestProductAreas.boundingBox();
    expect(recentBuildsBox.y).toBeGreaterThan(latestBuildBox.y + latestBuildBox.height);
    expect(recentBuildsBox.x).toBe(latestBuildBox.x);
    expect(latestProductAreasBox.x).toBeGreaterThan(recentBuildsBox.x + recentBuildsBox.width);
    expect(recentBuildsBox.width).toBeLessThan(latestProductAreasBox.width);
    await expect(page.getByText('failed tests in build #3340 · Failed')).toBeVisible();
    await expect(latestProductAreas.getByText('Data Science Projects', { exact: true })).toBeVisible();
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Data Science Projects' })).toHaveClass(/bg-red-100\/80/);
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Model Registry' })).toHaveClass(/bg-slate-50/);
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Data Science Projects' })).toHaveClass(/hover:bg-red-200\/80/);
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Model Registry' })).toHaveClass(/hover:bg-blue-50/);
    await expect(latestProductAreas.getByText('2 passed · 2 failed')).toBeVisible();
    await expect(latestProductAreas.getByText('Team owner: Dashboard Experience')).toBeVisible();
    await expect(latestProductAreas.getByText('Responsible: Jane Doe (manager), John Smith (engineering lead)')).toBeVisible();
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Feature Store' }).getByText('Team owner not mapped')).toBeVisible();
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Model Registry' }).getByText(/Team owner:/)).toHaveCount(0);
    await expect(latestProductAreas.locator('li').filter({ hasText: 'Model Registry' }).getByText(/Responsible:/)).toHaveCount(0);
    await expect(latestProductAreas.getByText('Feature Store', { exact: true })).toBeVisible();
    await expect(latestProductAreas.getByText('Model Registry', { exact: true })).toBeVisible();
    await expect(latestProductAreas.getByText('2 passed', { exact: true })).toBeVisible();
    await expect(latestProductAreas.getByRole('progressbar', { name: 'Data Science Projects: 2 failed' }).locator('.bg-red-500')).toBeVisible();
    await expect(latestProductAreas.getByRole('progressbar', { name: 'Model Registry: 2 passed' }).locator('.bg-emerald-500')).toBeVisible();
    await expect(page.getByText('1 failure has no case details, so component and owner could not be determined.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rolling success rate' })).toHaveCount(0);
    await page.getByRole('button', { name: 'View details for build #3340' }).click();
    const latestBuildDialog = page.getByRole('dialog', { name: 'Build #3340' });
    await expect(latestBuildDialog).toBeVisible();
    await expect(latestBuildDialog.getByRole('tab', { name: 'Agent analysis' })).toHaveAttribute('aria-selected', 'true');
    await latestBuildDialog.getByRole('button', { name: 'Close build details' }).click();
    await expect(latestBuildDialog).toBeHidden();
    await latestProductAreas.getByRole('button', { name: /Investigate Data Science Projects in build #3340/ }).click();
    const areaDialog = page.getByRole('dialog', { name: 'Build #3340' });
    await expect(areaDialog).toBeVisible();
    await expect(areaDialog.getByRole('tab', { name: 'Product areas' })).toHaveAttribute('aria-selected', 'true');
    await expect(areaDialog.getByText('search filters return matching projects')).toBeVisible();
    await expect(areaDialog.getByText('feature store count is not displayed')).toBeHidden();
    await areaDialog.getByRole('button', { name: 'Close build details' }).click();
    await expect(areaDialog).toBeHidden();
    await page.getByRole('button', { name: 'Investigate build #3340' }).click();
    const dialog = page.getByRole('dialog', { name: 'Build #3340' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab', { name: 'Agent analysis' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.locator('strong', { hasText: 'Likely deployment issue' })).toBeVisible();
    await expect(dialog.locator('li', { hasText: 'Verify image rollout' })).toBeVisible();
    await expect(dialog.locator('script')).toHaveCount(0);
    await expect(dialog).toContainText('The failure occurred before test setup completed.');

    await dialog.getByRole('tab', { name: 'Product areas' }).click();
    const ownerInfo = dialog.getByRole('button', { name: 'How to interpret test ownership' });
    await ownerInfo.click();
    await expect(page.getByRole('note').getByText(/not proof that the team caused the build failure/)).toBeVisible();
    await expect(dialog).toContainText('5 passed · 4 failed · 0 skipped');
    await expect(dialog.getByRole('heading', { name: 'Product area results' })).toBeVisible();
    await expect(dialog.getByText('Data Science Projects', { exact: true }).first()).toBeVisible();
    await expect(dialog).toContainText('2 failed test cases · Dashboard Experience mapped to 1/2');
    await expect(dialog).toContainText('Test owner not reported');
    await expect(dialog).toContainText('4 failed tests were reported, with details for 3; owner mappings may not cover every failure.');
    await expect(dialog).toContainText('Test owner: Dashboard Experience · mapped from CODEOWNERS · high confidence');
    await expect(dialog.getByText('search filters return matching projects')).toBeHidden();
    await dialog.locator('summary', { hasText: 'Failed test cases' }).first().click();
    await expect(dialog.getByText('search filters return matching projects')).toBeVisible();
    await expect(dialog.getByText('Dashboard search')).toBeVisible();

    await expect(dialog.getByRole('tab', { name: 'Stages' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await page.getByTestId('environment-breakdown').locator('summary').first().click();
    await expect(page.getByTestId('environment-breakdown').getByText('Mapped test owner on 1 of 4 failed test cases: Dashboard Experience (area to investigate)', { exact: true })).toBeVisible();
    await page.getByTestId('environment-breakdown').getByRole('button', { name: '#3340' }).click();
    await expect(dialog).toBeVisible();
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
 * Draft Plans (Plan tab)
 *
 * Verify the Draft Plans red-pen view loads under Plan (tab + deep link),
 * shows the release-cycle chrome and candidate table (demo fixture), and that
 * the cycles / editor APIs respond. Skips freeze/approve matrix coverage.
 */
test.describe('Releases Draft Plans @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show Draft Plans tab under Plan and load draft table', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const draftPlansTab = page.locator('button', { hasText: 'Draft Plans' });
    await expect(draftPlansTab).toBeVisible();

    await draftPlansTab.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Release cycle', { exact: true }).first()).toBeVisible();
    await expect(page.locator('h2', { hasText: /Draft Plan/ })).toBeVisible();

    const table = page.locator('table[role="table"]');
    await expect(table).toBeVisible();

    const dataRows = page.locator('tbody tr[role="row"]');
    await expect(dataRows.first()).toBeVisible({ timeout: 15000 });
    expect(await dataRows.count()).toBeGreaterThan(0);

    expect(page.errors).toHaveLength(0);
  });

  test('Draft Plans deep link loads with candidates', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=draft-plans');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('Release cycle', { exact: true }).first()).toBeVisible();
    await expect(page.locator('h2', { hasText: /Draft Plan/ })).toBeVisible();

    const keyHeader = page.locator('thead th', { hasText: 'Key' });
    await expect(keyHeader.first()).toBeVisible();
    await expect(page.locator('thead th', { hasText: 'Big Rock' }).first()).toBeVisible();

    const dataRows = page.locator('tbody tr[role="row"]');
    await expect(dataRows.first()).toBeVisible({ timeout: 15000 });
    expect(await dataRows.count()).toBeGreaterThan(0);

    expect(page.errors).toHaveLength(0);
  });

  test('clicking a Draft Plans row opens the feature detail drawer', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=draft-plans');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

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

  test('Big Rocks tab shows planning readiness banner when in planning mode', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // In demo mode with planning fixture, the planning readiness banner should appear
    // if the health data has releasePhaseMode === 'planning'
    // Banner may or may not be visible depending on demo fixture config
    // Just verify page loads without errors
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

    await readinessHeader.first().click();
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
    expect(sample.fpdor.totalCount).toBe(17);
    expect(sample.fpdor.items.length).toBe(17);

    var itemNames = sample.fpdor.items.map(function(i) { return i.name });
    expect(itemNames).toContain('Target Version');
    expect(itemNames).toContain('UXD');
    expect(itemNames).toContain('Cross-team deps');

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
 * Verify release filtering and scorecard coverage includes the complete 3.6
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
      '3.6 GA'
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

  test('shows the 3.6 releases in the filter and scorecard', async ({ page }) => {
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
      '3.6 GA'
    ]);

    for (const release of ['3.6 EA1', '3.6 EA2', '3.6 GA']) {
      await expect(page.locator('th', { hasText: release }).first()).toBeVisible();
    }
    await expect(page.getByText('between 3.4 GA and 3.6 GA.', { exact: false }).first()).toBeVisible();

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

  test('release readiness versions API returns available versions', async ({ request }) => {
    const res = await request.get('/api/modules/releases/release-readiness/versions');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('versions');
    expect(Array.isArray(body.versions)).toBe(true);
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
 * summary cards, tables, and the version input.
 */
test.describe('Releases Blockers @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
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

  test('Release Blockers view renders summary cards for a version', async ({ page }) => {
    // Use version param to load data directly via URL
    await page.goto('/#/releases/deliver?tab=release-blockers&version=3.5');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('text=TOTAL BLOCKERS').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=PROPOSED').first()).toBeVisible();
    await expect(page.locator('text=APPROVED').first()).toBeVisible();
    await expect(page.locator('text=REJECTED').first()).toBeVisible();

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

  test('Big Rocks plan view loads rock table from candidates', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const bigRocksTab = page.getByRole('button', { name: /Big Rocks/i }).or(
      page.locator('button, a, [role="tab"]', { hasText: /Big Rocks/i })
    );
    if (await bigRocksTab.first().isVisible().catch(function () { return false; })) {
      await bigRocksTab.first().click();
      await page.waitForTimeout(500);
    }

    // Rock names from demo candidates fixture should render
    await expect(page.getByText('MaaS', { exact: false }).first()).toBeVisible({ timeout: 10000 });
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

    // Due date section
    await expect(page.locator('text=CVEs by Due Date').first()).toBeVisible();
    await expect(page.locator('text=Due Date Passed').first()).toBeVisible();

    // Bar chart section
    await expect(page.locator('text=RHAI Open CVEs').first()).toBeVisible();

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
    expect(body).toHaveProperty('openIssueRecords');
    expect(body).toHaveProperty('jiraSearchBase');

    expect(Array.isArray(body.openIssueRecords)).toBe(true);
    expect(body.openIssueRecords.length).toBeGreaterThan(0);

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
    expect(report.timeline.some(row => row.outcomes['needs-action'])).toBe(true);
    expect(report.timeline.some(row => row.outcomes['not-found'])).toBe(true);
    expect(report.timeline.some(row => row.outcomes['needs-review'])).toBe(true);
    expect(report.timeline.every(row => row.total > 0 && row.total_jql)).toBe(true);
    expect(report.summary.missingOutcome.count).toBeGreaterThan(0);
    expect(report.summary).not.toHaveProperty('conflictingOutcome');
    expect(report.summary.openVulnerabilities.count).toBeGreaterThan(0);
    expect(report.summary.openVulnerabilities.byCvss.length).toBeGreaterThan(0);
    expect(report.createdWeekly.length).toBeGreaterThan(0);
    expect(report.openAgeBuckets).toHaveLength(5);
    expect(report.openAgeBuckets.every(bucket => bucket.outcomes)).toBe(true);
    expect(report.openAgeBuckets.every(bucket => Object.values(bucket.outcomes).reduce((sum, count) => sum + count, 0) === bucket.count)).toBe(true);

    const scoreLink = report.timeline
      .flatMap(row => Object.values(row.outcomes).flatMap(outcome => outcome.byCvss || []))
      .find(score => score.score === '7');
    expect(scoreLink).toBeTruthy();
    expect(decodeURIComponent(scoreLink.jql)).toContain('issue.property[rh-sla-dt].value');
    expect(decodeURIComponent(scoreLink.jql)).toContain('key in');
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

    await expect(page.getByText('Upcoming SLA deadlines until 2026-12-21')).toBeVisible();
    await expect(page.getByText('Overdue', { exact: true })).toBeVisible();
    await expect(page.getByText('Missing review outcome', { exact: true })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Upcoming SLA deadlines until 2026-12-21' })).toBeVisible();
    await expect(page.getByText('Vulnerabilities created and closed weekly')).toBeVisible();
    await expect(page.getByText('Open action cohort age by outcome')).toBeVisible();
    expect(await page.locator('a[target="_blank"]').count()).toBeGreaterThan(0);
    expect(page.errors).toHaveLength(0);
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
 * AI Planner tab (Plan view)
 *
 * Verify the AI Planner tab is visible in the Plan sub-nav, becomes active
 * on click, and renders the iframe that embeds the release planning dashboard.
 */
test.describe('Releases AI Planner tab @releases', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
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

  test('clicking AI Planner tab renders the iframe', async ({ page }) => {
    await page.goto('/#/releases/plan');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const aiPlannerTab = page.locator('button', { hasText: 'AI Planner' });
    await aiPlannerTab.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const iframe = page.locator('iframe[title="AI-First Release Planner"]');
    await expect(iframe).toBeVisible();
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');

    const src = await iframe.getAttribute('src');
    expect(src).toContain('rhai-release-planner');

    const errors = page.errors.filter(e => !e.message.includes('cross-origin subframe'));
    expect(errors).toHaveLength(0);
  });

  test('AI Planner deep link activates the tab', async ({ page }) => {
    await page.goto('/#/releases/plan?tab=ai-planner');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const iframe = page.locator('iframe[title="AI-First Release Planner"]');
    await expect(iframe).toBeVisible();

    const errors = page.errors.filter(e => !e.message.includes('cross-origin subframe'));
    expect(errors).toHaveLength(0);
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
