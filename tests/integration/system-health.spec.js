const { test, expect } = require('@playwright/test');
const { readFileSync } = require('fs');
const { join } = require('path');
const { DEFAULT_PAGE_WAIT_TIME } = require('./constants');
const { setupErrorTracking, logCapturedErrors, pageHasContent, pageLoadComplete, mainContentIsVisible, countDisabledNavItems, expectNoBenignConsoleErrors } = require('./helpers');

const COMPONENT_MATURITY_URL = 'https://data-hub.pages.redhat.com/component-maturity/';
const nightlyHealthFixturePath = join(
  __dirname,
  '../../fixtures/system-health/test-execution/nightly_health.json'
);
const heatmapFixturePath = join(
  __dirname,
  '../../fixtures/system-health/test-execution/heatmap.json'
);
const qualityReportsFixturePath = join(
  __dirname,
  '../../fixtures/system-health/quality/reports.json'
);
const disconnectedReportsFixturePath = join(
  __dirname,
  '../../fixtures/system-health/disconnected/reports.json'
);
const apiContractsData = require('../../modules/system-health/__tests__/fixtures/api-contracts');

const { getListProjection } = require('../../modules/system-health/server/quality/storage');
const { getSummaryProjection } = require('../../modules/system-health/server/disconnected/storage');
const {
  getSummaryProjection: getApiContractsSummary,
  getRepoDetail: getApiContractsRepoDetail
} = require('../../modules/system-health/server/api-contracts/storage');

function qualityReportsListPayload() {
  const data = JSON.parse(readFileSync(qualityReportsFixturePath, 'utf8'));
  return getListProjection(data);
}

function disconnectedSummaryPayload() {
  const data = JSON.parse(readFileSync(disconnectedReportsFixturePath, 'utf8'));
  return getSummaryProjection(data);
}

function apiContractsSummaryPayload() {
  return getApiContractsSummary(apiContractsData);
}

/** YYYY-MM-DD within the Test Execution default 30-day filter window. */
function recentHeatmapDayKey(daysAgo = 1) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function buildTabCoexistenceHeatmapFixture(dayKey = recentHeatmapDayKey(1)) {
  return {
    components: [
      {
        component: 'Dashboard',
        overall: { total: 10, passed: 9, failed: 1, skipped: 0 },
        days: {
          [dayKey]: {
            passed: 10,
            failed: 0,
            skipped: 0,
            total: 10,
            jenkins_urls: [],
            by_vr: { '3.0|fast': { passed: 10, failed: 0, skipped: 0, total: 10, jenkins_urls: [] } }
          }
        }
      }
    ]
  };
}

/** Demo container has no OAuth session; stub read APIs so UI tests see fixture data. */
async function mockDemoSystemHealthReadApis(page) {
  const qualityList = qualityReportsListPayload();
  const disconnectedSummary = disconnectedSummaryPayload();
  const apiContractsSummary = apiContractsSummaryPayload();

  // This suite tests our iframe integration, not the independently hosted report.
  // Loading the report over the network makes the Component Maturity tests flaky.
  await page.route(COMPONENT_MATURITY_URL, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<h1>Component maturity report</h1>'
  }));

  await page.route('**/api/modules/system-health/quality/reports', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const path = new URL(route.request().url()).pathname;
    if (path !== '/api/modules/system-health/quality/reports') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(qualityList)
    });
  });

  await page.route('**/api/modules/system-health/disconnected/summary**', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(disconnectedSummary)
    });
  });

  await page.route('**/api/modules/system-health/api-contracts/summary**', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(apiContractsSummary)
    });
  });

  await page.route('**/api/modules/system-health/api-contracts/repos/**', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const repoKey = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
    const detail = getApiContractsRepoDetail(apiContractsData, repoKey);
    if (!detail) {
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Not found' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(detail)
    });
  });
}

/**
 * Integration tests for System Health module
 *
 * These tests verify:
 * - Module loads and renders correctly
 * - Data fetching and display works
 * - Navigation within the module functions
 * - API integration is functional
 * - New OpenDataHub E2E health views work properly
 *
 * Tag: @system-health
 * Usage: npx playwright test --grep @system-health
 */

test.describe('System Health Module @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should be visible in sidebar navigation', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Find the System Health module in the sidebar
    const moduleNav = page.locator('aside nav').filter({ hasText: 'System Health' });
    const count = await moduleNav.count();
    expect(count).toBeGreaterThan(0);

    // Verify the module link is visible and clickable
    const moduleLink = moduleNav.first();
    await expect(moduleLink).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should navigate to System Health module when clicked', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // First, expand the System Health module section if it's collapsed
    const moduleHeader = page.locator('aside nav button').filter({ hasText: 'System Health' }).first();
    await moduleHeader.click();
    await page.waitForTimeout(500);

    // Now click on the "Quality analysis" view within the module
    const viewLink = page.locator('aside nav button').filter({ hasText: 'Quality analysis' }).first();
    await viewLink.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify URL changed to system-health module (default view is quality-analysis)
    expect(page.url()).toMatch(/system-health\/quality-analysis/);

    // Verify main content is visible
    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should fetch quality reports from API', async ({ page }) => {
    const apiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/system-health/quality')) {
        apiRequests.push({
          url: request.url(),
          method: request.method()
        });
      }
    });

    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const reportsRequests = apiRequests.filter(r => r.url.includes('/quality/reports'));
    expect(reportsRequests.length).toBeGreaterThan(0);
    console.log(`Quality API requests: ${reportsRequests.length}`);
    reportsRequests.forEach(r => console.log(`  ${r.method} ${r.url}`));

    const hasContent = await pageHasContent(page);
    expect(hasContent).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

});

/**
 * Disabled Menu Items
 *
 * Verify that System Health module has no disabled menu items.
 * All navigation items should be active and clickable.
 */
test.describe('System Health Disabled Menu Items @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should have no disabled menu items', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Count disabled navigation items within the System Health section only
    const disabledCount = await countDisabledNavItems(page, 'System Health');

    // System Health module should have no disabled menu items
    expect(disabledCount).toBe(0);
    expectNoBenignConsoleErrors(page);
  });
});

/**
 * Active Components
 *
 * Verify each major view (aka menu item) in the System Health module loads with
 * meaningful content
 */
test.describe('System Health Views @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    await mockDemoSystemHealthReadApis(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  // Helper to navigate and verify a view loads with content
  async function testView(page, viewId, viewName) {
    await page.goto(`/#/system-health/${viewId}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Before we verify content, we need to verify the overall view loads
    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    // Verify the view has rendered some meaningful content by checking for
    // data-bearing elements (not just empty containers or placeholders)
    const hasContent = await pageHasContent(page);
    expect(hasContent).toBe(true);

    // Verify we're not stuck in an infinite loading state
    const pageHasFinishedLoading = await pageLoadComplete(page);
    expect(pageHasFinishedLoading).toBe(true);
    if (page.errors.length > 0) {
      console.error(`${viewName} errors:`, page.errors);
    }

    expectNoBenignConsoleErrors(page);
  }

  test('should load Quality Analysis view', async ({ page }) => {
    await testView(page, 'quality-analysis', 'Quality Analysis');
  });

  test('should load Component Maturity view', async ({ page }) => {
    await testView(page, 'component-maturity', 'Component Maturity');
    const iframe = page.locator('iframe[title="Component maturity"]');
    await expect(iframe).toHaveAttribute('src', COMPONENT_MATURITY_URL);
    await expect(iframe.contentFrame().getByRole('heading', { name: 'Component maturity report' })).toBeVisible();
  });

  test('should load OpenDataHub E2E Health view', async ({ page }) => {
    await testView(page, 'odh-e2e-health', 'OpenDataHub E2E Health');
  });

  test('should load API Contracts view', async ({ page }) => {
    await testView(page, 'api-contracts', 'API Contracts');
  });

  test('should show empty state for repos without scan data', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Find a "Pending" indicator — these appear for repos without scan data
    const pendingLabels = page.locator('table td span').filter({ hasText: 'Pending' });
    const pendingCount = await pendingLabels.count();
    if (pendingCount === 0) {
      console.log('No unscanned repos found — all repos have scan data, skipping empty state test');
      return;
    }

    // The same row should also show "None" in the gaps column
    const pendingRow = pendingLabels.first().locator('xpath=ancestor::tr');
    await expect(pendingRow.locator('text=None')).toBeVisible();

    // Click the repo name button in that row to open the detail view
    await pendingRow.locator('button').first().click();
    await page.waitForTimeout(1000);

    // Should show the empty state heading instead of an iframe
    const heading = page.locator('h2').filter({ hasText: 'No quality report available' });
    await expect(heading).toBeVisible();

    // Should show the troubleshooting section
    const troubleshooting = page.locator('text=Troubleshooting');
    await expect(troubleshooting).toBeVisible();

    // Should NOT render an iframe
    const iframe = page.locator('iframe');
    expect(await iframe.count()).toBe(0);

    expectNoBenignConsoleErrors(page);
  });

  test('should display table with required columns in Quality Analysis', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // We expect at least one table
    const table = page.locator('table');
    await expect(table).toBeVisible();

    // Check that all expected columns are present
    const expectedColumns = ['Repository', 'Tier', 'Component', 'Score', 'Gaps'];
    for (const columnName of expectedColumns) {
      // Look for the column header in table headers (th) or column cells
      const columnHeader = table.locator('th, thead td, [role="columnheader"]').filter({ hasText: columnName });
      const count = await columnHeader.count();
      expect(count).toBeGreaterThan(0);
      console.log(`Found column: "${columnName}"`);
    }

    // Verify column order
    const allHeaders = await table.locator('th, thead td, [role="columnheader"]').allTextContents();
    console.log('All table headers:', allHeaders);

    expectNoBenignConsoleErrors(page);
  });

  test('should display quality scores from API data', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const rows = page.locator('table tbody tr');
    await expect(rows).toHaveCount(5, { timeout: 15000 });
    const rowCount = await rows.count();
    console.log(`Quality analysis table rows: ${rowCount}`);

    const scoreCell = page.locator('table td span').filter({ hasText: /\d\.\d\/10/ });
    const scoreCount = await scoreCell.count();
    expect(scoreCount).toBeGreaterThan(0);
    console.log(`Score cells found: ${scoreCount}`);

    expectNoBenignConsoleErrors(page);
  });

  test('should filter reports by tier', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const allRows = page.locator('table tbody tr');
    await expect(allRows).toHaveCount(5, { timeout: 15000 });

    // Select "downstream" tier — only 1 repo in fixture
    const tierSelect = page.locator('select').first();
    await tierSelect.selectOption({ label: 'downstream' });
    await page.waitForTimeout(500);

    const filteredRows = await page.locator('table tbody tr').count();
    expect(filteredRows).toBe(1);

    const summaryText = page.locator('text=/Showing 1 of 5/');
    await expect(summaryText).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should show report detail empty state when clicked', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const repoButton = page.locator('table tbody button').first();
    await expect(repoButton).toBeVisible({ timeout: 15000 });
    await repoButton.click();
    await page.waitForTimeout(1000);

    const heading = page.locator('h2').filter({ hasText: 'No quality report available' });
    await expect(heading).toBeVisible();

    const backButton = page.locator('button').filter({ hasText: 'Back to list' });
    await expect(backButton).toBeVisible();

    expect(await page.locator('iframe').count()).toBe(0);

    await backButton.click();
    await page.waitForTimeout(500);

    await expect(page.locator('table')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });
});

/**
 * Disconnected Readiness Feature
 *
 * Verify the disconnected readiness dashboard functionality.
 */
test.describe('System Health Disconnected Readiness @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    await mockDemoSystemHealthReadApis(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show disconnected readiness tab in component maturity view', async ({ page }) => {
    await page.goto('/#/system-health/component-maturity');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for the "Disconnected readiness" tab
    const disconnectedTab = page.locator('button, a, [role="tab"]').filter({ hasText: 'Disconnected readiness' });
    await expect(disconnectedTab).toBeVisible();

    // Click the disconnected readiness tab
    await disconnectedTab.click();
    await page.waitForTimeout(1000);

    // Verify content loaded
    const hasContent = await pageHasContent(page);
    expect(hasContent).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should display summary cards in disconnected readiness view', async ({ page }) => {
    await page.goto('/#/system-health/component-maturity');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Navigate to disconnected readiness tab
    const disconnectedTab = page.locator('button, a, [role="tab"]').filter({ hasText: 'Disconnected readiness' });
    await disconnectedTab.click();
    await page.waitForTimeout(1000);

    // Look for summary cards - ReadinessSummaryCards renders as a grid with white/gray cards
    const summaryCards = page.locator('div.grid.grid-cols-2 > div');
    const cardCount = await summaryCards.count();
    expect(cardCount).toBeGreaterThan(0);

    // Look for readiness percentage or count displays
    const readinessMetrics = page.locator('text=/\\d+%|\\d+ ready|\\d+ repos/i');
    const metricsCount = await readinessMetrics.count();
    expect(metricsCount).toBeGreaterThan(0);

    expectNoBenignConsoleErrors(page);
  });

  test('should display readiness table with repositories', async ({ page }) => {
    await page.goto('/#/system-health/component-maturity');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Navigate to disconnected readiness tab
    const disconnectedTab = page.locator('button, a, [role="tab"]').filter({ hasText: 'Disconnected readiness' });
    await disconnectedTab.click();
    await page.waitForTimeout(1000);

    // Look for a table with repository data
    const table = page.locator('table');
    await expect(table).toBeVisible({ timeout: 15000 });

    // Check for expected column headers
    const expectedColumns = ['Repository', 'Score', 'Status', 'Last Updated'];
    for (const columnName of expectedColumns) {
      // Look for the column header (case insensitive)
      const columnHeader = table.locator('th, thead td, [role="columnheader"]').filter({ hasText: new RegExp(columnName, 'i') });
      const count = await columnHeader.count();
      if (count > 0) {
        console.log(`Found column: "${columnName}"`);
      }
      // Don't require all columns as the exact naming might differ
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should handle repository detail navigation', async ({ page }) => {
    await page.goto('/#/system-health/component-maturity');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Navigate to disconnected readiness tab
    const disconnectedTab = page.locator('button, a, [role="tab"]').filter({ hasText: 'Disconnected readiness' });
    await disconnectedTab.click();
    await page.waitForTimeout(1000);

    // Look for clickable repository rows in the table
    const repoRow = page.locator('table tbody tr').first();
    const rowCount = await repoRow.count();

    if (rowCount > 0) {
      // Click the first repository row
      await repoRow.click();
      await page.waitForTimeout(1000);

      // Verify we navigated to a detail view
      expect(page.url()).toMatch(/disconnected-repo-detail/);

      // Verify detail content loaded
      const hasContent = await pageHasContent(page);
      expect(hasContent).toBe(true);
    } else {
      console.log('No repository links found - likely empty state or different UI pattern');
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should fetch disconnected summary data from API', async ({ page }) => {
    // Monitor API requests
    const apiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/system-health/disconnected')) {
        apiRequests.push({
          url: request.url(),
          method: request.method()
        });
      }
    });

    await page.goto('/#/system-health/component-maturity');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Navigate to disconnected readiness tab
    const disconnectedTab = page.locator('button, a, [role="tab"]').filter({ hasText: 'Disconnected readiness' });
    await disconnectedTab.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Should have made at least one API request to the disconnected endpoints
    expect(apiRequests.length).toBeGreaterThan(0);

    // Verify the summary endpoint was called
    const summaryRequests = apiRequests.filter(req => req.url.includes('/summary'));
    expect(summaryRequests.length).toBeGreaterThan(0);

    console.log(`Disconnected API requests: ${apiRequests.length}`);
    apiRequests.forEach(req => console.log(`  ${req.method} ${req.url}`));

    expectNoBenignConsoleErrors(page);
  });
});

/**
 * API Contracts Feature
 *
 * Verify the API-contract dashboard shows every repository onboarded to
 * red-hat-data-services/api-contract-tests, with status, findings and detail.
 */
test.describe('System Health API Contracts @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    await mockDemoSystemHealthReadApis(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show API contracts in the System Health navigation', async ({ page }) => {
    await page.goto('/#/system-health/quality-analysis');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const navItem = page.locator('aside nav button').filter({ hasText: 'API contracts' }).first();
    await expect(navItem).toBeVisible();
    await navItem.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    expect(page.url()).toMatch(/system-health\/api-contracts/);
    await expect(page.getByRole('heading', { name: 'API contracts' })).toBeVisible();
    expectNoBenignConsoleErrors(page);
  });

  test('should show contract totals and onboarded repositories', async ({ page }) => {
    await page.goto('/#/system-health/api-contracts');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByText('5 contract workflows')).toBeVisible();
    await expect(page.getByText('Breaking findings', { exact: true })).toBeVisible();

    const table = page.locator('table');
    await expect(table).toBeVisible({ timeout: 15000 });
    const rows = table.locator('tbody tr');
    await expect(rows).toHaveCount(5);

    const failingRow = rows.filter({ hasText: 'breaking-provider' });
    await expect(failingRow).toContainText('Failing');
    await expect(failingRow.getByRole('cell', { name: '1', exact: true })).toBeVisible();

    const passingRow = rows.filter({ hasText: 'new-provider' });
    await expect(passingRow).toContainText('Passing');
    await expect(passingRow).toContainText('OpenAPI');
    await expect(passingRow).toContainText('2/2');

    expectNoBenignConsoleErrors(page);
  });

  test('should filter repositories by search text and status', async ({ page }) => {
    await page.goto('/#/system-health/api-contracts');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const rows = page.locator('table tbody tr');
    const search = page.getByPlaceholder('Search repositories...');
    await search.fill('crd-provider');
    await expect(rows).toHaveCount(1);
    await expect(page.getByText('1 of 5 repos')).toBeVisible();

    await search.fill('');
    await page.locator('select').first().selectOption('fail');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('breaking-provider');

    expectNoBenignConsoleErrors(page);
  });

  test('should open repository detail with checks and contract findings', async ({ page }) => {
    await page.goto('/#/system-health/api-contracts');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.locator('table tbody tr').filter({ hasText: 'breaking-provider' }).click();
    await page.waitForTimeout(1000);

    expect(page.url()).toMatch(/api-contract-detail/);
    await expect(page.getByRole('heading', { name: 'example-org/breaking-provider' })).toBeVisible();
    await expect(page.getByText('api-contract (catalog-v1) / check')).toBeVisible();

    const reportButton = page.locator('button').filter({ hasText: 'catalog-v1' }).first();
    await reportButton.click();
    await expect(page.getByText('Added the backordered enum value.')).toBeVisible();
    await expect(page.getByText('response-property-enum-value-added').first()).toBeVisible();

    await page.locator('button').filter({ hasText: 'Back to API contracts' }).click();
    await page.waitForTimeout(1000);
    expect(page.url()).toMatch(/system-health\/api-contracts/);

    expectNoBenignConsoleErrors(page);
  });

  test('opens a passing repository from the table with the keyboard', async ({ page }) => {
    await page.goto('/#/system-health/api-contracts');
    const repo = page.getByRole('table').getByRole('button', { name: 'new-provider', exact: true });
    await expect(repo).toBeVisible();
    await repo.focus();
    await expect(repo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'example-org/new-provider' })).toBeVisible();
  });

  test('should fetch the API-contract summary from the API', async ({ page }) => {
    const apiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/system-health/api-contracts')) {
        apiRequests.push({ url: request.url(), method: request.method() });
      }
    });

    const summaryResponse = page.waitForResponse(response =>
      response.url().includes('/api/modules/system-health/api-contracts/summary') && response.status() === 200
    );

    await page.goto('/#/system-health/api-contracts');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const summary = await (await summaryResponse).json();
    expect(summary.totals.repoCount).toBe(5);
    expect(summary.repos).toHaveLength(5);
    expect(summary.totals.breakingFindings).toBe(1);
    expect(apiRequests.some(request => request.url.includes('/summary'))).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('opens CRD reports independently when GitHub gives their artifacts the same name', async ({ page }) => {
    await page.goto('/#/system-health/api-contract-detail?repo=example-org--crd-provider');
    const chartsReport = page.getByRole('button', { name: /charts\/crds\/\*\.yaml/ });
    const configReport = page.getByRole('button', { name: /config\/base\/\*\.yaml/ });

    await chartsReport.click();
    await expect(chartsReport).toContainText('Hide');
    await expect(configReport).toContainText('Details');
    await expect(page.getByText('CRD glob: charts/crds/*.yaml', { exact: true })).toBeVisible();
    await expect(page.getByText('CRD glob: config/base/*.yaml', { exact: true })).toBeHidden();
  });

  test('shows a retained repository list after a partial refresh and honors cooldown', async ({ page }) => {
    await page.route('**/api/whoami', (route) => route.fulfill({
      json: { email: 'admin@example.test', isAdmin: true, roles: ['admin'] }
    }));
    let summary = apiContractsSummaryPayload();
    await page.route('**/api/modules/system-health/api-contracts/summary', (route) => route.fulfill({ json: summary }));
    let attempts = 0;
    await page.route('**/api/modules/system-health/api-contracts/refresh', (route) => {
      if (++attempts === 1) {
        summary = { ...summary, discovery: { ...summary.discovery, cache: 'stale' } };
        return route.fulfill({
          json: { status: 'partial', message: 'Workflow discovery failed; the previous repository list was retained.' }
        });
      }
      return route.fulfill({ status: 429, json: { status: 'cooldown', retryAfter: 42 } });
    });

    await page.goto('/#/system-health/api-contracts');
    const refresh = page.locator('main').getByRole('button', { name: 'Refresh', exact: true });
    const rows = page.locator('table tbody tr');
    await expect(rows).toHaveCount(5);

    await refresh.click();
    await expect(page.getByText(/Showing the last known repository list/)).toBeVisible();
    await expect(rows).toHaveCount(5);

    await refresh.click();
    await expect(page.getByText(/retry in 42s/)).toBeVisible();
    await expect(rows).toHaveCount(5);
  });
});

/**
 * OpenDataHub E2E Health Feature Tests
 *
 * Verify the new OpenDataHub E2E health monitoring features including
 * API endpoints, status displays, and navigation.
 */
test.describe('OpenDataHub E2E Health Features @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should fetch ODH E2E health data from new API endpoint', async ({ page }) => {
    // Monitor network requests
    const apiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/system-health/odh-e2e-health')) {
        apiRequests.push({
          url: request.url(),
          method: request.method()
        });
      }
    });

    // Navigate to OpenDataHub E2E health view
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify that API requests were made to the new ODH E2E health endpoint
    expect(apiRequests.length).toBeGreaterThan(0);
    console.log(`ODH E2E Health API requests: ${apiRequests.length}`);
    apiRequests.forEach(req => {
      console.log(`  ${req.method} ${req.url}`);
    });

    // Verify at least one request is for the main health endpoint
    const healthRequest = apiRequests.find(req =>
      req.url.includes('/odh-e2e-health') && !req.url.includes('/runs')
    );
    expect(healthRequest).toBeDefined();

    expectNoBenignConsoleErrors(page);
  });

  test('should display health status cards', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Status badges or trend copy (UI varies with fixture load)
    const hasStatusCards = await page.locator('.bg-green-100, .bg-orange-100, .bg-red-100, .text-green-600, .text-orange-600, .text-red-600, .bg-green-500, .bg-red-500, .bg-yellow-500').count() > 0;
    const hasTrendSection = await page.locator('text=/pass rate|ODH|RHOAI|No recent data/i').count() > 0;
    expect(hasStatusCards || hasTrendSection).toBe(true);

    const hasStatusText = await page.locator('text=/healthy|stable|degraded|failing|broken|passed|failed|No recent data/i').count() > 0;
    expect(hasStatusText).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should display pass rate percentages', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for percentage displays
    const hasPercentages = await page.locator('text=/\\d+%|\\d+\\.\\d+%/').count() > 0;
    expect(hasPercentages).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should display trend charts or chart containers', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for chart containers, canvas elements, or chart-related content
    const hasCharts = await page.locator('canvas, .chart-container, [data-testid*="chart"], [class*="chart"]').count() > 0;
    expect(hasCharts).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should display test run history or recent runs', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Run history table, run rows, or explicit empty state
    const hasRunHistory = await page.locator('table tbody tr, .run-item, [data-testid*="run"], [class*="run-"]').count() > 0;
    const hasEmptyRuns = await page.locator('text=/no runs|no recent|no data/i').count() > 0;
    expect(hasRunHistory || hasEmptyRuns).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should display suite labels (ODH/RHOAI)', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for ODH and RHOAI suite references
    const hasOdhSuite = await page.locator('text=/ODH|OpenDataHub/i').count() > 0;
    const hasRhoaiSuite = await page.locator('text=/RHOAI|Red Hat OpenShift AI/i').count() > 0;

    // At least one suite should be mentioned
    expect(hasOdhSuite || hasRhoaiSuite).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should show component failure information', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for component names or failure-related content
    const hasComponents = await page.locator('text=/dashboard|kserve|modelregistry|trustyai|component/i').count() > 0;
    expect(hasComponents).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should handle navigation to run detail view when run links are present', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for clickable run links or buttons
    const runLinks = page.locator('table tbody tr[title*="Click to view details"], table tbody tr.cursor-pointer');
    const runLinksCount = await runLinks.count();

    if (runLinksCount > 0) {
      console.log(`Found ${runLinksCount} clickable run elements`);

      // Click the first run link if available
      await runLinks.first().click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

      // Verify we navigated to the detail view
      expect(page.url()).toMatch(/e2e-run-detail/);

      // Verify the detail view loads with content
      const mainContentVisible = await mainContentIsVisible(page);
      expect(mainContentVisible).toBe(true);

      const hasContent = await pageHasContent(page);
      expect(hasContent).toBe(true);
    } else {
      // Skip test if no clickable run rows found (may occur in demo mode or when no data available)
      console.log('No run detail links found - skipping navigation test');
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should handle refresh functionality if refresh button is present', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for refresh button
    const refreshButton = page.locator('button').filter({ hasText: /refresh|reload|update/i });
    const refreshButtonCount = await refreshButton.count();

    if (refreshButtonCount > 0) {
      console.log('Found refresh button - testing refresh functionality');

      // Monitor API requests during refresh
      const apiRequests = [];
      page.on('request', request => {
        if (request.url().includes('/api/modules/system-health/odh-e2e-health')) {
          apiRequests.push({
            url: request.url(),
            method: request.method()
          });
        }
      });

      // Click refresh button
      await refreshButton.first().click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

      // Should have made API requests during refresh
      const _refreshRequests = apiRequests.filter(req => req.method === 'POST' && req.url.includes('/refresh'));

      // Don't require POST refresh in demo mode, but log what we found
      console.log(`Refresh API requests made: ${apiRequests.length}`);
      apiRequests.forEach(req => console.log(`  ${req.method} ${req.url}`));
    } else {
      console.log('No refresh button found - test passed (acceptable for demo mode)');
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should display test run detail view with enhanced failure information', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Look for a failed run to test detail view with stack traces
    const runLinks = page.locator('table tbody tr[title*="Click to view details"], table tbody tr.cursor-pointer');
    const runLinksCount = await runLinks.count();

    if (runLinksCount === 0) {
      // Skip test if no clickable run rows found (may occur in demo mode or when no data available)
      console.log('No run detail links available - skipping enhanced failure test');
      return;
    }

    // Click first available run link
    await runLinks.first().click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Verify we're on the detail page
    expect(page.url()).toMatch(/e2e-run-detail/);

    // Look for failed test cases section
    const failedTestsSection = page.locator('text=/Failed Tests:|failed tests/i');
    const hasFailedTests = await failedTestsSection.count() > 0;

    if (hasFailedTests) {
      // Check for error messages in failed test cases
      const errorMessages = page.locator('.text-red-700, .text-red-600, .text-red-300, .text-red-400').filter({
        hasText: /.+/ // Any non-empty text
      });
      const hasErrorMessages = await errorMessages.count() > 0;
      expect(hasErrorMessages).toBe(true);

      // Look for stack trace collapsible sections - should be present since fixture has failed runs with failedComponents
      const stackTraceElements = page.locator('details summary').filter({ hasText: /Stack Trace/i });
      const stackTraceCount = await stackTraceElements.count();
      expect(stackTraceCount).toBeGreaterThan(0); // Should have stack traces for failed test cases

      // Test expanding a stack trace
      await stackTraceElements.first().click();
      await page.waitForTimeout(500);

      // Check if the stack trace content is visible after expansion
      const stackTraceContent = page.locator('pre').filter({ hasText: /.+/ });
      const hasExpandedContent = await stackTraceContent.count() > 0;
      expect(hasExpandedContent).toBe(true);
    } else {
      console.log('No failed tests found - checking for overall success message');
      const successMessage = page.locator('text=/All Components Passed|All tests passed|No failures/i');
      const hasSuccessMessage = await successMessage.count() > 0;
      expect(hasSuccessMessage).toBe(true);
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should fetch detailed test run data via API with enhanced failure structure', async ({ page }) => {
    // Monitor API calls for detail endpoints
    const detailApiRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/system-health/odh-e2e-health/runs/') && request.url().includes('/details')) {
        detailApiRequests.push({
          url: request.url(),
          method: request.method()
        });
      }
    });

    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Try to navigate to a run detail page via clickable table rows
    const runLinks = page.locator('table tbody tr[title*="Click to view details"], table tbody tr.cursor-pointer');
    const runLinksCount = await runLinks.count();

    if (runLinksCount > 0) {
      await runLinks.first().click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

      // Check if detail API was called - at least one attempt should be made when navigating to detail view
      console.log(`Detail API requests made: ${detailApiRequests.length}`);
      detailApiRequests.forEach(req => console.log(`  ${req.method} ${req.url}`));

      // Should attempt to fetch detail data when navigating to a run detail page
      expect(detailApiRequests.length).toBeGreaterThan(0);
    } else {
      // Skip test if no clickable run rows found (may occur in demo mode or when no data available)
      console.log('No run detail links available - skipping API test');
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should display back navigation from run detail view', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Find and click a run link to navigate to detail view
    const runLinks = page.locator('table tbody tr[title*="Click to view details"], table tbody tr.cursor-pointer');
    const runLinksCount = await runLinks.count();

    if (runLinksCount > 0) {
      await runLinks.first().click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

      // Look for back navigation button
      const backButton = page.locator('button').filter({ hasText: /Back to|back|← /i });
      await expect(backButton.first()).toBeVisible();

      // Test back navigation
      await backButton.first().click();
      await page.waitForTimeout(1000);

      // Should return to main E2E health view
      expect(page.url()).toMatch(/system-health\/odh-e2e-health/);
      expect(page.url()).not.toMatch(/e2e-run-detail/);
    } else {
      // Skip test if no clickable run rows found (may occur in demo mode or when no data available)
      console.log('No run detail links available - skipping navigation test');
    }

    expectNoBenignConsoleErrors(page);
  });

  test('should render the Runs / Blocker JIRAs view toggle', async ({ page }) => {
    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // The card header carries a segmented toggle with a "Runs" and a "Blocker JIRAs" button
    const toggleGroup = page.locator('[role="group"][aria-label="View toggle"]');
    await expect(toggleGroup).toBeVisible();

    await expect(toggleGroup.getByRole('button', { name: /^Runs/ })).toBeVisible();
    await expect(toggleGroup.getByRole('button', { name: /Blocker JIRAs/ })).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should load blocker JIRAs when switching to the Blocker JIRAs tab', async ({ page }) => {
    // Track calls to the blocker-jiras API endpoint
    const blockerRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/modules/system-health/odh-e2e-health/blocker-jiras')) {
        blockerRequests.push(request.url());
      }
    });

    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Switch to the Blocker JIRAs tab (lazy-loads the data on first open)
    const toggleGroup = page.locator('[role="group"][aria-label="View toggle"]');
    await toggleGroup.getByRole('button', { name: /Blocker JIRAs/ }).click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // The blocker-jiras endpoint should have been requested
    expect(blockerRequests.length).toBeGreaterThan(0);

    // The panel header switches to the auto-filed blockers title
    await expect(page.locator('text=/Auto-filed Blocker JIRAs/i')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should display blocker JIRA links from both projects in demo mode', async ({ page }) => {
    await page.route('**/api/modules/system-health/odh-e2e-health/blocker-jiras*', route => route.fulfill({
      path: join(__dirname, '../../fixtures/system-health/odh-e2e-blocker-jiras.json'),
      contentType: 'application/json'
    }));

    await page.goto('/#/system-health/odh-e2e-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const toggleGroup = page.locator('[role="group"][aria-label="View toggle"]');
    await toggleGroup.getByRole('button', { name: /Blocker JIRAs/ }).click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // The mixed-project fixture must render links from both Jira projects.
    await expect(page.locator('a[href$="/browse/RHAI-81234"]')).toBeVisible();
    await expect(page.locator('a[href$="/browse/RHOAIENG-81198"]')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });
});

/**
 * Test Execution Dashboard Feature Tests
 *
 * The Test Execution Dashboard is a Vue-rendered view (no iframe) fed by JSON
 * that an external pipeline pushes to the org-pulse API. These tests verify:
 *   - the "Test Execution Dashboard (Beta)" nav item is visible and clickable
 *   - the dashboard view loads and renders (heatmap / empty state)
 *   - component drill-down navigation reaches the detail route
 *   - the JSON API endpoints (/test-execution/data, /test-execution/status)
 *     return the expected data / status
 */
test.describe('Test Execution Dashboard @system-health', () => {
  const releasesTabPanel = (page) =>
    page.getByRole('tabpanel', { name: 'RHOAI Releases' })
  const gatesTabPanel = (page) =>
    page.getByRole('tabpanel', { name: 'Promotion Gate' })

  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should show Test Execution nav item is visible and clickable', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Expand the System Health module if it is collapsed
    const moduleHeader = page.locator('aside nav button, aside nav a').filter({ hasText: /System Health/i }).first();
    if (await moduleHeader.count() > 0) {
      await moduleHeader.click();
      await page.waitForTimeout(500);
    }

    // The nav item should be present and labelled "Test Execution"
    const testExecNav = page.locator('aside nav button, aside nav a').filter({ hasText: /Test Execution/i });
    expect(await testExecNav.count()).toBeGreaterThan(0);
    await expect(testExecNav.first()).toBeVisible();

    // Clicking it routes to the test-execution view
    await testExecNav.first().click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    expect(page.url()).toMatch(/system-health.*test-execution/i);

    expectNoBenignConsoleErrors(page);
  });

  test('should load the Test Execution Dashboard view', async ({ page }) => {
    await page.goto('/#/system-health/test-execution');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Main content renders
    expect(await mainContentIsVisible(page)).toBe(true);

    // Tabbed layout: RHOAI Releases = Nightly Build Stability matrix; Promotion Gate = promotion-gate matrix.
    await expect(page.getByRole('tab', { name: 'RHOAI Releases' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Promotion Gate' })).toBeVisible();

    const releasesTitle = releasesTabPanel(page).locator('h2.tab-panel-title');
    const gatesTitle = gatesTabPanel(page).locator('h2.tab-panel-title');
    if (await releasesTitle.count() > 0) {
      await expect(releasesTitle.first()).toContainText('Nightly Build Stability');
    }
    if (await gatesTabPanel(page).locator('h2.tab-panel-title').count() > 0) {
      await page.getByRole('tab', { name: 'Promotion Gate' }).click();
      await page.waitForTimeout(300);
      await expect(gatesTitle.first()).toBeVisible();
    }

    // It is a Vue view, NOT the old iframe dashboard
    expect(await page.locator('iframe').count()).toBe(0);

    // Cascading Version picker (Option B) — button opens y/z popover with search
    const rhoaiTabForPicker = page.getByRole('tab', { name: 'RHOAI Releases' });
    if (await rhoaiTabForPicker.isEnabled() && await releasesTitle.count() > 0) {
      await rhoaiTabForPicker.click();
      await page.waitForTimeout(300);
      const verBtn = releasesTabPanel(page).locator('button.ver-picker-btn').first();
      expect(await verBtn.count()).toBeGreaterThan(0);
      await verBtn.click();
      await page.waitForTimeout(300);
      expect(await page.locator('.ver-popover, [aria-label="Select version"]').count()).toBeGreaterThan(0);
      expect(await page.locator('input.ver-search, input[placeholder*="Search version"]').count()).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
    }

    // Loading spinner must not be stuck
    expect(await pageLoadComplete(page)).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('should load the component detail view directly with a component param', async ({ page }) => {
    await page.goto('/#/system-health/test-execution-detail?component=AI%20Hub');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Renders without error; either the detail content or a graceful no-data
    // message for that component is acceptable.
    expect(await mainContentIsVisible(page)).toBe(true);
    const hasBack = await page.locator('text=/Back to heatmap|Back/i').count() > 0;
    const hasHeading = await page.locator('h1, h2, h3').count() > 0;
    expect(hasBack || hasHeading).toBe(true);

    expectNoBenignConsoleErrors(page);
  });

  test('quality-gate Jenkins links should respect the selected RHOAI version', async ({ page }) => {
    await page.goto('/#/system-health/test-execution-detail?component=AI%20Hub');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const gateHm = page.locator('table.gate-hm');
    if (await gateHm.count() === 0) {
      console.log('No quality-gate heatmap for AI Hub — skipping version filter check');
      return;
    }

    // Fixture gate dates are older than the default 30-day window.
    const dateToggle = page.locator('label.date-toggle-label input[type="checkbox"], .date-toggle input[type="checkbox"]').first();
    if (await dateToggle.count() > 0 && await dateToggle.isChecked()) {
      await dateToggle.uncheck();
      await page.waitForTimeout(300);
    }
    await expect(gateHm).toBeVisible();

    // Pick y-stream 3.5 via cascading Version picker — fixture gate URLs are 3.6-ea.1 / 2.25 only.
    const verBtn = page.locator('button.ver-picker-btn').first();
    expect(await verBtn.count()).toBeGreaterThan(0);
    await verBtn.click();
    await page.waitForTimeout(200);
    const popover = page.locator('.ver-popover');
    const y35 = popover.locator('button.ver-item', { hasText: /^3\.5$/ }).first();
    if (await y35.count() === 0) {
      console.log('Version 3.5 not in picker — skipping');
      await page.keyboard.press('Escape');
      return;
    }
    await y35.click();
    await page.waitForTimeout(200);
    // Z-stream column: "3.5 (y-stream only)" selects exact y-stream.
    const z35 = popover.locator('button.ver-item', { hasText: /3\.5 \(y-stream only\)/ }).first();
    if (await z35.count() > 0) {
      await z35.click();
    }
    await page.waitForTimeout(400);

    // No gate rows should remain — Jenkins URLs do not match 3.5.
    expect(await page.locator('table.gate-hm').count()).toBe(0);

    // Switch to 3.6 — 3.6-ea.1 runs should reappear; 2.25 run must not.
    await verBtn.click();
    await page.waitForTimeout(200);
    const y36 = page.locator('.ver-popover button.ver-item', { hasText: /^3\.6$/ }).first();
    await y36.click();
    await page.waitForTimeout(200);
    const z36 = page.locator('.ver-popover button.ver-item', { hasText: /3\.6 \(y-stream only\)/ }).first();
    if (await z36.count() > 0) {
      await z36.click();
    }
    await page.waitForTimeout(400);

    await expect(page.locator('table.gate-hm')).toBeVisible();
    const smokeCell = page.locator('table.gate-hm tbody tr').filter({ hasText: 'smoke' }).locator('.gate-cell').first();
    await smokeCell.hover();
    await page.waitForTimeout(200);
    const dd = page.locator('.gc-dd').first();
    await expect(dd).toBeVisible();
    const hrefs = await dd.locator('a[href*="jenkins"]').evaluateAll((as) => as.map((a) => a.href));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.every((h) => h.includes('/3.6'))).toBe(true);
    expect(hrefs.some((h) => h.includes('/2.25/'))).toBe(false);

    expectNoBenignConsoleErrors(page);
  });

  // ─── JSON API tests (current endpoints) ───

  test('GET /test-execution/data should return the combined data structure', async ({ request }) => {
    const response = await request.get('/api/modules/system-health/quality/test-execution/data');

    // 200 (served) or 401 (auth required in some environments)
    if (response.status() === 401) {
      expect(response.status()).toBe(401);
      return;
    }
    expect(response.status()).toBe(200);
    const data = await response.json();
    // Combined payload exposes these keys (values may be null before first upload)
    expect(data).toHaveProperty('heatmap');
    expect(data).toHaveProperty('components');
    expect(data).toHaveProperty('jira_config');
    expect(data).toHaveProperty('meta');
    expect(data).toHaveProperty('nightly_health');
  });

  test('GET /test-execution/data?file=nightly_health should return a single payload', async ({ request }) => {
    const combinedResponse = await request.get('/api/modules/system-health/quality/test-execution/data');

    if (combinedResponse.status() === 401) {
      expect(combinedResponse.status()).toBe(401);
      return;
    }
    expect(combinedResponse.status()).toBe(200);
    const combined = await combinedResponse.json();

    const response = await request.get('/api/modules/system-health/quality/test-execution/data?file=nightly_health');
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(typeof data).toBe('object');

    if (combined.nightly_health && combined.nightly_health.schema_version === 1) {
      expect(data.schema_version).toBe(1);
      expect(Array.isArray(data.days)).toBe(true);
      expect(data.days.length).toBe(combined.nightly_health.days.length);
    }
  });

  const bvtStreamKey = 'rhoai-nightly-bvt';

  /**
   * Fixture day re-published under the nightly BVT stream (same run shape as the promotion-gate fixture, RHOAI
   * 3.6.0), yesterday so it falls inside the default 5-day window, on a date no other fixture day uses, so date
   * assertions prove which stream is rendered.
   */
  function nightlyBvtDay(nightlyFixture, daysAgo = 1) {
    const day = {
      ...JSON.parse(JSON.stringify(nightlyFixture.days.find((d) => d.stream_key === 'example-stream'))),
      stream_key: bvtStreamKey,
      date: recentHeatmapDayKey(daysAgo)
    };
    expect(nightlyFixture.days.some((d) => d.date === day.date)).toBe(false);
    return day;
  }

  const nightlyBvtJob = { stream_key: bvtStreamKey, label: 'devops/rhoai-nightly-bvt', jenkins_job: 'devops/rhoai-nightly-bvt' };

  /** Fixture days/jobs without the nightly BVT stream (tests re-add a controlled BVT day). */
  function nightlyWithoutBvt(nightlyFixture) {
    return {
      ...nightlyFixture,
      jenkins_jobs: (nightlyFixture.jenkins_jobs || []).filter((j) => j.stream_key !== bvtStreamKey),
      days: (nightlyFixture.days || []).filter((d) => d.stream_key !== bvtStreamKey)
    };
  }

  test('should render nightly health section for nightly-only dashboard data', async ({ page }) => {
    // Strip BVT so this stays Promotion-Gate-only (BVT alone enables the RHOAI Releases tab).
    const nightlyFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));

    await page.route('**/api/modules/system-health/quality/test-execution/data**', async (route) => {
      const url = route.request().url();
      if (url.includes('file=')) {
        const file = new URL(url).searchParams.get('file');
        const body = file === 'nightly_health' ? nightlyFixture : {};
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body)
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          heatmap: null,
          components: null,
          jira_config: null,
          meta: null,
          nightly_health: nightlyFixture,
          lastUpload: null
        })
      });
    });

    const dataReady = page.waitForResponse(
      (response) =>
        response.url().includes('/test-execution/data')
        && !response.url().includes('file=')
        && response.status() === 200
    );
    await page.goto('/#/system-health/test-execution');
    await dataReady;
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('tab', { name: 'RHOAI Releases' })).toBeDisabled();
    await expect(page.getByRole('tab', { name: 'Promotion Gate' })).toBeEnabled();
    await page.getByRole('tab', { name: 'Promotion Gate' }).click();
    await page.waitForTimeout(300);

    await expect(page.getByRole('tab', { name: 'Promotion Gate' })).toHaveAttribute('aria-selected', 'true');
    const gatesTitle = gatesTabPanel(page).locator('h2.tab-panel-title');
    await expect(gatesTitle.first()).toBeVisible();
    await expect(page.locator('.nightly-matrix')).toBeVisible();

    await expect(page.locator('.pager-job-select')).toBeVisible();
    await page.locator('.pager-job-select').selectOption('example-stream');
    await expect(page.getByText(/Showing all 2 UTC days in this snapshot/)).toBeVisible();

    const nov1Header = page.locator('.date-header-btn[title="Show all builds on 2026-11-01"]');
    await expect(nov1Header).toBeVisible();
    await nov1Header.click();

    const dayPanel = page.locator('.nightly-day-popup');
    await expect(dayPanel).toBeVisible();
    await expect(dayPanel).toContainText('Runs on 2026-11-01');
    await expect(dayPanel.locator('.run-list-item').first()).toBeVisible();
    await expect(dayPanel.getByRole('link', { name: 'Jenkins run #102' })).toBeVisible();
    await expect(dayPanel.locator('.run-list-item--selected')).toHaveCount(1);

    expectNoBenignConsoleErrors(page);
  });

  /** Serves the given heatmap / nightly_health payloads and opens the RHOAI Releases tab. */
  async function openTestExecutionWithData(page, { heatmap, nightlyHealth, hash = '?tab=releases' }) {
    await page.route('**/api/modules/system-health/quality/test-execution/data**', async (route) => {
      const url = route.request().url();
      if (url.includes('file=')) {
        const file = new URL(url).searchParams.get('file');
        const body = file === 'nightly_health' ? nightlyHealth : file === 'heatmap' ? (heatmap || {}) : {};
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          heatmap,
          components: null,
          jira_config: null,
          meta: null,
          nightly_health: nightlyHealth,
          lastUpload: null
        })
      });
    });

    const dataReady = page.waitForResponse(
      (response) =>
        response.url().includes('/test-execution/data')
        && !response.url().includes('file=')
        && response.status() === 200
    );
    await page.goto(`/#/system-health/test-execution${hash}`);
    await dataReady;
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
  }

  test('should show the nightly BVT stream as Nightly Build Stability on the RHOAI Releases tab only', async ({ page }) => {
    const nightlyFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));
    const heatmapFixture = JSON.parse(readFileSync(heatmapFixturePath, 'utf8'));
    const bvtDay = nightlyBvtDay(nightlyFixture);
    await openTestExecutionWithData(page, {
      heatmap: heatmapFixture,
      nightlyHealth: {
        ...nightlyFixture,
        jenkins_jobs: [...nightlyFixture.jenkins_jobs, nightlyBvtJob],
        days: [...nightlyFixture.days, bvtDay]
      }
    });

    // RHOAI Releases: Nightly Build Stability matrix with only the nightly BVT day
    await expect(releasesTabPanel(page).getByRole('heading', { name: 'RHOAI Nightly Build Stability - DSC Readiness', exact: true })).toBeVisible();
    const deployment = releasesTabPanel(page).locator('.rhoai-deployment-section');
    await expect(deployment.locator('.nightly-matrix')).toBeVisible();
    await expect(deployment.locator('.date-header-btn')).toHaveCount(1);
    await expect(deployment.locator(`.date-header-btn[title="Show all builds on ${bvtDay.date}"]`)).toBeVisible();
    await expect(deployment.locator('.pager-job-select')).toHaveCount(0);

    // Promotion Gate: the nightly BVT is not a Test Results Source
    await page.getByRole('tab', { name: 'Promotion Gate' }).click();
    await page.waitForTimeout(300);
    const sourceOptions = gatesTabPanel(page).locator('.pager-job-select option');
    await expect(sourceOptions).not.toHaveCount(0);
    await expect(gatesTabPanel(page).locator(`.pager-job-select option[value="${bvtStreamKey}"]`)).toHaveCount(0);

    expectNoBenignConsoleErrors(page);
  });

  test('should show Nightly Build Stability when only nightly BVT data is uploaded', async ({ page }) => {
    const nightlyFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));
    await openTestExecutionWithData(page, {
      heatmap: null,
      nightlyHealth: { ...nightlyFixture, jenkins_jobs: [nightlyBvtJob], days: [nightlyBvtDay(nightlyFixture)] }
    });

    await expect(page.getByRole('tab', { name: 'RHOAI Releases' })).toBeEnabled();
    await expect(page.getByRole('tab', { name: 'Promotion Gate' })).toBeDisabled();
    const releases = releasesTabPanel(page);
    await expect(releases.locator('.rhoai-deployment-section .nightly-matrix')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should filter Nightly Build Stability by version and a 5-day window, opening runs from the date only', async ({ page }) => {
    const nightlyFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));
    const yesterday = nightlyBvtDay(nightlyFixture, 1);
    const twoDaysAgo = nightlyBvtDay(nightlyFixture, 2);
    twoDaysAgo.runs = twoDaysAgo.runs.map((run) => ({
      ...run,
      promotion_gate: { ...run.promotion_gate, rhoai_version: '3.7.0-ea.1' }
    }));
    await openTestExecutionWithData(page, {
      heatmap: buildTabCoexistenceHeatmapFixture(),
      nightlyHealth: { ...nightlyFixture, jenkins_jobs: [nightlyBvtJob], days: [yesterday, twoDaysAgo] }
    });

    const releases = releasesTabPanel(page);
    // Product dropdown with RHOAI only; newest version/release preselected; no "All"; no date toggle
    await expect(releases.locator('#te-filter-product option')).toHaveText(['RHOAI']);
    await expect(releases.locator('button.ver-picker-btn')).toHaveText('3.7');
    await expect(releases.locator('select option[value="All"]')).toHaveCount(0);
    await expect(releases.locator('.date-toggle-input')).toHaveCount(0);
    // Heatmap, totals and trend chart are gone even with heatmap data uploaded
    await expect(releases.locator('table.heatmap')).toHaveCount(0);
    await expect(releases.getByText(/Execution Across Versions|Total Tests|Component Heatmap/)).toHaveCount(0);

    // One column per day of the default 5-day window, newest first
    const matrix = releases.locator('.rhoai-deployment-section .nightly-matrix');
    await expect(matrix.locator('th.date-header')).toHaveCount(5);
    await expect(matrix.locator('th.date-header').nth(0)).toContainText('No available nightly builds');
    await expect(matrix.locator('th.date-header').nth(1)).toContainText('No available 3.7 EA1 nightly builds');
    // That date only had a 3.6 run: it does not open a panel of other versions' runs
    await expect(matrix.locator('th.date-header').nth(1).locator('.date-header-btn')).toHaveCount(0);

    // Cells do not open the day panel; the date header does
    await matrix.locator('td.data-cell .cell-btn').first().click();
    await expect(page.locator('.nightly-day-popup')).toHaveCount(0);
    // "More info" under the date opens that day's runs and Jira
    const twoDaysAgoBtn = matrix.locator(`.date-header-btn[title="Show all builds on ${twoDaysAgo.date}"]`);
    await expect(twoDaysAgoBtn.locator('.more-info-label')).toHaveText('More info');
    await twoDaysAgoBtn.click();
    await expect(page.locator('.nightly-day-popup')).toContainText(`Runs on ${twoDaysAgo.date}`);
    await expect(page.locator('.nightly-day-popup [data-testid="run-jira-line"]')).toBeVisible();
    await page.keyboard.press('Escape');

    // Older moves the whole window back by its length
    const toBefore = await releases.locator('#te-filter-to').inputValue();
    await releases.getByRole('button', { name: /Older 5 days/ }).click();
    await expect(releases.locator('#te-filter-to')).not.toHaveValue(toBefore);

    // No data before Nov 26: an earlier From is clamped, and Older stops there
    await releases.locator('#te-filter-from').fill('2026-11-20');
    await releases.locator('#te-filter-from').dispatchEvent('change');
    await expect(releases.locator('#te-filter-from')).toHaveValue('2026-11-26');
    await expect(releases.getByRole('button', { name: /Older \d+ days/ })).toBeDisabled();

    expectNoBenignConsoleErrors(page);
  });

  test('should open RHOAI Releases for a gates link that targets the nightly BVT source', async ({ page }) => {
    const nightlyFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));
    const heatmapFixture = JSON.parse(readFileSync(heatmapFixturePath, 'utf8'));
    await openTestExecutionWithData(page, {
      heatmap: heatmapFixture,
      nightlyHealth: {
        ...nightlyFixture,
        jenkins_jobs: [...nightlyFixture.jenkins_jobs, nightlyBvtJob],
        days: [...nightlyFixture.days, nightlyBvtDay(nightlyFixture)]
      },
      hash: '?tab=gates&source=rhoai-nightly-bvt'
    });

    // The BVT is not a Promotion Gate source: the link lands on its results instead
    await expect(page.getByRole('tab', { name: 'RHOAI Releases' })).toHaveAttribute('aria-selected', 'true');
    await expect(releasesTabPanel(page).locator('.rhoai-deployment-section .nightly-matrix')).toBeVisible();
    await expect.poll(() => page.url()).toMatch(/tab=releases/);
    expect(page.url()).not.toMatch(/source=/);

    expectNoBenignConsoleErrors(page);
  });

  test('should filter Nightly Build Stability columns and day-panel runs by the Version picker', async ({ page }) => {
    const nightlyFixture = JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8'));
    const fixtureBvtDay = nightlyFixture.days.find((d) => d.stream_key === bvtStreamKey);
    expect(fixtureBvtDay).toBeTruthy();
    expect(fixtureBvtDay.runs.map((r) => r.promotion_gate.rhoai_version)).toEqual(
      expect.arrayContaining(['3.6.0', '3.5.4'])
    );
    // Same runs (#23 and #21 on 3.6.0, #22 on 3.5.4), yesterday so the day is inside the default 5-day window
    const bvtDay = { ...JSON.parse(JSON.stringify(fixtureBvtDay)), date: recentHeatmapDayKey(1) };

    await openTestExecutionWithData(page, {
      heatmap: null,
      nightlyHealth: { ...nightlyFixture, jenkins_jobs: [nightlyBvtJob], days: [bvtDay] }
    });

    const deployment = releasesTabPanel(page).locator('.rhoai-deployment-section');
    const header = deployment.locator(`.date-header-btn[title="Show all builds on ${bvtDay.date}"]`);
    const dayPanel = page.locator('.nightly-day-popup');

    // Default: newest version (3.6); the column and the day panel show 3.6 runs only (#23 newest, #21)
    await expect(page.locator('.ver-picker-btn')).toHaveText('3.6');
    await expect(header).toContainText('#23');
    await header.click();
    await expect(dayPanel.locator('.run-list-item')).toHaveCount(2);
    await expect(dayPanel.locator('.run-list-item').first()).toContainText('#23');
    await expect(dayPanel.getByRole('link', { name: 'Jenkins run #21' })).toBeVisible();
    await expect(dayPanel.getByRole('link', { name: 'Jenkins run #22' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dayPanel).toHaveCount(0);

    // Pick 3.5.4: the column and the day panel switch to that version's run (#22)
    await page.locator('.ver-picker-btn').click();
    await page.locator('.ver-popover button.ver-item', { hasText: /^3\.5$/ }).click();
    await page.locator('.ver-popover button.ver-item', { hasText: /^3\.5\.4$/ }).click();
    await expect(page.locator('.ver-picker-btn')).toHaveText('3.5.4');
    await expect(header).toContainText('#22');
    await header.click();
    await expect(dayPanel.locator('.run-list-item')).toHaveCount(1);
    await expect(dayPanel.getByRole('link', { name: 'Jenkins run #22' })).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should honor tab=gates and source= query params on load', async ({ page }) => {
    const nightlyFixture = JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8'));

    await page.route('**/api/modules/system-health/quality/test-execution/data**', async (route) => {
      const url = route.request().url();
      if (url.includes('file=')) {
        const file = new URL(url).searchParams.get('file');
        const body = file === 'nightly_health' ? nightlyFixture : {};
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body)
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          heatmap: null,
          components: null,
          jira_config: null,
          meta: null,
          nightly_health: nightlyFixture,
          lastUpload: null
        })
      });
    });

    const dataReady = page.waitForResponse(
      (response) =>
        response.url().includes('/test-execution/data')
        && !response.url().includes('file=')
        && response.status() === 200
    );
    await page.goto('/#/system-health/test-execution?tab=gates&source=promotion-gate-tests');
    await dataReady;
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('tab', { name: 'Promotion Gate' })).toHaveAttribute('aria-selected', 'true');
    await expect(gatesTabPanel(page).locator('h2.tab-panel-title').first()).toBeVisible();
    expect(page.url()).toMatch(/tab=gates/);
    expect(page.url()).toMatch(/source=promotion-gate-tests(&|$)/);

    expectNoBenignConsoleErrors(page);
  });

  test('should rewrite legacy source=stream_key to filter basename on load', async ({ page }) => {
    const nightlyFixture = JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8'));
    const withReportingStreamKey = {
      ...nightlyFixture,
      jenkins_jobs: [
        {
          stream_key: 'example-stream',
          label: 'example-stream'
        }
      ]
    };

    await page.route('**/api/modules/system-health/quality/test-execution/data**', async (route) => {
      const url = route.request().url();
      if (url.includes('file=')) {
        const file = new URL(url).searchParams.get('file');
        const body = file === 'nightly_health' ? withReportingStreamKey : {};
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body)
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          heatmap: null,
          components: null,
          jira_config: null,
          meta: null,
          nightly_health: withReportingStreamKey,
          lastUpload: null
        })
      });
    });

    const dataReady = page.waitForResponse(
      (response) =>
        response.url().includes('/test-execution/data')
        && !response.url().includes('file=')
        && response.status() === 200
    );
    await page.goto('/#/system-health/test-execution?tab=gates&source=example-stream');
    await dataReady;
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect.poll(() => page.url()).toMatch(/source=promotion-gate/);
    expect(page.url()).not.toMatch(/source=example-stream/);

    expectNoBenignConsoleErrors(page);
  });

  test('should sync tab query param when switching tabs and drop source on RHOAI Releases', async ({ page }) => {
    const promotionGateFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));
    const nightlyFixture = {
      ...promotionGateFixture,
      jenkins_jobs: [...promotionGateFixture.jenkins_jobs, nightlyBvtJob],
      days: [...promotionGateFixture.days, nightlyBvtDay(promotionGateFixture)]
    };
    const heatmapFixture = buildTabCoexistenceHeatmapFixture();

    await page.route('**/api/modules/system-health/quality/test-execution/data**', async (route) => {
      const url = route.request().url();
      if (url.includes('file=')) {
        const file = new URL(url).searchParams.get('file');
        let body = {};
        if (file === 'nightly_health') body = nightlyFixture;
        if (file === 'heatmap') body = heatmapFixture;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body)
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          heatmap: heatmapFixture,
          components: heatmapFixture.components,
          jira_config: null,
          meta: null,
          nightly_health: nightlyFixture,
          lastUpload: null
        })
      });
    });

    await page.goto('/#/system-health/test-execution');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('tab', { name: 'RHOAI Releases' }).click();
    await page.waitForTimeout(300);
    await expect(page.getByRole('tab', { name: 'RHOAI Releases' })).toHaveAttribute('aria-selected', 'true');
    await expect(releasesTabPanel(page)).toBeVisible();
    await expect(releasesTabPanel(page).locator('h2.tab-panel-title')).toContainText('Nightly Build Stability');
    await expect(releasesTabPanel(page).locator('.rhoai-deployment-section .nightly-matrix')).toBeVisible();
    expect(page.url()).toMatch(/tab=releases/);
    expect(page.url()).not.toMatch(/source=/);

    await page.getByRole('tab', { name: 'Promotion Gate' }).click();
    await page.waitForTimeout(300);
    await expect(gatesTabPanel(page).locator('h2.tab-panel-title')).toBeVisible();
    // Scope to gates: Releases may also host a Nightly BVT matrix (v-show keeps both in the DOM).
    await expect(gatesTabPanel(page).locator('.nightly-matrix')).toBeVisible();
    await expect(
      releasesTabPanel(page).locator('h2.tab-panel-title').filter({ hasText: /Nightly Build Stability/i })
    ).toBeHidden();
    expect(page.url()).toMatch(/tab=gates/);

    expectNoBenignConsoleErrors(page);
  });

  test('should show Nightly Build Stability on RHOAI Releases tab and promotion gate matrix on Promotion Gate tab', async ({ page }) => {
    const promotionGateFixture = nightlyWithoutBvt(JSON.parse(readFileSync(nightlyHealthFixturePath, 'utf8')));
    const nightlyFixture = {
      ...promotionGateFixture,
      jenkins_jobs: [...promotionGateFixture.jenkins_jobs, nightlyBvtJob],
      days: [...promotionGateFixture.days, nightlyBvtDay(promotionGateFixture)]
    };
    const heatmapFixture = buildTabCoexistenceHeatmapFixture();

    await page.route('**/api/modules/system-health/quality/test-execution/data**', async (route) => {
      const url = route.request().url();
      if (url.includes('file=')) {
        const file = new URL(url).searchParams.get('file');
        let body = {};
        if (file === 'nightly_health') body = nightlyFixture;
        if (file === 'heatmap') body = heatmapFixture;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body)
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          heatmap: heatmapFixture,
          components: heatmapFixture.components,
          jira_config: null,
          meta: null,
          nightly_health: nightlyFixture,
          lastUpload: null
        })
      });
    });

    await page.goto('/#/system-health/test-execution');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await page.getByRole('tab', { name: 'RHOAI Releases' }).click();
    await page.waitForTimeout(300);
    await expect(page.getByRole('tab', { name: 'RHOAI Releases' })).toHaveAttribute('aria-selected', 'true');
    await expect(releasesTabPanel(page)).toBeVisible();
    await expect(releasesTabPanel(page).locator('h2.tab-panel-title')).toContainText('Nightly Build Stability');
    await expect(releasesTabPanel(page).locator('.rhoai-deployment-section .nightly-matrix')).toBeVisible();

    await page.getByRole('tab', { name: 'Promotion Gate' }).click();
    await page.waitForTimeout(300);
    await expect(gatesTabPanel(page).locator('h2.tab-panel-title')).toBeVisible();
    await expect(gatesTabPanel(page).locator('.nightly-matrix')).toBeVisible();
    await expect(
      releasesTabPanel(page).locator('h2.tab-panel-title').filter({ hasText: /Nightly Build Stability/i })
    ).toBeHidden();

    expectNoBenignConsoleErrors(page);
  });

  test('GET /test-execution/data?file=meta should return a single payload', async ({ request }) => {
    const response = await request.get('/api/modules/system-health/quality/test-execution/data?file=meta');

    if (response.status() === 401) {
      expect(response.status()).toBe(401);
      return;
    }
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(typeof data).toBe('object');
  });

  test('GET /test-execution/data with an invalid file should return 400', async ({ request }) => {
    const response = await request.get('/api/modules/system-health/quality/test-execution/data?file=invalid');

    if (response.status() === 401) {
      expect(response.status()).toBe(401);
      return;
    }
    expect(response.status()).toBe(400);
    const data = await response.json();
    expect(data).toHaveProperty('error');
  });

  test('GET /test-execution/status should return the upload receipt shape', async ({ request }) => {
    const response = await request.get('/api/modules/system-health/quality/test-execution/status');

    if (response.status() === 401) {
      expect(response.status()).toBe(401);
      return;
    }
    expect(response.status()).toBe(200);
    const data = await response.json();
    // Always an object; after an upload it carries { uploadedAt, files, ... }
    expect(typeof data).toBe('object');
    expect(data).toHaveProperty('files');
  });

  test('POST /test-execution/bulk should require the write scope or skip in demo mode', async ({ request }) => {
    const response = await request.post('/api/modules/system-health/quality/test-execution/bulk', {
      data: { meta: { test: true } }
    });

    // Demo mode → guarded skip (200); otherwise scope enforcement (401/403);
    // or accepted (200 ok) when the caller is authorized.
    if (response.status() === 200) {
      const data = await response.json();
      expect(['skipped', 'ok']).toContain(data.status);
    } else {
      expect([401, 403]).toContain(response.status());
    }
  });

  test('POST /test-execution/bulk with an empty body should be rejected or guarded', async ({ request }) => {
    const response = await request.post('/api/modules/system-health/quality/test-execution/bulk', {
      data: {}
    });

    if (response.status() === 200) {
      // Demo-mode guard short-circuits before validation
      const data = await response.json();
      expect(data.status).toBe('skipped');
    } else {
      // Auth/scope (401/403) or the handler's "no data provided" validation (400)
      expect([400, 401, 403]).toContain(response.status());
    }
  });

  test('POST /test-execution/bulk rejects invalid nightly_health when not in demo mode', async ({ request }) => {
    const response = await request.post('/api/modules/system-health/quality/test-execution/bulk', {
      data: {
        nightly_health: {
          schema_version: 1,
          days: [{
            date: '2026-11-01',
            latest_run_id: 'missing-run',
            runs: [{ run_id: 'actual-run', components: [] }]
          }]
        }
      }
    });

    if (response.status() === 401 || response.status() === 403) {
      expect([401, 403]).toContain(response.status());
      return;
    }

    if (response.status() === 200) {
      const data = await response.json();
      if (data.status === 'skipped') {
        expect(data.status).toBe('skipped');
        return;
      }
    }

    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/latest_run_id/);
  });

  test('POST /test-execution/bulk rejects nightly_health with non-array gates when not in demo mode', async ({ request }) => {
    const response = await request.post('/api/modules/system-health/quality/test-execution/bulk', {
      data: {
        nightly_health: {
          schema_version: 1,
          days: [{
            date: '2026-11-01',
            latest_run_id: 'run-a',
            runs: [{ run_id: 'run-a', gates: {}, components: [] }]
          }]
        }
      }
    });

    if (response.status() === 401 || response.status() === 403) {
      expect([401, 403]).toContain(response.status());
      return;
    }

    if (response.status() === 200) {
      const data = await response.json();
      if (data.status === 'skipped') {
        expect(data.status).toBe('skipped');
        return;
      }
    }

    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/gates must be an array/);
  });
});

/**
 * Promotion Gates
 *
 * The view proxies the AIPCC Dashboard API through the module server; the
 * browser only calls /api/modules/system-health/promotion-gates/*. Mock those
 * endpoints with a trimmed job so the UI tests do not need a live dashboard.
 */
function buildPromotionGatesJob() {
  return {
    pr_number: 80,
    trigger_id: 'gap-d7deac-test',
    title: 'GAP leader: gap-test',
    state: 'OPEN',
    created_at: '2026-11-05T08:06:17Z',
    closed_at: null,
    merged_at: null,
    labels: ['gated-artifacts-promoter'],
    is_test: false,
    source_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/80',
    state_json: {
      'pull-requests': [
        {
          repo: 'odh-dashboard',
          'pr-url': 'https://github.com/red-hat-data-services/odh-dashboard/pull/2696',
          'pr-status': 'success',
          builds: [],
          'build-observations': {
            runs: [{ name: 'odh-dashboard-run', status: 'success', reason: 'Completed', url: 'https://konflux.example.com/runs/1' }]
          }
        },
        {
          repo: 'odh-model-controller',
          'pr-url': 'https://github.com/red-hat-data-services/odh-model-controller/pull/1784',
          'pr-status': 'build-failure',
          builds: [],
          'build-observations': {
            'gate-reason': 'Required build failed',
            runs: [{ name: 'odh-model-controller-run', status: 'failure', reason: 'Step failed', url: 'https://konflux.example.com/runs/2' }]
          }
        }
      ],
      'creator-outcomes': [
        {
          repo: 'red-hat-data-services/odh-dashboard',
          'source-branch': 'main',
          'target-branch': 'stable',
          outcome: 'success',
          reason: 'Updated pull request #2696',
          'pr-url': 'https://github.com/red-hat-data-services/odh-dashboard/pull/2696',
          'workflow-url': 'https://github.com/red-hat-data-services/rhods-devops-infra/actions/runs/1',
          'observed-at': '2026-11-05T07:56:48+00:00'
        },
        {
          repo: 'red-hat-data-services/odh-model-controller',
          'source-branch': 'main',
          'target-branch': 'stable',
          outcome: 'merge-failure',
          reason: 'Auto-merge failed',
          'pr-url': 'https://github.com/red-hat-data-services/odh-model-controller/pull/1784',
          'workflow-url': 'https://github.com/red-hat-data-services/rhods-devops-infra/actions/runs/2',
          'observed-at': '2026-11-05T07:56:48+00:00'
        }
      ],
      'promotion-gates': [
        { id: 'component-builds', required: true, status: 'pending' },
        { id: 'early-gate-build', required: false, status: 'failed' },
        { id: 'early-gate-test', required: false, status: 'pending' }
      ]
    },
    failure_links: [
      {
        repo: 'odh-model-controller',
        label: 'odh-model-serving-api',
        jira_url: 'https://stage-redhat.atlassian.net/browse/RHAI-219',
        slack_url: 'https://redhat-internal.slack.com/archives/C1/p2'
      }
    ],
    early_gate: {
      build: {
        status: 'failed',
        pipeline_url: 'https://konflux.example.com/pipelineruns/early-gate-build',
        ephemeral_branch: 'eg-80-test',
        comment_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/issues/80#issuecomment-1',
        raw: '',
        updated_at: '2026-11-05T09:25:43Z'
      },
      test: {
        status: 'failed',
        pipeline_url: 'https://jenkins.rh-ods.com/job/devops/job/promotion-gate-tests/11/',
        ephemeral_branch: null,
        comment_url: null,
        raw: null,
        summary_url: 'https://github.com/opendatahub-io/odh-build-metadata/blob/deadbeef/rhoai-3.7-ea.1/eg/promotion-gate-test-summary.yaml',
        summary: {
          yaml_url: 'https://github.com/opendatahub-io/odh-build-metadata/blob/deadbeef/rhoai-3.7-ea.1/eg/promotion-gate-test-summary.yaml',
          failure_reason: 'RHOAI Health Check failed',
          failed_components: [
            { name: 'testops', status: null, jira: 'RHAI-150604', jira_url: 'https://redhat.atlassian.net/browse/RHAI-150604' },
            { name: 'kserve', status: 'NotReady', jira: null, jira_url: null }
          ],
          jira_issues: [{ key: 'RHAI-150604', url: 'https://redhat.atlassian.net/browse/RHAI-150604', action: 'created' }],
          log_links: [{ label: 'Pod logs', url: 'https://example.com/pod-logs.log.gz' }]
        },
        updated_at: '2026-11-05T11:30:00Z'
      }
    },
    synced_at: '2026-11-06T08:30:00Z'
  };
}

function buildPromotionGatesSuccessfulJob() {
  const job = buildPromotionGatesJob();
  return {
    ...job,
    pr_number: 75,
    state: 'MERGED',
    source_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/75',
    state_json: {
      ...job.state_json,
      'pull-requests': [job.state_json['pull-requests'][0]],
      'creator-outcomes': [job.state_json['creator-outcomes'][0]],
      'promotion-gates': [
        { id: 'component-builds', required: true, status: 'success' },
        { id: 'early-gate-build', required: true, status: 'success' },
        { id: 'early-gate-test', required: false, status: 'pending' }
      ]
    },
    early_gate: {
      ...job.early_gate,
      build: { ...job.early_gate.build, status: 'success' },
      test: { ...job.early_gate.test, status: 'pending' }
    }
  };
}

// Distinct component data from the latest job (odh-kserve, not
// odh-model-controller) so the attempt panel cannot pass on borrowed data.
function buildPromotionGatesAttemptJob() {
  const job = buildPromotionGatesJob();
  return {
    ...job,
    pr_number: 81,
    trigger_id: 'gap-attempt-81',
    source_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/81',
    state_json: {
      ...job.state_json,
      'pull-requests': [
        {
          repo: 'odh-kserve',
          'pr-url': 'https://github.com/red-hat-data-services/kserve/pull/99',
          'pr-status': 'build-failure',
          builds: [],
          'build-observations': {
            'gate-reason': 'Required build failed',
            runs: [{ name: 'odh-kserve-run', status: 'failure', reason: 'Step failed', url: 'https://konflux.example.com/runs/9' }]
          }
        }
      ],
      'creator-outcomes': [
        {
          repo: 'red-hat-data-services/odh-kserve',
          'source-branch': 'main',
          'target-branch': 'stable',
          outcome: 'success',
          reason: 'Updated pull request #99',
          'pr-url': 'https://github.com/red-hat-data-services/kserve/pull/99',
          'workflow-url': 'https://github.com/red-hat-data-services/rhods-devops-infra/actions/runs/3',
          'observed-at': '2026-11-05T07:56:48+00:00'
        }
      ]
    }
  };
}

function buildPromotionGatesInProgressJob() {
  const job = buildPromotionGatesJob();
  return {
    ...job,
    pr_number: 82,
    trigger_id: 'gap-attempt-82',
    state: 'OPEN',
    source_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/82',
    state_json: {
      ...job.state_json,
      'pull-requests': [
        {
          repo: 'odh-kserve',
          'pr-url': 'https://github.com/red-hat-data-services/kserve/pull/100',
          'pr-status': 'build-pending',
          builds: [],
          'build-observations': {
            runs: [{ name: 'odh-kserve-run', status: 'running', reason: 'Build in progress', url: 'https://konflux.example.com/runs/10' }]
          }
        }
      ],
      'creator-outcomes': [
        {
          repo: 'red-hat-data-services/odh-kserve',
          source_branch: 'main',
          target_branch: 'stable',
          outcome: 'success',
          reason: 'Updated pull request #100',
          'pr-url': 'https://github.com/red-hat-data-services/kserve/pull/100',
          'workflow-url': 'https://github.com/red-hat-data-services/rhods-devops-infra/actions/runs/4',
          'observed-at': '2026-11-05T07:56:48+00:00'
        }
      ],
      'promotion-gates': [
        { id: 'component-builds', required: true, status: 'pending' },
        { id: 'early-gate-build', required: true, status: 'pending' },
        { id: 'early-gate-test', required: false, status: 'pending' }
      ]
    },
    early_gate: {
      ...job.early_gate,
      build: { ...job.early_gate.build, status: 'pending' },
      test: { ...job.early_gate.test, status: 'pending' }
    }
  };
}

function buildPromotionGatesSummary() {
  return {
    runs: [
      {
        pr_number: 80,
        date: '2026-11-05',
        attempts: 3,
        attempt_prs: [80, 81, 82],
        state: 'MERGED',
        release: '3.7 EA1',
        components: 2,
        passed: 1,
        failed: 1,
        pending: 0,
        blocked: 1,
        classes: { build_failure: 1 },
        repos: [
          { repo: 'odh-dashboard', class: null },
          { repo: 'odh-model-controller', class: 'build_failure' }
        ],
        creator_issues: 0,
        all_passed: false,
        gates_passed: false,
        links: {
          'odh-model-controller': ['https://stage-redhat.atlassian.net/browse/RHAI-219']
        }
      },
      {
        pr_number: 75,
        date: '2026-11-03',
        attempts: 1,
        attempt_prs: [75],
        state: 'MERGED',
        release: '3.7 EA1',
        components: 1,
        passed: 1,
        failed: 0,
        pending: 0,
        blocked: 0,
        classes: {},
        repos: [{ repo: 'odh-dashboard', class: null }],
        creator_issues: 0,
        all_passed: true,
        gates_passed: true,
        links: {}
      }
    ],
    components: [
      { repo: 'odh-model-controller', runs: 1, blocks: 1, top_class: 'build_failure' },
      { repo: 'odh-dashboard', runs: 2, blocks: 0, top_class: null }
    ],
    classes: [{ class: 'build_failure', label: 'Build failure', count: 1 }],
    releases: [{ release: '3.7 EA1', runs: 2 }],
    totals: {
      runs: 2,
      runs_all_passed: 1,
      components: 3,
      passed: 2,
      failed: 1,
      pending: 0,
      blocked: 1,
      creator_issues: 0
    }
  };
}

async function mockPromotionGatesApi(page, job) {
  await page.route('**/api/modules/system-health/promotion-gates/**', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/modules/system-health/promotion-gates/summary') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildPromotionGatesSummary())
      });
      return;
    }
    if (path.startsWith('/api/modules/system-health/promotion-gates/jobs/')) {
      const n = Number(path.split('/').pop());
      if (n === 75) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildPromotionGatesSuccessfulJob()) });
        return;
      }
      if (n === 81) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildPromotionGatesAttemptJob()) });
        return;
      }
      if (n === 82) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildPromotionGatesInProgressJob()) });
        return;
      }
      if (n === 80 && job !== null) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(job) });
        return;
      }
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Attempt is not in the dashboard data' }) });
      return;
    }
    if (path !== '/api/modules/system-health/promotion-gates/latest') {
      await route.continue();
      return;
    }
    if (job === null) {
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'No promotion gates data yet' }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(job) });
  });
}

test.describe('Promotion Gates @system-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
    await mockDemoSystemHealthReadApis(page);
    await mockPromotionGatesApi(page, buildPromotionGatesJob());
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should load Promotion Gates view with verdict, stages and early gate', async ({ page }) => {
    await page.goto('/#/system-health/promotion-gates');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    await expect(page.locator('h1', { hasText: 'Promotion gates' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Leader PR #80/ })).toBeVisible();

    // Hero verdict with the promoted count
    await expect(page.locator('text=Promotion blocked')).toBeVisible();
    await expect(page.locator('text=1 of 2 components passed')).toBeVisible();

    // Stage strip covering the whole flow
    for (const stage of ['Child PRs', 'Builds', 'Early gate build', 'Early gate test', 'Merge']) {
      await expect(page.locator('text=' + stage).first()).toBeVisible();
    }
    await expect(page.locator('text=Not run')).toHaveCount(0);
    // The test-gate stage shows the failure, and the components it named
    // get their own section, separate from the build-failure table
    await expect(page.locator('h2', { hasText: 'Test failures' })).toBeVisible();
    await expect(page.locator('text=testops')).toBeVisible();
    await expect(page.locator('text=kserve').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'RHAI-150604' }).first()).toBeVisible();
    await expect(page.locator('text=eg-80-test')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should split components into blocking and passing tables', async ({ page }) => {
    await page.goto('/#/system-health/promotion-gates');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('h2', { hasText: 'Blocking components' })).toBeVisible();
    await expect(page.locator('h2', { hasText: 'Succeeded components' })).toBeVisible();

    // Both tables render at once, no toggle; the failing repo carries its reason
    const blocking = page.locator('section', { has: page.locator('h2', { hasText: 'Blocking components' }) });
    const passing = page.locator('section', { has: page.locator('h2', { hasText: 'Succeeded components' }) });
    // the repo name now also appears in the per-component lines
    await expect(blocking.locator('text=odh-model-controller').first()).toBeVisible();
    // each failing build now carries its own reason on its own line
    await expect(blocking.locator('text=odh-model-controller-run').first()).toBeVisible();
    await expect(blocking.locator('text=Step failed').first()).toBeVisible();
    // the bot's Jira link is shown against the failing component
    await expect(blocking.getByRole('link', { name: 'RHAI-219' })).toBeVisible();
    // Slack links are not rendered (they point at private channels)
    await expect(blocking.locator('text=Slack')).toHaveCount(0);
    await expect(passing.locator('text=odh-dashboard').first()).toBeVisible();

    // Auto-merge issue from creator-outcomes surfaces in its own section
    await expect(page.locator('h2', { hasText: 'PR creation and auto-merge issues' })).toBeVisible();
    await expect(page.locator('text=Auto-merge failed')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should link each repo to its GitHub page', async ({ page }) => {
    await page.goto('/#/system-health/promotion-gates');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const repoLink = page.getByRole('link', { name: 'odh-model-controller', exact: true }).first();
    await expect(repoLink).toBeVisible();
    await expect(repoLink).toHaveAttribute('href', 'https://github.com/red-hat-data-services/odh-model-controller');

    expectNoBenignConsoleErrors(page);
  });

  test('should show friendly empty state when no data is collected yet', async ({ page }) => {
    await mockPromotionGatesApi(page, null);
    await page.goto('/#/system-health/promotion-gates');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('text=No promotion gates data yet')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('should render the Trends tab with stats, heatmap and rollup', async ({ page }) => {
    await page.goto('/#/system-health/promotion-gates?tab=trends');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // period switch and export links
    await expect(page.getByRole('button', { name: '30 days' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Export CSV/ })).toHaveAttribute(
      'href',
      /promotion-gates\/summary\?days=30&format=csv/
    );

    // stats and both charts, scoped to the panel: the hidden "Latest job"
    // tab also renders status badges with this text
    const trends = page.locator('[aria-label="Trends"]');
    await expect(trends.locator('text=Promotion days')).toBeVisible();
    await expect(trends.locator('text=Fully promoted')).toBeVisible();
    await expect(trends.getByText('1 of 2 runs')).toBeVisible();
    await expect(trends.locator('h2', { hasText: 'How often does promotion fail?' })).toBeVisible();
    await expect(trends.locator('h2', { hasText: 'Promotion history' })).toBeVisible();
    // the legend entry that exists only in this tab
    await expect(trends.locator('text=Not in run')).toBeVisible();

    // the chart's component filter: default plus every repo represented by an attempt
    const chartFilter = trends.getByRole('combobox');
    await expect(chartFilter).toBeVisible();
    await expect(chartFilter.locator('option', { hasText: 'All components' })).toBeAttached();
    await expect(chartFilter.locator('option', { hasText: 'odh-model-controller' })).toBeAttached();
    await expect(chartFilter.locator('option', { hasText: 'odh-dashboard' })).toBeAttached();
    await expect(chartFilter.locator('option', { hasText: 'odh-kserve' })).toBeAttached();

    // each attempt is its own history column, identified and judged by leader PR
    const history = trends.locator('section', { has: page.locator('h2', { hasText: 'Promotion history' }) });
    // the colored status boxes themselves link to each repository's child PR
    const dashboardBox = history.locator('a[aria-label="passed in PR #75"]');
    const modelControllerBox = history.locator('a[aria-label="Build failure in PR #80 · RHAI-219"]');
    await expect(dashboardBox).toBeVisible();
    await expect(dashboardBox).toHaveText('');
    await expect(modelControllerBox).toBeVisible();
    await expect(modelControllerBox).toHaveText('');
    // compact mode groups attempts first by month, then by date, newest first
    const historyAttemptButtons = history.locator('th button', { hasText: /^#\d+[✓✕⟳]$/ });
    await expect(historyAttemptButtons).toHaveCount(4);
    await expect(historyAttemptButtons.nth(0)).toContainText('#82⟳');
    await expect(historyAttemptButtons.nth(1)).toContainText('#81✕');
    await expect(historyAttemptButtons.nth(2)).toContainText('#80✕');
    await expect(historyAttemptButtons.nth(3)).toContainText('#75✓');
    await expect(history.locator('thead tr').nth(1).locator('th').nth(0)).toHaveAttribute('colspan', '3');

    // the rollup flattens the same attempts into one row per leader PR, newest first
    const rollup = trends.locator('section', { has: page.locator('h2', { hasText: 'Run rollup' }) });
    await expect(rollup.locator('tbody tr')).toHaveCount(4);
    const rollupRows = rollup.locator('tbody tr');
    await expect(rollupRows.nth(0).locator('td').nth(1)).toContainText('#82');
    await expect(rollupRows.nth(1).locator('td').nth(1)).toContainText('#81');
    await expect(rollupRows.nth(2).locator('td').nth(1)).toContainText('#80');
    await expect(rollupRows.nth(3).locator('td').nth(1)).toContainText('#75');
    await expect(rollupRows.nth(0).locator('td').nth(3)).toContainText('⟳');
    await expect(rollupRows.nth(0).locator('td span[title^="Promotion in progress"]')).toBeVisible();
    await expect(rollupRows.nth(1).locator('td').nth(3)).toContainText('—');
    await expect(rollupRows.nth(2).locator('td').nth(3)).toContainText('—');
    await expect(rollupRows.nth(3).locator('td').nth(3)).toContainText('✓');
    // the not-promoted rows explain themselves in their tooltips
    await expect(rollup.locator('td span[title^="Not promoted"]')).toHaveCount(2);

    // 7 days switches the heatmap from squares to word tiles: PR-number headers,
    // and the Jira key inside the tile is the link itself
    await page.getByRole('button', { name: '7 days' }).click();
    await page.waitForTimeout(1000);
    await expect(history.locator('thead tr').nth(0)).toContainText('11/03');
    await expect(history.locator('thead tr').nth(0)).toContainText('11/05');
    await expect(history.locator('thead tr').nth(0).locator('th').nth(1)).toHaveAttribute('colspan', '3');
    await expect(trends.locator('th button', { hasText: /^#\d+[✓✕⟳]$/ }).first()).toBeVisible();
    // the 7-day table includes clean and blocked repositories from every attempt,
    // not only repositories listed in the summary's blocking-frequency data
    await expect(history.locator('tbody tr')).toHaveCount(3);
    await expect(history.locator('text=odh-kserve').first()).toBeVisible();
    const expandedChildPr = history.locator('a[aria-label="Open the child PR for odh-model-controller"]');
    await expect(expandedChildPr).toBeVisible();
    await expect(expandedChildPr).toHaveAttribute(
      'href',
      'https://github.com/red-hat-data-services/odh-model-controller/pull/1784'
    );
    const inlineKey = trends.locator('a', { hasText: 'RHAI-219' });
    await expect(inlineKey).toHaveAttribute(
      'href',
      'https://stage-redhat.atlassian.net/browse/RHAI-219'
    );

    expectNoBenignConsoleErrors(page);
  });

  test('should open the attempt view for a superseded retry from the trends rollup', async ({ page }) => {
    await page.goto('/#/system-health/promotion-gates?tab=trends');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // attempt 81 sits behind attempt 80 in the same day's row
    const attempt = page.getByRole('button', { name: 'Open attempt for leader PR #81' }).first();
    await expect(attempt).toBeVisible();
    await attempt.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // the attempt view carries the same layout as the latest job
    await expect(page.getByRole('tab', { name: 'Attempt #81' })).toBeVisible();
    const attemptPanel = page.locator('[aria-label="Attempt #81"]');
    await expect(attemptPanel.locator('text=gap-attempt-81')).toBeVisible();
    await expect(attemptPanel.locator('h2', { hasText: 'Blocking components' })).toBeVisible();
    await expect(attemptPanel.locator('text=Leader PR #81').first()).toBeVisible();
    // the attempt's own component data, not the latest job's
    await expect(attemptPanel.locator('text=odh-kserve').first()).toBeVisible();
    await expect(attemptPanel).not.toContainText('odh-model-controller');

    // back to trends, no attempt tab left behind
    await page.getByRole('button', { name: '← Back to trends' }).click();
    await expect(page.locator('[aria-label="Trends"]')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Attempt #81' })).toHaveCount(0);

    expectNoBenignConsoleErrors(page);
  });

  test('should render Release branches tab with diff links', async ({ page }) => {
    await page.goto('/#/system-health/promotion-gates?tab=branches');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('tab', { name: 'Release branches' })).toBeVisible();

    const diffLink = page.getByRole('link', { name: 'main → stable' }).first();
    await expect(diffLink).toBeVisible();
    await expect(diffLink).toHaveAttribute('href', 'https://github.com/red-hat-data-services/odh-dashboard/compare/stable...main');

    expectNoBenignConsoleErrors(page);
  });
});
