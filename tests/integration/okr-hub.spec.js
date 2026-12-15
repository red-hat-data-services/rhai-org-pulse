const { test, expect } = require('@playwright/test');
const { setupErrorTracking, logCapturedErrors } = require('./helpers');

test.describe('OKR Hub timeline @okr-hub', function () {
  test.beforeEach(async ({ page }) => {
    setupErrorTracking(page);
  });

  test.afterEach(async ({ page }, testInfo) => {
    logCapturedErrors(page, testInfo);
  });

  test('defaults to the 2027 scorecard and loads 2026 live data only after switching years', async function ({ page }) {
    var liveRequests = 0;
    await page.route('**/api/modules/okr-hub/editable-status', async function (route) {
      await route.fulfill({ json: { entries: {} } });
    });
    await page.route('**/api/modules/okr-hub/reports/on-time-releases', async function (route) {
      liveRequests++;
      await route.fulfill({ json: { releases: [] } });
    });
    await page.route('**/api/modules/releases/cve-sustaining', async function (route) {
      liveRequests++;
      await route.fulfill({ json: { slaCompliance: { quarters: [] } } });
    });
    await page.route('**/api/modules/okr-hub/reports/support-cases', async function (route) {
      liveRequests++;
      await route.fulfill({ json: { products: [], quarters: {} } });
    });
    await page.route('**/api/modules/okr-hub/reports/tech-visibility', async function (route) {
      liveRequests++;
      await route.fulfill({ json: { quarters: [] } });
    });
    await page.route('**/api/modules/okr-hub/reports/content-contributions', async function (route) {
      liveRequests++;
      await route.fulfill({
        json: {
          quarters: [{
            label: 'Q4 2026',
            total: { associates: 520, completed: 154, pct: 30 }
          }],
          overall: { associates: 520, completed: 154, pct: 30 }
        }
      });
    });

    await page.goto('/#/okr-hub/timeline');

    await expect(page.getByRole('heading', { name: 'AI Engineering OKR Scorecard — 2027' })).toBeVisible();
    await expect(page).toHaveURL(/#\/okr-hub\/timeline\?year=2027$/);
    await expect(page.getByLabel('OKR scorecard year').getByRole('button')).toHaveText(['2027', '2026']);
    await expect(page.getByText('Number of Releases On Time - 100%', { exact: false })).toBeVisible();
    await expect(page.getByText('CVE SLA Compliance per Release Goal - 100%', { exact: false })).toBeVisible();
    await expect(page.getByText('Resolve >=90% of standard support cases within 14 days', { exact: false })).toHaveCount(3);
    await expect(page.getByRole('cell', { name: '6a', exact: true })).toBeVisible();
    await expect(page.getByText('Adoption of AI', { exact: true })).toHaveCount(0);
    expect(liveRequests).toBe(0);

    await page.getByRole('button', { name: '2026', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'AI Engineering OKR Scorecard — 2026' })).toBeVisible();
    await expect(page).toHaveURL(/#\/okr-hub\/timeline\?year=2026$/);
    await expect(page.getByText('Adoption of AI', { exact: true })).toBeVisible();
    await expect.poll(function () { return liveRequests; }).toBeGreaterThan(0);
    var kr2Row = page.getByRole('row').filter({ hasText: '1 piece of content from each AI Eng associate' });
    await expect(kr2Row).toContainText('30%');
    await expect(kr2Row).toContainText('154 of 520 completed');
  });

  test('keeps 2027 edits separate while preserving legacy 2026 entries', async function ({ page }) {
    var savedPayload = null;
    await page.route('**/api/modules/okr-hub/editable-status', async function (route) {
      if (route.request().method() === 'PUT') {
        savedPayload = route.request().postDataJSON();
        await route.fulfill({ json: { ok: true } });
        return;
      }
      await route.fulfill({
        json: {
          entries: {
            'open-source-leadership|Q1': { status: 'green', summary: '2026 entry' },
            '2027|associate-well-being|Q2': { status: 'yellow', summary: '2027 proposal' }
          },
          supportCaseDataAsOf: {
            2026: { Q1: '2026-04-01', Q2: '2026-07-01', Q3: '2026-10-01', Q4: null }
          }
        }
      });
    });

    await page.goto('/#/okr-hub/timeline?year=2027');

    var openSourceRow = page.getByRole('row').filter({ hasText: 'Open Source Leadership' });
    var q1Status = openSourceRow.locator('textarea').first();
    await q1Status.fill('2027 baseline agreed');
    await q1Status.blur();

    await expect.poll(function () {
      return savedPayload && savedPayload.entries['2027|open-source-leadership|Q1']
        ? savedPayload.entries['2027|open-source-leadership|Q1'].summary
        : null;
    }).toBe('2027 baseline agreed');
    expect(savedPayload.entries['open-source-leadership|Q1']).toEqual({ status: 'green', summary: '2026 entry' });
    expect(savedPayload.entries['2027|associate-well-being|Q2']).toEqual({ status: 'yellow', summary: '2027 proposal' });
    expect(savedPayload.supportCaseDataAsOf['2026'].Q1).toBe('2026-04-01');
    expect(savedPayload.supportCaseDataAsOf['2027']).toEqual({ Q1: null, Q2: null, Q3: null, Q4: null });
  });

  test('shows six independent 2027 report skeletons without loading 2026 report data', async function ({ page }) {
    var liveReportRequests = 0;
    await page.route('**/api/modules/okr-hub/reports/on-time-releases', async function (route) {
      liveReportRequests++;
      await route.fulfill({ json: { releases: [] } });
    });

    await page.goto('/#/okr-hub/reports');

    await expect(page.getByRole('heading', { name: '2027 Reports' })).toBeVisible();
    await expect(page).toHaveURL(/#\/okr-hub\/reports\?year=2027$/);
    await expect(page.getByLabel('OKR reports year').getByRole('button')).toHaveText(['2027', '2026']);
    await expect(page.getByText('Coming soon', { exact: true })).toHaveCount(6);
    await page.getByRole('button', { name: /On Time Releases/ }).click();
    await expect(page.getByRole('heading', { name: '2027 report coming soon' })).toBeVisible();
    await expect(page.getByText('No 2026 report data is reused here.', { exact: false })).toBeVisible();
    expect(liveReportRequests).toBe(0);
  });

  test('shows and edits shared support-case snapshot dates for every product', async function ({ page }) {
    var savedPayload = null;
    await page.route('**/api/modules/okr-hub/editable-status', async function (route) {
      if (route.request().method() === 'PUT') {
        savedPayload = route.request().postDataJSON();
        await route.fulfill({ json: { ok: true } });
        return;
      }
      await route.fulfill({
        json: {
          entries: {},
          supportCaseDataAsOf: {
            2026: { Q1: '2026-04-01', Q2: '2026-07-01', Q3: '2026-10-01', Q4: null }
          }
        }
      });
    });
    await page.route('**/api/modules/okr-hub/reports/on-time-releases', async function (route) {
      await route.fulfill({ json: { releases: [] } });
    });
    await page.route('**/api/modules/releases/cve-sustaining', async function (route) {
      await route.fulfill({ status: 404, json: { error: 'No fixture required' } });
    });
    await page.route('**/api/modules/okr-hub/reports/support-cases', async function (route) {
      await route.fulfill({
        json: {
          products: ['RHOAI', 'RHEL-AI', 'RHAII'],
          quarters: {
            Q1: {
              RHOAI: { totalCases: 10, defects: 2, avgResolutionDays: 12 },
              'RHEL-AI': { totalCases: 10, defects: 1, avgResolutionDays: 11 },
              RHAII: { totalCases: 10, defects: 3, avgResolutionDays: 15 }
            },
            Q2: {
              RHOAI: { totalCases: 10, defects: 1, avgResolutionDays: 10 },
              'RHEL-AI': { totalCases: 10, defects: 1, avgResolutionDays: 9 },
              RHAII: { totalCases: 10, defects: 2, avgResolutionDays: 13 }
            }
          }
        }
      });
    });
    await page.route('**/api/modules/okr-hub/reports/tech-visibility', async function (route) {
      await route.fulfill({ json: { quarters: [] } });
    });
    await page.route('**/api/modules/okr-hub/reports/content-contributions', async function (route) {
      await route.fulfill({ json: { quarters: [], overall: { associates: 0, completed: 0, pct: 0 } } });
    });

    await page.goto('/#/okr-hub/timeline?year=2026');

    await expect(page.getByRole('heading', { name: 'AI Engineering OKR Scorecard — 2026' })).toBeVisible();
    await expect(page.getByText('Defect Rate for Product: 10%\nTime to Resolution Target: 10-14 days', { exact: true })).toHaveCount(3);
    await expect(page.locator('[data-testid="support-case-data-as-of"][data-quarter="Q1"]')).toHaveCount(3);
    await expect(page.getByText('Data as of April 1, 2026', { exact: true })).toHaveCount(3);
    await expect(page.locator('[data-testid="support-case-data-as-of"][data-quarter="Q2"]')).toHaveCount(3);
    await expect(page.getByText('Data as of July 1, 2026', { exact: true })).toHaveCount(3);
    await expect(page.locator('[data-testid="support-case-data-as-of"][data-quarter="Q3"]')).toHaveCount(3);
    await expect(page.getByText('Data as of October 1, 2026', { exact: true })).toHaveCount(3);

    var q4Buttons = page.locator('[data-testid="support-case-data-as-of"][data-quarter="Q4"]');
    await expect(q4Buttons).toHaveCount(3);
    await expect(q4Buttons).toHaveText(['Set data date', 'Set data date', 'Set data date']);

    await q4Buttons.first().click();
    var q4Input = page.locator('[data-testid="support-case-data-as-of-input"][data-quarter="Q4"]');
    await expect(q4Input).toHaveCount(1);
    await q4Input.fill('2026-12-15');
    await q4Input.blur();

    await expect(page.getByText('Data as of December 15, 2026', { exact: true })).toHaveCount(3);
    await expect.poll(function () {
      return savedPayload && savedPayload.supportCaseDataAsOf['2026'].Q4;
    }).toBe('2026-12-15');
    expect(savedPayload.entries).toEqual({});
    await expect(page).toHaveURL(/#\/okr-hub\/timeline\?year=2026$/);
  });

  test('opens RHAI Sustaining when a CVE SLA quarter cell is selected', async function ({ page }) {
    await page.route('**/api/modules/okr-hub/editable-status', async function (route) {
      await route.fulfill({ json: { entries: {} } });
    });
    await page.route('**/api/modules/okr-hub/reports/on-time-releases', async function (route) {
      await route.fulfill({ json: { releases: [] } });
    });
    await page.route('**/api/modules/releases/cve-sustaining', async function (route) {
      await route.fulfill({
        json: {
          slaCompliance: {
            quarters: [
              { label: 'Q1 2026', pct: 79, metSla: 1840, missedSla: 477, total: 2317 },
              { label: 'Q2 2026', pct: 74, metSla: 1375, missedSla: 481, total: 1856 },
              { label: 'Q3 2026', pct: 67, metSla: 4738, missedSla: 2350, total: 7088 },
              { label: 'Q4 2026', pct: 88, metSla: 88, missedSla: 12, total: 100 }
            ]
          }
        }
      });
    });
    await page.route('**/api/modules/okr-hub/reports/support-cases', async function (route) {
      await route.fulfill({ json: { products: [], quarters: {} } });
    });
    await page.route('**/api/modules/okr-hub/reports/tech-visibility', async function (route) {
      await route.fulfill({ json: { quarters: [], overall: { weeksMet: 0, totalWeeks: 0, pct: 0 } } });
    });
    await page.route('**/api/modules/okr-hub/reports/content-contributions', async function (route) {
      await route.fulfill({ json: { quarters: [], overall: { associates: 0, completed: 0, pct: 0 } } });
    });

    await page.goto('/#/okr-hub/timeline?year=2026');

    var cveRow = page.getByRole('row').filter({ hasText: 'CVE SLA Compliance' });
    await expect(cveRow.getByRole('link')).toHaveCount(4);
    await expect(cveRow).toContainText('88%');
    await expect(cveRow.getByRole('link').nth(3)).toContainText('88 met, 12 missed');
    await cveRow.getByRole('link').filter({ hasText: '79%' }).click();
    await expect(page).toHaveURL(/#\/releases\/reports\?report=cve-sustaining$/);
  });

  test('shows Q4 associate content results while preserving Q3', async function ({ page }) {
    await page.route('**/api/modules/okr-hub/reports/tech-visibility', async function (route) {
      await route.fulfill({ json: { quarters: [], overall: { weeksMet: 0, totalWeeks: 0, pct: 0 }, target: 5 } });
    });
    await page.route('**/api/modules/okr-hub/reports/content-contributions', async function (route) {
      await route.fulfill({
        json: {
          quarters: [
            {
              label: 'Q3 2026',
              teams: [
                { name: "Steven's Directs", associates: 14, completed: 1, pct: 7, performance: 'Behind (43% to go)', endQPct: 7 },
                { name: 'Cat Agentics & AI Eng Tooling', associates: 58, completed: 30, pct: 52, performance: 'On Track', endQPct: 52 },
                { name: 'Sherard AI Platform', associates: 192, completed: 40, pct: 21, performance: 'Behind (29% to go)', endQPct: 21 },
                { name: 'Taneem Inf Engineering', associates: 59, completed: 27, pct: 45, performance: 'Behind (5% to go)', endQPct: 45 },
                { name: 'Kai AI Innovation', associates: 13, completed: 2, pct: 15, performance: 'Behind (35% to go)', endQPct: 15 },
                { name: 'Tom AIPCC', associates: 147, completed: 32, pct: 22, performance: 'Behind (28% to go)', endQPct: 22 },
                { name: 'Monica watsonx', associates: 48, completed: 22, pct: 46, performance: 'Behind (4% to go)', endQPct: 46 }
              ],
              total: { associates: 531, completed: 154, pct: 29, performance: 'Behind (21% to go)', endQPct: 29 },
              targetDate: '12/31/2026'
            },
            {
              label: 'Q4 2026',
              teams: [
                { name: 'Mustafa AI Innovation', associates: 5, completed: 0, pct: 0, status: 'Not Started', performance: 'Behind (50% to go)', endQPct: 0 },
                { name: 'Tom AIPCC', associates: 148, completed: 35, pct: 24, status: 'Started', performance: 'Behind (26% to go)', endQPct: 24 }
              ],
              total: { associates: 520, completed: 154, pct: 30, status: 'Started', performance: 'Behind (20% to go)', endQPct: 30 },
              targetDate: '12/31/2026'
            }
          ],
          overall: { associates: 520, completed: 154, pct: 30 },
          target: '1 piece of content per associate',
          fetchedAt: '2026-12-15T12:00:00.000Z'
        }
      });
    });

    await page.goto('/#/okr-hub/reports?report=tech-visibility&year=2026');
    await page.getByRole('button', { name: /KR2: Associate Content Contributions/ }).click();

    await expect(page.getByRole('button', { name: /Q4 2026 154 of 520 associates completed 30%/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Q3 2026 154 of 531 associates completed 29%/ })).toBeVisible();
    var mustafaRow = page.getByRole('row').filter({ hasText: 'Mustafa AI Innovation' });
    await expect(mustafaRow).toContainText('Not Started');
    await expect(mustafaRow).toContainText('Behind (50% to go)');
    var tomRow = page.getByRole('row').filter({ hasText: 'Tom AIPCC' });
    await expect(tomRow).toContainText('148');
    await expect(tomRow).toContainText('35');
    await expect(tomRow).toContainText('24%');
    await expect(tomRow).toContainText('12/31/2026');
    var totalRow = page.getByRole('row').filter({ hasText: 'TOTAL' });
    await expect(totalRow).toContainText('520');
    await expect(totalRow).toContainText('154');
    await expect(totalRow).toContainText('30%');
    await expect(totalRow).toContainText('Behind (20% to go)');
  });

  test('shows the Q4 2026 KR1 fallback entries and updated summary', async function ({ page }) {
    await page.route('**/api/modules/okr-hub/reports/tech-visibility', async function (route) {
      await route.fulfill({
        json: {
          quarters: [
            {
              label: 'Q3 2026',
              weeks: [{ weekOf: '2026-09-25', count: 0, met: false }],
              weeksMet: 2,
              totalWeeks: 12,
              pct: 17
            },
            {
              label: 'Q4 2026',
              weeks: [
                { weekOf: '2026-10-02', count: 2, met: false },
                { weekOf: '2026-12-11', count: 4, met: false }
              ],
              weeksMet: 0,
              totalWeeks: 11,
              pct: 0
            }
          ],
          overall: { weeksMet: 9, totalWeeks: 48, pct: 19 },
          target: 5,
          source: '(sample data)',
          fetchedAt: '2026-12-15T12:00:00.000Z'
        }
      });
    });
    await page.route('**/api/modules/okr-hub/reports/content-contributions', async function (route) {
      await route.fulfill({ json: { quarters: [], overall: { associates: 0, completed: 0, pct: 0 } } });
    });

    await page.goto('/#/okr-hub/reports?report=tech-visibility&year=2026');
    await page.getByRole('button', { name: /KR1: Weekly Posts/ }).click();
    await expect(page.getByRole('button', { name: /Q4 2026 0 of 11 weeks met 0%/ })).toBeVisible();
    await expect(page.getByText('19%', { exact: true })).toHaveCount(2);
    await expect(page.getByText('9', { exact: true })).toBeVisible();
    await expect(page.getByText('39', { exact: true })).toBeVisible();
    await expect(page.getByText('48', { exact: true })).toBeVisible();

    var decemberRow = page.getByRole('row').filter({ hasText: 'Dec 11, 2026' });
    await expect(decemberRow).toContainText('4');
    await expect(decemberRow).toContainText('Missed');
  });

  test('filters post-release defects by Jira component and priority', async function ({ page }) {
    var bugRequests = [];
    var summaryRequests = [];

    await page.route('**/api/modules/releases/delivery/quality/versions', async function (route) {
      await route.fulfill({
        json: [
          { name: 'rhoai-3.4', releaseDate: '2026-03-20', released: true, bugCount: 3 },
          { name: 'rhelai-3.4', releaseDate: '2026-03-20', released: true, bugCount: 1 },
          { name: 'RHAII-3.4', releaseDate: '2026-03-20', released: true, bugCount: 1 },
          { name: '3.6 GA RHOAI RELEASE', releaseDate: '2026-11-18', released: false, bugCount: 0 },
          { name: '3.6 GA RHELAI RELEASE', releaseDate: '2026-11-24', released: false, bugCount: 0 },
          { name: '3.6 GA RHAII RELEASE', releaseDate: '2026-11-05', released: false, bugCount: 0 },
          { name: 'rhoai-3.3', releaseDate: '2026-01-15', bugCount: 1 }
        ]
      });
    });
    await page.route('**/api/modules/releases/delivery/quality/components', async function (route) {
      await route.fulfill({ json: [
        { name: 'Dashboard', count: 2 },
        { name: 'Model Serving', count: 1 }
      ] });
    });
    await page.route('**/api/modules/releases/delivery/quality/priorities', async function (route) {
      await route.fulfill({
        json: [
          { name: 'Critical', count: 2 },
          { name: 'Major', count: 1 }
        ]
      });
    });
    await page.route('**/api/modules/releases/delivery/quality/bugs**', async function (route) {
      bugRequests.push(route.request().url());
      await route.fulfill({
        json: {
          labels: [0, 1],
          // The aggregate includes a post-release Bug contributed by RHAI.
          datasets: [{ label: 'rhoai-3.4', data: [1, 2] }],
          statusData: {
            labels: ['Open', 'In Progress'],
            datasets: [{ label: 'rhoai-3.4', data: [1, 1] }]
          }
        }
      });
    });
    await page.route('**/api/modules/okr-hub/reports/90day-tracking-config', async function (route) {
      await route.fulfill({ json: { releases: [] } });
    });
    await page.route('**/api/modules/releases/delivery/quality/90day-summary', async function (route) {
      summaryRequests.push(route.request().method());
      await route.fulfill({ json: { releases: [] } });
    });

    await page.goto('/#/okr-hub/reports?report=post-release-defects&year=2026');

    var quickGroup = page.getByRole('button', { name: '3.4 GA', exact: true });
    await expect(quickGroup).toBeVisible();
    await expect(quickGroup).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('Select versions to view cumulative bug trends')).toBeVisible();
    expect(summaryRequests).toEqual([]);
    await expect(page.locator('#post-release-component')).toHaveText('All Components');
    await expect(page.locator('#post-release-priority')).toHaveText('All Priorities');

    await quickGroup.click();
    await expect(quickGroup).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'Priority' })).toBeVisible();
    await expect(page.locator('#post-release-component')).toHaveText('All Components');
    await expect(page.locator('#post-release-priority')).toHaveText('All Priorities');

    var componentRequest = page.waitForRequest(function (request) {
      var url = new URL(request.url());
      return url.pathname.endsWith('/api/modules/releases/delivery/quality/bugs') && url.searchParams.get('component') === 'Dashboard,Model Serving';
    });
    await page.locator('#post-release-component').click();
    await page.getByRole('option', { name: /Dashboard\s+2/ }).click();
    await page.getByRole('option', { name: /Model Serving\s+1/ }).click();
    await componentRequest;
    await expect(page.locator('#post-release-component')).toHaveText('2 components selected');

    var priorityRequest = page.waitForRequest(function (request) {
      var url = new URL(request.url());
      return url.pathname.endsWith('/api/modules/releases/delivery/quality/bugs') && url.searchParams.get('priority') === 'Critical,Major';
    });
    await page.locator('#post-release-priority').click();
    await page.getByRole('option', { name: /Critical\s+2/ }).click();
    await page.getByRole('option', { name: /Major\s+1/ }).click();
    await priorityRequest;
    await expect(page.locator('#post-release-priority')).toHaveText('2 priorities selected');
    expect(bugRequests.some(function (url) {
      return new URL(url).searchParams.get('priority') === 'Critical,Major';
    })).toBe(true);

    await page.getByRole('button', { name: '3.6 GA', exact: true }).click();
    await expect(page.getByText('Unreleased versions are excluded from the graph: 3.6 GA RHOAI RELEASE, 3.6 GA RHELAI RELEASE, 3.6 GA RHAII RELEASE.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Cumulative Bug Count vs Days Since Release' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Post-Release Bugs by Jira Status' })).toBeVisible();
    expect(summaryRequests).toEqual([]);

    await page.getByRole('button', { name: '3.4 GA', exact: true }).click();
    await expect(page.getByText('3.6 GA RHOAI RELEASE, 3.6 GA RHELAI RELEASE, 3.6 GA RHAII RELEASE have not been released yet.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Cumulative Bug Count vs Days Since Release' })).toHaveCount(0);
  });

  test('uses saved 90-day release configuration and can delete a release chart', async function ({ page }) {
    var savedConfig = {
      releases: [{
        version: '3.6',
        products: [{ name: 'rhoai-3.6', gaDate: '2026-09-01' }]
      }]
    };

    await page.route('**/api/modules/releases/delivery/quality/versions', async function (route) {
      await route.fulfill({ json: [] });
    });
    await page.route('**/api/modules/releases/delivery/quality/components', async function (route) {
      await route.fulfill({ json: [] });
    });
    await page.route('**/api/modules/releases/delivery/quality/priorities', async function (route) {
      await route.fulfill({ json: [] });
    });
    await page.route('**/api/modules/releases/delivery/quality/bugs**', async function (route) {
      await route.fulfill({ json: { labels: [], datasets: [] } });
    });
    await page.route('**/api/modules/okr-hub/reports/90day-tracking-config', async function (route) {
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: savedConfig });
        return;
      }

      savedConfig = JSON.parse(route.request().postData());
      await route.fulfill({ json: { ok: true } });
    });
    await page.route('**/api/modules/releases/delivery/quality/90day-summary', async function (route) {
      var body = JSON.parse(route.request().postData() || '{}');
      if (!body.releases || body.releases.length === 0) {
        await route.fulfill({ json: { releases: [] } });
        return;
      }

      await route.fulfill({
        json: {
          releases: [{
            version: '3.6',
            products: [{
              name: 'rhoai-3.6',
              bugCount: 1,
              daysElapsed: 34,
              isComplete: false,
              releaseDate: '2026-09-01'
            }],
            total: 1
          }]
        }
      });
    });

    await page.goto('/#/okr-hub/reports?report=post-release-defects&year=2026');

    await expect(page.getByRole('heading', { name: 'Bug Trend Filters' })).toBeVisible();
    await expect(page.getByText('Release 3.6', { exact: true })).toBeVisible();
    await expect(page.getByText('rhoai-3.6', { exact: true })).toBeVisible();
    await expect(page.getByTitle('Delete this release chart')).toBeVisible();

    await page.getByTitle('Delete this release chart').click();

    await expect(page.getByText('No release data available.', { exact: true })).toBeVisible();
    expect(savedConfig).toEqual({ releases: [] });
  });
});
