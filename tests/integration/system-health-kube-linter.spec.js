const { test, expect } = require('@playwright/test');
const projection = require('../../modules/system-health/server/kube-linter/projection');

const VIEW = '/#/system-health/kube-linter';
const API = '**/api/modules/system-health/kube-linter';
const at = '2026-01-05T12:00:00.000Z';
const summary = payload => projection.summary(payload, null);
const fixture = {
  lastSyncedAt: at, inventory: { checkedAt: at },
  repositories: [
    { name: 'sample-controller', branch: 'dev', workflows: [{
      id: 100, name: 'Manifest lint', path: '.github/workflows/lint.yml', lanes: {
        push: { codeScanning: { status: 'access-unavailable' }, history: [
          { id: 101, number: 11, attempt: 2, at, status: 'pending', evidence: 'upload-unreported', checks: [] },
          { id: 100, number: 10, attempt: 1, at: '2026-01-04T12:00:00.000Z', status: 'failed', conclusion: 'failure', evidence: 'upload-reported', checks: [
            { job: 'kube-linter (sample)', jobId: 200, step: 'Lint manifests', conclusion: 'failure' },
            { job: 'kube-linter (missing-profile)', jobId: null, step: 'Lint manifests', conclusion: null }
          ] }
        ] },
        pull_request: { codeScanning: { status: 'not-confirmed' }, history: [] }
      }
    }] },
    { name: 'sample-operator', branch: 'main', workflows: [{
      id: 200, name: 'Operator lint', path: '.github/workflows/kube-linter.yml', lanes: {
        push: { codeScanning: { status: 'confirmed', at, ref: 'refs/heads/main' }, history: [
          { id: 200, number: 20, attempt: 1, at, status: 'succeeded', conclusion: 'success', evidence: 'upload-reported', checks: [] }
        ] }
      }
    }] }
  ]
};

async function mockOverview(page, payload = summary(fixture), admin = false) {
  await page.route(`${API}/summary`, route => route.fulfill({ json: payload }));
  await page.route('**/api/whoami', route => route.fulfill({ json: { isAdmin: admin } }));
}

test.describe('Kube-linter @system-health', () => {
  test('shows lane-specific KPI denominators, latest activity, past failure and evidence filters', async ({ page }) => {
    await mockOverview(page);
    await page.goto(VIEW);
    await expect(page.getByRole('heading', { name: 'Kube-linter', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Confirmed SARIF evidence' }).locator('..').locator('..')).toContainText('1 / 2');
    await expect(page.getByText('A passing step may still report findings', { exact: false })).toBeVisible();
    const controller = page.getByRole('row', { name: /sample-controller/ });
    await expect(controller).toContainText('In flight');
    await expect(controller).toContainText('Failed');
    await expect(controller).toContainText('Code Scanning access unavailable');
    await expect(page.getByRole('heading', { name: 'Recent lint failures' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'kube-linter (sample)' })).toHaveAttribute('href', 'https://github.com/opendatahub-io/sample-controller/actions/runs/100/job/200');
    await page.getByRole('combobox', { name: 'Filter by SARIF evidence' }).selectOption('confirmed');
    await expect(controller).toHaveCount(0);
    await expect(page.getByRole('row', { name: /sample-operator/ })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search repositories' }).fill('nonexistent');
    await expect(page.getByText('No repositories match your filters.')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search repositories' }).clear();
    await page.getByRole('button', { name: /Pull requests/ }).click();
    await expect(page.getByRole('row', { name: /sample-operator/ })).toHaveCount(0);
    await expect(controller).toContainText('No runs');
    await expect(page.getByRole('heading', { name: 'Recent lint failures' })).toHaveCount(0);
  });

  test('drills down through real route contract and lets users select historical runs and return', async ({ page }) => {
    await mockOverview(page);
    await page.route(`${API}/repos/opendatahub-io--sample-controller`, route => route.fulfill({
      json: projection.detail(fixture, null, 'opendatahub-io--sample-controller')
    }));
    await page.goto(VIEW);
    await page.getByRole('row', { name: /sample-controller/ }).getByRole('button', { name: 'sample-controller' }).click();
    await expect(page.getByRole('heading', { name: 'opendatahub-io/sample-controller' })).toBeVisible();
    await expect(page.getByText('1 workflow', { exact: true })).toBeVisible();
    await expect(page.getByText('2 runs in this lane', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Workflow source' })).toHaveAttribute('href', 'https://github.com/opendatahub-io/sample-controller/blob/dev/.github/workflows/lint.yml');
    await expect(page.getByText('Lint step results are not collected until the run completes.')).toBeVisible();
    await page.getByRole('button', { name: 'Run 10: Failed' }).click();
    await expect(page.getByText('SARIF upload reported', { exact: true })).toBeVisible();
    await expect(page.getByRole('row', { name: /kube-linter \(sample\).*Lint manifests.*failure/ })).toBeVisible();
    const missing = page.getByRole('row', { name: /kube-linter \(missing-profile\).*Job not observed/ });
    await expect(missing).toBeVisible();
    await expect(missing.getByRole('link')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to Kube-linter' }).click();
    await expect(page.getByRole('heading', { name: 'Kube-linter', exact: true })).toBeVisible();
  });

  test('renders an honest empty state when no snapshot exists', async ({ page }) => {
    await mockOverview(page, summary(null));
    await page.goto(VIEW);
    await expect(page.getByText('No kube-linter data has been collected yet.')).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
  });

  test('lets an admin refresh and continues to show previously collected results on error', async ({ page }) => {
    await mockOverview(page, summary(fixture), true);
    const failed = { status: 'error', message: 'Could not refresh kube-linter evidence (HTTP 503)' };
    await page.route(`${API}/refresh`, async route => {
      expect(route.request().method()).toBe('POST');
      await page.route(`${API}/summary`, refreshed => refreshed.fulfill({ json: projection.summary(fixture, failed) }));
      await route.fulfill({ json: failed });
    });
    await page.goto(VIEW);
    const refresh = page.getByRole('region', { name: 'Kube-linter' }).getByRole('button', { name: 'Refresh', exact: true });
    await refresh.click();
    await expect(page.getByText('Showing the last successful data.', { exact: false })).toBeVisible();
    await expect(page.getByRole('row', { name: /sample-controller/ })).toBeVisible();
  });
});
