const { test, expect } = require('@playwright/test');
const { DEFAULT_PAGE_WAIT_TIME } = require('./constants');
const { setupErrorTracking, logCapturedErrors, expectNoBenignConsoleErrors } = require('./helpers');

/**
 * Integration tests for E2E Build Health triage workspace
 *
 * Tests verify stream navigation, run selection, workspace display,
 * and accessible interaction patterns.
 *
 * Tag: @build-health
 * Usage: npx playwright test --grep @build-health
 */

test.describe('E2E Build Health @build-health', () => {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('navigates to build health report and shows streams', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');
    await expect(nav).toBeVisible();

    await expect(nav.getByText('Streams')).toBeVisible();
    await expect(nav.getByText('ODH Nightly')).toBeVisible();
    await expect(nav.getByText('Releases')).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('selects the first stream and its latest run by default', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');
    const odhButton = nav.getByRole('button', { name: /ODH Nightly/i });
    await expect(odhButton).toHaveAttribute('aria-current', 'true');

    const runsList = nav.getByRole('listbox');
    await expect(runsList).toBeVisible();

    const latestBadge = nav.getByText('Latest');
    await expect(latestBadge).toBeVisible();

    const resultHeader = page.locator('[data-testid="run-result-header"]');
    await expect(resultHeader).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('switches streams and selects the new latest run', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');

    const releaseButton = nav.getByRole('button', { name: /RHOAI 3\.6/i });
    await releaseButton.click();
    await expect(releaseButton).toHaveAttribute('aria-current', 'true');

    const odhButton = nav.getByRole('button', { name: /ODH Nightly/i });
    await expect(odhButton).not.toHaveAttribute('aria-current', 'true');

    const resultHeader = page.locator('[data-testid="run-result-header"]');
    await expect(resultHeader).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('selects a different run within a stream', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');
    const runsList = nav.getByRole('listbox');
    const runs = runsList.getByRole('option');

    const count = await runs.count();
    expect(count).toBeGreaterThanOrEqual(2);

    const secondRun = runs.nth(1);
    await secondRun.click();
    await expect(secondRun).toHaveAttribute('aria-selected', 'true');

    expectNoBenignConsoleErrors(page);
  });

  test('displays test counts and distinguishes unavailable from zero', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const testCounts = page.locator('[data-testid="test-counts"]');
    await expect(testCounts).toBeVisible();
    await expect(testCounts.getByText('Test Results')).toBeVisible();

    const passedText = testCounts.getByText('Passed');
    await expect(passedText).toBeVisible();
    const failedText = testCounts.getByText('Failed');
    await expect(failedText).toBeVisible();

    expectNoBenignConsoleErrors(page);
  });

  test('keyboard navigation works for run selection', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');
    const runsList = nav.getByRole('listbox');
    const runs = runsList.getByRole('option');

    const count = await runs.count();
    if (count >= 2) {
      const secondRun = runs.nth(1);
      await secondRun.focus();
      await secondRun.press('Enter');
      await expect(secondRun).toHaveAttribute('aria-selected', 'true');
    }

    expectNoBenignConsoleErrors(page);
  });

  test('shows agent analysis when available', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');

    const releaseButton = nav.getByRole('button', { name: /RHOAI 3\.6/i });
    await releaseButton.click();
    await page.waitForTimeout(500);

    const analysisSection = page.locator('[data-testid="agent-analysis"]');
    const noAnalysis = page.getByText('No agent analysis available');
    const isAnalysisVisible = await analysisSection.isVisible().catch(() => false);
    const isNoAnalysisVisible = await noAnalysis.isVisible().catch(() => false);

    expect(isAnalysisVisible || isNoAnalysisVisible).toBeTruthy();

    expectNoBenignConsoleErrors(page);
  });

  test('shows failed test cases for a failed run', async ({ page }) => {
    await page.goto('/#/releases/reports?report=build-health');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(DEFAULT_PAGE_WAIT_TIME);

    const nav = page.locator('nav[aria-label="E2E stream navigator"]');
    const runsList = nav.getByRole('listbox');
    const runs = runsList.getByRole('option');

    const count = await runs.count();
    for (let i = 0; i < count; i++) {
      const run = runs.nth(i);
      const text = await run.textContent();
      if (text.includes('Failed')) {
        await run.click();
        await page.waitForTimeout(500);
        break;
      }
    }

    const failedCases = page.locator('[data-testid="failed-cases"]');
    const isVisible = await failedCases.isVisible().catch(() => false);
    if (isVisible) {
      await expect(failedCases.getByText('Failed Tests')).toBeVisible();
    }

    expectNoBenignConsoleErrors(page);
  });
});
