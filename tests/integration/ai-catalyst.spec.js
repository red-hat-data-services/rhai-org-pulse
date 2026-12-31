const { test, expect } = require('@playwright/test');
const { DEFAULT_PAGE_WAIT_TIME } = require('./constants');
const { setupErrorTracking, logCapturedErrors, pageHasContent, pageLoadComplete, mainContentIsVisible } = require('./helpers');

for (const [path, heading] of [
  ['ai-catalyst//board', 'Scout results'],
  ['ai%2Dcatalyst/report', 'Report overview'],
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
    await expect(page.locator(heading === 'Scout results' ? 'main .grid h3' : '[data-testid="highlight-card"]').first()).toBeVisible();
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
  await page.getByRole('button', { name: 'Open Scout results' }).click();
  await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();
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

  test('opens the catalog as the default module view', async ({ page }) => {
    await page.goto('/#/ai-catalyst');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();
    await expect(page).toHaveURL(/ai-catalyst$/);

    // The board stays reachable at its explicit route.
    await page.goto('/#/ai-catalyst/board');
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();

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

    const heading = page.locator('h1').filter({ hasText: 'Scout results' });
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

    // Desktop shows the pills, never the compact select.
    await expect(page.locator('select[aria-label="Strategy pillar"]')).toBeHidden();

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

test.describe('AI Catalyst Scout results API @ai-catalyst', () => {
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

    const heading = page.locator('h1').filter({ hasText: 'Report overview' });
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

    const heading = page.locator('h1').filter({ hasText: 'Report overview' });
    await expect(heading).toBeVisible();
    await expect(page.locator('select').first()).toHaveValue('2026-09');

    const report = page.locator('main');
    await expect(report).toContainText('Data Science');
    await expect(report.locator('[data-testid="category-donut"]')).toBeVisible();
  });
});

test.describe('AI Catalyst Catalog order and featured @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('keeps the served order and badges only the flagged entry', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const response = await page.request.get('/api/modules/ai-catalyst/showcase/entries');
    expect(response.ok()).toBe(true);
    const data = await response.json();
    expect(data.entries.length).toBeGreaterThan(0);

    const cards = page.locator('main .grid h3');
    await expect(cards).toHaveCount(data.entries.length);
    await expect(cards.first()).toHaveText(data.entries[0].title);

    const featuredIndex = data.entries.findIndex(entry => entry.featured === true);
    // The demo catalog exercises a featured entry that is not first.
    expect(featuredIndex).toBeGreaterThan(0);

    const badgeCards = page.locator('main .grid .rounded-xl').filter({ hasText: 'Featured' });
    await expect(badgeCards).toHaveCount(1);
    await expect(badgeCards.first().locator('h3')).toHaveText(data.entries[featuredIndex].title);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst Showcase detail @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('renders the native diagram with its text equivalent and permalink', async ({ page }) => {
    const response = await page.request.get('/api/modules/ai-catalyst/showcase/entries');
    const data = await response.json();
    const withDiagram = data.entries.find(entry => entry.diagram);
    expect(withDiagram).toBeTruthy();
    const withoutDiagram = data.entries.find(entry => !entry.diagram);
    expect(withoutDiagram).toBeTruthy();

    await page.goto(`/#/ai-catalyst/showcase-detail?slug=${encodeURIComponent(withDiagram.slug)}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const flow = page.locator('[data-testid="architecture-flow"]');
    await expect(flow).toBeVisible();
    await expect(flow).toContainText(withDiagram.diagram.description);
    const firstEdge = withDiagram.diagram.edges[0];
    await expect(flow.getByLabel(`${nodeLabel(withDiagram, firstEdge.from)} connects to ${nodeLabel(withDiagram, firstEdge.to)}${firstEdge.label ? ` via ${firstEdge.label}` : ''}`).first()).toBeVisible();

    const permalink = page.locator(`a[href="https://showcase.redhataicatalyst.com/p/${withDiagram.slug}"]`);
    await expect(permalink).toBeVisible();

    // A graph-less entry still offers the same Showcase link, with no flow.
    await page.goto(`/#/ai-catalyst/showcase-detail?slug=${encodeURIComponent(withoutDiagram.slug)}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);
    await expect(page.locator('[data-testid="architecture-flow"]')).toHaveCount(0);
    await expect(page.locator(`a[href="https://showcase.redhataicatalyst.com/p/${withoutDiagram.slug}"]`)).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('renders the not-found state for a draft entry', async ({ page }) => {
    await page.route('**/api/modules/ai-catalyst/showcase/entries/draft-idea', route =>
      route.fulfill({ status: 404, json: { error: 'Entry not found' } }));

    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');

    await page.evaluate(() => {
      window.location.hash = '#/ai-catalyst/showcase-detail?slug=draft-idea';
    });
    await expect(page.getByText('Entry not found.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Back to catalog' }).click();
    await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('keeps the newest slug when detail responses overtake each other', async ({ page }) => {
    await page.route('**/api/modules/ai-catalyst/showcase/entries/*', async route => {
      const slug = decodeURIComponent(route.request().url().split('/entries/')[1] || '');
      if (slug === 'slow-portal-tool') {
        await new Promise(resolve => setTimeout(resolve, 500));
        return route.fulfill({ json: { entry: { slug, title: 'Slow Portal Tool', shortSummary: '' }, pillar: null } });
      }
      return route.fulfill({ json: { entry: { slug, title: 'Fast Portal Tool', shortSummary: '' }, pillar: null } });
    });

    await page.goto('/#/ai-catalyst/showcase-detail?slug=slow-portal-tool');
    await page.evaluate(() => {
      window.location.hash = '#/ai-catalyst/showcase-detail?slug=fast-portal-tool';
    });
    await expect(page.getByRole('heading', { name: 'Fast Portal Tool' })).toBeVisible();
    // Let the superseded slow response land before re-checking.
    await page.waitForTimeout(700);
    await expect(page.getByRole('heading', { name: 'Fast Portal Tool' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Slow Portal Tool' })).toHaveCount(0);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('recovers from a failed fetch through the retry control', async ({ page }) => {
    let failDetail = true;
    await page.route('**/api/modules/ai-catalyst/showcase/entries/*', async route => {
      if (failDetail) {
        return route.fulfill({ status: 503, json: { error: 'Showcase feed unreachable' } });
      }
      return route.fulfill({ json: { entry: { slug: 'kagenti', title: 'Kagenti', shortSummary: '' }, pillar: null } });
    });

    await page.goto('/#/ai-catalyst/showcase-detail?slug=kagenti');
    await expect(page.getByText('Showcase feed unreachable')).toBeVisible();

    failDetail = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Kagenti' })).toBeVisible();
    await expect(page.getByText('Showcase feed unreachable')).toHaveCount(0);

    // The injected 503 legitimately logs one console error; nothing else may.
    const injected = page.errors.filter(e => /status of 503/.test(e.message));
    const appErrors = page.errors.filter(e => !/status of (429|404|503)/.test(e.message));
    expect(injected).toHaveLength(1);
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst Catalog loading and errors @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('shows the skeleton while the list is pending', async ({ page }) => {
    let releaseEntries;
    const pending = new Promise(resolve => { releaseEntries = resolve; });
    await page.route('**/api/modules/ai-catalyst/showcase/entries', async route => {
      await pending;
      await route.fulfill({ json: { entries: [{ slug: 'slow', title: 'Slow Entry' }], pillars: [], totalEntries: 1 } });
    });

    try {
      await page.goto('/#/ai-catalyst/catalog');
      await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();
      await expect(page.locator('main .animate-pulse').first()).toBeVisible();
    } finally {
      releaseEntries();
    }
    await expect(page.locator('main .grid h3').first()).toHaveText('Slow Entry');
  });

  test('reports a list failure and recovers through retry', async ({ page }) => {
    let failEntries = true;
    await page.route('**/api/modules/ai-catalyst/showcase/entries', async route => {
      if (failEntries) {
        return route.fulfill({ status: 503, json: { error: 'Showcase catalog failed' } });
      }
      return route.fulfill({ json: { entries: [{ slug: 'back', title: 'Back Entry' }], pillars: [], totalEntries: 1 } });
    });

    await page.goto('/#/ai-catalyst/catalog');
    await expect(page.getByText('Showcase catalog failed')).toBeVisible();

    failEntries = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('main .grid h3').first()).toHaveText('Back Entry');
    await expect(page.getByText('Showcase catalog failed')).toHaveCount(0);

    // The injected 503 legitimately logs one console error; nothing else may.
    const injected = page.errors.filter(e => /status of 503/.test(e.message));
    const appErrors = page.errors.filter(e => !/status of (429|404|503)/.test(e.message));
    expect(injected).toHaveLength(1);
    expect(appErrors).toHaveLength(0);
  });

  test('opens a card with the keyboard and returns via back', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const card = page.locator('main .grid [role="button"]').first();
    await card.focus();
    await expect(card).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/showcase-detail\?slug=/);

    await page.getByRole('button', { name: 'Back to catalog' }).click();
    await expect(page).toHaveURL(/ai-catalyst\/catalog$/);
    await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('uses the compact pillar select below sm with the first card above the fold', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    // Only the compact select is visible below sm, never both controls.
    const compactSelect = page.locator('select[aria-label="Strategy pillar"]');
    await expect(compactSelect).toBeVisible();
    await expect(page.getByRole('button', { name: /All Pillars/ })).toBeHidden();

    // The compact control keeps the same filters as the desktop pills.
    const response = await page.request.get('/api/modules/ai-catalyst/showcase/entries');
    const data = await response.json();
    const pillarKey = data.entries[0].strategyPillarKey;
    const expectedCount = data.entries.filter(e => e.strategyPillarKey === pillarKey).length;
    await compactSelect.selectOption(pillarKey);
    await expect(page.locator('main .grid h3')).toHaveCount(expectedCount);

    // The first card starts on the first screen and nothing overflows.
    const firstCard = page.locator('main .grid [role="button"]').first();
    await expect(firstCard).toBeVisible();
    const box = await firstCard.boundingBox();
    expect(box.y).toBeLessThan(844);
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    )).toBeLessThanOrEqual(0);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('keeps long filter options inside the viewport at 320 and 768', async ({ page }) => {
    const longNeed = 'A very long customer need label that keeps going and going without any break opportunity';
    const longCap = 'An extremely long capability label that also keeps going and going without any break opportunity';
    await page.route('**/api/modules/ai-catalyst/showcase/entries', route => route.fulfill({
      json: {
        entries: [{ slug: 'long', title: 'Long Entry', shortSummary: 'x', customerNeedTags: [longNeed], capabilityTags: [longCap] }],
        pillars: [],
        totalEntries: 1,
      },
    }));

    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/#/ai-catalyst/catalog');
      await expect(page.locator('main .grid h3').first()).toBeVisible();
      expect(await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      )).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('AI Catalyst long content @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('wraps long detail content without horizontal overflow at 320, 768 and 1440', async ({ page }) => {
    const token = 'longword'.repeat(60);
    await page.route('**/api/modules/ai-catalyst/showcase/entries/*', route => route.fulfill({
      json: {
        entry: {
          slug: 'long',
          title: `Project ${token}`,
          shortSummary: `Summary ${token}`,
          customerProblem: `Problem ${token}`,
          solutionSummary: `Solution ${token}`,
          openshiftStory: `OpenShift ${token}`,
          openSourceStory: `Upstream ${token}`,
          ubiStory: `UBI ${token}`,
          salesNotes: `Sales ${token}`,
          strategyPillarKey: 'agentic-ai',
          lineage: 'both',
          demoVideoUrl: '',
          githubUrl: [`https://example.com/${token}`],
          knownGoodWith: [token],
          customerNeedTags: [token],
          capabilityTags: [token],
          diagram: {
            description: `Flow ${token}`,
            nodes: [{ id: 'a', label: `Node ${token}` }, { id: 'b', label: `Side ${token}` }],
            edges: [{ from: 'a', to: 'b', label: token }],
          },
        },
        pillar: { pillarKey: 'agentic-ai', title: `Pillar ${token}`, color: '#3b82f6' },
      },
    }));

    for (const [width, height] of [[320, 844], [768, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.goto('/#/ai-catalyst/showcase-detail?slug=long');
      await expect(page.getByRole('heading', { name: /Project longword/ })).toBeVisible();
      await expect(page.locator('[data-testid="architecture-flow"]')).toContainText(`Node ${token}`.slice(0, 40));
      expect(await page.evaluate(() =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      )).toBeLessThanOrEqual(0);
    }

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst responsive sidebar @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('moves the closed sidebar off-canvas below lg and restores the shell on leaving', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/ai-catalyst/catalog');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const aside = page.locator('#app > aside');
    await expect(aside).toBeHidden();

    // The wrapper's padding animates out, so poll until it settles at 0.
    // main's direct parent is the padded shell wrapper; a bare #app query can
    // match the unpadded outer mount div instead.
    await expect.poll(async () => parseFloat(await page.evaluate(() => {
      const el = document.querySelector('main')?.parentElement;
      return el ? getComputedStyle(el).paddingLeft : null;
    }))).toBe(0);

    // The core mobile button reveals the sidebar with its overlay.
    await page.locator('header button[class*="lg:hidden"]').first().click();
    await expect(aside).toBeVisible();

    // Navigation from the open sidebar still works and closes it again.
    await page.locator('aside nav button').filter({ hasText: 'Scout results' }).first().click();
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();
    await expect(aside).toBeHidden();

    // Leaving the module removes the marker and restores the stock shell.
    await page.locator('header button[class*="lg:hidden"]').first().click();
    await page.locator('aside nav button').filter({ hasText: 'Home' }).first().click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator('main [data-ai-catalyst-view]')).toHaveCount(0);
    await expect(aside).toBeVisible();
    await expect.poll(async () => parseFloat(await page.evaluate(() => {
      const el = document.querySelector('main')?.parentElement;
      return el ? getComputedStyle(el).paddingLeft : null;
    }))).toBeGreaterThan(0);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst architecture flow theme @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('keeps flow node text readable in light and dark through the real theme', async ({ page }) => {
    await page.route('**/api/modules/ai-catalyst/showcase/entries/*', route => route.fulfill({
      json: {
        entry: {
          slug: 'kagenti',
          title: 'Kagenti',
          shortSummary: '',
          diagram: {
            description: 'Client calls the agent service',
            nodes: [{ id: 'a', label: 'Client' }, { id: 'b', label: 'Agent service' }],
            edges: [{ from: 'a', to: 'b', label: 'HTTPS' }],
          },
        },
        pillar: null,
      },
    }));

    // Seed the theme before the app loads; later reloads keep a set value.
    await page.addInitScript(() => {
      if (!localStorage.getItem('tt_theme')) localStorage.setItem('tt_theme', 'light');
    });

    const readNode = () => page.evaluate(() => {
      const el = document.querySelector('[data-testid="architecture-flow"] span');
      if (!el) return null;
      const cs = getComputedStyle(el);
      // Computed colors can arrive as oklch(...); a regex would misread them
      // as RGB. Sample the real sRGB bytes through a 1x1 canvas instead and
      // refuse any color that is not fully opaque.
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const sample = cssColor => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = cssColor;
        ctx.fillRect(0, 0, 1, 1);
        const { data } = ctx.getImageData(0, 0, 1, 1);
        if (data[3] !== 255) {
          throw new Error(`nonopaque computed color: ${cssColor}`);
        }
        return [data[0], data[1], data[2]];
      };
      const lum = ([r, g, b]) => {
        const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const fg = lum(sample(cs.color));
      const bg = lum(sample(cs.backgroundColor));
      return {
        background: cs.backgroundColor,
        contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
      };
    });

    await page.setViewportSize({ width: 768, height: 844 });
    await page.goto('/#/ai-catalyst/showcase-detail?slug=kagenti');
    await expect(page.locator('[data-testid="architecture-flow"]')).toBeVisible();
    // The app applied the theme itself; the test never touches html classes.
    await expect(page.locator('html')).not.toHaveClass(/(?:^|\s)dark(?:\s|$)/);
    const light = await readNode();
    expect(light.contrast).toBeGreaterThanOrEqual(4.5);

    // Dark mode through the app's own tt_theme mechanism, no html styling edits.
    await page.evaluate(() => localStorage.setItem('tt_theme', 'dark'));
    await page.reload();
    await expect(page.locator('[data-testid="architecture-flow"]')).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/(?:^|\s)dark(?:\s|$)/);
    const dark = await readNode();
    expect(dark.contrast).toBeGreaterThanOrEqual(4.5);
    // The node background actually follows the theme; it must not stay white.
    expect(dark.background).not.toBe(light.background);

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

test.describe('AI Catalyst legacy month bookmark @ai-catalyst', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('redirects a bare month bookmark to the board and keeps the query', async ({ page }) => {
    await page.goto('/#/ai-catalyst?month=2026-06&keep=yes');
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();
    await expect(page).toHaveURL(/#\/ai-catalyst\/board\?month=2026-06&keep=yes$/);
    await expect(page.locator('main select').first()).toHaveValue('2026-06');

    // Decoded module segment, same redirect.
    await page.goto('/#/ai%2Dcatalyst?month=2026-09');
    await expect(page).toHaveURL(/#\/ai-catalyst\/board\?month=2026-09$/);

    // Core splits the hash on every '?': a literal '?' inside a param value is
    // escaped to %3F so the rest of the query — and the month — survive.
    await page.goto('/#/ai-catalyst?ref=a?b&month=2026-06&keep=yes');
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();
    await expect(page).toHaveURL(/#\/ai-catalyst\/board\?ref=a%3Fb&month=2026-06&keep=yes$/);
    await expect(page.locator('main select').first()).toHaveValue('2026-06');

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('keeps the redirected board interactive: filters and month selection', async ({ page }) => {
    await page.goto('/#/ai-catalyst?month=2026-06&keep=yes');
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();

    const status = page.getByRole('combobox').filter({ has: page.getByRole('option', { name: 'All statuses' }) });
    await Promise.all([
      page.waitForRequest(r => r.url().includes('/boards/2026-06') && r.url().includes('status=approved')),
      status.selectOption('approved'),
    ]);

    const monthSelect = page.locator('main select').first();
    await monthSelect.selectOption('2026-09');
    await expect(page).toHaveURL(/month=2026-09/);
    await expect(page).toHaveURL(/keep=yes/);
    await expect(monthSelect).toHaveValue('2026-09');

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('replaces the legacy bookmark in history instead of stacking an entry', async ({ page }) => {
    await page.goto('/#/ai-catalyst/catalog');
    await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();

    await page.evaluate(() => { window.location.hash = '#/ai-catalyst?month=2026-09'; });
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();
    await expect(page).toHaveURL(/#\/ai-catalyst\/board\?month=2026-09$/);

    // A stacked entry would replay the legacy hash and land on the board again.
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();
    await expect(page).toHaveURL(/#\/ai-catalyst\/catalog$/);

    await page.goForward();
    await expect(page.getByRole('heading', { name: 'Scout results' })).toBeVisible();
    await expect(page.locator('main select').first()).toHaveValue('2026-09');

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });

  test('keeps bare and invalid months on the catalog and leaves explicit views untouched', async ({ page }) => {
    for (const month of ['2026-13', '2026-00', '2026-3', '26-03', '2026-1']) {
      await page.goto(`/#/ai-catalyst?month=${month}`);
      await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`#/ai-catalyst\\?month=${month}$`));
    }

    await page.goto('/#/ai-catalyst');
    await expect(page.getByRole('heading', { name: 'AI Catalyst Showcase' })).toBeVisible();
    await expect(page).toHaveURL(/#\/ai-catalyst$/);

    for (const [view, heading] of [
      ['board', 'Scout results'],
      ['report', 'Report overview'],
      ['catalog', 'AI Catalyst Showcase'],
    ]) {
      await page.goto(`/#/ai-catalyst/${view}?month=2026-06`);
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`#/ai-catalyst/${view}\\?month=2026-06$`));
    }

    await page.goto('/#/ai-catalyst/candidate-detail?month=2026-06');
    await expect(page.getByText('This link is missing a candidate ID.')).toBeVisible();

    const appErrors = page.errors.filter(e => !/status of (429|404)/.test(e.message));
    expect(appErrors).toHaveLength(0);
  });
});

function nodeLabel(entry, id) {
  const node = entry.diagram.nodes.find(n => n.id === id);
  return node ? node.label : id;
}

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
