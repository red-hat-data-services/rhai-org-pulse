const { test, expect } = require('@playwright/test');
const { readSummary, readDetail, REPORTS_KEY, REPORTS_ALTERNATE_KEY, LAST_ERROR_KEY } = require('../../modules/system-health/server/component-build-release-check/storage');

const pagePath = '/#/system-health/component-build-release-check';
const api = '**/api/modules/system-health/component-build-release-check';
const date = '2026-12-01T12:00:00.000Z';
const sha = 'a'.repeat(40);
const key = 'opendatahub-io--model-registry';

const fixture = {
  schemaVersion: 2, lastSyncedAt: date,
  discovery: { org: 'opendatahub-io', scannedRepoCount: 4, candidateCount: 2, scannedAt: date },
  repos: [
    {
      repo: 'opendatahub-io/ray-module-operator', repoId: 1, workflows: [{
        id: 11, path: '.github/workflows/component-build-release-check.yml', name: 'Component build release check',
        definitionRef: sha, active: true, lanes: ['build'], runs: [{
          id: 33, attempt: 1, createdAt: date, laneResults: { build: 'passed', runtime: 'unavailable', 'full-l2': 'unavailable' }, checks: [], unmatched: []
        }]
      }]
    },
    {
      repo: 'opendatahub-io/model-registry', repoId: 2, workflows: [{
        id: 12, path: '.github/workflows/pr-build-validation.yml', name: 'PR Build Validation', definitionRef: sha, active: true,
        lanes: ['build', 'runtime'], runs: [{
          id: 42, attempt: 2, createdAt: date, commit: sha, definitionBlob: sha, workflowStatus: 'failure',
          laneResults: { build: 'passed', runtime: 'failed', 'full-l2': 'unavailable' },
          checks: [{ jobId: 90, jobName: 'Operator Integration (KinD)', jobStatus: 'failure', lane: 'runtime', name: 'Validate operator integration', number: 7, status: 'failed' }],
          unmatched: [], artifactCount: 1, artifacts: [{ id: 100, name: 'synthetic-log', expired: false }]
        }]
      }]
    }
  ]
};

async function mockApis(page, snapshot, { failRefresh = false } = {}) {
  let receipt = null;
  const storage = { readFromStorage: async (key) => {
    if (key === LAST_ERROR_KEY) return receipt;
    if (key === REPORTS_KEY && receipt) throw new SyntaxError('Incomplete snapshot');
    return key === REPORTS_KEY || key === REPORTS_ALTERNATE_KEY ? snapshot : null;
  } };
  await page.route(`${api}/summary`, async (route) => route.fulfill({ json: await readSummary(storage) }));
  await page.route(`${api}/repos/${key}`, async (route) => route.fulfill({ json: await readDetail(storage, key) }));
  if (failRefresh) {
    await page.route('**/api/whoami', (route) => route.fulfill({ json: { email: 'admin@example.test', isAdmin: true } }));
    await page.route(`${api}/refresh`, (route) => {
      receipt = { at: '2026-12-01T12:05:00.000Z', message: 'Could not save fresh evidence.' };
      return route.fulfill({ status: 502, json: { error: receipt.message } });
    });
  }
}

test.describe('Component build release checks @system-health', () => {
  test('shows an honest empty state and no synthetic evidence', async ({ page }) => {
    await mockApis(page, null);
    await page.goto(pagePath);
    await expect(page.getByRole('heading', { name: 'Component build release checks' })).toBeVisible();
    await expect(page.getByText(/Pull request validation for Red Hat OpenShift AI \(RHOAI\) components/)).toBeVisible();
    await expect(page.getByText('No GitHub Actions results have been synced yet.')).toBeVisible();
    await expect(page.getByText('Full L2 evidence unavailable.')).toHaveCount(0);
    await expect(page.getByRole('table')).toHaveCount(0);
  });

  test('sorts, searches and filters repositories without promoting build evidence', async ({ page }) => {
    await mockApis(page, fixture);
    await page.goto(pagePath);
    const repositories = page.getByRole('region', { name: 'Repositories', exact: true });
    const rows = repositories.getByRole('table').getByRole('row');
    await expect(rows).toHaveCount(3);
    await expect(repositories.getByText('2 of 2 repositories')).toBeVisible();
    await expect(page.getByText('Discovered repositories')).toHaveCount(0);
    await expect(repositories.getByRole('columnheader', { name: 'Full L2 tests' })).toHaveCount(0);
    await expect(rows.nth(1)).toContainText('model-registry');
    await expect(rows.nth(2)).toContainText('ray-module-operator');
    await expect(rows.nth(2).getByRole('cell').nth(1)).toContainText('Unavailable');
    const failures = page.getByRole('region', { name: 'Recent failed checks' });
    await expect(failures).toHaveClass(/border-red-200/);
    await expect(failures.getByRole('link', { name: /Validate operator integration/ })).toHaveClass(/text-red-800/);
    await page.getByRole('searchbox', { name: 'Search repositories' }).fill('ray');
    await expect(rows).toHaveCount(2);
    await page.getByRole('combobox', { name: 'Coverage' }).selectOption('runtime');
    await expect(page.getByText('No repositories match these filters.')).toBeVisible();
    await page.getByRole('searchbox').clear();
    await page.getByRole('combobox', { name: 'Status' }).selectOption('failed');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText('model-registry');
  });

  test('shows the full L2 column only when tracked workflows have that evidence', async ({ page }) => {
    const snapshot = structuredClone(fixture);
    const modelRegistry = snapshot.repos[1].workflows[0];
    modelRegistry.lanes.push('full-l2');
    modelRegistry.runs[0].laneResults['full-l2'] = 'passed';
    await mockApis(page, snapshot);
    await page.goto(pagePath);
    await expect(page.getByRole('columnheader', { name: 'Full L2 tests' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Coverage' }).locator('option[value="full-l2"]')).toHaveCount(1);
  });

  test('opens repo detail, links exact attempt, step and artifact, and goes back', async ({ page }) => {
    await mockApis(page, fixture);
    await page.goto(pagePath);
    await page.getByRole('table').getByRole('button', { name: 'model-registry', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'opendatahub-io/model-registry' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Full L2 tests' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'GitHub attempt' })).toHaveAttribute('href', /runs\/42\/attempts\/2$/);
    await expect(page.getByRole('link', { name: 'Validate operator integration' })).toHaveAttribute('href', /runs\/42\/job\/90#step:7:1$/);
    await page.getByText('Artifacts (1 shown of 1)').click();
    await expect(page.getByRole('link', { name: 'synthetic-log' })).toHaveAttribute('href', /runs\/42\/artifacts\/100$/);
    await page.getByRole('button', { name: 'Back to component build release checks' }).click();
    await expect(page.getByRole('table')).toBeVisible();
  });

  test('keeps last-good results when a failed manual refresh interrupts a snapshot write', async ({ page }) => {
    await mockApis(page, fixture, { failRefresh: true });
    await page.goto(pagePath);
    await page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Showing the last successful snapshot. Could not save fresh evidence.');
    await expect(page.getByRole('table').getByRole('row')).toHaveCount(3);
  });

  test('removes repositories no longer present in the public snapshot after refresh', async ({ page }) => {
    let snapshot = fixture;
    await page.route(`${api}/summary`, async (route) => route.fulfill({
      json: await readSummary({ readFromStorage: async (key) => key === REPORTS_KEY ? snapshot : null })
    }));
    await page.route('**/api/whoami', (route) => route.fulfill({ json: { email: 'admin@example.test', isAdmin: true } }));
    await page.route(`${api}/refresh`, (route) => {
      snapshot = { ...fixture, repos: fixture.repos.filter(({ repo }) => repo !== 'opendatahub-io/model-registry') };
      return route.fulfill({ json: { status: 'success' } });
    });
    await page.goto(pagePath);
    const table = page.getByRole('table');
    await expect(table.getByRole('button', { name: 'model-registry', exact: true })).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(table.getByRole('button', { name: 'model-registry', exact: true })).toHaveCount(0);
    await expect(table.getByRole('button', { name: 'ray-module-operator' })).toBeVisible();
  });
});
