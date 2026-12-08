const { test, expect } = require('@playwright/test');
const { DEFAULT_PAGE_WAIT_TIME } = require('./constants');
const { setupErrorTracking, logCapturedErrors, pageHasContent, pageLoadComplete, mainContentIsVisible } = require('./helpers');

for (const [path, heading] of [
  ['ai-catalyst//board', 'Monthly Board'],
  ['ai%2Dcatalyst/report', 'Monthly Report'],
]) {
  test(`@ai-catalyst ${heading} honors normalized links and reports unavailable months`, async ({ page }) => {
    let failSeptember = true;
    await page.route('**/api/modules/ai-catalyst/boards/2026-09*', route => failSeptember
      ? route.fulfill({ status: 503, json: { error: 'September fetch failed' } })
      : route.continue());
    await page.goto(`/#/${path}?month=2026-09`);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByText('September fetch failed')).toBeVisible();
    await page.evaluate(() => { window.location.hash = window.location.hash.replace('2026-09', '2026-08'); });
    await expect(page.getByText('Board for 2026-08 is unavailable.')).toBeVisible();
    await page.evaluate(() => { window.location.hash = window.location.hash.replace('2026-08', '%'); });
    await expect(page.getByText('Board for % is unavailable.', { exact: true })).toBeVisible();
    failSeptember = false;
    await page.locator('main select').first().selectOption('2026-09');
    await expect(page).toHaveURL(/month=2026-09$/);
    await expect(page.getByText('Board for 2026-08 is unavailable.')).toHaveCount(0);
    await expect(page.locator(heading === 'Monthly Board' ? 'main .grid h3' : '[data-testid="highlight-card"]').first()).toBeVisible();
  });

  test(`@ai-catalyst ${heading} waits for the index and finishes loading an empty list`, async ({ page }) => {
    let releaseIndex;
    const pending = new Promise(resolve => { releaseIndex = resolve; });
    await page.route('**/api/modules/ai-catalyst/boards', async route => {
      await pending;
      await route.fulfill({ json: { boards: [] } });
    });
    try {
      await page.goto(`/#/${path}?month=2026-06`);
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await page.evaluate(() => { window.location.hash = window.location.hash.replace('2026-06', '2026-09'); });
      await expect(page.locator('main .animate-pulse').first()).toBeVisible();
      await expect(page.getByText('Board for 2026-09 is unavailable.')).toHaveCount(0);
      await page.evaluate(() => { window.location.hash = window.location.hash.split('?')[0]; });
      await expect(page).not.toHaveURL(/\?month=/);
    } finally {
      releaseIndex();
    }
    await expect(page.getByText(/No candidates (found|for this month)/)).toBeVisible();
  });
}
test('@ai-catalyst Board filters preserve index loading and errors', async ({ page }) => {
  let releaseIndex;
  const pending = new Promise(resolve => { releaseIndex = resolve; });
  await page.route('**/api/modules/ai-catalyst/boards', async route => {
    await pending;
    await route.fulfill({ status: 503, json: { error: 'Board index fetch failed' } });
  });
  const status = page.getByRole('combobox').filter({ has: page.getByRole('option', { name: 'All statuses' }) });
  try {
    await page.goto('/#/ai-catalyst/board?month=2026-09');
    await status.selectOption('approved');
    await expect(page.locator('main .animate-pulse').first()).toBeVisible();
  } finally {
    releaseIndex();
  }
  const error = page.getByText('Board index fetch failed');
  await expect(error).toBeVisible();
  await status.selectOption('');
  await expect(error).toBeVisible();
});

test('@ai-catalyst incomplete candidate links lead to the requested board', async ({ page }) => {
  await page.goto('/#/ai-catalyst/candidate-detail?month=2026-06');
  await expect(page.getByText('This link is missing a candidate ID.')).toBeVisible();
  await page.getByRole('button', { name: 'Open Monthly Board' }).click();
  await expect(page.getByRole('heading', { name: 'Monthly Board' })).toBeVisible();
  await expect(page.locator('main select').first()).toHaveValue('2026-06');
});

test.describe('AI Catalyst candidate detail fields @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('hides a placeholder problem statement but keeps customer relevance', async ({ page }) => {
    await page.route('**/api/modules/ai-catalyst/candidates/*', route => route.fulfill({
      json: {
        title: 'Placeholder Candidate',
        category: 'model-inference',
        source: 'github',
        problemStatement: 'n/a',
        proposedPoc: 'n/a',
        expectedOutcome: 'none',
        customerRelevance: 'Relevant for OpenShift AI inference.',
      },
    }));

    await page.goto('/#/ai-catalyst/candidate-detail?id=org%2Fplaceholder&month=2026-09');
    await expect(page.getByRole('heading', { name: 'Placeholder Candidate' })).toBeVisible();
    await expect(page.getByText('Problem Statement')).toHaveCount(0);
    await expect(page.getByText('Proposed POC')).toHaveCount(0);
    await expect(page.getByText('Expected Outcome')).toHaveCount(0);
    await expect(page.getByText('Customer Relevance')).toBeVisible();
    await expect(page.getByText('Relevant for OpenShift AI inference.')).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

/**
 * Integration tests for AI Catalyst module (includes Showcase)
 *
 * These tests verify:
 * - Module loads and renders correctly
 * - Catalog view displays entries and filters
 * - Detail view navigates and renders entry content
 * - API endpoints return expected data
 *
 * The feed-sync suite owns its disposable backend and local feed stub in
 * ai-catalyst-feed-sync.spec.js.
 *
 * Tag: @ai-catalyst
 * Usage: npx playwright test --grep @ai-catalyst
 */

test.describe('AI Catalyst Module @ai-catalyst', () => {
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

    const moduleNav = page.locator('aside nav').filter({ hasText: 'AI Catalyst' });
    const count = await moduleNav.count();
    expect(count).toBeGreaterThan(0);

    const moduleLink = moduleNav.first();
    await expect(moduleLink).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should navigate to catalog view when clicked', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const moduleHeader = page.locator('aside nav button').filter({ hasText: 'AI Catalyst' }).first();
    await moduleHeader.click();
    await page.waitForTimeout(500);

    const viewLink = page.locator('aside nav button').filter({ hasText: 'Catalog' }).first();
    await viewLink.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    expect(page.url()).toMatch(/ai-catalyst\/catalog/);

    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should expose the September board and its data science candidates', async ({ page }) => {
    await page.goto('/#/ai-catalyst/board');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const heading = page.locator('h1').filter({ hasText: 'Monthly Board' });
    await expect(heading).toBeVisible();

    const monthSelect = page.locator('select').first();
    await expect(monthSelect).toHaveValue('2026-09');

    const dataScienceFilter = page.locator('button').filter({ hasText: 'Data Science' }).first();
    await expect(dataScienceFilter).toBeVisible();
    await expect(page.locator('[data-testid="feasibility-reason"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="candidate-summary"]')).toHaveCount(5);
    await dataScienceFilter.click();

    const cards = page.locator('main .grid h3');
    await expect(cards).toHaveCount(18);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should render problem statements on the June board', async ({ page }) => {
    await page.goto('/#/ai-catalyst/board?month=2026-06');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.locator('select').first()).toHaveValue('2026-06');

    const vllmCard = page.locator('main .grid > div').filter({ has: page.locator('h3', { hasText: 'vLLM Attention Surgeon' }) });
    await expect(vllmCard.locator('[data-testid="candidate-summary"]')).toContainText('Large language models waste compute on redundant attention heads.');
    await expect(page.locator('[data-testid="candidate-summary"]')).toHaveCount(14);
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toHaveCount(0);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst Catalog @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should display entries in card grid', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const hasContent = await pageHasContent(page);
    expect(hasContent).toBe(true);

    const pageHasFinishedLoading = await pageLoadComplete(page);
    expect(pageHasFinishedLoading).toBe(true);

    const heading = page.locator('h1').filter({ hasText: 'AI Catalyst Showcase' });
    await expect(heading).toBeVisible();

    const cards = page.locator('main .grid .rounded-xl');
    const cardCount = await cards.count();
    expect(cardCount).toBeGreaterThan(0);
    console.log(`Catalog card count: ${cardCount}`);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should display pillar filter tiles', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const allPillarsButton = page.locator('button').filter({ hasText: 'All Pillars' });
    await expect(allPillarsButton).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should have search and filter controls', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const searchInput = page.locator('input[placeholder="Search projects..."]');
    await expect(searchInput).toBeVisible();

    const needFilter = page.locator('select').filter({ hasText: 'All customer needs' });
    await expect(needFilter).toBeVisible();

    const capFilter = page.locator('select').filter({ hasText: 'All capabilities' });
    await expect(capFilter).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should navigate to detail view on card click', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const firstCardTitle = page.locator('main .grid h3').first();
    await firstCardTitle.click();
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    expect(page.url()).toMatch(/ai-catalyst\/showcase-detail\?slug=/);

    const backButton = page.locator('button').filter({ hasText: 'Back to catalog' });
    await expect(backButton).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst Showcase API @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should return entries from API', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const response = await page.request.get('/api/modules/ai-catalyst/showcase/entries');
    expect(response.ok()).toBe(true);

    const data = await response.json();
    expect(data).toHaveProperty('entries');
    expect(data).toHaveProperty('pillars');
    expect(data).toHaveProperty('totalEntries');
    expect(data.entries.length).toBeGreaterThan(0);
    expect(data.pillars.length).toBeGreaterThan(0);
    console.log(`API returned ${data.totalEntries} entries, ${data.pillars.length} pillars`);
  });

  test('should include the data science pillar metadata', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const response = await page.request.get('/api/modules/ai-catalyst/showcase/entries');
    expect(response.ok()).toBe(true);

    const data = await response.json();
    const pillar = data.pillars.find(p => p.pillarKey === 'data-science-engineering');
    expect(pillar).toMatchObject({
      title: 'Data Science & Data Engineering',
      shortTitle: 'Data Science',
      sortOrder: 50,
      color: '#06b6d4'
    });
  });
});

test.describe('AI Catalyst Monthly Board API @ai-catalyst', () => {
  test('should return the complete September board with data science results', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const response = await page.request.get('/api/modules/ai-catalyst/boards/2026-09');
    expect(response.ok()).toBe(true);

    const data = await response.json();
    expect(data.month).toBe('2026-09');
    expect(data.total).toBe(145);
    expect(data.candidates).toHaveLength(145);
    expect(new Set(data.candidates.map(candidate => candidate.category))).toEqual(new Set([
      'agentic-ai',
      'management-observability-security',
      'model-inference',
      'model-customization',
      'data-science-engineering'
    ]));
    expect(data.candidates.filter(candidate => candidate.category === 'data-science-engineering')).toHaveLength(18);
    expect(data.candidates.every(candidate => candidate.impactScore != null)).toBe(true);

    const juneResponse = await page.request.get('/api/modules/ai-catalyst/boards/2026-06');
    expect(juneResponse.ok()).toBe(true);

    const juneData = await juneResponse.json();
    expect(new Set(juneData.pillars.map(pillar => pillar.pillarKey))).toEqual(new Set([
      'agentic-ai',
      'management-observability-security',
      'model-inference',
      'model-customization'
    ]));
    expect(juneData.pillars.some(pillar => pillar.pillarKey === 'data-science-engineering')).toBe(false);
  });
});

test.describe('AI Catalyst Report @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('should navigate to report view', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const moduleHeader = page.locator('aside nav button').filter({ hasText: 'AI Catalyst' }).first();
    await moduleHeader.click();
    await page.waitForTimeout(500);

    const reportLink = page.locator('aside nav button').filter({ hasText: 'Report' }).first();
    await reportLink.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    expect(page.url()).toMatch(/ai-catalyst\/report/);

    const mainContentVisible = await mainContentIsVisible(page);
    expect(mainContentVisible).toBe(true);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should display report heading and charts', async ({ page }) => {
    await page.goto('/#/ai-catalyst/report');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const heading = page.locator('h1').filter({ hasText: 'Monthly Report' });
    await expect(heading).toBeVisible();

    const pageHasFinishedLoading = await pageLoadComplete(page);
    expect(pageHasFinishedLoading).toBe(true);

    const scatterChart = page.locator('[data-testid="scatter-chart"]');
    await expect(scatterChart).toHaveCount(0);

    const highlightCards = page.locator('[data-testid="highlight-card"]');
    const cardCount = await highlightCards.count();
    expect(cardCount).toBe(3);
    await expect(page.locator('main')).not.toContainText('Sweet Spot');

    const monthSelect = page.locator('main select').first();
    await monthSelect.selectOption('2026-06');
    await expect(page).toHaveURL(/\/report\?month=2026-06$/);
    const highestImpactCard = highlightCards.filter({ hasText: 'Highest Impact' }).first();
    await expect(highestImpactCard).toContainText('vLLM Attention Surgeon');
    await highestImpactCard.click();
    await expect(page.getByRole('heading', { name: 'vLLM Attention Surgeon' })).toBeVisible();
    await expect(page.locator('[data-testid="feasibility-verdict"]')).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(heading).toBeVisible();
    await expect(monthSelect).toHaveValue('2026-06');
    await page.goBack();
    await expect(monthSelect).toHaveValue('2026-09');
    await page.goForward();
    await expect(monthSelect).toHaveValue('2026-06');

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should display distribution charts', async ({ page }) => {
    await page.goto('/#/ai-catalyst/report');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const pageHasFinishedLoading = await pageLoadComplete(page);
    expect(pageHasFinishedLoading).toBe(true);

    const donut = page.locator('[data-testid="category-donut"]');
    await expect(donut).toBeVisible();

    const sourceBar = page.locator('[data-testid="source-bar"]');
    await expect(sourceBar).toBeVisible();

    const languageBar = page.locator('[data-testid="language-bar"]');
    await expect(languageBar).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('should label the data science category in the September report', async ({ page }) => {
    await page.goto('/#/ai-catalyst/report');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const heading = page.locator('h1').filter({ hasText: 'Monthly Report' });
    await expect(heading).toBeVisible();
    await expect(page.locator('select').first()).toHaveValue('2026-09');

    const report = page.locator('main');
    await expect(report).toContainText('Data Science');
    await expect(report.locator('[data-testid="category-donut"]')).toBeVisible();
  });
});

test.describe('AI Catalyst Catalog pillars @ai-catalyst', () => {
  test('should expose the new pillar even before showcase entries are added', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const dataScienceTile = page.locator('button').filter({ hasText: 'Data Science' }).first();
    await expect(dataScienceTile).toBeVisible();

    await dataScienceTile.click();
    await expect(page.locator('main')).toContainText('No projects match your filters.');
  });
});
