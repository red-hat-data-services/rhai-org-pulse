const { test, expect } = require('@playwright/test')
const { createCiStatusLookup } = require('../../server/ci-status')

const workflowCatalog = {
  summary: 'Deploy a model and send it an inference request.',
  description: 'Validates model deployment and checks that the inference endpoint returns a response.'
}

const summaryRows = require('../../__tests__/fixtures/version-summary-runs.json').map(row => ({
  ...row, _bugGroups: { opened: [], existing: [], unknown: row._bugKeys.map(key => ({ key })) }
}))
const suiteRunRows = require('../../__tests__/fixtures/recent-run-suite-runs.json').rows

/** Build a complete paged response for browser fixtures. */
function recentPage(rows, values = {}) {
  return { rows, total: rows.length, start: rows.length ? 1 : 0, end: rows.length,
    nextCursor: null, previousCursor: null,
    options: { versions: [...new Set(rows.map(row => row.rhoaiVersion).filter(Boolean))], suites: [...new Set(rows.map(row => row.suite))] }, ...values }
}

/** Serve deterministic multi-page fixture data for filtering and sorting journeys. */
async function mockRecentPages(page, { refreshRunPrefix = '' } = {}) {
  const all = Array.from({ length: 47 }, (_, index) => ({ suite: index % 2 ? 'release-gate' : 'ad-hoc',
    invocationId: `run-${String(index).padStart(2, '0')}`, rhoaiVersion: index === 0 ? '3.0' : index === 4 ? '3.6' : ['3.6.0', '3.6.0-ea.2', '3.6.0-ea.1', '3.5.2'][index % 4],
    timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString() }))
  await page.route('**/api/modules/workflow-validation/test-suites?**', route => {
    const query = new URL(route.request().url()).searchParams
    const versions = query.getAll('versions').length ? query.getAll('versions') : query.get('version') ? [query.get('version')] : []
    const suites = query.getAll('suites')
    const canonical = version => version === '3.6' ? '3.6.0' : version
    let matching = all.filter(row => (!versions.length || versions.map(canonical).includes(canonical(row.rhoaiVersion)))
      && (!suites.length || suites.includes(row.suite))
      && (!query.get('runQuery') || row.invocationId.includes(query.get('runQuery')))
      && (!query.get('dateFrom') || row.timestamp.slice(0, 10) >= query.get('dateFrom'))
      && (!query.get('dateTo') || row.timestamp.slice(0, 10) <= query.get('dateTo')))
    const rank = { '3.6.0': 5, '3.6': 5, '3.6.0-ea.2': 4, '3.6.0-ea.1': 3, '3.5.2': 2, '3.0': 1 }
    const compare = (a, b) => query.get('sortField') === 'version' ? rank[a.rhoaiVersion] - rank[b.rhoaiVersion] : query.get('sortField') === 'suite' ? a.suite.localeCompare(b.suite) : Date.parse(a.timestamp) - Date.parse(b.timestamp)
    matching = matching.sort((a, b) => compare(a, b) * (query.get('sortDir') === 'asc' ? 1 : -1) || a.invocationId.localeCompare(b.invocationId))
    const offset = Number(query.get('cursor') || 0)
    const rows = matching.slice(offset, offset + 20).map(row => query.get('refresh') === 'true'
      ? { ...row, invocationId: refreshRunPrefix + row.invocationId } : row)
    return route.fulfill({ json: recentPage(rows, { total: matching.length, start: rows.length ? offset + 1 : 0,
      end: offset + rows.length, nextCursor: offset + 20 < matching.length ? String(offset + 20) : null,
      previousCursor: offset > 0 ? String(Math.max(0, offset - 20)) : null,
      options: { versions: ['3.6.0-ea.1', '3.0', '3.6', '3.6.0', '3.5.2', '3.6.0-ea.2'], suites: ['release-gate', 'ad-hoc'] } }) })
  })
}

/** Serve the real paged metadata contract with synthetic rows and no database writes. */
async function mockRecentData(page, rows) {
  const tools = require('../../server/recent-runs')(await import('../../lib/versions.js'))
  await page.route('**/api/modules/workflow-validation/test-suites?**', async route => {
    const params = new URL(route.request().url()).searchParams
    const query = Object.fromEntries(params)
    if (params.has('versions')) query.versions = params.getAll('versions')
    if (params.has('suites')) query.suites = params.getAll('suites')
    try { await route.fulfill({ json: tools.pageRecentRuns(rows, tools.parseRecentRuns(query), 'https://redhat.atlassian.net') }) }
    catch (error) { await route.fulfill({ status: error.code === 'STALE_CURSOR' ? 409 : 400,
      json: { error: error.message, code: error.code } }) }
  })
  return tools
}

/** Select version checkboxes through the same popup used in the deployed page. */
async function selectRecentVersions(page, values) {
  const trigger = page.getByRole('button', { name: 'RHOAI versions', exact: true })
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
  await page.getByRole('checkbox', { name: 'All versions', exact: true }).check()
  for (const version of values) await page.getByRole('checkbox', { name: version, exact: true }).check()
  await page.keyboard.press('Escape')
}

async function selectRecentSuites(page, names) {
  const trigger = page.getByRole('button', { name: 'Test suites', exact: true })
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
  await page.getByRole('checkbox', { name: 'All suites', exact: true }).check()
  for (const name of names) await page.getByRole('checkbox', { name, exact: true }).check()
  await page.keyboard.press('Escape')
}

async function mockTrendSuites(page) {
  const rows = [
    { suite: 'ad-hoc', invocationId: 'ad-hoc-latest', timestamp: '2026-10-02T10:00:00Z', tests: 2, passed: 2, failed: 0, errors: 0, passRate: 1, rhoaiVersion: '3.6', productBugs: [] },
    { suite: 'release-gate', invocationId: 'release-gate-older', timestamp: '2026-10-01T10:00:00Z', tests: 3, passed: 2, failed: 1, errors: 0, passRate: 2 / 3, rhoaiVersion: '3.6', productBugs: [] },
  ]
  await page.route('**/api/modules/workflow-validation/filters', (route) => route.fulfill({
    json: {
      versions: [{ value: '3.6', count: 5 }],
      providers: [], models: [], workflows: [],
      testSuites: [{ value: 'ad-hoc', count: 2 }, { value: 'release-gate', count: 3 }],
    },
  }))
  await page.route('**/api/modules/workflow-validation/test-suites?**', (route) => {
    const suite = new URL(route.request().url()).searchParams.get('suite')
    const selected = suite ? rows.filter((row) => row.suite === suite) : rows
    return route.fulfill({ json: new URL(route.request().url()).searchParams.has('pageSize') ? recentPage(selected) : { rows: selected } })
  })
}

test.describe('Workflow Validation module @workflow-validation', () => {
  test('shares the scheduled family across tabs and keeps saved filters valid after the GA switch', async ({ page }) => {
    const { selectReleaseDefault } = require('../../server/release-default')
    const releases = [
      { id: 'rhoai-3.6', milestones: { ga: '2026-12-02' } },
      { id: 'rhoai-3.7', milestones: { ga: '2027-02-17' } }
    ]
    const rows = [...Array.from({ length: 24 }, (_, index) => index % 2 ? '3.6.0-ea.1' : '3.6.0'),
      '3.7.0-ea.1', '3.7.0-ea.2', '3.7.0'].map((rhoaiVersion, index) => ({
      suite: 'aramco', invocationId: `scheduled-${index}`, rhoaiVersion,
      timestamp: new Date(Date.UTC(2027, 0, index + 1)).toISOString()
    }))
    let today = '2026-12-02'
    let defaultLookups = 0
    await mockRecentData(page, rows)
    await page.route('**/api/modules/workflow-validation/release-default', route => {
      defaultLookups += 1
      return route.fulfill({ json: { release: selectReleaseDefault({ releases }, new Date(today)) } })
    })
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({
      json: { versions: [{ value: '3.6.0' }, { value: '3.7.0' }], testSuites: [{ value: 'aramco' }] }
    }))
    const jiraQueries = []
    await page.route('**/api/modules/workflow-validation/bugs**', route => {
      const url = new URL(route.request().url())
      jiraQueries.push([url.pathname.split('/').pop(), url.searchParams.getAll('versions')])
      const json = { bugs: [], total: 0, kpis: {} }
      return route.fulfill({ json })
    })

    const recentRuns = '/#/workflow-validation/recent-runs'
    const pager = page.getByRole('navigation', { name: 'Recent run pages' })
    await page.goto(recentRuns)
    await expect(page.getByText('Version: 3.6 (all phases)', { exact: true })).toBeVisible()
    const versionPicker = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    await versionPicker.click()
    await expect(page.getByRole('checkbox', { name: '3.6.0', exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '3.6.0-ea.1', exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '3.6 (all phases)', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(pager).toContainText('Showing 1–20 of 24 runs')
    const firstPage = page.url()
    await pager.getByRole('button', { name: 'Next page' }).click()
    await expect(pager).toContainText('Showing 21–24 of 24 runs')
    await expect(page).toHaveURL(/family%3A3\.6/)
    const secondPage = page.url()

    await page.locator('aside nav').getByRole('button', { name: 'Jira', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
    await expect(versionPicker).toContainText('3.6 (all phases)')
    expect(jiraQueries).toContainEqual(['bugs', ['3.6.0', '3.6.0-ea.1']])
    await selectRecentVersions(page, ['3.6.0'])
    await expect.poll(() => jiraQueries).toContainEqual(['bugs', ['3.6.0']])
    expect(defaultLookups).toBe(1)

    today = '2026-12-03'
    await page.goto('about:blank')
    await page.goto(firstPage)
    await expect(page.getByText('Version: 3.7 (all phases)', { exact: true })).toBeVisible()
    await expect(pager).toContainText('Showing 1–3 of 3 runs')
    await page.goto('about:blank')
    await page.goto(secondPage)
    await expect(pager).toContainText('Showing 21–24 of 24 runs')
    await selectRecentVersions(page, ['3.6.0'])
    await expect(pager).toContainText('Showing 1–12 of 12 runs')
    await page.reload()
    await expect(pager).toContainText('Showing 1–12 of 12 runs')
  })


  test('keeps shared suite, version, and date filters across tabs and honors an exact Jira run link', async ({ page }) => {
    const timestamp = new Date().toISOString()
    const runs = [
      { suite: 'aramco', invocationId: 'aramco-run', rhoaiVersion: '3.7.0-ea.1', timestamp },
      { suite: 'release-gate', invocationId: 'saved-run', rhoaiVersion: '3.6.0', timestamp },
      { suite: 'release-gate', invocationId: 'latest-run', rhoaiVersion: '3.7.0-ea.1', timestamp }
    ]
    const versions = ['3.7.0-ea.1', '3.6.0']
    const main = { branch: 'main', is_default_branch: true }
    const jiraQueries = []
    await page.route('**/api/modules/workflow-validation/release-default', route => route.fulfill({
      json: { release: { family: '3.7' } }
    }))
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({
      json: { versions: versions.map(value => ({ value })),
        testSuites: [{ value: 'release-gate', count: 2 }, { value: 'aramco', count: 1 }] }
    }))
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => {
      const params = new URL(route.request().url()).searchParams
      const rows = params.has('suite') ? runs.filter(run => run.suite === params.get('suite')).reverse() : runs
      return route.fulfill({ json: params.has('pageSize') ? recentPage(rows) : { rows } })
    })
    await page.route('**/api/modules/workflow-validation/catalog/branches', route =>
      route.fulfill({ json: { branches: [main] } }))
    await page.route('**/api/modules/workflow-validation/catalog/workflows?**', route =>
      route.fulfill({ json: { head: main, entries: [], total: 0, comparisons: [], suites: ['aramco', 'release_gate'],
        versions, counts: {}, areas: [] } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/compare-runs'), route =>
      route.fulfill({ json: { runs: [] } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/bugs'), route => {
      jiraQueries.push(Object.fromEntries(new URL(route.request().url()).searchParams))
      return route.fulfill({ json: { bugs: [], total: 0, kpis: {} } })
    })

    const tab = name => page.locator('aside nav').getByRole('button', { name, exact: true })
    await page.goto('/#/workflow-validation/recent-runs')
    await selectRecentSuites(page, ['Aramco'])
    await selectRecentVersions(page, ['3.7.0-ea.1'])
    await page.getByLabel('Date Range').selectOption('30')
    await expect(page.getByRole('list', { name: 'Applied filters' })).toContainText('Date:')

    await tab('Workflow Catalog').click()
    await expect(page.getByRole('combobox', { name: 'Test suite', exact: true })).toHaveValue('aramco')
    await expect(page.getByLabel('Tested RHOAI version')).toHaveValue('3.7.0-ea.1')
    await expect(page.getByLabel('Run history window')).toHaveValue('30')

    await page.goto('/#/workflow-validation/workflows')
    await expect(page.getByLabel('Test Suite')).toHaveValue('aramco')
    await expect(page.getByLabel('RHOAI Version')).toHaveValue('3.7.0-ea.1')
    await expect(page.getByLabel('Date Range')).toHaveValue('30')

    await page.goto('/#/workflow-validation/compare')
    await expect(page.getByLabel('Test Suite')).toHaveValue('aramco')
    await expect(page.getByLabel('RHOAI Version')).toHaveValue('3.7.0-ea.1')

    await tab('Jira').click()
    await expect(page.getByLabel('Test Suite')).toHaveValue('aramco')
    await expect(page.getByLabel('Show Issues From')).toHaveValue('date')
    await expect(page.getByLabel('Date Range')).toHaveValue('30')

    await page.goto('/#/workflow-validation/activity?testSuite=release_gate&invocationId=saved-run')
    await expect(page.getByLabel('Test Suite')).toHaveValue('release-gate')
    await expect(page.getByLabel('Test Run', { exact: true })).toHaveValue('saved-run')
    await expect.poll(() => jiraQueries.at(-1)).toMatchObject({ testSuite: 'release-gate', invocationId: 'saved-run' })
    expect(jiraQueries.at(-1)).not.toHaveProperty('dateFrom')
    expect(jiraQueries.at(-1)).not.toHaveProperty('version')

    await tab('Runs').click()
    await expect(page.getByRole('button', { name: 'Test suites', exact: true })).toContainText('Aramco')
    await expect(page.getByLabel('Date Range', { exact: true })).toHaveValue('30')
    await selectRecentVersions(page, ['3.7.0-ea.1', '3.6.0'])
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.7 EA1, 3.6 GA')

    await tab('Workflow Catalog').click()
    await expect(page.getByRole('combobox', { name: 'Test suite', exact: true })).toHaveValue('aramco')
    await tab('Runs').click()
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.7 EA1, 3.6 GA')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page.getByRole('list', { name: 'Applied filters' })).toHaveCount(0)
    await tab('Workflow Catalog').click()
    await expect(page.getByRole('combobox', { name: 'Test suite', exact: true })).toHaveValue('')
    await expect(page.getByLabel('Tested RHOAI version')).toHaveValue('')
    await expect(page.getByLabel('Run history window')).toHaveValue('')
    await tab('Jira').click()
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('All versions')
  })

  test('retries Compare with the current suite after inheriting a suite from Runs', async ({ page }) => {
    const requests = []
    await mockRecentData(page, [])
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({
      json: { versions: [], testSuites: [{ value: 'release_gate', count: 2 }, { value: 'aramco', count: 1 }] }
    }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/compare-runs'), route => {
      requests.push(new URL(route.request().url()).searchParams.get('testSuite'))
      return requests.length === 2
        ? route.fulfill({ status: 502, json: { error: 'Compare runs unavailable' } })
        : route.fulfill({ json: { runs: [] } })
    })

    await page.goto('/#/workflow-validation/recent-runs')
    await selectRecentSuites(page, ['Aramco'])
    await page.goto('/#/workflow-validation/compare')
    const suite = page.getByRole('combobox', { name: 'Test Suite', exact: true })
    await expect(suite).toHaveValue('aramco')
    await expect.poll(() => requests).toEqual(['aramco'])
    await suite.selectOption('release_gate')
    await expect(page.getByRole('heading', { name: 'Unable to load comparison' })).toBeVisible()
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect.poll(() => requests).toEqual(['aramco', 'release_gate', 'release_gate'])
    await expect(suite).toHaveValue('release_gate')
  })

  test('preserves saved Runs suite selections when the session shows external suites only', async ({ page }) => {
    const timestamp = '2026-12-03T10:00:00Z'
    await mockRecentData(page, [
      { suite: 'aramco', invocationId: 'external-run', rhoaiVersion: '3.6.0', timestamp },
      { suite: 'productization', invocationId: 'internal-run', rhoaiVersion: '3.6.0', timestamp }
    ])
    const runsUrl = '/#/workflow-validation/recent-runs'
    const internalRun = page.getByRole('row', { name: 'Open run internal-run' })
    await page.goto(runsUrl)
    await page.getByText('More filters', { exact: true }).click()
    const internalSuites = page.getByRole('checkbox', { name: 'Display internal suites' })
    await internalSuites.check()
    await expect(internalRun).toBeVisible()
    await internalSuites.uncheck()
    await expect(internalRun).toHaveCount(0)
    await page.goto(runsUrl + '?recentSuite=productization')
    await expect(internalRun).toBeVisible()
    await page.goto(runsUrl + '?recentSuites=%5B%22productization%22%5D')
    await expect(internalRun).toBeVisible()
    await expect(page.getByRole('row', { name: 'Open run external-run' })).toHaveCount(0)
  })

  test('retries a failed default release lookup on the next tab and shares the successful lookup', async ({ page }) => {
    let lookups = 0
    await page.route('**/api/modules/workflow-validation/release-default', route => {
      lookups += 1
      return lookups === 1
        ? route.fulfill({ status: 503, json: {} })
        : route.fulfill({ json: { release: { family: '3.7' } } })
    })
    await mockRecentData(page, [])
    const nav = page.locator('aside nav')
    await page.goto('/#/workflow-validation/recent-runs')
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('All versions')
    await nav.getByRole('button', { name: 'Jira', exact: true }).click()
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.7')
    await page.goto('/#/workflow-validation/workflows')
    await expect(page.getByLabel('RHOAI Version')).toHaveValue('scheduled-release')
    expect(lookups).toBe(2)
  })

  test('shows only recorded phases for the selected suites and groups the full family', async ({ page }) => {
    const timestamp = '2026-12-28T10:00:00Z'
    const run = (rhoaiVersion, suite = 'aramco') => ({
      suite, invocationId: `${suite}-${rhoaiVersion}`, rhoaiVersion, timestamp
    })
    const rows = [
      ...['3.7.0-ea.1', '3.6.0', '3.6.0-ea.2', '3.6.0-ea.1'].map(version => run(version)),
      run('3.7', 'productization'),
      { ...run('3.7.0', 'release_gate'), timestamp: null, announcedAt: timestamp, hasExecutions: false }
    ]
    await mockRecentData(page, rows)
    await page.route('**/api/modules/workflow-validation/release-default', route =>
      route.fulfill({ json: { release: { family: '3.7' } } }))
    await page.goto('/#/workflow-validation/recent-runs')

    const picker = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    const choice = version => page.getByRole('checkbox', { name: version, exact: true })
    await expect(picker).toHaveText('3.7 EA1')
    await picker.click()
    await expect(choice('3.7.0-ea.1')).toBeChecked()
    await expect(choice('3.7')).toHaveCount(0)
    await expect(choice('3.7.0')).toHaveCount(0)
    await page.keyboard.press('Escape')

    rows.push(run('3.7.0-ea.2'))
    await page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(picker).toHaveText('3.7 (all phases)')
    await picker.click()
    await expect(choice('3.7.0-ea.1')).toBeChecked()
    await expect(choice('3.7.0-ea.2')).toBeChecked()
    await expect(choice('3.7 (all phases)')).toHaveCount(0)

    await choice('All versions').check()
    for (const version of ['3.6.0', '3.6.0-ea.2', '3.6.0-ea.1']) await choice(version).check()
    await expect(picker).toHaveText('3.6 (all phases)')
    await expect(choice('3.6 (all phases)')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByText('More filters', { exact: true }).click()
    await page.getByRole('checkbox', { name: 'Display internal suites' }).check()
    await selectRecentVersions(page, ['3.7'])
    await expect(picker).toHaveText('3.7')
    await expect(page.getByRole('row', { name: 'Open run productization-3.7', exact: true })).toBeVisible()
  })

  test('retains hidden saved versions until All versions is selected', async ({ page }) => {
    const timestamp = '2026-12-28T10:00:00Z'
    await mockRecentData(page, [
      { suite: 'aramco', invocationId: 'recorded-ea', rhoaiVersion: '3.7.0-ea.1', timestamp },
      { suite: 'aramco', invocationId: 'recorded-ga', rhoaiVersion: '3.6.0', timestamp },
      { suite: 'productization', invocationId: 'internal-run', rhoaiVersion: '3.7', timestamp }
    ])
    const query = new URLSearchParams({
      recentExternalOnly: 'false', recentVersions: JSON.stringify(['3.7', '3.7.0-ea.1', 'family:3.8'])
    })
    await page.goto('/#/workflow-validation/recent-runs?' + query)
    await expect(page.getByRole('row', { name: 'Open run internal-run' })).toBeVisible()
    await page.getByText('More filters', { exact: true }).click()
    await page.getByRole('checkbox', { name: 'Display internal suites' }).uncheck()

    const picker = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    const choice = version => page.getByRole('checkbox', { name: version, exact: true })
    const selected = () => new URLSearchParams(page.url().split('?')[1]).get('recentVersions')
    await picker.click()
    await expect(choice('3.7')).toHaveCount(0)
    await choice('3.7.0-ea.1').uncheck()
    await expect.poll(selected).toBe('["3.7","family:3.8"]')
    await expect(page.getByText('No runs match these filters.')).toBeVisible()
    await expect(choice('All versions')).not.toBeChecked()
    await choice('3.6.0').check()
    await expect.poll(selected).toBe('["3.7","3.6.0","family:3.8"]')
    await expect(page.getByRole('row', { name: 'Open run recorded-ga' })).toBeVisible()
    await choice('All versions').check()
    await expect.poll(selected).toBe('')
    await expect(page.getByRole('row', { name: 'Open run recorded-ea' })).toBeVisible()
  })

  test('waits for version choices for the active suites and retries failed loads', async ({ page }) => {
    const timestamp = '2026-12-28T10:00:00Z'
    await mockRecentData(page, [
      { suite: 'release_gate', invocationId: 'release-ea', rhoaiVersion: '3.7.0-ea.1', timestamp },
      { suite: 'productization', invocationId: 'internal-run', rhoaiVersion: '3.7', timestamp }
    ])
    const initialRequest = Promise.withResolvers()
    const failingRequest = Promise.withResolvers()
    let failInitialLoad = true
    let failSuiteChange = true
    await page.route('**/api/modules/workflow-validation/test-suites?**', async route => {
      if (failInitialLoad) {
        failInitialLoad = false
        await initialRequest.promise
        return route.fulfill({ status: 502, json: { error: 'Runs temporarily unavailable' } })
      }
      const suite = new URL(route.request().url()).searchParams.get('suites')
      if (suite !== 'release_gate' || !failSuiteChange) return route.fallback()
      failSuiteChange = false
      await failingRequest.promise
      return route.fulfill({ status: 502, json: { error: 'Release Gate temporarily unavailable' } })
    })
    try {
      await page.goto('/#/workflow-validation/recent-runs?recentExternalOnly=false')
      const picker = page.getByRole('button', { name: 'RHOAI versions', exact: true })
      const retry = page.getByRole('button', { name: 'Retry', exact: true })
      await expect(picker).toBeDisabled()
      initialRequest.resolve()
      await expect(retry).toBeVisible()
      await expect(picker).toBeDisabled()
      await retry.click()
      await expect(page.getByRole('row', { name: 'Open run internal-run' })).toBeVisible()
      await picker.click()
      await expect(page.getByRole('checkbox', { name: '3.7', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await selectRecentSuites(page, ['Release Gate'])
      await expect(picker).toBeDisabled()
      await expect(page.getByRole('searchbox', { name: 'Run ID' })).toBeEnabled()
      failingRequest.resolve()
      await expect(retry).toBeVisible()
      await expect(picker).toBeDisabled()
      await retry.click()
      await picker.click()
      await expect(page.getByRole('checkbox', { name: '3.7.0-ea.1', exact: true })).toBeVisible()
      await expect(page.getByRole('checkbox', { name: '3.7', exact: true })).toHaveCount(0)
    } finally {
      initialRequest.resolve()
      failingRequest.resolve()
    }
  })

  test('summarizes checked versions by release family as new phases become available', async ({ page }) => {
    const run = rhoaiVersion => ({
      suite: 'aramco', invocationId: 'release-' + rhoaiVersion, rhoaiVersion, timestamp: '2027-02-01T10:00:00Z'
    })
    const rows = ['3.6.0', '3.6.0-ea.2', '3.7.0-ea.1'].map(run)
    await mockRecentData(page, rows)
    await page.goto('/#/workflow-validation/recent-runs?recentVersions=%5B%5D')
    await expect(page.getByRole('row', { name: 'Open run release-3.7.0-ea.1' })).toBeVisible()

    const picker = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    const choice = version => page.getByRole('checkbox', { name: version, exact: true })
    const refresh = page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true })
    await picker.click()
    await choice('3.7.0-ea.1').check()
    await expect(picker).toHaveText('3.7 EA1')
    await choice('3.6.0').check()
    await page.keyboard.press('Escape')
    await expect(picker).toHaveText('3.7 EA1, 3.6 GA')

    rows.push(run('3.7.0-ea.2'))
    await refresh.click()
    await picker.click()
    await expect(choice('3.7.0-ea.2')).not.toBeChecked()
    await choice('3.7.0-ea.2').check()
    await page.keyboard.press('Escape')
    await expect(picker).toHaveText('3.7 (all phases), 3.6 GA')

    rows.push(run('3.7.0'))
    await refresh.click()
    await expect(picker).toHaveText('3.7 EA2, 3.7 EA1, 3.6 GA')
    await picker.click()
    await expect(choice('3.7.0')).not.toBeChecked()
    await choice('3.7.0').check()
    await expect(picker).toHaveText('3.7 (all phases), 3.6 GA')
    await expect(choice('3.7.0')).toBeChecked()
    await expect(choice('3.7.0-ea.2')).toBeChecked()
    await expect(choice('3.7.0-ea.1')).toBeChecked()
    await expect(choice('3.7 (all phases)')).toHaveCount(0)
    await expect(page.getByRole('row', { name: 'Open run release-3.7.0', exact: true })).toBeVisible()
  })

  const ciStates = [
    ['running', 'In progress'],
    ['success', 'Completed'],
    ['failed', 'Completed', '[workflow-reporter] RCA agent completed\n'],
    ['failed', 'Error'],
    ['canceled', 'Canceled']
  ]

  for (const [state, label, trace] of ciStates) {
    test(`shows ${label} for an announced GitLab run with state ${state}`, async ({ page }) => {
      const suite = 'ci-status-lab', invocationId = '100-200-single-version'
      const url = 'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows/-/jobs/200'
      await mockRecentData(page, [{
        suite, invocationId, ciStatusAvailable: true, suiteRun: true, hasExecutions: false,
        announcedAt: '2026-12-06T01:00:00Z', workflowsExpected: 1, workflowsRan: 0,
        workflowsMissing: [{ workflowId: 'ci-status-lab', title: 'CI status test' }]
      }])
      const lookup = createCiStatusLookup(() => 'test-token', async request => request.endsWith('/trace')
        ? new Response(trace, { status: 206 })
        : Response.json({ id: 200, status: state, pipeline: { id: 100, project_id: 387270 } }))
      await page.route('**/api/modules/workflow-validation/ci-status', async route => {
        expect(route.request().postDataJSON()).toEqual({ runs: [{ suite, invocationId }], refresh: false })
        const status = await lookup({ id: '200', pipelineId: '100', url }, { signal: new AbortController().signal })
        return route.fulfill({ json: { statuses: [status] } })
      })
      await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%5D')
      const row = page.getByRole('row', { name: `Open run ${invocationId}` })
      await expect(row.getByTestId('ci-status')).toHaveText(label)
      await expect(row.getByTestId('ci-status')).toHaveAttribute('href', url)
      await expect(row.getByTestId('ci-status')).toHaveCSS('cursor', 'pointer')
      if (label === 'Completed') await expect(row.getByTestId('ci-status')).toHaveClass(/bg-emerald-700/)
      await expect(row.getByTestId('run-workflows-missing')).toHaveText('1 without a result')
    })
  }

  test('keeps recent runs visible when CI status is unavailable', async ({ page }) => {
    await mockRecentData(page, [
      { suite: 'ci-status-lab', invocationId: 'ci-unavailable', ciStatusAvailable: true, suiteRun: true },
      { suite: 'ad-hoc', invocationId: 'local-run', suiteRun: false }
    ])
    await page.route('**/api/modules/workflow-validation/ci-status', route => route.fulfill({ status: 503, json: {} }))
    await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%5D')
    await expect(page.getByRole('row', { name: 'Open run ci-unavailable' }).getByTestId('ci-status')).toHaveText('Unknown')
    const local = page.getByRole('row', { name: 'Open run local-run' })
    await expect(local).toBeVisible()
    await expect(local.getByTestId('ci-status')).toHaveCount(0)
  })

  test('keeps the CI badge when refreshing the run list fails', async ({ page }) => {
    const invocationId = 'ci-before-refresh'
    await mockRecentData(page, [{ suite: 'ci-status-lab', invocationId, ciStatusAvailable: true, suiteRun: true }])
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => {
      if (new URL(route.request().url()).searchParams.get('refresh') === 'true') {
        return route.fulfill({ status: 503, json: { error: 'Recent runs unavailable' } })
      }
      return route.fallback()
    })
    await page.route('**/api/modules/workflow-validation/ci-status', route =>
      route.fulfill({ json: { statuses: [{ state: 'success' }] } }))
    await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%5D')

    const badge = page.getByRole('row', { name: `Open run ${invocationId}` }).getByTestId('ci-status')
    await expect(badge).toHaveText('Completed')
    await page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Recent runs unavailable')
    await expect(badge).toHaveText('Completed')
  })

  test('gives each CI status batch its own deadline', async ({ page }) => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      suite: 'ci-status-lab', invocationId: `ci-batch-${index}`, ciStatusAvailable: true, suiteRun: true
    }))
    await mockRecentData(page, rows)
    await page.route('**/api/modules/workflow-validation/ci-status', async route => {
      const { runs } = route.request().postDataJSON()
      expect(runs).toHaveLength(10)
      await new Promise(resolve => setTimeout(resolve, 4600))
      await route.fulfill({ json: { statuses: runs.map(() => ({ state: 'success' })) } })
    })
    await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%5D')
    await expect(page.getByTestId('ci-status').filter({ hasText: 'Completed' })).toHaveCount(20, { timeout: 15_000 })
  })

  test('shows missing results beside recorded workflow outcomes and separate task totals', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await mockRecentData(page, [{ ...summaryRows[0], suite: 'release_gate', invocationId: 'example-release-gate',
      rhoaiVersion: '3.7.0-ea.1', tasks: 116, passed: 105, failed: 8, skipped: 3, workflows: 22,
      workflowOutcomes: { passed: 18, failed: 2, skipped: 0, errors: 2, unknown: 0 },
      suiteRun: true, workflowsExpected: 30, workflowsRan: 22,
      workflowsMissing: Array.from({ length: 8 }, (_, index) => ({ workflowId: `missing-${index}` })) }])
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.7.0-ea.1')
    const summary = page.getByRole('region', { name: 'Version summary' })
    await expect(summary.getByRole('heading', { level: 4 })).toHaveText(['Workflow outcomes', 'Task outcomes', 'Suite coverage', 'Bug occurrences'])
    await expect(summary.getByRole('img', { name: /22 recorded workflow executions.*Passed 18, Failed 2/ })).toBeVisible()
    const workflows = summary.locator('dl[aria-label="Recorded workflow outcomes"]')
    const skipped = workflows.getByText('Skipped 0%', { exact: true }).locator('..')
    await expect(skipped.locator('dd')).toHaveText('0')
    await expect(skipped).toHaveCSS('background-color', await summary.getByTestId('summary-skipped').evaluate(node => getComputedStyle(node).backgroundColor))
    await expect(workflows.getByText('Passed 82%', { exact: true }).locator('..')).toHaveCSS(
      'background-color', await summary.getByTestId('summary-passed').evaluate(node => getComputedStyle(node).backgroundColor))
    const cards = summary.locator('dl[aria-label] > .wv-metric-card')
    const cardSizes = () => cards.evaluateAll(elements => elements.map(element => {
      const { width, height } = element.getBoundingClientRect()
      return [width, height]
    }))
    const desktopSizes = await cardSizes()
    expect(desktopSizes).toHaveLength(9)
    expect(desktopSizes).toEqual(Array.from({ length: 9 }, () => [88, 72]))
    expect(await cards.evaluateAll(elements => new Set(elements.map(element => element.getBoundingClientRect().top)).size)).toBe(1)
    const suite = summary.getByRole('region', { name: 'Suite coverage' })
    await expect(suite.getByText('Planned workflows with a result')).toBeVisible()
    await expect(summary.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('1')
    await expect(summary.getByRole('img', { name: '105 passed, 8 failed, 3 skipped tasks' })).toBeVisible()
    await expect(summary.getByTestId('summary-workflow-missing').locator('dd')).toHaveText('8')
    await expect(page.getByTestId('run-workflows-missing')).toHaveText('8 without a result')
    const workflowCell = page.getByRole('row', { name: 'Open run example-release-gate' }).getByRole('cell').nth(4)
    await expect(workflowCell.locator('span').first()).toHaveText('22 / 30')
    await expect(summary.getByText('82% passed')).toBeVisible()
    await expect(summary.getByText('91% passed')).toBeVisible()
    const screenshot = testInfo.outputPath('workflow-outcomes.png')
    await page.screenshot({ path: screenshot, animations: 'disabled' })
    await testInfo.attach('workflow-outcomes', { path: screenshot, contentType: 'image/png' })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await cardSizes()).toEqual(desktopSizes)
  })

  test('keeps verified bug matches when a later Jira batch fails', async ({ page }) => {
    const { createBugTickets } = require('../../server/bug-tickets')
    const keys = Array.from({ length: 101 }, (_, index) => `RHOAIENG-${1000 + index}`)
    const runs = ['batch-verified', 'batch-mixed', 'batch-unresolved'].map(invocationId => ({ ...summaryRows[0], invocationId }))
    let requests = 0
    const enrich = createBugTickets({ getJiraClient: () => ({ JIRA_HOST: 'https://redhat.atlassian.net',
      jiraRequest: async (_path, { body }) => {
        if (++requests === 2) throw new Error('Later Jira batch failed')
        return { issues: body.jql.match(/RHOAIENG-\d+/g).map(key => ({ key, fields: { labels: [], components: [] } })), isLast: true }
      }
    }) })
    const findings = [
      { run_id: runs[0].invocationId, bug_key: keys[0] },
      ...keys.map(bug_key => ({ run_id: runs[1].invocationId, bug_key })),
      { run_id: runs[2].invocationId, bug_key: keys.at(-1) }
    ].map(doc => ({ workflow: 'workflow-a', ...doc }))
    const rows = await enrich(runs, { includeKeys: true, search: async index => ({ hits: { hits:
      (index === 'workflow-executions' ? runs.map(run => ({ telemetry_suite: run.suite, invocation_id: run.invocationId, workflow: 'workflow-a' }))
        : findings).map(_source => ({ _source }))
    } }) })
    expect(requests).toBe(2)
    await mockRecentData(page, rows)
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.7.0-ea.1')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(3)
    await expect(page.getByTestId('summary-bugs')).toContainText('Partial total')
    await page.getByRole('button', { name: 'Contains bugs only', exact: true }).click()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2)
    const verifiedBugs = page.getByRole('row', { name: 'Open run batch-verified', exact: true }).getByRole('cell').nth(9)
    await expect(verifiedBugs.getByRole('button', { name: 'Preview total Jira issues' })).toHaveText('1')
    await expect(verifiedBugs.locator('dl[aria-label="Bug counts by outcome"] dt')).toHaveText(['New', 'Existing', 'Unknown'])
    await expect(verifiedBugs.locator('dl[aria-label="Bug counts by outcome"] dd')).toHaveText(['0', '0', '1'])
    await expect(page.getByRole('row', { name: 'Open run batch-mixed', exact: true }).getByRole('cell').nth(9)).toHaveText('—')
    await expect(page.getByRole('row', { name: 'Open run batch-unresolved', exact: true })).toHaveCount(0)
    await expect(page.getByText('Some bug counts are unavailable. This filter shows only verified matches.', { exact: true })).toBeVisible()
    await expect(page.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('2')
    await expect(page.getByTestId('summary-bugs').locator('dd')).toHaveText(['101', '0', '0', '101'])
    await page.getByTestId('summary-bugs').getByRole('button', { name: 'Preview total Jira issues' }).click()
    const preview = page.getByRole('dialog', { name: 'All Jira issues' })
    await expect(preview).toContainText('101 occurrences across 100 unique Jira issues')
    await expect(preview).toContainText('This preview shows the issues verified in the Runs results.')
    await preview.getByRole('button', { name: 'Close issue preview' }).click()
  })

  test('keeps a verified bug match when another Jira key is unresolved', async ({ page }) => {
    await mockRecentData(page, [{ ...summaryRows[0], bugs: null, hasBugs: true, _bugKeys: null, bugTickets: { status: 'unavailable' } }])
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.7.0-ea.1')
    await page.getByRole('button', { name: 'Contains bugs only', exact: true }).click()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1)
    await expect(page.getByRole('table').locator('tbody tr').getByRole('cell').nth(9)).toHaveText('—')
    await expect(page.getByText('Some bug counts are unavailable. This filter shows only verified matches.', { exact: true })).toBeVisible()
    await expect(page.getByTestId('summary-bugs').locator('dd').first()).toHaveText('—')
  })

  test('shows API version totals across pages and filters suites with verified bugs', async ({ page }) => {
    const rows = Array.from({ length: 21 }, (_, index) => ({
      suite: 'release_gate', invocationId: `api-summary-${index}`, rhoaiVersion: '3.6.0',
      timestamp: new Date(Date.UTC(2026, 10, 19, 12, 0, -index)).toISOString(),
      workflows: 1, tasks: 4, passed: 2, failed: 1, skipped: 1,
      bugs: index < 20 ? 1 : 0, _bugKeys: index < 20 ? ['RHOAIENG-1'] : [],
      _bugOccurrences: index < 20 ? { opened: Number(!index), existing: Number(index > 0) } : undefined,
      suiteRun: true, workflowsExpected: 2, workflowsRan: 1, workflowsMissing: [{ workflowId: 'missing-a' }]
    }))
    await mockRecentData(page, [...rows, { ...rows[0], invocationId: 'other-version', rhoaiVersion: '3.7.0-ea.1',
      workflows: 2, tasks: 2, passed: 2, failed: 0, skipped: 0, bugs: 0, _bugKeys: [] }])
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6.0')
    const panel = page.getByRole('region', { name: 'Version summary', exact: true })
    await expect(panel.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('21')
    await expect(panel.getByTestId('summary-tasks').locator('dd').first()).toHaveText('84')
    const bugSummary = panel.getByRole('region', { name: 'Bug occurrences', exact: true })
    await expect(bugSummary.locator('dd')).toHaveText(['20', '1', '19'])
    await expect(bugSummary.getByText('across 21 matching runs')).toBeVisible()
    const bugHelp = bugSummary.getByRole('button', { name: 'How bug occurrences are counted' })
    const countingNote = bugSummary.getByText('Each Jira issue counts once per matching run.')
    await expect(countingNote).toBeHidden()
    await bugHelp.press('Enter')
    await expect(countingNote).toBeVisible()
    await expect(bugHelp).toHaveAttribute('aria-expanded', 'true')
    await bugHelp.press('Escape')
    await expect(countingNote).toBeHidden()
    await expect(bugHelp).toBeFocused()
    await expect(panel.getByTestId('summary-workflow-missing').locator('dd')).toHaveText('21')
    const scroll = page.getByRole('region', { name: 'Recent runs table', exact: true })
    const heading = page.getByRole('columnheader', { name: 'Test suite', exact: true })
    await expect.poll(() => scroll.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
    await scroll.scrollIntoViewIfNeeded()
    const headerTop = (await heading.boundingBox()).y
    await scroll.evaluate(element => { element.scrollTop = 500 })
    await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    expect(Math.abs((await heading.boundingBox()).y - headerTop)).toBeLessThanOrEqual(1)
    const focusRow = page.getByRole('row', { name: 'Open run api-summary-5', exact: true })
    await focusRow.evaluate(element => {
      const container = element.closest('[aria-label="Recent runs table"]')
      container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top
      element.focus({ preventScroll: true })
    })
    await expect(focusRow).toBeFocused()
    const headerBox = await heading.boundingBox()
    expect((await focusRow.boundingBox()).y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1)
    await page.getByRole('button', { name: 'Next page', exact: true }).click()
    await expect(page.getByText('Showing 21–21 of 21 runs', { exact: true })).toBeVisible()
    await expect(panel.getByTestId('summary-tasks').locator('dd').first()).toHaveText('84')
    await expect(panel.getByTestId('summary-bugs').locator('dd')).toHaveText(['20', '1', '19'])
    await expect(panel.getByTestId('summary-workflow-missing').locator('dd')).toHaveText('21')
    await page.getByRole('button', { name: 'Contains bugs only', exact: true }).click()
    await expect(panel.getByTestId('summary-workflow-missing').locator('dd')).toHaveText('20')
    await expect(page.getByText('Showing 1–20 of 20 runs', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled()
    await expect(panel.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('20')
    await selectRecentVersions(page, ['3.7.0-ea.1'])
    await expect(panel.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('0')
    await expect(panel.getByTestId('summary-bugs').locator('dd').first()).toHaveText('0')
    await expect(page.getByText('No runs match these filters.', { exact: true })).toBeVisible()
  })

  test('defaults to external suites, remembers custom selections and links the filtered Jira keys', async ({ page, context }) => {
    await context.route('https://redhat.atlassian.net/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Mock Jira search</p>' }))
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs')
    const trigger = page.getByRole('button', { name: 'Test suites', exact: true })
    const internal = page.getByLabel('Display internal suites', { exact: true })
    const moreFilters = page.getByText('More filters', { exact: true })
    await expect(internal).toBeHidden()
    await expect(internal).not.toBeChecked()
    await expect(trigger).toContainText('All suites')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(6)
    await expect(page.getByRole('table')).not.toContainText('Performer Plugin')
    await moreFilters.click()
    await internal.check()
    await moreFilters.click()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(9)
    await expect(page).toHaveURL(/recentExternalOnly=false/)
    await selectRecentSuites(page, ['Aramco', 'Performer Plugin'])
    await selectRecentVersions(page, ['3.6.0', '3.7.0-ea.1'])
    await expect(page.getByTestId('summary-skipped').locator('dd').first()).toHaveText('17')
    await page.reload()
    await expect(internal).toBeChecked()
    await expect(trigger).toContainText('Aramco, Performer Plugin')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(5)
    await expect(page.getByTestId('summary-skipped').locator('dd').first()).toHaveText('17')
    const total = page.getByTestId('summary-bugs').getByRole('button', { name: 'Preview total Jira issues' })
    await total.click()
    const preview = page.getByRole('dialog', { name: 'All Jira issues' })
    await expect(preview).toContainText('4 unique Jira issues')
    const popupPromise = page.waitForEvent('popup')
    await preview.getByRole('link', { name: 'View in Jira', exact: true }).click()
    const popup = await popupPromise
    await expect(popup).toHaveURL(/redhat\.atlassian\.net\/issues\/\?jql=/)
    expect(new URL(popup.url()).searchParams.get('jql')).toBe(
      'key IN (RHOAIENG-90010, RHOAIENG-90100, RHOAIENG-90101, RHOAIENG-90102)' +
      ' AND (labels IS EMPTY OR labels NOT IN ("rca-scope-internal"))' +
      ' AND (component IS EMPTY OR component NOT IN ("AI Testing + Workflow Validation")) ORDER BY created DESC')
    await popup.close()
    await preview.getByRole('button', { name: 'Close issue preview' }).click()
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(9)
    await page.reload()
    await expect(trigger).toContainText('All suites')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(9)
  })

  test('keeps both Release Gate aliases when displaying internal suites', async ({ page }) => {
    await mockRecentData(page, [
      { ...summaryRows[0], suite: 'release_gate', invocationId: 'underscore-gate' },
      { ...summaryRows[0], suite: 'release-gate', invocationId: 'hyphen-gate' },
      { ...summaryRows[0], suite: 'aramco', invocationId: 'aramco-run' }
    ])
    await page.goto('/#/workflow-validation/recent-runs')
    await selectRecentSuites(page, ['Release Gate'])
    const rows = page.getByRole('table').locator('tbody tr')
    await expect(rows).toHaveCount(2)
    await page.getByText('More filters', { exact: true }).click()
    await page.getByLabel('Display internal suites', { exact: true }).check()
    await expect(page).toHaveURL(/recentExternalOnly=false/)
    await expect(page.getByRole('row', { name: 'Open run underscore-gate' })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Open run hyphen-gate' })).toBeVisible()
    await expect(rows).toHaveCount(2)
    await page.getByRole('button', { name: 'Test suites', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: 'Release Gate (release_gate)', exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'Release Gate (release-gate)', exact: true })).toBeChecked()
  })

  test('limits external runs and suite choices to Aramco and Release Gate', async ({ page }) => {
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%22performer_plugin%22%5D')
    const internal = page.getByLabel('Display internal suites', { exact: true })
    const moreFilters = page.getByText('More filters', { exact: true })
    const suites = page.getByRole('button', { name: 'Test suites', exact: true })
    const rows = page.getByRole('table').locator('tbody tr')
    await expect(rows).toHaveCount(3)
    await moreFilters.click()
    await internal.uncheck()
    await moreFilters.click()
    await expect(page).toHaveURL(/recentExternalOnly=true/)
    await expect(rows).toHaveCount(6)
    await expect(suites).toContainText('All suites')

    await suites.click()
    const suiteChoices = page.getByRole('group', { name: 'Test suites', exact: true })
    await expect(suiteChoices.getByRole('checkbox')).toHaveCount(3)
    await expect(suiteChoices.getByRole('checkbox', { name: 'All suites', exact: true })).toBeChecked()
    await expect(suiteChoices.getByRole('checkbox', { name: 'Performer Plugin', exact: true })).toHaveCount(0)
    await suiteChoices.getByRole('checkbox', { name: 'Aramco', exact: true }).check()
    await expect(rows.first()).toContainText('Aramco')
    await expect(page.getByRole('table')).not.toContainText('Release Gate')

    await page.reload()
    await expect(internal).not.toBeChecked()
    await expect(suites).toContainText('Aramco')
    await expect(rows.first()).toContainText('Aramco')
    await moreFilters.click()
    await internal.check()
    await moreFilters.click()
    await suites.click()
    await expect(suiteChoices.getByRole('checkbox', { name: 'Performer Plugin', exact: true })).toBeVisible()

    const oldDefault = new URLSearchParams({ recentSuites: '["aramco","release_gate"]', recentExternalOnly: '' })
    await page.goto('/#/workflow-validation/recent-runs?' + oldDefault)
    await expect(internal).not.toBeChecked()
    await expect(suites).toContainText('All suites')
    await expect(rows).toHaveCount(6)
  })

  test('keeps focus on a bug count when refresh moves its row', async ({ page }) => {
    const ticket = { key: 'RHAI-1' }
    const rows = [0, 1, 2].map(index => ({ ...summaryRows[0], invocationId: `focus-run-${index}`,
      timestamp: new Date(Date.UTC(2026, 10, 5 - index)).toISOString(), bugs: 1,
      bugTickets: { status: 'ready', outcomes: { opened: 1, existing: 0 }, previews: { total: { tickets: [ticket] } } }
    }))
    await mockRecentData(page, rows)
    await page.goto('/#/workflow-validation/recent-runs')
    const table = page.getByRole('table')
    const link = table.getByRole('row', { name: 'Open run focus-run-0', exact: true }).getByRole('button', { name: 'Preview total Jira issues' })
    const refresh = page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true })
    await expect(table.locator('tbody tr').first()).toHaveAttribute('aria-label', 'Open run focus-run-0')
    await link.focus()
    rows[0].timestamp = '2026-11-01T00:00:00Z'
    // Start refresh without moving focus to the button.
    await refresh.evaluate(button => button.click())
    await expect(table.locator('tbody tr').last()).toHaveAttribute('aria-label', 'Open run focus-run-0')
    await expect(link).toBeFocused()
  })

  test('removes applied filter chips by keyboard and updates the task breakdown and rows', async ({ page }) => {
    await mockRecentData(page, summaryRows)
    const filters = new URLSearchParams({ recentSuites: '["aramco","release_gate"]', recentExternalOnly: 'false' })
    await page.goto('/#/workflow-validation/recent-runs?' + filters)
    const chips = page.getByRole('list', { name: 'Applied filters' })
    const table = page.getByRole('table')
    const count = key => page.getByTestId(`summary-${key}`).locator('dd').first()
    const aramco = chips.getByRole('button', { name: 'Remove suite Aramco', exact: true })
    const gate = chips.getByRole('button', { name: 'Remove suite Release Gate', exact: true })
    await expect(table.locator('tbody tr')).toHaveCount(6)
    await aramco.press('Enter')
    await expect(aramco).toHaveCount(0)
    await expect(gate).toBeFocused()
    await expect(table.locator('tbody tr')).toHaveCount(3)
    await expect(table).not.toContainText('Aramco')

    await selectRecentVersions(page, ['3.7.0-ea.1', '3.6.0'])
    await chips.getByRole('button', { name: 'Remove version 3.7.0-ea.1', exact: true }).press('Space')
    const ga = chips.getByRole('button', { name: 'Remove version 3.6.0', exact: true })
    await expect(ga).toBeFocused()
    await expect(table.locator('tbody tr')).toHaveCount(1)
    await expect(count('tasks')).toHaveText('48')
    const outcomes = await Promise.all(['passed', 'failed', 'skipped'].map(async key => Number(await count(key).innerText())))
    expect(outcomes.reduce((sum, value) => sum + value, 0)).toBe(48)
    const taskTotal = await count('tasks').boundingBox()
    const passedTasks = await count('passed').boundingBox()
    expect(taskTotal.y < passedTasks.y || (taskTotal.y === passedTasks.y && taskTotal.x < passedTasks.x)).toBe(true)
    await expect(page.getByTestId('summary-bugs').getByRole('button', { name: 'Preview total Jira issues' })).toHaveText('1')
    await page.reload()
    await expect(chips.getByRole('button')).toHaveCount(2)
    await expect(ga).toBeVisible()
    await expect(gate).toBeVisible()
    await gate.press('Enter')
    await expect(ga).toBeFocused()
    await ga.press('Enter')
    await expect(chips).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toBeFocused()
    await expect(table.locator('tbody tr')).toHaveCount(9)
  })

  test('keeps the outcome counts readable on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 812 })
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs')
    const counts = page.getByLabel('Task outcomes', { exact: true }).locator('dd')
    await expect(counts).toHaveText(['281', '258', '9', '14'])
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    expect(await counts.evaluateAll(elements => elements.map(element => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getClientRects().length
    }))).toEqual([1, 1, 1, 1])
  })

  test('opens FBC digests and tags and explains unavailable fragments', async ({ page, context }) => {
    const digest = 'sha256:' + 'f'.repeat(58) + 'a1b2c3'
    const tag = 'quay.io/rhoai/rhoai-fbc-fragment:rhoai-3.7-ea.1'
    const reference = tag + '@' + digest
    const row = { ...summaryRows[0], suite: 'release_gate' }
    await mockRecentData(page, [
      { ...row, invocationId: 'fbc-observed', fbcFragment: { status: 'observed', reference, digest } },
      { ...row, invocationId: 'fbc-tag', fbcFragment: { status: 'observed', reference: tag } },
      { ...row, invocationId: 'fbc-unavailable', fbcFragment: { status: 'unavailable', reason: 'catalog_source_not_found' } },
      { ...row, invocationId: 'fbc-legacy', fbcFragment: null },
    ])
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/#/workflow-validation/recent-runs')
    const table = page.getByRole('table', { name: 'Recent Workflow Validation runs. Select a run to open its details.' })
    const open = table.getByRole('button', { name: 'a1b2c3', exact: true })
    await expect(open).toHaveCSS('cursor', 'pointer')
    await expect(table.getByText('FBC not recorded', { exact: true })).toBeVisible()
    await open.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'FBC fragment' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Observed catalog', { exact: true })).toBeVisible()
    await expect(dialog.getByText(reference, { exact: true })).toBeVisible()
    await expect(dialog.getByText(digest, { exact: true })).toBeVisible()
    const copy = dialog.getByRole('button', { name: 'Copy reference' })
    await expect(copy).toHaveCSS('cursor', 'pointer')
    await copy.click()
    await expect(dialog.getByRole('status')).toHaveText('Copied')
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(reference)
    await dialog.press('Escape')
    await expect(open).toBeFocused()
    await expect(page).toHaveURL(/recent-runs/)
    await table.getByRole('button', { name: 'View tag', exact: true }).click()
    await expect(dialog.getByText(tag, { exact: true })).toBeVisible()
    await expect(dialog.getByText('No digest was recorded.', { exact: true })).toBeVisible()
    await dialog.press('Escape')
    await table.getByRole('button', { name: 'FBC unavailable', exact: true }).click()
    await expect(dialog.getByText('Catalog source not found.', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Copy reference' })).toHaveCount(0)
  })

  test('appends API counts to the original Recent Runs table', async ({ page }) => {
    const runRequests = []
    page.on('request', request => {
      if (request.url().includes('/api/modules/workflow-validation/test-suites')) runRequests.push(request.url())
    })
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6.0')
    const panel = page.getByRole('region', { name: 'Version summary', exact: true })
    const suites = page.getByRole('table', { name: 'Recent Workflow Validation runs. Select a run to open its details.', exact: true })
    await expect(suites.getByRole('columnheader')).toHaveText([
      /Test suite/, /Version/, 'FBC fragment', /Executed at \(UTC\)/,
      'Workflows', 'Tasks', 'Passed', 'Failed', 'Skipped', 'Total bugs'
    ])
    await expect(page.getByRole('form', { name: 'Run filters', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Test suites', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Summary RHOAI version', exact: true })).toHaveCount(0)
    const filters = page.getByRole('form', { name: 'Run filters', exact: true })
    expect((await filters.boundingBox()).y).toBeLessThan((await panel.boundingBox()).y)
    await expect(page.getByRole('searchbox', { name: 'Run ID', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Date Range', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Previous page', exact: true })).toBeDisabled()
    for (const [key, value] of Object.entries({ suiteRuns: 4, workflows: 32, tasks: 137, passed: 117, failed: 8, skipped: 12, bugs: 4 })) {
      await expect(panel.getByTestId(`summary-${key}`).locator('dd').first()).toHaveText(String(value))
    }
    const coverage = panel.getByRole('region', { name: 'Suite coverage', exact: true })
    await expect(coverage.getByTestId('summary-workflow-missing').locator('dd').first()).toContainText('—')
    await expect(coverage.getByText('Suite plans could not be verified.', { exact: true })).toBeVisible()
    await expect(suites.locator('tbody tr')).toHaveCount(4)
    await expect(suites.getByRole('row', { name: /sample-aramco-001/ })).toContainText('29')
    const originalCells = suites.getByRole('row', { name: 'Open run sample-aramco-001', exact: true }).getByRole('cell')
    await expect(originalCells.nth(1)).toHaveText('3.6.0')
    await expect(originalCells.nth(2)).toHaveText('FBC not recorded')
    await expect(originalCells.nth(3).locator('time')).toHaveAttribute('datetime', '2026-11-18T12:00:00.000Z')
    await expect(originalCells.nth(4)).toHaveText('10')
    await selectRecentVersions(page, ['3.7.0-ea.1'])
    await expect(panel.getByTestId('summary-workflows').locator('dd').first()).toHaveText('38')
    await expect(panel.getByTestId('summary-tasks').locator('dd').first()).toHaveText('192')
    await expect(panel.getByTestId('summary-bugs').locator('dd').first()).toHaveText('3')
    await expect(suites.locator('tbody tr')).toHaveCount(3)
    await expect(suites.getByText('sample-aramco-001', { exact: true })).toHaveCount(0)
    expect(runRequests.length).toBeGreaterThan(0)
    expect(runRequests.every(url => new URL(url).searchParams.get('includeSummary') === 'true')).toBe(true)
  })

  test('fits all run columns with balanced widths on desktop screens', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6.0')
    const table = page.getByRole('table')
    await expect(table.getByRole('columnheader')).toHaveCount(10)
    for (const width of [1440, 1728, 1920]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect.poll(() => table.evaluate(element => element.parentElement.scrollWidth <= element.parentElement.clientWidth + 1)).toBe(true)
      const widths = await table.evaluate(element => ({
        table: element.getBoundingClientRect().width,
        columns: Array.from(element.querySelectorAll('thead th'), cell => cell.getBoundingClientRect().width)
      }))
      expect(widths.columns[0] / widths.table).toBeGreaterThan(0.17)
      expect(widths.columns[0] / widths.table).toBeLessThan(0.25)
      expect(Math.abs(widths.columns[2] - widths.columns[3])).toBeLessThanOrEqual(1)
    }
    await expect(table.getByRole('row', { name: 'Open run sample-aramco-001', exact: true }).getByRole('cell')).toHaveCount(10)
  })

  test('shows expected versus ran for suite runs, keeps ad hoc runs, and lists the missing workflows', async ({ page }) => {
    await mockRecentData(page, suiteRunRows)
    const [suiteRun] = suiteRunRows
    await page.route(`**/api/modules/workflow-validation/test-suites/${suiteRun.suite}/${suiteRun.invocationId}`, route => route.fulfill({ json: {
      suite: suiteRun.suite, invocationId: suiteRun.invocationId, timestamp: suiteRun.timestamp, rhoaiVersion: suiteRun.rhoaiVersion,
      suiteRun: true, suiteName: suiteRun.suiteName, workflowsExpected: suiteRun.workflowsExpected, workflowsRan: suiteRun.workflowsRan,
      workflowsMissing: suiteRun.workflowsMissing, summary: { tests: 3, passed: 2, failed: 1, errors: 0, passRate: 2 / 3 }, productBugs: [], tests: [] } }))
    await page.goto('/#/workflow-validation/recent-runs')
    const table = page.getByRole('table', { name: 'Recent Workflow Validation runs. Select a run to open its details.', exact: true })
    await expect(table.locator('tbody tr')).toHaveCount(3)
    const announced = table.getByRole('row', { name: 'Open run synthetic-suite-run', exact: true })
    await expect(announced.getByTestId('run-kind')).toHaveText('Suite run')
    await expect(announced.getByRole('cell').nth(4).locator('span').first()).toHaveText('2 / 3')
    await expect(announced.getByTestId('run-workflows-missing')).toHaveText('1 without a result')
    await expect(announced.getByRole('cell').nth(4)).toHaveAttribute('title', 'No result recorded for Fraud Detection Workflow Validation Spec')
    const withoutIds = table.getByRole('row', { name: 'Open run synthetic-suite-run-without-ids', exact: true })
    await expect(withoutIds.getByRole('cell').nth(4).locator('span').first()).toHaveText('— / 3')
    await expect(withoutIds.getByTestId('run-workflows-missing')).toHaveText('Coverage unavailable')
    await expect(page.getByTestId('summary-workflow-missing').locator('dd')).toHaveText('1 confirmed')
    await expect(page.getByTestId('suite-coverage-notice')).toHaveText('Suite coverage is unavailable for 1 run.')
    // An ad hoc run stays in the list with all its counts.
    const adHoc = table.getByRole('row', { name: 'Open run synthetic-ad-hoc-run', exact: true })
    await expect(adHoc.getByTestId('run-kind')).toHaveText('Ad hoc')
    await expect(adHoc.getByRole('cell').nth(4)).toHaveText('1')
    await expect(adHoc.getByRole('cell').nth(5)).toHaveText('4')

    const toggle = page.getByRole('button', { name: 'Suite runs only', exact: true })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(table.locator('tbody tr')).toHaveCount(2)
    await expect(table.getByTestId('run-kind')).toHaveText(['Suite run', 'Suite run'])
    await expect(page).toHaveURL(/recentSuiteRunsOnly=true/)
    await page.getByRole('button', { name: 'Remove suite runs only filter', exact: true }).click()
    await expect(table.locator('tbody tr')).toHaveCount(3)

    await announced.getByRole('cell').first().click()
    await expect(page).toHaveURL(/workflow-validation\/overview.*invocationId=synthetic-suite-run/)
    const coverage = page.getByRole('region', { name: 'Suite coverage', exact: true })
    await expect(coverage).toContainText('2 of 3 planned workflows recorded')
    const missing = coverage.getByRole('list', { name: 'Workflows with no result recorded', exact: true }).getByRole('listitem')
    await expect(missing).toHaveCount(1)
    await expect(missing.getByText('Fraud Detection Workflow Validation Spec', { exact: true })).toBeVisible()
    await expect(missing.getByText('documentation-fraud-detection', { exact: true })).toBeVisible()
  })

  test('summarizes runs matching the bug and version filters', async ({ page }) => {
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6.0&recentSuite=')
    await expect(page.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('4')
    const toggle = page.getByRole('button', { name: 'Contains bugs only', exact: true })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2)
    await expect(page.getByText('Showing 1–2 of 2 runs', { exact: true })).toBeVisible()
    await expect(page.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('2')
    await selectRecentVersions(page, ['3.5.2'])
    await expect(page.getByText('No runs match these filters.', { exact: true })).toBeVisible()
    await expect(page.getByTestId('summary-tasks').locator('dd').first()).toHaveText('0')
    await expect(page.getByTestId('summary-failed').locator('dd').first()).toHaveText('0')
    await expect(page.getByTestId('summary-bugs').locator('dd').first()).toHaveText('0')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2)
  })

  test('retains suite search, run search, sorting, date filters, and multiple versions with API data', async ({ page }) => {
    await mockRecentData(page, summaryRows)
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6.0&recentSuite=')
    const table = page.getByRole('table')
    await page.getByRole('button', { name: 'Sort test suite', exact: true }).click()
    await expect(table.locator('tbody tr').nth(1)).toHaveAttribute('aria-label', 'Open run sample-aramco-002')
    await selectRecentSuites(page, ['Aramco'])
    await expect(table.locator('tbody tr')).toHaveCount(2)
    await page.getByRole('searchbox', { name: 'Run ID', exact: true }).fill('sample-aramco-002')
    await page.getByRole('searchbox', { name: 'Run ID', exact: true }).press('Enter')
    await expect(table.locator('tbody tr')).toHaveCount(1)
    await expect(table.locator('tbody tr')).toHaveAttribute('aria-label', 'Open run sample-aramco-002')
    await expect(page.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('1')
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
    await expect(table.locator('tbody tr')).toHaveCount(9)
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('All versions')
    await expect(page.getByTestId('summary-bugs').locator('dd').first()).toHaveText('7')
    await selectRecentVersions(page, ['3.6.0', '3.7.0-ea.1'])
    await expect(table.locator('tbody tr')).toHaveCount(7)
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.7 EA1, 3.6 GA')
    await expect(page.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('7')
    await expect(page.getByTestId('summary-bugs').locator('dd').first()).toHaveText('7')
    await page.getByRole('combobox', { name: 'Date Range', exact: true }).selectOption('custom')
    await page.getByLabel('Start Date (UTC)', { exact: true }).fill('2026-11-19')
    await page.getByLabel('End Date (UTC)', { exact: true }).fill('2026-11-19')
    await expect(table.locator('tbody tr')).toHaveCount(3)
    await expect(page.getByTestId('summary-suiteRuns').locator('dd').first()).toHaveText('3')
  })

  test('offers the full Jira query from the issue preview when a search URL is too long', async ({ page }) => {
    const jql = 'key IN (RHAI-1) ORDER BY created DESC'
    const tickets = [{ key: 'RHAI-1' }]
    await mockRecentData(page, [{ ...summaryRows[0], invocationId: 'preview-long-jql', bugs: 1,
      bugTickets: { status: 'ready', outcomes: { opened: 1, existing: 0 }, previews: {
        total: { tickets, search: { url: 'https://redhat.atlassian.net/issues/', jql } }
      } }
    }])
    await page.goto('/#/workflow-validation/recent-runs')
    const row = page.getByRole('row', { name: 'Open run preview-long-jql', exact: true })
    await row.getByRole('button', { name: 'Preview total Jira issues' }).click()
    const preview = page.getByRole('dialog', { name: 'All Jira issues' })
    await preview.getByRole('button', { name: 'View in Jira' }).click()
    const query = page.getByRole('dialog', { name: 'Jira query' })
    await expect(query.getByRole('textbox')).toHaveValue(jql)
    await expect(query.getByRole('link', { name: 'Open Jira advanced search' })).toHaveAttribute('href', 'https://redhat.atlassian.net/issues/')
    await query.getByRole('button', { name: 'Close', exact: true }).click()
    await preview.getByRole('button', { name: 'Close issue preview' }).click()
    await row.press('Enter')
    await expect(page).toHaveURL(/workflow-validation\/overview.*invocationId=preview-long-jql/)
  })

  test('restarts version pagination when late image metadata moves an unseen run', async ({ page }) => {
    const late = { suite: 'release_gate', invocationId: 'late-image-version', rhoaiVersion: '3.6.0',
      timestamp: '2026-11-01T00:00:00Z' }
    await mockRecentData(page, [...Array.from({ length: 80 }, (_, index) => ({
      suite: 'release_gate', invocationId: `existing-version-${index}`, rhoaiVersion: '3.5.0',
      timestamp: '2026-11-18T12:00:00Z'
    })), late])
    await page.goto('/#/workflow-validation/recent-runs?recentSortField=version&recentSort=asc&recentDatePreset=all')
    await expect(page.getByRole('row', { name: 'Open run existing-version-0', exact: true })).toBeVisible()
    late.rhoaiVersion = '3.4.0'
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    const next = pages.getByRole('button', { name: 'Next page' })
    for (const start of [21, 41, 61]) {
      await next.click()
      await expect(pages).toContainText(`Showing ${start}–${start + 19} of 81 runs`)
    }
    await next.click()
    await expect(page.getByRole('alert')).toContainText('Run versions changed')
    await page.getByRole('button', { name: 'Return to first page', exact: true }).click()
    await expect(page.getByRole('row', { name: 'Open run late-image-version', exact: true }).getByRole('cell').nth(1)).toHaveText('3.4.0')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page).toHaveURL(/recentSortField=version/)
    await expect(page).toHaveURL(/recentSort=asc/)
    await expect(page).not.toHaveURL(/recentCursor=[^&]+/)
  })

  test('shows image-derived versions on recent runs and execution versions on older pages', async ({ page }) => {
    const recentRows = Array.from({ length: 20 }, (_, index) => ({
      suite: 'release_gate', invocationId: `image-version-run-${index}`, rhoaiVersion: '3.7.0-ea.1',
      timestamp: new Date(Date.UTC(2026, 10, 18, 12, 0, -index)).toISOString(),
      buildDate: '2026-11-14T02:24:01.000Z', buildDateStatus: 'verified'
    }))
    await mockRecentData(page, [...recentRows, {
      suite: 'release_gate', invocationId: 'legacy-execution-version', rhoaiVersion: '3.4',
      timestamp: '2026-11-01T00:00:00Z', buildDate: null, buildDateStatus: null
    }])
    await page.goto('/#/workflow-validation/recent-runs?recentDatePreset=all')
    const recent = page.getByRole('row', { name: 'Open run image-version-run-0', exact: true })
    await expect(recent.getByRole('cell').nth(1)).toHaveText('3.7.0-ea.1')
    await expect(recent.getByRole('cell').nth(3).locator('time')).toHaveText('18 Nov 2026, 12:00:00')
    await expect(page.getByRole('row', { name: 'Open run legacy-execution-version', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Next page', exact: true }).click()
    const legacy = page.getByRole('row', { name: 'Open run legacy-execution-version', exact: true })
    await expect(legacy.getByRole('cell').nth(1)).toHaveText('3.4')
    await expect(legacy.getByRole('cell').nth(2)).toHaveText('FBC not recorded')
    await expect(page.getByRole('heading', { name: 'Recent Runs', exact: true })).toBeVisible()
  })

  test('shows total, new, and existing bugs in each Recent Runs row', async ({ page }) => {
    const complete = { ...summaryRows[0], invocationId: 'run-with-counts', bugs: 5,
      bugTickets: { status: 'ready', url: 'https://redhat.atlassian.net/issues/', outcomes: { opened: 4, existing: 1, unknown: 0 } } }
    const empty = { ...summaryRows[0], invocationId: 'run-without-bugs', bugs: 0, bugTickets: { status: 'empty' } }
    await mockRecentData(page, [complete, empty])
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.7.0-ea.1')
    const bugCell = invocationId => page.getByRole('row', { name: `Open run ${invocationId}`, exact: true }).getByRole('cell').nth(9)
    const outcomeGroup = cell => cell.locator('dl[aria-label="Bug counts by outcome"] dd')
    await expect(page.getByRole('columnheader', { name: 'Total bugs' })).toBeVisible()
    await expect(bugCell(complete.invocationId).locator('div > span')).toHaveText('5')
    await expect(outcomeGroup(bugCell(complete.invocationId))).toHaveText(['4', '1'])
    await expect(bugCell(empty.invocationId).locator('div > span')).toHaveText('0')
    await expect(outcomeGroup(bugCell(empty.invocationId))).toHaveText(['0', '0'])
  })

  test('previews exact run and summary issue sets before opening Jira', async ({ page, context }) => {
    const { createBugTickets } = require('../../server/bug-tickets')
    const jiraHost = 'https://redhat.atlassian.net'
    const opened = 'RHAI-101', existing = 'RHAI-102', internal = 'RHAI-103'
    const runs = Array.from({ length: 22 }, (_, index) => ({
      suite: 'release_gate', invocationId: `preview-run-${index}`, rhoaiVersion: '3.6.0',
      timestamp: new Date(Date.UTC(2026, 11, 1, 0, 0, 100 - index)).toISOString()
    }))
    const enrich = createBugTickets({ getJiraClient: () => ({ JIRA_HOST: jiraHost, jiraRequest: async () => ({
      issues: [opened, existing, internal].map(key => ({
        key, fields: { labels: key === internal ? ['rca-scope-internal'] : [], components: [] }
      })), isLast: true
    }) }) })
    const findings = [
      { run_id: runs[0].invocationId, bug_key: opened, action: 'FILED' },
      { run_id: runs[0].invocationId, bug_key: opened, action: 'MATCH' },
      { run_id: runs[20].invocationId, bug_key: opened, action: 'EXISTING' },
      { run_id: runs[20].invocationId, bug_key: existing, action: 'EXISTING' },
      { run_id: runs[20].invocationId, bug_key: internal, action: 'FILED' }
    ].map(finding => ({ ...finding, workflow: 'workflow-a' }))
    const data = await enrich(runs, { includeKeys: true, search: async index => ({ hits: { hits:
      (index === 'workflow-executions' ? runs.map(run => ({ telemetry_suite: run.suite, invocation_id: run.invocationId, workflow: 'workflow-a' }))
        : findings).map(_source => ({ _source }))
    } }) })
    await mockRecentData(page, data)
    const lookups = []
    await page.route('**/api/modules/workflow-validation/bugs/details?**', route => {
      const keys = new URL(route.request().url()).searchParams.get('keys').split(',')
      lookups.push(keys)
      return route.fulfill({ json: { issues: Object.fromEntries(keys.map(key => [key,
        { summary: key === opened ? 'First issue' : 'Later issue', status: 'Open', assignee: 'QA',
          created: key === opened ? '2026-11-01T00:00:00Z' : '2026-12-01T00:00:00Z' }])) } })
    })
    await context.route(jiraHost + '/issues/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Jira search fixture</p>' }))
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6.0')
    const pager = page.getByRole('navigation', { name: 'Recent run pages' })
    const summary = page.getByTestId('summary-bugs')
    const dialog = page.getByRole('dialog')
    const count = (scope, type) => scope.getByRole('button', { name: `Preview ${type} Jira issues`, exact: true })
    await expect(pager).toContainText('Showing 1–20 of 22 runs')
    expect(lookups).toEqual([])
    await count(summary, 'total').click()
    await expect(dialog).toContainText('3 occurrences across 2 unique Jira issues')
    await expect(dialog.getByRole('row').nth(1)).toContainText('Later issue')
    await expect(dialog.getByRole('row').nth(2)).toContainText('First issue')
    const viewInJira = dialog.getByRole('link', { name: 'View in Jira' })
    const popupPromise = page.waitForEvent('popup')
    await viewInJira.click()
    const popup = await popupPromise
    await expect(popup).toHaveURL(/\/issues\/\?jql=/)
    expect(new URL(popup.url()).searchParams.get('jql')).toMatch(/^key IN \(RHAI-101, RHAI-102\).*ORDER BY created DESC$/)
    await popup.close()
    await dialog.getByRole('button', { name: 'Close issue preview' }).click()

    await count(summary, 'new').press('Enter')
    await expect(dialog.getByRole('link', { name: opened })).toBeVisible()
    await expect(dialog.getByRole('link', { name: existing })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(count(summary, 'new')).toBeFocused()
    await count(summary, 'existing').click()
    await expect(dialog).toContainText('2 occurrences across 2 unique Jira issues')
    await dialog.getByRole('button', { name: 'Close issue preview' }).click()

    await pager.getByRole('button', { name: 'Next page' }).click()
    const secondPageUrl = page.url()
    const row = page.getByRole('row', { name: 'Open run preview-run-20', exact: true })
    await count(row, 'existing').press('Enter')
    await expect(dialog).toContainText('Release Gate · ID: preview-run-20')
    await expect(dialog.getByRole('link', { name: internal })).toHaveCount(0)
    await expect(dialog.getByRole('link', { name: opened })).toBeVisible()
    await expect(dialog.getByRole('link', { name: existing })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(count(row, 'existing')).toBeFocused()
    await expect(pager).toContainText('Showing 21–22 of 22 runs')
    await expect(page).toHaveURL(secondPageUrl)
    await expect(page.getByRole('row', { name: 'Open run preview-run-21', exact: true }).getByRole('cell').last()).toContainText('0')
  })

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/modules/workflow-validation/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      let body = {}
      if (path.endsWith('/config')) body = {
        url: 'https://search.example', httpProxy: '', httpsProxy: '',
        overrides: {}, sources: { url: 'environment', httpProxy: 'none', httpsProxy: 'none' }
      }
      if (path.endsWith('/filters')) body = {
        versions: [{ value: '3.6', count: 3 }, { value: '3.5', count: 2 }],
        providers: [], models: [],
        workflows: [{ value: 'live-workflow', label: 'Live workflow', count: 3 }, { value: 'other-workflow', label: 'Other workflow', count: 2 }],
        testSuites: [{ value: 'productization', count: 3 }]
      }
      if (path.endsWith('/test-suites')) {
        body = { rows: [{ suite: 'productization', invocationId: 'invocation-1', timestamp: '2026-09-15T10:00:00Z', tests: 3, passed: 2, failed: 1, errors: 0, passRate: 2 / 3, rhoaiVersion: '3.6', rhodsOperatorDigest: 'abcdef0123456789', productBugs: [] }] }
      }
      if (path.endsWith('/test-suites/productization/invocation-1')) {
        body = { suite: 'productization', invocationId: 'invocation-1', timestamp: '2026-09-15T10:00:00Z', rhoaiVersion: '3.6', rhodsOperatorDigest: 'abcdef0123456789', clusterName: 'test-cluster', summary: { tests: 1, passed: 1, failed: 0, errors: 0, passRate: 1 }, productBugs: [], tests: [{ execution_id: 'opaque-id', workflow: 'live-workflow', workflow_label: 'Live workflow', verdict: 'PASS', timestamp: '2026-09-15T10:00:00Z', tasks_passed: 1, tasks_total: 1, productBugs: [] }] }
      }
      if (path.endsWith('/overview')) {
        body = {
          runs: { total: 1, passRate: 1, passed: 1, failed: 0, errors: 0, tasksTotal: 1, tasksPassed: 1, tasksFailed: 0, aiCost: 1, infraCost: 2, avgDuration: 3, turns: 4, workflows: 1, versions: 1 },
          bugs: { total: 0, opened: 0, distinctJira: 0 }
        }
      }
      if (path.endsWith('/charts')) body = {
        overTime: [], byVersion: [], byWorkflow: [], byProvider: [], bugsByCategory: [],
        bugsByAction: [], bugsByComponent: [], newProductBugs: [{
          id: 'ux-finding-1', root_cause_id: 'invocation-1/jira-RHOAIENG-99762',
          run_id: 'invocation-1', workflow: 'ux-workflow', category: 'UX_DEFECT',
          action: 'FILED', opened: true, bug_key: 'RHOAIENG-99762',
          jira_url: 'https://redhat.atlassian.net/browse/RHOAIENG-99762',
          error_summary: 'API key form hides subscription model scope'
        }], knownProductBugs: [],
        tests: [
          { execution_id: 'opaque-id', invocation_id: 'invocation-1', workflow: 'live-workflow', workflow_label: 'Live workflow', workflowCatalog, verdict: 'PASS', tasks_passed: 1, tasks_total: 1, productBugs: [] },
          { execution_id: 'ux-id', invocation_id: 'invocation-1', workflow: 'ux-workflow', workflow_label: 'UX workflow', verdict: 'FAIL', tasks_passed: 0, tasks_failed: 1, tasks_total: 1, productBugs: [{
            id: 'ux-finding-1', run_id: 'invocation-1', workflow: 'ux-workflow', category: 'UX_DEFECT',
            action: 'FILED', opened: true, bug_key: 'RHOAIENG-99762',
            jira_url: 'https://redhat.atlassian.net/browse/RHOAIENG-99762'
          }] }
        ]
      }
      if (path.endsWith('/runs')) {
        body = { total: 1, size: 8, nextCursor: null, runs: [{ execution_id: 'opaque-id', workflow: 'live-workflow', workflow_label: 'Live workflow', workflowCatalog, verdict: 'PASS', tasks_passed: 1, tasks_total: 1, cost_usd: 1, productBugs: [] }] }
      }
      if (path.endsWith('/bugs')) {
        body = { total: 0, size: 50, nextCursor: null, kpis: { total: 0, opened: 0, distinctJira: 0 }, byCategory: [], byAction: [], bugs: [] }
      }
      if (path.endsWith('/workflows')) {
        body = { tags: [], workflows: [{ workflow: 'live-workflow', workflowLabel: 'Live workflow', tags: [], runs: 1, passRate: 1, aiCost: 1, avgDuration: 3, productBugs: [], latestVerdict: 'PASS' }] }
      }
      if (path.endsWith('/catalog/branches')) {
        body = { branches: [{ branch: 'main', is_default_branch: true }] }
      }
      if (path.endsWith('/catalog/workflows')) {
        body = { head: { branch: 'main', is_default_branch: true }, entries: [], counts: {}, comparisons: [], total: 0 }
      }
      if (path.includes('/compare-runs')) {
        body = { runs: [{ invocationId: 'invocation-1', version: '3.6', latestTimestamp: '2026-09-15T10:00:00Z', tests: 1, executions: 1 }, { invocationId: 'invocation-0', version: '3.5', latestTimestamp: '2026-09-01T10:00:00Z', tests: 1, executions: 1 }] }
      }
      if (path.includes('/run-compare')) {
        body = { baseline: { invocationId: 'invocation-0', version: '3.5', tests: 1 }, target: { invocationId: 'invocation-1', version: '3.6', tests: 1 }, rows: [], tally: {} }
      }
      if (path.endsWith('/runs/opaque-id')) {
        body = {
          run: { execution_id: 'opaque-id', workflow: 'live-workflow', workflow_label: 'Live workflow', workflowCatalog, verdict: 'PASS', tasks_failed: 1, summary_text: '**Rendered summary**\n\n- List item' },
          tasks: [{ task_execution_id: 'task-1', task: 'AI judged task', status: 'FAIL', passed: false }],
          bugs: [{
            id: 'finding-1', category: 'SPEC_DEFECT', action: 'NONE',
            error_summary: 'Harness cleanup failed', severity: 'minor', reproducibility: 'always',
            reasoning: 'The failure occurred during automated cleanup.', workaround: 'Retry cleanup manually.',
            suggested_remediation: 'Refresh the resource before updating it.'
          }, {
            id: 'finding-2', category: 'AUTOMATION_BUG', action: 'NONE',
            error_summary: 'Hidden automation finding'
          }, {
            id: 'finding-3', category: 'MISSING_PRECONDITION', action: 'NONE',
            error_summary: 'Hidden precondition finding'
          }]
        }
      }
      if (path.endsWith('/runs/ux-id')) {
        body = {
          run: { execution_id: 'ux-id', invocation_id: 'invocation-1', workflow: 'ux-workflow', workflow_label: 'UX workflow', verdict: 'FAIL', tasks_failed: 1 },
          tasks: [{ task_execution_id: 'ux-id/000', execution_id: 'ux-id', task: 'Validate API key form', status: 'FAIL', passed: false }],
          bugs: [{
            id: 'ux-finding-1', root_cause_id: 'invocation-1/jira-RHOAIENG-99762',
            run_id: 'invocation-1', workflow: 'ux-workflow', category: 'UX_DEFECT',
            action: 'FILED', opened: true, bug_key: 'RHOAIENG-99762',
            jira_url: 'https://redhat.atlassian.net/browse/RHOAIENG-99762',
            error_summary: 'API key form hides subscription model scope'
          }]
        }
      }
      if (path.endsWith('/workflow-history')) {
        body = { workflow: 'live-workflow', workflowLabel: 'Live workflow', workflowCatalog, summary: { runs: 1, passed: 1, failed: 0, passRate: 1, latestVerdict: 'PASS' }, runs: [{ id: 'different-opensearch-id', execution_id: 'opaque-id', run_id: 'run-1', workflow: 'live-workflow', workflow_label: 'Live workflow', rhoai_version: '3.6', verdict: 'PASS', timestamp: '2026-09-15T10:00:00Z', tasks_passed: 1, tasks_total: 1 }], bugs: [] }
      }
      if (path.endsWith('/test-suites')) {
        const size = new URL(route.request().url()).searchParams.get('pageSize')
        if (size) body = recentPage(body.rows, size === '1' ? { options: { versions: ['3.6.0', '3.5'], suites: ['productization'] } } : {})
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
  })

  test('shows pagination on the initial list and reaches all 47 runs', async ({ page }) => {
    await mockRecentPages(page)
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toBeVisible()
    await expect(page.getByRole('button', { name: 'Apply filters' })).toHaveCount(0)
    await expect(pages).toContainText('Showing 1–20 of 47 runs')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(20)
    await expect(pages.getByRole('button', { name: 'Previous page' })).toBeDisabled()
    await expect(page.getByRole('table').locator('tbody tr').first()).toContainText('run-46')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 41–47 of 47 runs')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(7)
    await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await pages.getByRole('button', { name: 'Previous page' }).click()
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
    await page.getByRole('button', { name: 'Sort execution time', exact: true }).click()
    await expect(pages).toContainText('Showing 1–20 of 47 runs')
    await expect(page.getByRole('table').locator('tbody tr').first()).toContainText('run-00')
  })

  test('centers the Recent Runs estimate below the filters', async ({ page }) => {
    const recent = Promise.withResolvers()
    await page.route('**/api/modules/workflow-validation/test-suites?**', async route => {
      await recent.promise
      return route.fulfill({ json: recentPage([{ ...summaryRows[0], suite: 'release_gate' }]) })
    })
    await page.goto('/#/workflow-validation/recent-runs')
    const filters = page.getByRole('form', { name: 'Run filters' })
    const results = page.getByTestId('workflow-results')
    const recentBar = page.getByRole('progressbar', { name: 'Loading recent runs…' })
    try {
      await expect(filters.getByRole('searchbox', { name: 'Run ID' })).toBeEnabled()
      await expect(filters.getByRole('button', { name: 'Suite runs only' })).toBeEnabled()
      await expect(results).toHaveCSS('filter', /blur\(/)
      await expect(results).toHaveAttribute('inert', '')
      await expect(recentBar).toBeVisible()
      await expect(recentBar).toHaveAttribute('aria-valuetext', /About \d+ s left/)
      const [filterBox, resultsBox, barBox] = await Promise.all([
        filters.boundingBox(), results.boundingBox(), page.getByTestId('workflow-load-progress').boundingBox()
      ])
      expect(barBox.y).toBeGreaterThan(filterBox.y + filterBox.height)
      expect(barBox.x + barBox.width / 2).toBeCloseTo(resultsBox.x + resultsBox.width / 2, 0)
      expect(barBox.y + barBox.height / 2).toBeCloseTo(resultsBox.y + resultsBox.height / 2, 0)
    } finally {
      recent.resolve()
    }
    await expect(page.getByText('Showing 1–1 of 1 runs')).toBeVisible()
    await expect(results).toHaveAttribute('aria-busy', 'false')
    await expect(results).toHaveCSS('filter', 'none')
    await expect(recentBar).toHaveCount(0)
  })

  test('keeps Compare filters active while the latest comparison loads under the blur', async ({ page }) => {
    const runOptions = Promise.withResolvers()
    const initial = Promise.withResolvers()
    const latest = Promise.withResolvers()
    const runs = ['target', 'baseline', 'earlier'].map((invocationId, index) => ({ invocationId,
      latestTimestamp: new Date(Date.UTC(2026, 10, 19 - index)).toISOString(), tests: 1 }))
    await page.route('**/api/modules/workflow-validation/filters', route =>
      route.fulfill({ json: { versions: [], testSuites: [{ value: 'release_gate', count: 3 }] } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/compare-runs'), async route => {
      await runOptions.promise
      return route.fulfill({ json: { runs } })
    })
    await page.route(url => url.pathname.endsWith('/workflow-validation/run-compare'), async route => {
      const changed = new URL(route.request().url()).searchParams.get('baselineInvocation') === 'earlier'
      await (changed ? latest.promise : initial.promise)
      const workflowLabel = changed ? 'Latest comparison result' : 'Older comparison result'
      return route.fulfill({ json: { rows: [{ workflow: workflowLabel, workflowLabel, change: 'same' }] } })
    })

    const filters = page.getByRole('group', { name: 'Comparison filters' })
    const results = page.getByTestId('workflow-results')
    const bar = page.getByRole('progressbar', { name: 'Loading comparison…' })
    try {
      await page.goto('/#/workflow-validation/compare')
      await expect(bar).toBeVisible()
      const originalBar = await bar.elementHandle()
      runOptions.resolve()
      const baseline = filters.getByRole('combobox', { name: 'Baseline Test Run' })
      await expect(baseline).toBeEnabled()
      await expect(baseline).toHaveValue('baseline')
      await expect(results).toHaveCSS('filter', /blur\(/)
      await expect(results).toHaveAttribute('inert', '')
      expect(await originalBar.evaluate(element => element.isConnected)).toBe(true)
      const [filterBox, barBox] = await Promise.all([filters.boundingBox(), bar.boundingBox()])
      expect(barBox.y).toBeGreaterThan(filterBox.y + filterBox.height)

      await baseline.selectOption('earlier')
      await expect(results).toHaveAttribute('aria-busy', 'true')
      latest.resolve()
      await expect(page.getByRole('button', { name: 'Latest comparison result' })).toBeVisible()
      await expect(results).toHaveCSS('filter', 'none')
      await expect(bar).toHaveCount(0)
    } finally {
      runOptions.resolve()
      initial.resolve()
      latest.resolve()
    }
  })

  test('shows Trends filters while charts and run history load under the blur', async ({ page }) => {
    const resultsLookup = Promise.withResolvers()
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({ json: {
      versions: [{ value: '3.6', count: 1 }], testSuites: [{ value: 'release_gate', count: 1 }]
    } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/test-suites'), async route => {
      await resultsLookup.promise
      return route.fulfill({ json: { rows: [{ suite: 'release_gate', invocationId: 'run-1', rhoaiVersion: '3.6',
        timestamp: '2026-11-18T12:00:00Z', tests: 2, passed: 2, failed: 0, passRate: 1, productBugs: [] }] } })
    })

    const filters = page.getByRole('group', { name: 'Trend filters' })
    const results = page.getByTestId('workflow-results')
    const bar = page.getByRole('progressbar', { name: 'Loading workflow trends…' })
    try {
      await page.goto('/#/workflow-validation/workflows?datePreset=all')
      await expect(filters.getByRole('combobox', { name: 'Date Range' })).toBeEnabled()
      await expect(filters.getByRole('combobox', { name: 'Test Suite' })).toHaveValue('release_gate')
      await expect(results).toHaveCSS('filter', /blur\(/)
      await expect(results).toHaveAttribute('inert', '')
      await expect(bar).toBeVisible()
      const [filterBox, barBox] = await Promise.all([filters.boundingBox(), bar.boundingBox()])
      expect(barBox.y).toBeGreaterThan(filterBox.y + filterBox.height)
    } finally {
      resultsLookup.resolve()
    }
    await expect(page.getByRole('heading', { name: 'Run History' })).toBeVisible()
    await expect(results).toHaveCSS('filter', 'none')
    await expect(bar).toHaveCount(0)
  })

  test('lets users choose a Trends suite before the default lookup finishes', async ({ page }) => {
    const fallback = Promise.withResolvers()
    const defaultLookups = []
    const chosenRuns = []
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({ json: {
      versions: [{ value: '3.6', count: 1 }], testSuites: [{ value: 'smoke', count: 1 }, { value: 'productization', count: 1 }]
    } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/test-suites'), async route => {
      const params = new URL(route.request().url()).searchParams
      const suite = params.get('suite')
      if (!suite) {
        defaultLookups.push(Object.fromEntries(params))
        await fallback.promise
        return route.fulfill({ json: { rows: [{ suite: 'smoke' }] } })
      }
      chosenRuns.push(Object.fromEntries(params))
      return route.fulfill({ json: { rows: [{ suite, invocationId: 'chosen-run', rhoaiVersion: '3.6',
        timestamp: '2026-11-18T12:00:00Z', tests: 2, passed: 2, failed: 0, passRate: 1, productBugs: [] }] } })
    })

    const filters = page.getByRole('group', { name: 'Trend filters' })
    const suite = filters.getByRole('combobox', { name: 'Test Suite' })
    try {
      await page.goto('/#/workflow-validation/workflows?datePreset=all')
      await expect.poll(() => defaultLookups).toEqual([{ limit: '1', includeBugs: 'false' }])
      await expect(suite).toBeEnabled()
      await filters.getByRole('combobox', { name: 'RHOAI Version' }).selectOption('3.6')
      await expect.poll(() => defaultLookups.at(-1)).toMatchObject({ version: '3.6', limit: '1', includeBugs: 'false' })
      await suite.selectOption('productization')
      await expect(page.getByRole('heading', { name: 'Run History' })).toBeVisible()
      await expect(page.getByTestId('workflow-results')).toHaveAttribute('aria-busy', 'false')
      await expect(suite).toHaveValue('productization')
      expect(chosenRuns).toEqual([{ suite: 'productization', version: '3.6' }])
    } finally {
      fallback.resolve()
    }
  })

  test('keeps Jira filters visible and blurs results until the issue results are ready', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const filtersLookup = Promise.withResolvers()
    const issues = Promise.withResolvers()
    await page.route('**/api/modules/workflow-validation/filters', async route => {
      await filtersLookup.promise
      return route.fulfill({ json: { versions: [], workflows: [], testSuites: [] } })
    })
    await page.route('**/api/modules/workflow-validation/bugs?**', async route => {
      await issues.promise
      return route.fulfill({ json: { bugs: [], total: 0, nextCursor: null, sources: { jira: true, runs: true, runLinks: false },
        priority: { total: 0, blocker: 0, critical: 0, issues: [] } } })
    })


    const filters = page.getByRole('group', { name: 'Jira filters' })
    const results = page.getByTestId('workflow-results')
    const bar = page.getByRole('progressbar', { name: 'Loading Jira issues…' })
    try {
      await page.goto('/#/workflow-validation/activity')
      await expect(filters).toBeVisible()
      await expect(results).toHaveAttribute('aria-busy', 'true')
      await expect(results).toHaveCSS('filter', /blur\(/)
      await expect(bar).toBeVisible()
      const [filterBox, resultsBox, barBox] = await Promise.all([
        filters.boundingBox(), results.boundingBox(), page.getByTestId('workflow-load-progress').boundingBox()
      ])
      expect(barBox.y).toBeGreaterThan(filterBox.y + filterBox.height)
      expect(barBox.x + barBox.width / 2).toBeCloseTo(resultsBox.x + resultsBox.width / 2, 0)

      filtersLookup.resolve()
      await expect(filters.getByRole('combobox', { name: 'View By' })).toBeEnabled()
      const issuesResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/workflow-validation/bugs'))
      issues.resolve()
      await (await issuesResponse).finished()
      await expect(results).toHaveAttribute('aria-busy', 'false')
    } finally {
      filtersLookup.resolve()
      issues.resolve()
    }
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
    await expect(page.getByText('Run links are temporarily unavailable.')).toBeVisible()
    await expect(results).toHaveCSS('filter', 'none')
    await expect(bar).toHaveCount(0)
  })

  test('retains nearby pages after backend cache expiry and fetches only a missing edge page', async ({ page }) => {
    await page.clock.install()
    const rows = Array.from({ length: 100 }, (_, index) => ({ ...summaryRows[0], suite: 'release_gate', invocationId: `prefetch-run-${index + 1}`,
      timestamp: new Date(Date.UTC(2026, 10, 19, 12, 0, -index)).toISOString() }))
    const tools = require('../../server/recent-runs')(await import('../../lib/versions.js'))
    const requests = []
    const nextRefill = Promise.withResolvers()
    const previousRefill = Promise.withResolvers()
    await page.route('**/api/modules/workflow-validation/test-suites?**', async route => {
      const params = Object.fromEntries(new URL(route.request().url()).searchParams)
      const data = tools.pageRecentRuns(rows, tools.parseRecentRuns(params), 'https://redhat.atlassian.net')
      requests.push({ params, start: data.start })
      if (requests.length === 2) await nextRefill.promise
      if (requests.length === 3) await previousRefill.promise
      await route.fulfill({ json: { ...data, pageCacheMs: 10000 } })
    })

    await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%5D')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    const next = pages.getByRole('button', { name: 'Next page' })
    const bar = page.getByRole('progressbar', { name: 'Loading recent runs…' })
    await expect(pages).toContainText('Showing 1–20 of 100 runs')
    expect(requests).toHaveLength(1)
    expect(requests[0].params.adjacentPageCount).toBe('3')

    try {
      await next.click()
      await expect(pages).toContainText('Showing 21–40 of 100 runs')
      await expect.poll(() => requests.length).toBe(2)
      expect(requests[1].start).toBe(81)
      expect(requests[1].params.includeAdjacent).toBeUndefined()
      await next.click()
      await expect(pages).toContainText('Showing 41–60 of 100 runs')
      await next.click()
      await expect(pages).toContainText('Showing 61–80 of 100 runs')
      await expect(bar).toHaveCount(0)
      await next.click()
      await expect(bar).toBeVisible()
      expect(requests).toHaveLength(2)
    } finally {
      nextRefill.resolve()
    }

    await expect(pages).toContainText('Showing 81–100 of 100 runs')
    await page.clock.fastForward(60_000)
    await expect(bar).toHaveCount(0)
    try {
      await pages.getByRole('button', { name: 'Previous page' }).click()
      await expect(pages).toContainText('Showing 61–80 of 100 runs')
      await expect.poll(() => requests.length).toBe(3)
      expect(requests[2].start).toBe(1)
      expect(requests[2].params.includeAdjacent).toBeUndefined()
      await expect(bar).toHaveCount(0)
    } finally {
      previousRefill.resolve()
    }
  })

  test('continues from run 300 to run 301 with the same total', async ({ page }) => {
    const rows = Array.from({ length: 301 }, (_, index) => ({
      ...summaryRows[0], suite: 'release_gate', invocationId: `boundary-run-${index + 1}`,
      timestamp: new Date(Date.UTC(2026, 10, 19, 12, 0, -index)).toISOString()
    }))
    const tools = await mockRecentData(page, rows)
    let cursor = ''
    for (let pageNumber = 1; pageNumber < 15; pageNumber++) {
      const request = tools.parseRecentRuns({ pageSize: '20', cursor })
      cursor = tools.pageRecentRuns(rows, request, 'https://redhat.atlassian.net').nextCursor
    }
    await page.goto(`/#/workflow-validation/recent-runs?recentSuites=%5B%5D&recentCursor=${cursor}`)
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toContainText('Showing 281–300 of 301 runs')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 301–301 of 301 runs')
    await expect(page.getByRole('row', { name: 'Open run boundary-run-301', exact: true })).toBeVisible()
    await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled()
  })

  test('rebuilds the page window when a background result has a different run order', async ({ page }) => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ ...summaryRows[0], suite: 'release_gate',
      invocationId: `reordered-run-${index + 1}`, timestamp: new Date(Date.UTC(2026, 10, 19, 12, 0, -index)).toISOString() }))
    const tools = require('../../server/recent-runs')(await import('../../lib/versions.js'))
    const edgeRequests = []
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => {
      const params = Object.fromEntries(new URL(route.request().url()).searchParams)
      const data = tools.pageRecentRuns(rows, tools.parseRecentRuns(params), 'https://redhat.atlassian.net')
      if (data.start === 81) edgeRequests.push(params.includeAdjacent === 'true')
      return route.fulfill({ json: data })
    })
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    const next = pages.getByRole('button', { name: 'Next page' })
    const previous = pages.getByRole('button', { name: 'Previous page' })
    await page.goto('/#/workflow-validation/recent-runs?recentSuites=%5B%5D')
    await expect(pages).toContainText('Showing 1–20 of 100 runs')

    const recent = rows[24].timestamp
    rows[24].timestamp = rows[84].timestamp
    rows[84].timestamp = recent
    for (const start of [21, 41, 61, 81]) {
      await next.click()
      await expect(pages).toContainText(`Showing ${start}–${start + 19} of 100 runs`)
    }
    expect(edgeRequests).toEqual([false, true])
    await expect(page.getByRole('row', { name: 'Open run reordered-run-25', exact: true })).toBeVisible()
    for (const start of [61, 41, 21]) {
      await previous.click()
      await expect(pages).toContainText(`Showing ${start}–${start + 19} of 100 runs`)
    }
    await expect(page.getByRole('row', { name: 'Open run reordered-run-85', exact: true })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Open run reordered-run-25', exact: true })).toHaveCount(0)
  })

  test('filters outside the initial 20, restores selections on reload, and clears back to page one', async ({ page }) => {
    await mockRecentPages(page)
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(20)
    await selectRecentVersions(page, ['3.0'])
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1)
    await expect(page.getByRole('table')).toContainText('run-00')
    await expect.poll(() => new URL(page.url().split('#')[1], 'http://localhost').searchParams.get('recentVersions')).toBe(JSON.stringify(['3.0']))
    await page.reload()
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.0')
    await expect(page.getByRole('table')).toContainText('run-00')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('Showing 1–20 of 47 runs')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(20)
  })

  test('searches Run ID on Enter and applies recorded dates immediately', async ({ page }) => {
    await mockRecentPages(page)
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toContainText('Showing 1–20 of 47 runs')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–40')
    await page.getByRole('searchbox', { name: 'Run ID' }).fill('run-00')
    await expect(pages).toContainText('Showing 21–40')
    await page.getByRole('searchbox', { name: 'Run ID' }).press('Enter')
    await expect(pages).toContainText('Showing 1–1 of 1 runs')
    await expect(page.getByRole('table')).toContainText('run-00')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(pages).toContainText('Showing 1–20 of 47 runs')
    await page.getByRole('combobox', { name: 'Date Range', exact: true }).selectOption('custom')
    await page.getByLabel('Start Date (UTC)', { exact: true }).fill('2026-01-02')
    await page.getByLabel('End Date (UTC)', { exact: true }).fill('2026-01-03')
    await expect(pages).toContainText('Showing 1–2 of 2 runs')
    await expect(page.getByRole('table')).toContainText('run-01')
    await expect(page.getByRole('table')).toContainText('run-02')
  })

  test('orders GA and EA versions, selects several versions, and keeps the selection on reload', async ({ page }) => {
    await mockRecentPages(page)
    const requests = []
    page.on('request', request => { const url = new URL(request.url()); if (url.pathname.endsWith('/test-suites') && url.searchParams.has('pageSize')) requests.push(url) })
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const trigger = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    await trigger.click()
    await expect(page.getByRole('group', { name: 'RHOAI versions' }).locator('label')).toHaveText(['All versions', '3.6.0', '3.6.0-ea.2', '3.6.0-ea.1', '3.5.2', '3.0'])
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await selectRecentVersions(page, ['3.5.2', '3.6.0'])
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toContainText('Showing 1–20 of 22 runs')
    expect(requests.at(-1).searchParams.getAll('versions')).toEqual(['3.6.0', '3.5.2'])
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–22 of 22 runs')
    await page.reload()
    await expect(pages).toContainText('Showing 21–22 of 22 runs')
    await expect(trigger).toContainText('3.6 GA, 3.5.2')
    await expect(page.getByRole('table')).not.toContainText('3.6.0-ea.')
  })

  test('groups 3.6 and 3.6.0 under one choice and restores a legacy 3.6 filter', async ({ page }) => {
    await mockRecentPages(page)
    await page.goto('/#/workflow-validation/recent-runs?recentVersion=3.6&recentSuite=')
    const trigger = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('Showing 1–11 of 11 runs')
    await expect(trigger).toContainText('3.6 GA')
    const table = page.getByRole('table')
    await expect(table).toContainText('run-04')
    await expect(table).toContainText('run-08')
    await expect(table.locator('tbody tr td:nth-child(2)')).toHaveText(Array(11).fill('3.6.0'))
    await trigger.click()
    await expect(page.getByRole('checkbox', { name: '3.6.0', exact: true })).toHaveCount(1)
    await expect(page.getByRole('checkbox', { name: '3.6', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('Showing 1–11 of 11 runs')
  })

  test('sorts each sortable column in both directions and resets pagination', async ({ page }) => {
    await mockRecentPages(page)
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toContainText('Showing 1–20')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–40')
    const table = page.getByRole('table')
    await table.getByRole('button', { name: 'Sort test suite', exact: true }).click()
    await expect(pages).toContainText('Showing 1–20')
    await expect(table.locator('tbody tr').first()).toContainText('Ad Hoc')
    await expect(table.getByRole('columnheader', { name: 'Test suite' })).toHaveAttribute('aria-sort', 'ascending')
    await table.getByRole('columnheader', { name: 'Test suite', exact: true }).click()
    await expect(table.locator('tbody tr').first()).toContainText('Release Gate')
    const suiteSort = table.getByRole('button', { name: 'Sort test suite', exact: true })
    await suiteSort.press('Enter')
    await expect(table.getByRole('columnheader', { name: 'Test suite', exact: true })).toHaveAttribute('aria-sort', 'ascending')
    await suiteSort.click()
    await expect(table.getByRole('columnheader', { name: 'Test suite', exact: true })).toHaveAttribute('aria-sort', 'descending')
    await table.getByRole('button', { name: 'Sort version', exact: true }).click()
    await expect(table.locator('tbody tr td:nth-child(2)').first()).toHaveText('3.6.0')
    await table.getByRole('button', { name: 'Sort version', exact: true }).click()
    await expect(table.locator('tbody tr td:nth-child(2)').first()).toHaveText('3.0')
    await table.getByRole('button', { name: 'Sort execution time', exact: true }).click()
    await expect(table.locator('tbody tr').first()).toContainText('run-46')
    await table.getByRole('button', { name: 'Sort execution time', exact: true }).click()
    await expect(table.locator('tbody tr').first()).toContainText('run-00')
    await expect(page.getByRole('combobox', { name: 'Sort runs' })).toHaveCount(0)
    await expect(table.locator('thead button')).toHaveCount(3)
    await expect(table.locator('thead select')).toHaveCount(0)
    await expect(page.getByText('All versions · All suites · All run IDs · All time', { exact: false })).toHaveCount(0)
    await page.reload()
    await expect(table.getByRole('columnheader', { name: 'Executed at (UTC)', exact: true })).toHaveAttribute('aria-sort', 'ascending')
    await expect(table.getByRole('button', { name: 'Sort execution time', exact: true })).toContainText('↑')
    await expect(table.locator('tbody tr').first()).toContainText('run-00')
    for (const [label, direction] of [['Test suite', 'ascending'], ['Version', 'descending'], ['Executed at (UTC)', 'descending']]) {
      await table.getByRole('columnheader', { name: label, exact: true }).click()
      await expect(table.getByRole('columnheader', { name: label, exact: true })).toHaveAttribute('aria-sort', direction)
    }
  })

  test('applies suite and date-range choices automatically and shows Custom dates only when selected', async ({ page }) => {
    await mockRecentPages(page)
    const requests = []
    page.on('request', request => { const url = new URL(request.url()); if (url.pathname.endsWith('/test-suites') && url.searchParams.has('pageSize')) requests.push(url) })
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toContainText('of 47 runs')
    await expect(page.getByLabel('Start Date (UTC)', { exact: true })).toHaveCount(0)
    await selectRecentSuites(page, ['Release Gate'])
    await expect(pages).toContainText('of 23 runs')
    expect(requests.at(-1).searchParams.getAll('suites')).toEqual(['release-gate'])
    await page.getByRole('combobox', { name: 'Date Range', exact: true }).selectOption('7')
    await expect(pages).toContainText('of 0 runs')
    const query = requests.at(-1).searchParams
    expect(Date.parse(query.get('dateTo')) - Date.parse(query.get('dateFrom'))).toBe(6 * 86400000)
    await page.getByRole('combobox', { name: 'Date Range', exact: true }).selectOption('custom')
    await expect(page.getByLabel('Start Date (UTC)', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(pages).toContainText('of 47 runs')
    await expect(page.getByRole('combobox', { name: 'Date Range', exact: true })).toHaveValue('all')
    await expect(page.getByLabel('Start Date (UTC)', { exact: true })).toHaveCount(0)
  })

  test('keeps the visible sort when headings are clicked during an invalid date range', async ({ page }) => {
    await mockRecentPages(page)
    const requests = []
    page.on('request', request => { const url = new URL(request.url()); if (url.pathname.endsWith('/test-suites') && url.searchParams.has('pageSize')) requests.push(url) })
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const heading = page.getByRole('columnheader', { name: 'Executed at (UTC)', exact: true })
    await expect(heading).toHaveAttribute('aria-sort', 'descending')
    await page.getByRole('combobox', { name: 'Date Range', exact: true }).selectOption('custom')
    await page.getByLabel('Start Date (UTC)', { exact: true }).fill('2026-01-03')
    await expect(page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
    await page.getByLabel('End Date (UTC)', { exact: true }).fill('2026-01-01')
    await expect(page.getByRole('alert')).toContainText('Start Date must be on or before End Date')
    const count = requests.length
    for (const label of ['Sort test suite', 'Sort version', 'Sort execution time']) await page.getByRole('button', { name: label, exact: true }).click()
    expect(requests).toHaveLength(count)
    await expect(heading).toHaveAttribute('aria-sort', 'descending')
    await page.getByLabel('End Date (UTC)', { exact: true }).fill('2026-01-05')
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('Showing 1–3 of 3 runs')
    expect(requests.at(-1).searchParams.get('sortField')).toBe('timestamp')
    expect(requests.at(-1).searchParams.get('sortDir')).toBe('desc')
    await expect(page.getByRole('table').locator('tbody tr').first()).toContainText('run-04')
  })

  for (const v of [1, 2]) test(`refreshes and reloads a legacy v${v} version bookmark without losing its page`, async ({ page }) => {
    const { createHash } = require('node:crypto')
    const rows = Array.from({ length: 47 }, (_, index) => ({ suite: 'suite', invocationId: `legacy-${index}`,
      rhoaiVersion: '3.6', timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString() }))
    await mockRecentData(page, rows)
    const hash = value => createHash('sha256').update(value).digest('hex'), identity = value => v === 1 ? value : hash(value)
    const scope = hash(JSON.stringify([{ version: '3.6', suite: '', runQuery: '', dateFrom: '', dateTo: '' }, 'desc', 20]))
    const origin = rows[27]
    const cursor = Buffer.from(JSON.stringify({ v, scope, direction: 'after',
      anchor: [Date.parse(origin.timestamp), identity(origin.suite), identity(origin.invocationId)] })).toString('base64url')
    await page.goto('/#/workflow-validation/recent-runs?' + new URLSearchParams({ recentVersion: '3.6', recentCursor: cursor }))
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    const refresh = page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true })
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.6 GA')
    await refresh.click()
    await expect(refresh).toBeEnabled()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
    await page.reload()
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
    await refresh.click()
    await expect(refresh).toBeEnabled()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 41–47 of 47 runs')
    await refresh.click()
    await expect(refresh).toBeEnabled()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await pages.getByRole('button', { name: 'Previous page' }).click()
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
  })

  test('keeps unparseable versions after valid releases in either direction', async ({ page }) => {
    const rows = ['3.6.0', 'broken', null, '3.5.0'].map((rhoaiVersion, index) =>
      ({ suite: 'suite', invocationId: `id-${index}`, rhoaiVersion, timestamp: '2026-01-01T00:00:00Z' }))
    await mockRecentData(page, rows)
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const versions = page.getByRole('table').locator('tbody tr td:nth-child(2)')
    await page.getByRole('button', { name: 'Sort version', exact: true }).click()
    await expect(versions).toHaveText(['3.6.0', '3.5.0', 'broken', 'Version unavailable'])
    await page.getByRole('button', { name: 'Sort version', exact: true }).click()
    await expect(versions).toHaveText(['3.5.0', '3.6.0', 'broken', 'Version unavailable'])
  })

  test('prevents a 51st version selection and permits replacing a selected version', async ({ page }) => {
    const rows = Array.from({ length: 51 }, (_, index) => ({ suite: 'suite', invocationId: `id-${index}`,
      rhoaiVersion: `3.6.${index}`, timestamp: '2026-01-01T00:00:00Z' }))
    await mockRecentData(page, rows)
    await page.goto('/#/workflow-validation/recent-runs?' + new URLSearchParams({ recentSuite: '', recentVersions: JSON.stringify(rows.slice(0, 50).map(row => row.rhoaiVersion)) }))
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('of 50 runs')
    await page.getByRole('button', { name: 'RHOAI versions', exact: true }).click()
    const remaining = page.getByRole('checkbox', { name: '3.6.50', exact: true })
    await expect(remaining).toBeDisabled()
    await page.getByRole('checkbox', { name: '3.6.49', exact: true }).uncheck()
    await expect(remaining).toBeEnabled()
    await remaining.check()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('of 50 runs')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Recent run pages' })).toContainText('of 50 runs')
    await page.getByRole('button', { name: 'RHOAI versions', exact: true }).click()
    await expect(remaining).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '3.6.49', exact: true })).toBeDisabled()
  })

  test('opens a run through keyboard Enter with the exact-run scope', async ({ page }) => {
    await page.goto('/#/workflow-validation/recent-runs')
    const row = page.getByRole('row', { name: 'Open run invocation-1', exact: true })
    await expect(row).toHaveAttribute('tabindex', '0')
    await row.press('Enter')
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toBeVisible()
    const query = new URL(page.url().split('#')[1], 'http://localhost').searchParams
    expect(query.get('exactRun')).toBe('1')
    expect(query.get('version')).toBe('')
    expect(query.get('testSuite')).toBe('productization')
    expect(query.get('invocationId')).toBe('invocation-1')
  })

  test('opens a recent run through the existing dashboard and its individual test', async ({ page }) => {
    const requests = []
    page.on('request', request => {
      if (request.url().includes('/api/modules/workflow-validation/')) requests.push(new URL(request.url()))
    })
    await page.goto('/#/workflow-validation/recent-runs?version=old&testSuite=old&invocationId=old')
    await expect(page.getByRole('heading', { name: 'Recent Runs', exact: true })).toBeVisible()
    await expect(page.getByRole('columnheader')).toHaveCount(10)
    await expect(page.getByRole('columnheader', { name: 'FBC fragment', exact: true })).toBeVisible()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1)
    await expect(page.getByText('Design preview', { exact: false })).toHaveCount(0)
    const recentRequest = requests.find(url => url.pathname.endsWith('/test-suites'))
    expect(Object.fromEntries(recentRequest.searchParams)).toMatchObject({ pageSize: '20', includeBugs: 'false', includeBugTickets: 'true', includeSummary: 'true', sortField: 'timestamp', sortDir: 'desc' })
    expect(recentRequest.searchParams.getAll('suites')).toEqual(['aramco', 'release_gate', 'release-gate'])

    await expect(page.getByRole('link', { name: /View run/ })).toHaveCount(0)
    await page.getByRole('row', { name: 'Open run invocation-1' }).click()
    await expect(page).toHaveURL(/overview\?exactRun=1/)
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toBeVisible()
    await expect(page.locator('aside nav').getByRole('button', { name: 'Runs', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('aside nav').getByRole('button', { name: 'Recent Runs', exact: true })).toHaveCount(0)
    for (const url of requests.filter(url => /\/(overview|charts)$/.test(url.pathname))) {
      expect(url.searchParams.get('testSuite')).toBe('productization')
      expect(url.searchParams.get('invocationId')).toBe('invocation-1')
      expect(url.searchParams.has('version')).toBe(false)
      expect(url.searchParams.has('dateFrom')).toBe(false)
    }
    await page.getByRole('row').filter({ hasText: 'Live workflow' }).click()
    await expect(page).toHaveURL(/runKey=opaque-id/)
    await expect(page.getByRole('heading', { name: 'Live workflow' })).toBeVisible()
    await expect(page.locator('aside nav').getByRole('button', { name: 'Runs', exact: true })).toHaveAttribute('aria-current', 'page')
    await page.locator('aside nav').getByRole('button', { name: 'Runs', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Recent Runs', exact: true })).toBeVisible()
  })

  test('shows inline progress when opening a run, a test, and its workflow history', async ({ page }) => {
    const suite = Promise.withResolvers()
    const charts = Promise.withResolvers()
    const execution = Promise.withResolvers()
    const history = Promise.withResolvers()
    const chartsRequested = Promise.withResolvers()
    const api = '**/api/modules/workflow-validation'
    await page.route(`${api}/test-suites/productization/invocation-1`, async route => {
      await suite.promise
      await route.fallback()
    })
    await page.route(`${api}/charts?**`, async route => {
      chartsRequested.resolve()
      await charts.promise
      await route.fallback()
    })
    await page.route(`${api}/runs/opaque-id`, async route => {
      await execution.promise
      await route.fallback()
    })
    await page.route(`${api}/workflow-history?**`, async route => {
      await history.promise
      await route.fallback()
    })
    const results = page.getByTestId('workflow-results')
    const progress = page.getByTestId('workflow-load-progress')
    const expectInlineProgress = async name => {
      await expect(progress.getByRole('progressbar', { name })).toBeVisible()
      await expect(progress).toHaveCount(1)
      await expect(results).toHaveAttribute('aria-busy', 'true')
      await expect(results).toHaveAttribute('inert', '')
      const [content, bar] = await Promise.all([results.boundingBox(), progress.boundingBox()])
      expect(bar.x + bar.width / 2).toBeCloseTo(content.x + content.width / 2, 0)
    }
    try {
      await page.goto('/#/workflow-validation/recent-runs')
      await page.getByRole('row', { name: 'Open run invocation-1' }).click()
      await expectInlineProgress('Loading selected run…')
      await expect(page.getByRole('link', { name: 'Recent Runs' })).toBeVisible()
      const firstBar = await progress.elementHandle()
      suite.resolve()
      await chartsRequested.promise
      await expectInlineProgress('Loading selected run…')
      expect(await firstBar.evaluate(element => element.isConnected)).toBe(true)
      charts.resolve()
      await expect(page.getByRole('heading', { name: 'Test Results' })).toBeVisible()
      await expect(progress).toHaveCount(0)

      await page.getByRole('button', { name: 'Live workflow', exact: true }).click()
      await expectInlineProgress('Loading test details…')
      execution.resolve()
      await expect(page.getByRole('heading', { name: 'Live workflow' })).toBeVisible()
      await expect(progress).toHaveCount(0)

      await page.getByRole('button', { name: 'View test trend' }).click()
      await expectInlineProgress('Loading workflow history…')
      await expect(page.getByRole('button', { name: 'Test Trends' })).toBeEnabled()
      history.resolve()
      await expect(page.getByRole('heading', { name: 'Execution History' })).toBeVisible()
      await expect(progress).toHaveCount(0)
      await expect(results).toHaveAttribute('aria-busy', 'false')
    } finally {
      suite.resolve()
      charts.resolve()
      execution.resolve()
      history.resolve()
    }
  })

  test('shows tests from every version in the selected suite and invocation', async ({ page }) => {
    await page.route('**/api/modules/workflow-validation/charts?**', route => {
      const version = new URL(route.request().url()).searchParams.get('version')
      const tests = [
        { execution_id: 'v35', workflow_label: 'Version 3.5 test', rhoai_version: '3.5', verdict: 'PASS', productBugs: [] },
        { execution_id: 'v36', workflow_label: 'Version 3.6 test', rhoai_version: '3.6', verdict: 'FAIL', productBugs: [] }
      ].filter(row => !version || row.rhoai_version === version)
      return route.fulfill({ json: { tests, newProductBugs: [], knownProductBugs: [] } })
    })
    await page.goto('/#/workflow-validation/recent-runs')
    await page.getByRole('row', { name: 'Open run invocation-1' }).click()
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toBeVisible()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2)
    await expect(page.getByRole('table')).toContainText('Version 3.5 test')
    await expect(page.getByRole('table')).toContainText('Version 3.6 test')
  })

  test('reports the recorded outcomes and missing workflow results for an exact run', async ({ page }, testInfo) => {
    const suite = 'release_gate'
    const invocationId = 'synthetic-release-gate-2026-11-30'
    const tests = Array.from({ length: 22 }, (_, index) => ({
      id: `result-${index + 1}`,
      workflow_label: `Workflow ${index + 1}`,
      verdict: index < 18 ? 'PASS' : index < 20 ? 'FAIL' : 'ERROR',
      timestamp: new Date(Date.UTC(2026, 10, 30, 10, index)).toISOString(),
      rhoai_version: '3.7.0-ea.1',
      productBugs: []
    }))
    const metadataHeading = 'PRD-required metadata (consumed by director/Playwright)'
    const workflowsMissing = [
      { workflowId: 'demos-workbench-git-model', title: 'Workbench with Git Clone and Deployed Model Inference' },
      { workflowId: 'documentation-hospital-helpdesk', title: 'Hospital Helpdesk GenAI' },
      ...[
        'user-journeys-cross-component-platform-infrastructure-observability',
        'user-journeys-kserve-model-deployment-inference',
        'user-journeys-llm-fine-tuning-evaluation',
        'user-journeys-llm-serving-agentic-ai',
        'user-journeys-model-registration-vllm-serving',
        'user-journeys-workbench-deployment-advanced-customization'
      ].map(workflowId => ({ workflowId, title: metadataHeading }))
    ]
    await page.route(`**/api/modules/workflow-validation/test-suites/${suite}/${invocationId}`, route => route.fulfill({
      json: { suite, invocationId, rhoaiVersion: '3.7.0-ea.1', rhodsOperatorDigest: 'abcdef0123456789',
        suiteRun: true, suiteName: 'release-gate',
        workflowsExpected: 30, workflowsRan: 22, workflowsMissing }
    }))
    await page.route('**/api/modules/workflow-validation/charts?**', route => route.fulfill({
      json: { tests, newProductBugs: [], knownProductBugs: [] }
    }))
    await page.setViewportSize({ width: 1440, height: 1080 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(`/#/workflow-validation/overview?exactRun=1&testSuite=${suite}&invocationId=${invocationId}`)

    const outcomePanel = page.getByRole('region', { name: 'Recorded workflows', exact: true })
    const chart = outcomePanel.getByRole('img', { name: '22 recorded results. Passed 18, Failed 4. Recorded pass rate 82%.', exact: true })
    await expect(chart).toBeVisible()
    await expect(chart).toHaveText('82% passed')
    await expect(outcomePanel.getByText('18 of 22 recorded results', { exact: true })).toBeVisible()
    for (const [label, count] of [['Passed', '18'], ['Failed', '4']]) {
      const row = outcomePanel.getByText(label, { exact: true }).locator('..')
      await expect(row.getByText(count, { exact: true })).toBeVisible()
    }
    await expect(outcomePanel.getByText('Skipped', { exact: true })).toHaveCount(0)
    await expect(page.getByText('No result recorded', { exact: true })).toHaveCount(0)
    const coverage = page.getByRole('region', { name: 'Suite coverage', exact: true })
    await expect(coverage.getByText('22 of 30 planned workflows recorded', { exact: true })).toBeVisible()
    await expect(coverage.getByText('No recorded results', { exact: true }).locator('..').locator('dd')).toHaveText('8')
    const missingList = page.getByRole('list', { name: 'Workflows with no result recorded' })
    await expect(missingList.getByRole('listitem')).toHaveCount(8)
    await expect(page.getByText(metadataHeading, { exact: true })).toHaveCount(0)
    await expect(missingList.getByText(workflowsMissing[2].workflowId, { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'New Jira Issues Opened' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Existing Jira Issues Encountered' })).toHaveCount(0)
    const details = page.getByRole('region', { name: 'Run details', exact: true })
    await expect(details.getByText('3.7.0-ea.1', { exact: true })).toBeVisible()
    await expect(details.getByText('abcdef01', { exact: true })).toHaveAttribute('title', 'abcdef0123456789')
    await expect(details.getByText('Issues Opened', { exact: true }).locator('..')).toHaveText('Issues Opened0')
    await expect(details.getByText('Existing Issues Encountered', { exact: true }).locator('..')).toHaveText('Existing Issues Encountered0')
    const results = page.getByRole('table').locator('tbody')
    const pages = page.getByRole('navigation', { name: 'Run test result pages' })
    await expect(pages).toContainText('Showing 1–20 of 22 tests')
    await expect(results.getByRole('row')).toHaveCount(20)
    await expect(results.getByRole('cell', { name: 'FAIL', exact: true })).toHaveCount(2)
    await expect(results.getByRole('cell', { name: 'ERROR', exact: true })).toHaveCount(2)
    await expect(results.getByRole('cell', { name: 'SKIP', exact: true })).toHaveCount(0)
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–22 of 22 tests')
    await expect(results.getByRole('cell', { name: 'PASS', exact: true })).toHaveCount(2)
    await expect(chart).toHaveText('82% passed')
    await pages.getByRole('button', { name: 'Previous page' }).click()
    const screenshot = testInfo.outputPath('recorded-verdicts.png')
    await page.screenshot({ path: screenshot, animations: 'disabled' })
    await testInfo.attach('recorded-verdicts', { path: screenshot, contentType: 'image/png' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
    await expect(chart).toBeVisible()
    await expect.poll(() => outcomePanel.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1
      && panel.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
    await expect.poll(() => missingList.evaluate(list =>
      [list, ...list.querySelectorAll('li')].every(item => item.scrollWidth <= item.clientWidth + 1)
    )).toBe(true)
    await expect(missingList.getByText(workflowsMissing[7].workflowId, { exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('recorded-verdicts-mobile.png'), animations: 'disabled' })
  })

  test('shows an existing Jira panel and keeps planned coverage separate from the execution count', async ({ page }, testInfo) => {
    const suite = 'release_gate'
    const invocationId = 'sample-release-gate-with-issue'
    const workflowsMissing = [
      'cross-component-observability', 'model-deployment-inference', 'llm-fine-tuning',
      'agentic-serving', 'model-registration', 'advanced-workbench-customization'
    ].map(name => ({ workflowId: `user-journeys-${name}` }))
    const finding = {
      id: 'existing-issue-1', bug_key: 'EXAMPLE-101', jira_url: 'https://jira.example/browse/EXAMPLE-101',
      category: 'DOCUMENTATION_DEFECT', action: 'EXISTING', opened: false, workflow: 'fraud_detection',
      error_summary: 'Model training notebook fails to install a pinned dependency',
      rhoai_version: '3.7.0-ea.1', status: 'New', confidence: 'HIGH', severity: 'moderate'
    }
    const tests = Array.from({ length: 25 }, (_, index) => {
      const workflow = index < 2 ? 'fraud_detection' : `sample-workflow-${index}`
      return {
        id: `record-${index + 1}`, workflow,
        workflow_label: index < 2 ? 'Fraud Detection' : `Sample workflow ${index}`,
        verdict: index === 0 || index > 21 ? 'FAIL' : 'PASS',
        timestamp: new Date(Date.UTC(2026, 10, 29, 15, 0, 25 - index)).toISOString(),
        rhoai_version: '3.7.0-ea.1',
        productBugs: index === 0 ? [finding] : []
      }
    })
    await page.route(`**/api/modules/workflow-validation/test-suites/${suite}/${invocationId}`, route => route.fulfill({
      json: { suite, invocationId, rhoaiVersion: '3.7.0-ea.1', rhodsOperatorDigest: 'c0f77fb501234567',
        suiteRun: true, suiteName: 'release-gate', workflowsExpected: 30, workflowsRan: 24, workflowsMissing }
    }))
    await page.route('**/api/modules/workflow-validation/charts?**', route => route.fulfill({
      json: { tests, newProductBugs: [], knownProductBugs: [finding] }
    }))
    await page.route('**/api/modules/workflow-validation/runs/record-25', route => route.fulfill({
      json: { run: { ...tests[24], execution_id: 'record-25' }, tasks: [], bugs: [] }
    }))
    await page.setViewportSize({ width: 1440, height: 1200 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(`/#/workflow-validation/overview?exactRun=1&testSuite=${suite}&invocationId=${invocationId}`)

    const outcomes = page.getByRole('region', { name: 'Recorded workflows', exact: true })
    const coverage = page.getByRole('region', { name: 'Suite coverage', exact: true })
    await expect(coverage.getByText('24 of 30 planned workflows recorded', { exact: true })).toBeVisible()
    await expect(outcomes.getByText('25 executions recorded', { exact: true })).toBeVisible()
    await expect(outcomes.getByText('21 of 25 recorded results', { exact: true })).toBeVisible()
    const withoutResult = coverage.getByText('No recorded results', { exact: true }).locator('..')
    await expect(withoutResult.getByText('6', { exact: true })).toBeVisible()
    await expect(outcomes.getByRole('img')).toHaveText('84% passed')
    await expect(page.getByRole('list', { name: 'Workflows with no result recorded' }).getByRole('listitem')).toHaveCount(6)
    await expect(page.getByRole('heading', { name: 'New Jira Issues Opened' })).toHaveCount(0)
    const existing = page.getByRole('heading', { name: 'Existing Jira Issues Encountered' }).locator('../..')
    await expect(existing.getByRole('link', { name: 'EXAMPLE-101', exact: true })).toBeVisible()
    await expect.poll(() => existing.evaluate(panel => panel.offsetWidth === panel.parentElement.clientWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('run-overview-with-jira.png'), animations: 'disabled' })

    await page.getByRole('navigation', { name: 'Run test result pages' }).getByRole('button', { name: 'Next page' }).click()
    const failed = page.getByRole('row').filter({ hasText: 'Sample workflow 24' })
    await expect(failed.getByRole('cell', { name: 'FAIL', exact: true })).toBeVisible()
    await failed.getByRole('button', { name: 'Sample workflow 24', exact: true }).press('Enter')
    await expect(page).toHaveURL(/run-detail\?runKey=record-25/)
    const detail = page.getByRole('heading', { name: 'Sample workflow 24', exact: true })
    await expect(detail.locator('..').getByText('FAIL', { exact: true })).toBeVisible()
  })

  test('opens a suite with zero execution records and retains the Recent Runs search', async ({ page }) => {
    const suite = 'release_gate', invocationId = 'suite-zero-records'
    const run = { suite, invocationId, suiteRun: true, hasExecutions: false, timestamp: null, rhoaiVersion: null,
      announcedAt: '2026-11-26T12:00:00Z', workflowsExpected: 2, workflowsRan: 0,
      workflowsMissing: ['workflow-a', 'workflow-b'].map(workflowId => ({ workflowId })),
      workflows: 0, tasks: 0, passed: 0, failed: 0, skipped: 0,
      workflowOutcomes: { passed: 0, failed: 0, skipped: 0, errors: 0, unknown: 0 },
      bugs: null, _bugKeys: [], _bugKeysIncomplete: true, bugTickets: { status: 'unavailable' } }
    await mockRecentData(page, [run])
    await page.route(`**/api/modules/workflow-validation/test-suites/${suite}/${invocationId}`, route => route.fulfill({ json: { ...run, tests: [] } }))
    await page.route('**/api/modules/workflow-validation/charts?**', route => route.fulfill({ json: { tests: [] } }))
    await page.goto(`/#/workflow-validation/recent-runs?recentRun=${invocationId}`)
    const summary = page.getByRole('region', { name: 'Suite coverage', exact: true })
    await expect(summary).toContainText('0 / 2')
    await expect(summary.getByTestId('summary-workflow-missing').locator('dd')).toHaveText('2')
    const row = page.getByRole('row', { name: `Open run ${invocationId}`, exact: true })
    await expect(row).toContainText('No execution recorded')
    await expect(row.getByRole('cell').last()).toHaveText('—')
    await row.press('Enter')
    await expect(page.getByRole('region', { name: 'Suite coverage', exact: true })).toContainText('0 of 2 planned workflows recorded')
    await expect(page.getByText('No results were recorded for this run.', { exact: true })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Workflows with no result recorded' }).getByRole('listitem')).toHaveCount(2)
    await page.getByRole('link', { name: 'Recent Runs', exact: true }).click()
    await expect(page.getByRole('searchbox', { name: 'Run ID', exact: true })).toHaveValue(invocationId)
    await expect(row.getByRole('cell').last()).toHaveText('—')
  })

  test('Refresh bypasses the metadata cache and retains the current page', async ({ page }) => {
    await mockRecentPages(page, { refreshRunPrefix: 'refreshed-' })
    await page.goto('/#/workflow-validation/recent-runs?recentSuite=')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(pages).toContainText('Showing 1–20 of 47 runs')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–40')
    const refreshed = page.waitForRequest(request => request.url().includes('/test-suites?') && new URL(request.url()).searchParams.get('refresh') === 'true')
    await page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true }).click()
    expect(new URL((await refreshed).url()).searchParams.has('cursor')).toBe(true)
    await expect(page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
    await expect(pages).toContainText('Showing 21–40')
    await expect(page.getByRole('table')).toContainText('refreshed-run-26')
  })

  test('shows an FBC fallback for an older backend response', async ({ page }) => {
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => route.fulfill({
      json: { buildMetadataEnabled: true, ...recentPage([
        { suite: 'release-gate', invocationId: 'original-run', rhoaiVersion: '3.6', buildTimestamp: '2026-10-19T10:30:00.000Z', operatorImage: { release: '123', buildDate: '2026-07-03T09:28:12Z' } },
        { suite: 'ad-hoc', invocationId: 'another-run' }
      ]) }
    }))
    await page.goto('/#/workflow-validation/recent-runs')
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2)
    await expect(page.getByRole('columnheader')).toHaveCount(10)
    await expect(page.getByRole('columnheader', { name: 'FBC fragment', exact: true })).toBeVisible()
    const fbcCell = page.getByRole('row', { name: 'Open run original-run' }).getByRole('cell').nth(2)
    await expect(fbcCell).toHaveText('FBC not recorded')
    await expect(page.locator('table time')).toHaveCount(0)
    await expect(page.getByRole('table')).not.toContainText('10:30')
    await expect(page.getByRole('row', { name: 'Open run original-run' })).toHaveAttribute('tabindex', '0')
  })

  test('uses execution time when a saved Runs link uses build-date sorting', async ({ page }) => {
    const rows = Array.from({ length: 47 }, (_, index) => ({ suite: 'release_gate', invocationId: `run-${index}`,
      rhoaiVersion: '3.6.0', timestamp: new Date(Date.UTC(2026, 10, index + 1)).toISOString(),
      buildDate: '2026-11-03T00:00:00+02:00', buildDateStatus: 'verified' }))
    await mockRecentData(page, rows)
    await page.goto('/#/workflow-validation/recent-runs?recentSortField=buildDate&recentSort=asc&recentCursor=old')
    const table = page.getByRole('table')
    const pages = page.getByRole('navigation', { name: 'Recent run pages' })
    await expect(table.getByRole('columnheader')).toHaveText(['Test suite↕', 'Version↕', 'FBC fragment', 'Executed at (UTC)↓', 'Workflows', 'Tasks', 'Passed', 'Failed', 'Skipped', 'Total bugs'])
    await expect(pages).toContainText('Showing 1–20 of 47 runs')
    await expect(table.locator('tbody tr').first()).toHaveAttribute('aria-label', 'Open run run-46')
    await expect(table.getByRole('columnheader', { name: 'FBC fragment' }).getByRole('button')).toHaveCount(0)
    await expect(table.locator('tbody tr').first().getByRole('cell').nth(2)).toHaveText('FBC not recorded')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–40 of 47 runs')
  })

  test('shows the full Run ID on desktop and mobile and opens the exact run', async ({ page }) => {
    const invocationId = `release_gate/2026-11-05:run-${'1234567890'.repeat(8)}-single-version`
    const gitlabRunId = '20867501-71223070-single-version'
    const run = { suite: 'release_gate', rhoaiVersion: '3.6.0', timestamp: '2026-11-06T10:00:00Z' }
    await mockRecentData(page, [{ ...run, invocationId }, { ...run, invocationId: gitlabRunId }])
    await page.goto('/#/workflow-validation/recent-runs')
    const row = page.getByRole('row', { name: `Open run ${invocationId}` })
    await expect(row.getByRole('cell').nth(3).locator('time')).toHaveText('6 Nov 2026, 10:00:00')
    const suiteCell = row.getByRole('cell').first()
    const id = suiteCell.getByText(invocationId, { exact: true })
    await expect(id).toHaveText(invocationId)
    await expect(id).toHaveCSS('word-break', 'normal')
    await expect(suiteCell.getByText('ID:', { exact: true })).toBeVisible()
    const gitlabId = page.getByRole('row', { name: `Open run ${gitlabRunId}`, exact: true })
      .getByText(gitlabRunId, { exact: true })

    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await gitlabId.scrollIntoViewIfNeeded()
      await expect.poll(() => gitlabId.evaluate(element => {
        const labelAndId = element.parentElement
        const label = labelAndId.firstElementChild.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(element)
        const lines = range.getClientRects()
        const first = lines[0]
        const contentRight = labelAndId.getBoundingClientRect().right
        const regionRight = element.closest('[aria-label="Recent runs table"]').getBoundingClientRect().right
        return {
          lines: lines.length,
          besideLabel: Boolean(first && first.left >= label.right && first.top < label.bottom && first.bottom > label.top),
          fits: Boolean(first && first.right <= Math.min(contentRight, regionRight))
        }
      }), { message: `Keep the standard Run ID visible on one line at ${width}px` })
        .toEqual({ lines: 1, besideLabel: true, fits: true })
      await id.scrollIntoViewIfNeeded()
      await expect.poll(() => id.evaluate(element => {
        const cell = element.closest('td').getBoundingClientRect()
        const region = element.closest('[aria-label="Recent runs table"]').getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(element)
        const lines = Array.from(range.getClientRects())
        return lines.length > 1 && lines.every(line =>
          line.left >= Math.max(cell.left, region.left) && line.right <= Math.min(cell.right, region.right))
      })).toBe(true)
    }

    await expect(id).toHaveCSS('user-select', 'text')
    const selectedId = await id.evaluate(element => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      const selectedText = selection.toString()
      selection.removeAllRanges()
      return selectedText
    })
    expect(selectedId).toBe(invocationId)
    await page.setViewportSize({ width: 1440, height: 900 })
    await row.click()
    await expect.poll(() => new URL(page.url().split('#')[1], 'http://localhost').searchParams.get('invocationId')).toBe(invocationId)
  })

  test('keeps Recent Runs usable on phones and opens navigation over the page', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockRecentData(page, [summaryRows[0]])
    await page.goto('/#/workflow-validation/recent-runs')
    const row = page.getByRole('row', { name: 'Open run sample-release-gate-003' })
    await expect(row).toBeVisible()
    const menu = page.getByRole('button', { name: 'Menu', exact: true })
    const sidebar = page.locator('aside')
    await expect(sidebar).toBeHidden()
    await menu.click()
    await expect(sidebar.getByRole('button', { name: 'Jira', exact: true })).toBeVisible()
    await page.mouse.click(355, 120)
    await expect(sidebar).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath('recent-runs-mobile.png'), animations: 'disabled', fullPage: true })

    const table = page.getByRole('region', { name: 'Recent runs table' })
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await expect.poll(() => table.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
      await row.focus()
      await expect(row).toBeFocused()
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(sidebar).toBeVisible()
    await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeVisible()
    await expect(menu).toBeHidden()
  })

  test('preserves ordinary test filters after visiting an exact run', async ({ page }) => {
    let ordinaryScope
    let testsScope
    let returningToTests = false
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/runs')) {
        if (returningToTests) testsScope = url.searchParams
        else ordinaryScope = url.searchParams
      }
    })
    await page.goto('/#/workflow-validation/runs?version=3.6&datePreset=custom&dateFrom=2026-09-01&dateTo=2026-09-30')
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toBeVisible()
    await expect.poll(() => Boolean(ordinaryScope)).toBe(true)
    await page.evaluate(() => { window.location.hash = '/workflow-validation/recent-runs' })
    await page.getByRole('row', { name: 'Open run invocation-1', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toBeVisible()
    returningToTests = true
    await page.evaluate(() => { window.location.hash = '/workflow-validation/runs' })
    await expect.poll(() => Boolean(testsScope)).toBe(true)
    for (const key of ['version', 'testSuite', 'invocationId', 'dateFrom', 'dateTo']) {
      expect(testsScope.get(key)).toBe(ordinaryScope.get(key))
    }
  })

  test('reports a missing selected run without opening the latest run', async ({ page }) => {
    await page.route('**/api/modules/workflow-validation/test-suites/productization/removed-run', route => route.fulfill({
      status: 404, json: { error: 'Test run not found' }
    }))
    await page.goto('/#/workflow-validation/overview?exactRun=1&version=&testSuite=productization&invocationId=removed-run')
    await expect(page.getByRole('alert')).toContainText('This run is no longer available')
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toHaveCount(0)
    await page.getByRole('link', { name: 'Recent Runs', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Recent Runs', exact: true })).toBeVisible()
  })

  test('retries a landing-page error and shows an empty state after success', async ({ page }) => {
    let failed = true
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => route.fulfill({
      status: failed ? 503 : 200,
      json: failed ? { error: 'Recent runs unavailable' } : recentPage([])
    }))
    await page.goto('/#/workflow-validation/recent-runs')
    await expect(page.getByRole('alert')).toContainText('Recent runs unavailable')
    await expect(page.getByText('No runs are available.')).toHaveCount(0)
    failed = false
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText('No runs match these filters.')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('defaults Trends to Release Gate despite a newer Ad Hoc run and allows changing suites', async ({ page }) => {
    await mockTrendSuites(page)
    await page.goto('/#/workflow-validation/workflows?datePreset=all')

    const suiteSelect = page.getByRole('combobox', { name: 'Test Suite' })
    await expect(suiteSelect).toHaveValue('release-gate')
    await expect(page).toHaveURL(/testRun=release-gate/)
    await expect(page.getByRole('heading', { name: 'Run History' })).toBeVisible()
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1)

    await suiteSelect.selectOption('ad-hoc')
    await expect(suiteSelect).toHaveValue('ad-hoc')
    await expect(page).toHaveURL(/testRun=ad-hoc/)
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1)
  })

  for (const parameter of ['testRun', 'suite']) {
    test(`preserves an explicit Trends suite in the ${parameter} URL parameter`, async ({ page }) => {
      await mockTrendSuites(page)
      await page.goto(`/#/workflow-validation/workflows?datePreset=all&${parameter}=ad-hoc`)

      await expect(page.getByRole('combobox', { name: 'Test Suite' })).toHaveValue('ad-hoc')
      await expect(page).toHaveURL(/testRun=ad-hoc/)
      await expect(page.getByRole('heading', { name: 'Run History' })).toBeVisible()
      await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1)
    })
  }

  test('loads the real backend router in the production image', async ({ request }) => {
    const response = await request.get('/api/modules/workflow-validation/status')

    // OpenSearch is intentionally not configured in the integration image, so
    // the module may report that its dependency is unavailable. A 404 means
    // the module loader failed before it could mount the router.
    expect([200, 502, 503]).toContain(response.status())
  })

  test('loads live-schema execution data through the Org Pulse backend', async ({ page }) => {
    const requests = []
    page.on('request', (request) => {
      if (request.url().includes('/api/modules/workflow-validation/')) requests.push(request.url())
    })

    await page.goto('/#/workflow-validation/overview')
    await expect(page.getByRole('main').getByRole('heading', { name: 'Workflow Validation' })).toBeVisible()
    await expect(page.getByText('Live workflow')).toBeVisible()
    const newIssues = page.getByRole('heading', { name: 'New Jira Issues Opened' })
    await expect(newIssues).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Existing Jira Issues Encountered' })).toHaveCount(0)
    await expect.poll(() => newIssues.locator('../..').evaluate(panel => panel.offsetWidth === panel.parentElement.clientWidth)).toBe(true)
    await expect(page.getByRole('heading', { name: 'Test Results', exact: true })).toBeVisible()
    const resultsTable = page.getByRole('table')
    await expect(resultsTable.getByRole('columnheader', { name: /Task results/i })).toHaveCount(0)
    await expect(resultsTable.getByRole('columnheader', { name: 'Jira issue', exact: true })).toBeVisible()
    await expect(resultsTable.getByRole('columnheader')).toHaveCount(5)
    await expect(resultsTable.locator('tbody tr').first().getByRole('cell')).toHaveCount(5)
    expect(requests.some((url) => url.includes('/overview'))).toBe(true)
    expect(requests.every((url) => !url.includes('opensearch-workflow-validation'))).toBe(true)
  })

  test('shows catalog summaries on focus and descriptions in test details', async ({ page }) => {
    await page.goto('/#/workflow-validation/overview?version=3.6&testSuite=productization&invocationId=invocation-1')

    const matchedRow = page.getByRole('row', { name: /Live workflow/ })
    const summaryButton = matchedRow.getByRole('button', { name: 'Test summary' })
    await summaryButton.focus()
    const tooltip = page.getByRole('tooltip').filter({ hasText: workflowCatalog.summary })
    await expect(tooltip).toBeVisible()
    await summaryButton.press('Escape')
    await expect(tooltip).toBeHidden()
    await summaryButton.hover()
    await expect(tooltip).toBeVisible()
    const unmatchedRow = page.getByRole('row', { name: /UX workflow/ })
    await expect(unmatchedRow.getByRole('button', { name: 'Test summary' })).toHaveCount(0)

    await matchedRow.getByRole('button', { name: 'Live workflow', exact: true }).click()
    await expect(page.getByText(workflowCatalog.description)).toBeVisible()
    await page.getByRole('button', { name: /View test trend/ }).click()
    await expect(page.getByText(workflowCatalog.description)).toBeVisible()

    await page.goto('/#/workflow-validation/run-detail?runKey=ux-id')
    await expect(page.getByText('Description unavailable')).toBeVisible()
  })

  test('links an invocation-scoped UX defect from the dashboard to its test execution', async ({ page }) => {
    const requests = []
    page.on('request', (request) => {
      if (request.url().includes('/api/modules/workflow-validation/')) requests.push(request.url())
    })

    await page.goto('/#/workflow-validation/overview?version=3.6&testSuite=productization&invocationId=invocation-1')

    await expect(page.getByText('New UX defect opened.', { exact: false })).toBeVisible()
    await expect(page.getByRole('link', { name: 'RHOAIENG-99762' }).first()).toHaveAttribute(
      'href', 'https://redhat.atlassian.net/browse/RHOAIENG-99762'
    )
    await expect(page.getByText('UX workflow', { exact: true })).toBeVisible()
    await page.getByText('UX workflow', { exact: true }).click()

    await expect(page).toHaveURL(/run-detail\?runKey=ux-id/)
    await expect(page.getByRole('heading', { name: 'UX workflow' })).toBeVisible()
    await expect(page.getByText('API key form hides subscription model scope')).toBeVisible()
    expect(requests.some((url) => url.includes('/charts?') && url.includes('invocationId=invocation-1'))).toBe(true)
    expect(requests.some((url) => url.endsWith('/runs/ux-id'))).toBe(true)
  })

  test('does not expose Workflow Validation connection settings to non-admins', async ({ page }) => {
    await page.goto('/#/settings?tab=workflow-validation')
    await expect(page.getByRole('heading', { name: 'Workflow Validation connection' })).toHaveCount(0)
    await expect(page.getByLabel('OpenSearch URL')).toHaveCount(0)
  })

  test('shows compact no-bug indicators with accessible explanations and preserves Jira links', async ({ page }) => {
    const bugs = [
      ['PRODUCT_BUG', 'FILED'], ['PRODUCT_BUG', 'EXISTING'],
      ['UX_DEFECT', 'FILED'], ['UX_DEFECT', 'EXISTING'],
    ].map(([category, action], index) => ({
      id: `bug-${index}`, category, action,
      bug_key: `RHOAIENG-${123 + index}`,
      jira_url: `https://redhat.atlassian.net/browse/RHOAIENG-${123 + index}`,
    }))
    await page.route('**/api/modules/workflow-validation/charts?**', (route) => route.fulfill({
      json: {
        overTime: [], byVersion: [], byWorkflow: [], bugsByCategory: [], bugsByAction: [],
        newProductBugs: [], knownProductBugs: [],
        tests: [
          { id: 'pass', workflow_label: 'Passing test without a bug', verdict: 'PASS', productBugs: [] },
          { id: 'environment', workflow_label: 'Environmental failure', verdict: 'ERROR', productBugs: [] },
          { id: 'new-bug', workflow_label: 'Test with a new bug', verdict: 'FAIL', productBugs: [bugs[0]] },
          { id: 'known-bug', workflow_label: 'Test with a known bug', verdict: 'FAIL', productBugs: [bugs[1]] },
          { id: 'new-ux', workflow_label: 'Test with a new UX defect', verdict: 'FAIL', productBugs: [bugs[2]] },
          { id: 'known-ux', workflow_label: 'Test with a known UX defect', verdict: 'FAIL', productBugs: [bugs[3]] },
        ],
      },
    }))
    await page.goto('/#/workflow-validation/overview')

    const passed = page.getByRole('row').filter({ hasText: 'Passing test without a bug' })
    const environment = page.getByRole('row').filter({ hasText: 'Environmental failure' })
    const passedIndicator = passed.getByRole('img', { name: 'No Jira-linked issue recorded.' })
    const environmentIndicator = environment.getByRole('img', { name: 'No Jira-linked issue recorded.' })
    await expect(passedIndicator).toHaveText('—')
    await expect(passedIndicator).toHaveAttribute('title', 'No Jira-linked issue recorded.')
    await expect(environmentIndicator).toHaveText('—')
    await expect(environmentIndicator).toHaveAccessibleDescription('The test failed or was terminated without a Jira-linked issue recorded.')
    await passedIndicator.focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Environmental failure', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(environmentIndicator).toBeFocused()
    await expect(page.getByRole('main')).not.toContainText('No product or UX issues observed in the filtered executions.')
    await expect(page.getByRole('main')).not.toContainText('Environmental failure detected. No product or UX issue detected.')
    await expect(page.getByText('New UX defect opened.', { exact: false })).toBeVisible()
    await expect(page.getByText('Pre-existing UX defect detected.', { exact: false })).toBeVisible()

    for (const bug of bugs) {
      await expect(page.getByRole('link', { name: bug.bug_key, exact: true })).toHaveAttribute('href', bug.jira_url)
    }
  })

  test('toggles hidden costs with iddqd across views', async ({ page }) => {
    await page.goto('/#/workflow-validation/overview')
    await expect(page.getByRole('main').getByRole('heading', { name: 'Workflow Validation' })).toBeVisible()
    await expect(page.getByText('AI Cost', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Infra Cost', { exact: true })).toHaveCount(0)

    await page.keyboard.type('iddqd')
    await expect(page.getByText('AI Cost', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Infra Cost', { exact: true })).toBeVisible()

    await page.goto('/#/workflow-validation/runs')
    await expect(page.getByRole('columnheader', { name: 'AI Cost' })).toBeVisible()
    await expect(page.getByText('$1.00')).toBeVisible()

    await page.keyboard.type('iddqd')
    await expect(page.getByRole('columnheader', { name: 'AI Cost' })).toHaveCount(0)
    await expect(page.getByText('$1.00')).toHaveCount(0)
  })

  test('scopes the dashboard to one selected test run', async ({ page }) => {
    const dashboardRequests = []
    page.on('request', (request) => {
      if (/\/(overview|charts)\?/.test(request.url())) dashboardRequests.push(request.url())
    })

    await page.goto('/#/workflow-validation/overview')
    await page.getByRole('combobox', { name: 'Test Suite' }).selectOption('productization')

    await expect(page.getByRole('combobox', { name: 'Test Run' })).toHaveValue('invocation-1')
    await expect(page.getByRole('combobox', { name: 'Date range' })).toHaveCount(0)
    await expect.poll(() => dashboardRequests.some((url) =>
      url.includes('testSuite=productization') &&
      url.includes('invocationId=invocation-1') &&
      !url.includes('dateFrom=') &&
      !url.includes('dateTo=')
    )).toBe(true)
  })

  test('restores filter state from shareable URLs on every filtered top-level view', async ({ page }) => {
    const requests = []
    page.on('request', (request) => {
      if (request.url().includes('/api/modules/workflow-validation/')) requests.push(request.url())
    })

    await page.goto('/#/workflow-validation/runs?version=3.6&verdict=FAIL&workflow=live-workflow&q=live&testSuite=&invocationId=&dateFrom=2026-09-01&dateTo=2026-09-15')
    await expect(page.getByRole('combobox', { name: 'Verdict' })).toHaveValue('FAIL')
    await expect(page.getByLabel('Search test names…')).toHaveValue('live')
    await expect.poll(() => requests.some((url) =>
      url.includes('/runs?') && url.includes('version=3.6') && url.includes('workflow=live-workflow') && url.includes('dateFrom=2026-09-01')
    )).toBe(true)

    await page.goto('/#/workflow-validation/compare?testRun=productization&baselineInvocation=invocation-0&targetInvocation=invocation-1&test=')
    await expect(page.getByLabel('Test Suite', { exact: true })).toHaveValue('productization')
    await expect(page.getByLabel('Baseline Test Run')).toHaveValue('invocation-0')
    await expect(page.getByLabel('Target Test Run')).toHaveValue('invocation-1')

    await page.goto('/#/workflow-validation/activity?version=3.6&testSuite=productization&invocationId=invocation-1&workflow=live-workflow&q=timeout&dateFrom=&dateTo=')
    await expect(page.getByRole('combobox', { name: 'Test Suite', exact: true })).toHaveValue('productization')
    await expect(page.getByRole('combobox', { name: 'Test Run' })).toHaveValue('invocation-1')
    await expect(page).not.toHaveURL(/[?&]workflow=/)
    await expect(page.getByLabel('Search Jira keys, tests, components, or issue details…')).toHaveValue('timeout')

    await page.goto('/#/workflow-validation/workflows?testRun=productization&version=3.6&datePreset=all&dateFrom=&dateTo=')
    await expect(page.getByRole('combobox', { name: 'Test Suite' })).toHaveValue('productization')
    await expect(page.getByRole('combobox', { name: 'RHOAI version' })).toHaveValue('3.6')
    await expect(page.getByRole('combobox', { name: 'Date range' })).toHaveValue('all')
  })

  test('uses the recorded Runs phases in Jira and restores the same selection across tabs', async ({ page }) => {
    const firstPhase = '3.7.0-ea.1'
    const secondPhase = '3.7.0-ea.2'
    const tab = name => page.locator('aside nav').getByRole('button', { name, exact: true })
    const selected = []
    const recorded = [firstPhase, '3.6.0']
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => {
      const params = new URL(route.request().url()).searchParams
      if (params.get('pageSize') === '1') expect(params.getAll('suites')).toContain('aramco')
      return route.fulfill({ json: recentPage([], { options: { versions: recorded, suites: ['aramco'] } }) })
    })
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      selected.push(new URL(route.request().url()).searchParams.getAll('versions'))
      return route.fulfill({ json: { bugs: [], total: 0 } })
    })

    await page.goto('/#/workflow-validation/activity?jiraScope=release&version=family%3A3.7')
    const picker = page.getByRole('button', { name: 'RHOAI versions', exact: true })
    await expect(picker).toContainText('3.7 EA1')
    const viewBy = page.getByRole('combobox', { name: 'View By' })
    const controlStyle = control => control.evaluate(element => {
      const { backgroundColor, borderColor, borderRadius, color, fontSize, fontWeight, height, paddingLeft } = getComputedStyle(element)
      return { backgroundColor, borderColor, borderRadius, color, fontSize, fontWeight, height, paddingLeft }
    })
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      await expect(page.locator('html.dark')).toHaveCount(colorScheme === 'dark' ? 1 : 0)
      expect(await controlStyle(picker)).toEqual(await controlStyle(viewBy))
      expect((await picker.boundingBox()).y).toBe((await viewBy.boundingBox()).y)
    }
    await expect.poll(() => selected.at(-1)).toEqual([firstPhase])
    await picker.click()
    await expect(page.getByRole('checkbox', { name: firstPhase, exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '3.7.0', exact: true })).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: '3.7 (all phases)', exact: true })).toHaveCount(0)

    recorded.unshift(secondPhase)
    await page.reload()
    await expect(picker).toContainText('3.7 (all phases)')
    await expect.poll(() => selected.at(-1)).toEqual([secondPhase, firstPhase])
    await picker.click()
    await expect(page.getByRole('checkbox', { name: firstPhase, exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: secondPhase, exact: true })).toBeChecked()
    await selectRecentVersions(page, [firstPhase, '3.6.0'])
    await expect(picker).toContainText('3.7 EA1, 3.6 GA')
    await expect.poll(() => selected.at(-1)).toEqual([firstPhase, '3.6.0'])
    await expect(page).toHaveURL(/jiraVersions=/)
    await tab('Runs').click()
    await expect(picker).toContainText('3.7 EA1, 3.6 GA')
    expect(await controlStyle(picker)).toEqual(await controlStyle(page.getByRole('combobox', { name: 'Date Range' })))
    await tab('Jira').click()
    await expect(picker).toContainText('3.7 EA1, 3.6 GA')
  })

  test('defaults Jira to All Issues and updates the Jira query and run table when the version changes', async ({ page }) => {
    const requests = { issues: [] }
    page.on('request', request => {
      const { pathname, searchParams } = new URL(request.url())
      if (pathname.endsWith('/workflow-validation/bugs')) requests.issues.push(searchParams)
    })
    const totalLink = selected => {
      const keys = selected ? 'RHAI-1, RHAI-2' : 'RHAI-1, RHAI-2, RHAI-3'
      return 'https://jira.example.test/issues/?jql=' + encodeURIComponent(`key IN (${keys}) ORDER BY created DESC`)
    }
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const selected = new URL(route.request().url()).searchParams.get('versions')
      const total = selected ? 2 : 3
      return route.fulfill({ json: { bugs: [], total, buckets: { all: { count: total, search: totalLink(selected) } } } })
    })
    const scopeKeys = ['testSuite', 'invocationId', 'workflow', 'q', 'dateFrom', 'dateTo']
    const expectScope = version => expect.poll(() => {
      const query = requests.issues.at(-1)
      return query && query.get('versions') === version && scopeKeys.every(key => !query.has(key))
    }).toBe(true)
    const view = page.getByRole('combobox', { name: 'View By', exact: true })
    const version = page.getByRole('button', { name: 'RHOAI versions', exact: true })

    await page.goto('/#/workflow-validation/activity')
    await expect(view).toHaveValue('all')
    await expect(version).toBeEnabled()
    await expect(version).toContainText('All versions')
    await expectScope(null)
    await expect(page.getByRole('link', { name: 'Open in Jira', exact: true })).toHaveAttribute('href', totalLink())

    await selectRecentVersions(page, ['3.5'])
    await expectScope('3.5')
    await expect(page.getByRole('link', { name: 'Open in Jira', exact: true })).toHaveAttribute('href', totalLink('3.5'))
    await expect(page).toHaveURL(/jiraScope=all.*version=3\.5/)
    requests.issues.length = 0
    await page.reload()
    await expect(view).toHaveValue('all')
    await expect(version).toContainText('3.5')
    await expectScope('3.5')

    await selectRecentVersions(page, [])
    await expectScope(null)
    await expect(view).toHaveValue('all')
  })

  test('updates the Jira run table when a link changes the version on the same page', async ({ page }) => {
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({ json: {
      versions: ['3.7.0-ea.1', '3.6.0'].map(value => ({ value })), workflows: [], testSuites: []
    } }))
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const selected = new URL(route.request().url()).searchParams.get('versions')
      const key = selected === '3.7.0-ea.1' ? 'TEST-37' : 'TEST-36'
      return route.fulfill({ json: { total: 1, nextCursor: null, kpis: { total: 1, opened: 0, distinctJira: 1 }, byAction: [],
        bugs: [{ id: key, bug_key: key, jira_url: `https://jira.example/browse/${key}`, category: 'PRODUCT_BUG',
          rhoai_version: '3.7', execution_rhoai_version: selected }] } })
    })
    await page.goto('/#/workflow-validation/activity?jiraScope=all&version=3.7.0-ea.1')
    const first = page.getByRole('link', { name: 'TEST-37', exact: true })
    await expect(first).toBeVisible()
    await expect(first.locator('../..').getByText('Version 3.7.0-ea.1', { exact: true })).toBeVisible()
    const runs = page.waitForRequest(request => request.url().includes('/workflow-validation/bugs?')
      && new URL(request.url()).searchParams.get('versions') === '3.6.0')
    await page.goto('/#/workflow-validation/activity?jiraScope=all&version=3.6&distinct=false')
    await runs
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.6 GA')
    await expect(page).not.toHaveURL(/distinct=false/)
    await expect(page.getByRole('link', { name: 'TEST-36', exact: true })).toBeVisible()
    await expect(first).toHaveCount(0)
  })

  test('keeps Jira scoped to the selected version after a delayed overview suite response', async ({ page }) => {
    let releaseOverview
    const pendingOverview = new Promise(resolve => { releaseOverview = resolve })
    const overviewLookup = value => {
      const url = new URL(value)
      return url.pathname.endsWith('/workflow-validation/test-suites') && url.searchParams.has('version') && !url.searchParams.has('suite')
    }
    await page.route('**/api/modules/workflow-validation/test-suites?**', async route => {
      if (!overviewLookup(route.request().url())) return route.fallback()
      await pendingOverview
      return route.fulfill({ json: { rows: [{
        suite: 'overview-suite', invocationId: 'overview-run', timestamp: '2026-11-28T10:00:00Z'
      }] } })
    })

    try {
      const started = page.waitForRequest(request => overviewLookup(request.url()))
      await page.goto('/#/workflow-validation/overview?version=3.6.0')
      await started
      await page.locator('aside nav').getByRole('button', { name: 'Jira', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
      const version = page.getByRole('button', { name: 'RHOAI versions', exact: true })
      await expect(version).toContainText('All versions')

      const completed = page.waitForResponse(response => overviewLookup(response.url()))
      releaseOverview()
      await (await completed).finished()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

      const versionRequest = endpoint => page.waitForRequest(request => {
        const url = new URL(request.url())
        return url.pathname.endsWith('/workflow-validation/' + endpoint) && url.searchParams.get('versions') === '3.5'
      })
      const requests = [versionRequest('bugs')]
      await selectRecentVersions(page, ['3.5'])
      for (const request of await Promise.all(requests)) {
        const scope = new URL(request.url()).searchParams
        expect(scope.has('testSuite')).toBe(false)
        expect(scope.has('invocationId')).toBe(false)
      }
    } finally {
      releaseOverview()
    }
  })

  test('switches Jira between suite, release, date, and all-issue scopes', async ({ page }) => {
    const bugRequests = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/modules/workflow-validation/bugs') bugRequests.push(request.url())
    })

    await page.goto('/#/workflow-validation/activity?jiraScope=suite')
    await expect(page.getByLabel('View By')).toHaveValue('suite')
    await expect(page.getByRole('option', { name: 'All Issues' })).toHaveCount(1)
    await expect(page.getByLabel('Test Suite')).toBeVisible()
    await expect(page.getByLabel('Show Issues From')).toHaveValue('run')
    await expect(page.getByLabel('Test Run')).toBeVisible()

    await page.getByLabel('Show Issues From').selectOption('date')
    await expect(page.getByLabel('Test Run')).toHaveCount(0)
    await expect(page.getByLabel('Date Range')).toHaveValue('90')
    await expect(page.getByLabel('Start Date')).toBeVisible()
    await expect(page.getByLabel('End Date')).toBeVisible()
    await expect.poll(() => {
      const latest = bugRequests.at(-1)
      if (!latest) return false
      const url = new URL(latest)
      return url.searchParams.get('testSuite') === 'productization' &&
        !url.searchParams.has('invocationId') &&
        Boolean(url.searchParams.get('dateFrom')) &&
        Boolean(url.searchParams.get('dateTo'))
    }).toBe(true)
    await page.getByLabel('View By').selectOption('release')
    await expect(page.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('All versions')
    await selectRecentVersions(page, ['3.6.0'])
    await expect.poll(() => bugRequests.at(-1)).toContain('versions=3.6.0')

    await page.getByLabel('View By').selectOption('date')
    await expect(page.getByLabel('Date Range')).toHaveValue('90')
    await expect(page.getByLabel('Start Date')).toBeVisible()
    await expect.poll(() => bugRequests.at(-1)).toContain('dateFrom=')

    await page.getByLabel('View By').selectOption('all')
    await expect(page.getByLabel('Test Suite')).toHaveCount(0)
    await expect.poll(() => {
      const latest = bugRequests.at(-1)
      if (!latest) return false
      const url = new URL(latest)
      return ['versions', 'testSuite', 'invocationId', 'dateFrom', 'dateTo', 'category'].every((key) => !url.searchParams.has(key))
    }).toBe(true)
  })

  test('removes Test and FBC filters from Jira and clears their legacy selections', async ({ page }) => {
    const issueQueries = []
    const fragmentLookups = []
    page.on('request', request => {
      const { pathname, searchParams } = new URL(request.url())
      if (pathname.endsWith('/workflow-validation/bugs')) issueQueries.push(searchParams)
      if (pathname.endsWith('/workflow-validation/bugs/fbc-fragments')) fragmentLookups.push(pathname)
    })

    await page.goto('/#/workflow-validation/activity?jiraScope=all&version=3.5&workflow=legacy-test&fbc=legacy-fragment&q=timeout')
    const filters = page.getByRole('group', { name: 'Jira filters' })
    await expect(filters.getByRole('combobox', { name: 'Test', exact: true })).toHaveCount(0)
    await expect(filters.getByRole('combobox', { name: 'FBC fragment', exact: true })).toHaveCount(0)
    await expect(filters.getByRole('button', { name: 'RHOAI versions', exact: true })).toContainText('3.5')
    await expect(filters.getByPlaceholder('Search issues')).toHaveValue('timeout')
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
    await expect(page).not.toHaveURL(/[?&](workflow|fbc)=/)
    expect(issueQueries.at(-1)?.get('combined')).toBe('true')
    expect(issueQueries.at(-1)?.get('q')).toBe('timeout')
    expect(issueQueries.at(-1)?.get('versions')).toBe('3.5')
    for (const query of issueQueries) {
      expect(query.has('workflow')).toBe(false)
      expect(query.has('fbc')).toBe(false)
    }
    expect(fragmentLookups).toEqual([])
  })

  test('updates the date scoped issue bucket, chart links and Jira priority panel together', async ({ page }) => {
    const digest = 'sha256:' + 'a'.repeat(58) + 'fed321'
    const tag = 'quay.io/example/catalog:example'
    const reference = tag + '@' + digest
    const jiraUrl = 'https://jira.example.test/issues/?jql=' + encodeURIComponent('key IN (RHAI-101) ORDER BY created DESC')
    const groupUrl = (number, scoped) => 'https://jira.example.test/issues/?jql='
      + encodeURIComponent(`key IN (RHAI-${number + (scoped ? 200 : 100)}) ORDER BY created DESC`)
    const links = (groups, offset, scoped = false) => Object.fromEntries(groups.map((group, i) => [group, groupUrl(offset + i, scoped)]))
    const fullJql = `key IN (${Array.from({ length: 550 }, (_, i) => `EXAMPLE-${1000000 + i}`).join(', ')}) ORDER BY created DESC`
    const bucket = label => label === 'Component 5'
      ? { label, count: 550, url: { url: 'https://jira.example.test/issues/', jql: fullJql } }
      : { label, count: 1, url: jiraUrl }
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({ json: {
      versions: ['3.4', '3.6.0-ea.1', '3.6', '3.6.0', '3.6.0-ea.2', '3.7.0-ea.1'].map(value => ({ value })),
      workflows: [], testSuites: []
    } }))
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const scoped = new URL(route.request().url()).searchParams.has('dateFrom')
      return route.fulfill({ json: {
        bugs: [{ id: 'finding', bug_key: 'RHAI-101', category: 'PRODUCT_BUG', action: 'EXISTING',
          fbcFragment: { digest, reference, status: 'verified' } }],
        total: scoped ? 1 : 2,
        buckets: { all: { count: scoped ? 1 : 2, search: groupUrl(31, scoped) } },
        priority: { total: 0, blocker: 0, critical: 0, issues: [], links: links(['total', 'blocker', 'critical'], 21, scoped) },
        breakdown: {
          components: ['Storage', 'Platform', 'AI Core Dashboard', 'No component',
            ...Array.from({ length: 6 }, (_, i) => `Component ${i + 1}`)].map(bucket),
          priorities: [bucket('Major')],
          statuses: [bucket('In Progress')]
        }
      } })
    })
    await page.goto('/#/workflow-validation/activity')
    await expect(page.getByRole('region', { name: 'Issue Occurrences' })).toHaveCount(0)
    const activityLink = page.getByRole('link', { name: 'Open in Jira', exact: true })
    await expect(activityLink).toHaveAttribute('href', groupUrl(31, false))
    const scoped = page.waitForRequest(request =>
      new URL(request.url()).pathname.endsWith('/bugs') && new URL(request.url()).searchParams.has('dateFrom'))
    await page.getByRole('combobox', { name: 'View By' }).selectOption('date')
    await scoped
    const storageLink = page.getByRole('link', { name: 'Storage', exact: true })
    await expect(storageLink).toHaveAttribute('href', jiraUrl)
    await expect(page.getByRole('link', { name: 'Platform', exact: true })).toHaveAttribute('href', jiraUrl)
    await expect(activityLink).toHaveAttribute('href', groupUrl(31, true))
    const blockerLink = page.getByRole('link', { name: 'View open blocker bugs in Jira (0)' })
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      await expect(page.locator('html.dark')).toHaveCount(colorScheme === 'dark' ? 1 : 0)
      const color = await page.evaluate(() => {
        const reference = document.createElement('span')
        reference.className = 'text-blue-700 dark:text-blue-400'
        document.body.append(reference)
        const value = getComputedStyle(reference).color
        reference.remove()
        return value
      })
      for (const link of [storageLink, activityLink, blockerLink]) {
        await expect(link).toHaveCSS('color', color)
      }
      for (const metric of [activityLink, blockerLink]) {
        await expect(metric).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      }
    }
    const chart = page.getByRole('region', { name: 'By Jira component' })
    const chartHeights = () => page.getByRole('region', { name: /^(By Jira component|By priority|By status)$/ })
      .evaluateAll(cards => cards.map(card => card.getBoundingClientRect().height))
    expect(new Set(await chartHeights()).size).toBe(1)
    const swatch = label => chart.getByRole('listitem').filter({ has: page.getByRole('link', { name: label, exact: true }) })
      .locator('span[aria-hidden="true"]')
    await expect.poll(async () => {
      const background = node => getComputedStyle(node).backgroundColor
      return await swatch('AI Core Dashboard').evaluate(background) !== await swatch('No component').evaluate(background)
    }).toBe(true)
    await expect(chart.getByRole('link')).toHaveCount(8)
    await chart.getByRole('button', { name: 'Show all 10 components' }).click()
    await expect(chart.getByRole('link')).toHaveCount(9)
    expect(new Set(await chartHeights()).size).toBe(1)
    await expect(chart.getByRole('link', { name: 'Component 6', exact: true })).toHaveAttribute('href', jiraUrl)
    const largeGroup = chart.getByRole('button', { name: 'Show Jira query for Component 5', exact: true })
    await largeGroup.click()
    const queryDialog = page.getByRole('dialog', { name: 'Jira query' })
    await expect(queryDialog.getByRole('textbox')).toHaveValue(fullJql)
    await expect(queryDialog.getByRole('link', { name: 'Open Jira advanced search' })).toHaveAttribute('href', 'https://jira.example.test/issues/')
    await queryDialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(largeGroup).toBeFocused()
    await chart.getByRole('button', { name: 'Show fewer components' }).click()
    await expect(chart.getByRole('link')).toHaveCount(8)
    await expect(blockerLink).toHaveAttribute('href', groupUrl(22, true))
    const search = page.getByLabel('Search Jira keys, tests, components, or issue details…', { exact: true })
    await page.clock.install()
    const searchRequests = value => page.waitForRequest(request => {
      const { pathname, searchParams } = new URL(request.url())
      return pathname.endsWith('/workflow-validation/bugs') && searchParams.get('q') === value
    })
    const typed = searchRequests('aramco')
    await search.pressSequentially('aramco')
    await page.clock.runFor(400)
    await expect(page).not.toHaveURL(/q=aramco/)
    await search.press('Enter')
    await typed
    await expect(page).toHaveURL(/q=aramco/)
    const deleted = searchRequests('aramc')
    await search.press('Backspace')
    await page.clock.runFor(400)
    await expect(page).toHaveURL(/q=aramco/)
    await search.press('Enter')
    await deleted
    const cleared = searchRequests(null)
    await search.clear()
    await search.press('Enter')
    await cleared
    await expect(search).toBeFocused()
    await page.getByRole('button', { name: 'How Jira counts are calculated' }).click()
    await expect(page.getByText(/Affects Version/)).toBeVisible()
    await page.getByRole('button', { name: 'fed321' }).click()
    await expect(page.getByRole('dialog', { name: 'FBC fragment' })).toContainText(reference)
  })

  test('filters combined Jira issue counts across pages and restores filters from the URL', async ({ page }) => {
    const filterOptions = {
      jiraComponent: [{ label: 'Storage', value: 'name:Storage' }],
      jiraStatus: [{ label: 'In Progress', value: 'name:In Progress' }],
      jiraPriority: [{ label: 'Critical', value: 'name:Critical' }]
    }
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const query = new URL(route.request().url()).searchParams
      const filtered = Object.entries(filterOptions).every(([key, [option]]) => query.get(key) === option.value)
      const bugKey = query.has('cursor') ? 'RHAI-102' : filtered ? 'RHAI-101' : 'RHAI-100'
      return route.fulfill({ json: { filterOptions, total: filtered ? 2 : 84,
        buckets: { all: { count: filtered ? 2 : 84 } },
        breakdown: { tickets: { total: filtered ? 2 : 84, open: filtered ? 2 : 84, closed: 0, openBugs: { total: 0, assigned: 0, unassigned: 0 } },
          ticketLinks: { total: 'https://jira.example.test/issues/' } },
        nextCursor: filtered && !query.has('cursor') ? 'next-jira' : null,
        bugs: [{ id: bugKey, bug_key: bugKey, action: 'EXISTING' }] } })
    })
    await page.goto('/#/workflow-validation/activity')
    const filters = page.getByRole('group', { name: 'Issue filters' })
    await filters.getByRole('combobox', { name: 'Component' }).selectOption({ label: 'Storage' })
    await filters.getByRole('combobox', { name: 'Status' }).selectOption({ label: 'In Progress' })
    await filters.getByRole('combobox', { name: 'Priority' }).selectOption({ label: 'Critical' })
    const table = page.getByRole('table', { name: 'Jira tickets' })
    await expect(table.getByRole('row', { name: /RHAI-101/ })).toBeVisible()
    const pagination = page.getByRole('navigation', { name: 'Jira issue pages' })
    await pagination.getByRole('button', { name: 'Next page' }).click()
    await expect(table.getByRole('row', { name: /RHAI-102/ })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Unique Jira Issues' }).getByRole('link', { name: 'View all unique issues in Jira (2)', exact: true })).toBeVisible()
    const tab = name => page.locator('aside nav').getByRole('button', { name, exact: true })
    await tab('Runs').click()
    await expect(page.getByRole('form', { name: 'Run filters' })).toBeVisible()
    await tab('Jira').click()
    await expect(filters.getByRole('combobox', { name: 'Component' })).toHaveValue('name:Storage')
    await expect(filters.getByRole('combobox', { name: 'Priority' })).toHaveValue('name:Critical')
    await expect(table.getByRole('row', { name: /RHAI-101/ })).toBeVisible()
    await page.reload()
    await expect(filters.getByRole('combobox', { name: 'Status' })).toHaveValue('name:In Progress')
    await expect(table.getByRole('row', { name: /RHAI-101/ })).toBeVisible()
  })

  test('displays internal Jira bugs only when requested in More filters', async ({ page }) => {
    const categories = new Map([['RHAI-81', 'Storage'], ['RHAI-82', 'AI Testing + Workflow Validation']])
    const isInternalEnabled = route => new URL(route.request().url()).searchParams.get('includeInternal') === 'true'
    const requests = { issues: [] }
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const includeInternal = isInternalEnabled(route)
      requests.issues.push(new URL(route.request().url()).searchParams.get('includeInternal'))
      const keys = includeInternal ? [...categories.keys()] : ['RHAI-81']
      return route.fulfill({ json: { total: keys.length,
        breakdown: { components: keys.map(key => ({ label: categories.get(key), count: 1 })) },
        kpis: { total: keys.length, opened: 0, distinctJira: keys.length },
        bugs: keys.map(key => ({ id: key, bug_key: key, category: 'PRODUCT_BUG' })) } })
    })
    await page.goto('/#/workflow-validation/activity')
    const filters = page.getByRole('group', { name: 'Jira filters' })
    const menu = filters.getByText('More filters', { exact: true })
    const internal = filters.getByRole('checkbox', { name: 'Display internal bugs' })
    const internalBug = page.getByText('RHAI-82', { exact: true })
    const internalComponent = page.getByRole('region', { name: 'By Jira component' })
      .getByText('AI Testing + Workflow Validation', { exact: true })
    await expect(page.getByText('RHAI-81', { exact: true })).toBeVisible()
    await expect(internalBug).toHaveCount(0)
    await menu.click()
    await expect(internal).not.toBeChecked()
    expect(requests.issues.at(-1)).toBe('false')

    await internal.check()
    await expect(internalBug).toBeVisible()
    await expect(internalComponent).toBeVisible()
    await expect(page).toHaveURL(/includeInternal=true/)
    expect(requests.issues.at(-1)).toBe('true')
    await page.reload()
    await menu.click()
    await expect(internal).toBeChecked()
    await internal.uncheck()
    await expect.poll(() => requests.issues.at(-1)).toBe('false')
    await expect(internalBug).toHaveCount(0)
    await expect(internalComponent).toHaveCount(0)
    await expect(page).toHaveURL(/[?&]includeInternal=(?:&|$)/)
  })

  test('filters and refreshes high-priority bugs with the issue table', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const issue = { key: 'EXAMPLE-202', priority: 'Blocker', summary: 'A Jira-only model issue', assignee: 'Release QA', statusName: 'In Review',
      createdAt: '2026-11-23T10:00:00Z', url: 'https://jira.example.test/browse/EXAMPLE-202' }
    let state = 'ready'
    let runUnavailable = false
    const issueScopes = []
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      if (runUnavailable) return route.fulfill({ status: 503, json: { error: 'OpenSearch unavailable' } })
      const params = new URL(route.request().url()).searchParams
      issueScopes.push(params)
      const scoped = params.get('versions') === '3.6.0'
      const total = scoped ? 1 : 0
      const issues = scoped && ['ready', 'partial'].includes(state) ? [issue] : []
      const priority = state === 'failed' ? null : { total: issues.length, blocker: issues.length, critical: 0,
        incomplete: state === 'partial', issues }
      return route.fulfill({ json: { total, priority, size: 50, nextCursor: null, kpis: { total, opened: total, distinctJira: total },
        byAction: [], byCategory: [], bugs: total ? [{ id: 'example-101', bug_key: 'EXAMPLE-101', jira_url: 'https://jira.example.test/browse/EXAMPLE-101',
          workflow: 'Deploy a model', category: 'PRODUCT_BUG', action: 'FILED', opened: true,
          error_summary: 'The model deployment did not complete.' }] : [] } })
    })
    await page.goto('/#/workflow-validation/activity?jiraScope=release&version=3.6')
    const panel = page.getByRole('region', { name: 'Open Blocker and Critical bugs' })
    await expect(panel.getByText('1 Blocker · 0 Critical')).toBeVisible()
    await expect(panel.getByRole('link', { name: /EXAMPLE-202/ })).toHaveCount(1)
    await expect(panel.getByText('A Jira-only model issue')).toBeVisible()
    await expect(panel.getByText('Jira status: In Review', { exact: true })).toBeVisible()
    await expect(panel.getByText('Release QA', { exact: true })).toBeVisible()
    await expect(page.getByText('The model deployment did not complete.')).toBeVisible()
    const screenshot = testInfo.outputPath('jira-open-priority.png')
    await page.screenshot({ path: screenshot, animations: 'disabled' })
    await testInfo.attach('jira-open-priority', { path: screenshot, contentType: 'image/png' })

    await selectRecentVersions(page, ['3.5'])
    await expect(page.getByText('No Jira issues match the current filters')).toBeVisible()
    await expect(panel.getByRole('link', { name: /EXAMPLE-202/ })).toHaveCount(0)
    expect(issueScopes.at(-1).get('versions')).toBe('3.5')

    state = 'partial'
    await selectRecentVersions(page, ['3.6.0'])
    await expect(page.getByText('The model deployment did not complete.')).toBeVisible()
    await panel.getByRole('button', { name: /Refresh high-priority Jira bugs/ }).click()
    await expect(panel.getByText('1 verified')).toBeVisible()
    expect(issueScopes.at(-1).get('refresh')).toBe('true')
    state = 'empty'
    await panel.getByRole('button', { name: /Refresh high-priority Jira bugs/ }).click()
    await expect(panel.getByText('No open Blocker or Critical bugs match these filters.')).toBeVisible()
    await expect(page.getByText('The model deployment did not complete.')).toBeVisible()
    state = 'failed'
    await panel.getByRole('button', { name: /Refresh high-priority Jira bugs/ }).click()
    await expect(panel.getByText('Count unavailable. Use Refresh to retry.')).toBeVisible()
    await expect(page.getByText('The model deployment did not complete.')).toBeVisible()

    state = 'ready'
    await panel.getByRole('button', { name: /Refresh high-priority Jira bugs/ }).click()
    await expect(panel.getByRole('link', { name: /EXAMPLE-202/ })).toBeVisible()
    runUnavailable = true
    await selectRecentVersions(page, ['3.5'])
    await expect(page.getByRole('heading', { name: 'Could not load Jira issues' })).toBeVisible()
    await expect(panel.getByRole('link', { name: /EXAMPLE-202/ })).toHaveCount(0)
  })

  test('keeps Jira run and issue filters on the latest suite when an older lookup finishes last', async ({ page }) => {
    const filters = { versions: [], workflows: [], testSuites: [
      { value: 'smoke', count: 2 }, { value: 'release_gate', count: 1 }
    ] }
    const timestamp = '2026-11-20T10:00:00Z'
    const requestPath = '/api/modules/workflow-validation/'
    let releaseOldLookup
    const oldLookup = new Promise(resolve => { releaseOldLookup = resolve })
    const unexpectedDetails = []

    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({ json: filters }))
    await page.route('**/api/modules/workflow-validation/test-suites?**', async route => {
      const { searchParams } = new URL(route.request().url())
      const suite = searchParams.get('suite')
      if (suite === 'smoke') await oldLookup
      const invocationId = suite === 'smoke' ? 'smoke-1' : 'release-1'
      await route.fulfill({ json: { rows: [{ suite, invocationId, timestamp }] } })
    })
    await page.route('**/api/modules/workflow-validation/test-suites/**', route => {
      unexpectedDetails.push(route.request().url())
      return route.fulfill({ status: 404, json: { error: 'Test run not found' } })
    })

    const pending = page.waitForRequest(request => request.url().includes(requestPath + 'test-suites?suite=smoke'))
    await page.goto('/#/workflow-validation/activity?jiraScope=suite')
    await pending
    await expect(page.getByRole('status').filter({ hasText: 'Loading Jira filters' })).toBeVisible()
    const suite = page.getByRole('combobox', { name: 'Test Suite', exact: true })
    const run = page.getByRole('combobox', { name: 'Test Run', exact: true })
    await suite.selectOption('release_gate')
    await expect(run).toHaveValue('release-1')
    await expect(page).toHaveURL(/testSuite=release_gate&invocationId=release-1/)
    await expect(page.getByTestId('workflow-results')).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByRole('progressbar', { name: 'Loading Jira issues…' })).toHaveCount(0)
    const released = page.waitForResponse(response => response.url().includes(requestPath + 'test-suites?suite=smoke'))
    releaseOldLookup()
    await (await released).finished()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

    await expect(suite).toHaveValue('release_gate')
    await expect(run).toHaveValue('release-1')
    await expect(run.locator('option')).toHaveCount(1)
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
    expect(unexpectedDetails).toEqual([])
  })

  test('keeps Jira controls disabled until startup options load and retries a failed lookup', async ({ page }) => {
    let lookupCount = 0
    let releaseFirstLookup
    const firstLookup = new Promise(resolve => { releaseFirstLookup = resolve })
    const issueQueries = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/workflow-validation/bugs')) issueQueries.push(url.searchParams)
    })
    await page.route('**/api/modules/workflow-validation/filters', async route => {
      lookupCount += 1
      if (lookupCount > 1) return route.fallback()
      await firstLookup
      return route.fulfill({ status: 503, json: { error: 'Filters temporarily unavailable' } })
    })

    const fields = page.getByRole('group', { name: 'Jira filters', exact: true })
    const mode = fields.getByRole('combobox', { name: 'Show Issues From', exact: true })
    const viewBy = fields.getByRole('combobox', { name: 'View By', exact: true })
    try {
      await page.goto('/#/workflow-validation/activity?jiraScope=suite')
      await expect.poll(() => lookupCount).toBe(1)
      await expect(mode).toBeDisabled()
      await expect(viewBy).toBeDisabled()
    } finally {
      releaseFirstLookup()
    }

    await expect(page.getByRole('alert')).toContainText('Could not load Jira filters.')
    await expect(mode).toBeDisabled()
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toHaveCount(0)
    expect(issueQueries).toHaveLength(0)
    await expect(page.getByRole('region', { name: 'Open Blocker and Critical bugs' })).toBeVisible()

    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(mode).toBeEnabled()
    await expect(viewBy).toBeEnabled()
    await expect(page).toHaveURL(/testSuite=productization&invocationId=invocation-1/)
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(lookupCount).toBe(2)
    expect(issueQueries.map(query => [query.get('testSuite'), query.get('invocationId')]))
      .toEqual([['productization', 'invocation-1']])
  })

  test('retries a failed Jira run lookup without showing a stale issue feed', async ({ page }) => {
    let fail = true
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => {
      if (!fail) return route.fallback()
      return route.fulfill({ status: 404, json: { error: 'Test run not found' } })
    })
    await page.goto('/#/workflow-validation/activity?jiraScope=suite')
    await expect(page.getByRole('alert')).toContainText('Could not load Jira filters.')
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toHaveCount(0)
    fail = false
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Test Run', exact: true })).toHaveValue('invocation-1')
  })

  for (const [label, endpoint] of [['suite', 'filters'], ['version', 'test-suites?**']]) {
    test(`shows available Jira results when ${label} options fail`, async ({ page }) => {
      await page.route(`**/api/modules/workflow-validation/${endpoint}`, route => route.fulfill({ status: 503, json: {} }))
      await page.route('**/api/modules/workflow-validation/bugs?**', route => {
        const query = new URL(route.request().url()).searchParams
        expect(query.getAll('versions')).toEqual(['3.6.0'])
        return route.fulfill({ json: { total: 1, nextCursor: null, sources: { jira: true, runs: false },
          bugs: [{ id: 'RHAI-99', bug_key: 'RHAI-99', issueSource: 'unclassified', error_summary: 'Available Jira issue' }] } })
      })
      await page.goto('/#/workflow-validation/activity?jiraScope=release&version=3.6.0')
      await expect(page.getByRole('alert')).toContainText('Could not load Jira filters.')
      await expect(page.getByRole('row', { name: /RHAI-99.*Available Jira issue/ })).toBeVisible()
    })
  }

  test('keeps Jira filters inside narrow screens with long suite labels', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    const suite = 'model-serving-access-control-network-policy-and-authentication'
    await page.route('**/api/modules/workflow-validation/filters', route => route.fulfill({
      json: {
        versions: [{ value: '3.6', count: 1 }], testSuites: [{ value: suite }], workflows: []
      }
    }))
    await page.route('**/api/modules/workflow-validation/test-suites?**', route => route.fulfill({ json: {
      rows: [{ invocationId: 'long-suite-run', timestamp: '2026-11-20T10:00:00Z' }]
    } }))
    await page.goto('/#/workflow-validation/activity?jiraScope=suite')
    const suiteFilter = page.getByRole('combobox', { name: 'Test Suite', exact: true })
    await expect(suiteFilter).toHaveValue(suite)
    await expect(page.getByRole('combobox', { name: 'Test Run', exact: true })).toHaveValue('long-suite-run')
    await expect(page.getByRole('heading', { name: 'Jira Issues', exact: true })).toBeVisible()
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      expect((await suiteFilter.boundingBox()).x + (await suiteFilter.boundingBox()).width).toBeLessThanOrEqual(width)
    }
    await page.setViewportSize({ width: 375, height: 900 })
    await page.screenshot({ path: testInfo.outputPath('jira-mobile.png'), animations: 'disabled', fullPage: true })
  })

  test('shows Jira-linked RFEs and future issue categories', async ({ page }) => {
    await page.route('**/api/modules/workflow-validation/bugs?**', (route) => route.fulfill({ json: {
      total: 3, size: 50, nextCursor: null,
      kpis: { total: 3, opened: 2, distinctJira: 3 },
      byCategory: [{ category: 'FEATURE_REQUEST', count: 1 }, { category: 'FUTURE_CATEGORY', count: 1 }],
      byAction: [{ action: 'FILED', count: 2 }, { action: 'EXISTING', count: 1 }],
      bugs: [
        { id: 'rfe', source: 'jira', issueSource: 'both', execution_id: 'rfe-execution',
          linkedRuns: [{ execution_id: 'rfe-execution', invocation_id: 'rfe-run' }], category: 'FEATURE_REQUEST', action: 'FILED',
          opened: true, bug_key: 'RHAIRFE-123', error_summary: 'Requested workflow enhancement' },
        { id: 'future', issueSource: 'runsOnly', category: 'FUTURE_CATEGORY', action: 'EXISTING',
          opened: false, bug_key: 'RHOAIENG-234', error_summary: 'Future issue category' },
        { id: 'jira-123', source: 'jira', issueSource: 'runsOnly', runRecorded: true, bug_key: 'RHAI-123', error_summary: 'Imported Jira filing' }
      ]
    } }))
    await page.goto('/#/workflow-validation/activity')

    await expect(page.getByText('RHAIRFE-123')).toBeVisible()
    await expect(page.getByText('RHOAIENG-234')).toBeVisible()
    await expect(page.getByText('RHAI-123')).toBeVisible()
    await expect(page.getByText('Run link unavailable', { exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'View test execution →' })).toBeVisible()
    await expect(page.getByText('Finding category: FEATURE REQUEST')).toBeVisible()
    await expect(page.getByText('Finding category: FUTURE CATEGORY')).toBeVisible()
    await expect(page.getByText('New Jira issue opened')).toBeVisible()
    await expect(page.getByText('Existing Jira issue encountered')).toBeVisible()
  })

  test('uses the combined issues in both the summary and table even with an old source-only bookmark', async ({ page }) => {
    const run = { execution_id: 'exec-1', telemetry_suite: 'aramco', invocation_id: 'run-101' }
    const issues = [
      { id: 'RHAI-101', bug_key: 'RHAI-101', issueSource: 'both', linkedRuns: [run] },
      { id: 'RHAI-102', bug_key: 'RHAI-102', issueSource: 'jiraOnly', linkedRuns: [] },
      { id: 'RHAI-103', bug_key: 'RHAI-103', issueSource: 'runsOnly', linkedRuns: [run], runRecorded: true },
      { id: 'RHAI-104', bug_key: 'RHAI-104', issueSource: 'jiraOnly', linkedRuns: [] }
    ]
    const jiraUrl = keys => 'https://jira.example.test/issues/?jql='
      + encodeURIComponent(`key IN (${keys.join(', ')}) ORDER BY created DESC`)
    const groups = { total: ['RHAI-101', 'RHAI-102', 'RHAI-103', 'RHAI-104'], open: ['RHAI-101', 'RHAI-103', 'RHAI-104'], closed: ['RHAI-102'],
      openBugs: ['RHAI-101', 'RHAI-103', 'RHAI-104'], unassigned: ['RHAI-101', 'RHAI-103'], assigned: ['RHAI-104'] }
    const breakdown = { tickets: { total: 4, open: 3, closed: 1, openBugs: { total: 3, unassigned: 2, assigned: 1 } },
      ticketLinks: Object.fromEntries(Object.entries(groups).map(([group, keys]) => [group, jiraUrl(keys)])) }
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const params = new URL(route.request().url()).searchParams
      expect(params.get('combined')).toBe('true')
      expect(params.get('bucket')).toBe('all')
      return route.fulfill({ json: { bucket: 'all', total: issues.length, bugs: issues, breakdown,
        buckets: { all: { count: issues.length, search: jiraUrl(groups.total) } } } })
    })
    await page.goto('/#/workflow-validation/activity')
    const counts = page.getByRole('region', { name: 'Unique Jira Issues' })
    const table = page.getByRole('table', { name: 'Jira tickets' })
    await expect(counts.getByText('Jira + Runs')).toBeVisible()
    await expect(counts.getByText(/^(Both|Jira search only|Runs only)$/)).toHaveCount(0)
    for (const [label, group] of [['all unique issues', 'total'], ['open issues', 'open'], ['closed issues', 'closed'],
      ['open bugs', 'openBugs'], ['unassigned bugs', 'unassigned'], ['assigned open bugs', 'assigned']]) {
      await expect(counts.getByRole('link', { name: `View ${label} in Jira (${groups[group].length})`, exact: true }))
        .toHaveAttribute('href', jiraUrl(groups[group]))
    }
    await expect(table.getByRole('row', { name: /RHAI-102/ })).toContainText('No matching runs')
    await expect(table.getByRole('row', { name: /RHAI-101/ }).getByRole('button', { name: /run-101/ })).toBeVisible()
    await expect(table.getByRole('row', { name: /RHAI-103/ })).toBeVisible()
    await expect(table.locator('tbody tr')).toHaveCount(4)
    await page.goto('/#/workflow-validation/activity?bucket=jiraOnly')
    await expect(page).not.toHaveURL(/bucket=/)
    await expect(table.locator('tbody tr')).toHaveCount(4)
    await expect(counts.getByRole('link', { name: 'View all unique issues in Jira (4)', exact: true })).toBeVisible()
  })

  test('serves the next and previous three pages from the shared prefetch mechanism', async ({ page }) => {
    await page.clock.install()
    const { pageWindowOffsets } = await import('../../lib/page-window.js')
    const issue = n => ({ id: `EXAMPLE-${n}`, bug_key: `EXAMPLE-${n}`, issueSource: 'both', linkedRuns: [] })
    const keys = Array.from({ length: 226 }, (_, index) => issue(index + 1))
    const groups = { all: keys, both: keys.slice(0, 180), jiraOnly: keys.slice(180, 201), runsOnly: keys.slice(201) }
    const buckets = Object.fromEntries(Object.entries(groups).map(([bucket, rows]) => [bucket, { count: rows.length }]))
    const foreground = []
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const query = new URL(route.request().url()).searchParams
      const bucket = query.get('bucket')
      const offset = Number(query.get('cursor') || 0)
      const size = Number(query.get('size'))
      const shared = { buckets, cacheVersion: 1, cacheMs: 10 * 60_000 }
      const nextPage = (position, total) => position + size < total ? String(position + size) : null
      if (query.has('includeAdjacent')) {
        return route.fulfill({ json: { ...shared, issues: Object.fromEntries(keys.map(row => [row.id, row])),
          views: Object.entries(groups).map(([group, rows]) => ({ bucket: group, total: rows.length,
            pages: pageWindowOffsets(group === bucket ? offset : 0, size, rows.length).map(position => ({
              cursor: position ? String(position) : '', offset: position, nextCursor: nextPage(position, rows.length),
              issues: rows.slice(position, position + size).map(row => row.id)
            })) })) } })
      }
      foreground.push([bucket, offset])
      return route.fulfill({ json: { ...shared, bucket, total: groups[bucket].length, nextCursor: nextPage(offset, groups[bucket].length),
        bugs: groups[bucket].slice(offset, offset + size) } })
    })
    const prefetched = page.waitForResponse(response => response.url().includes('includeAdjacent=true'))
    await page.goto('/#/workflow-validation/activity')
    await (await prefetched).finished()
    const pager = page.getByRole('navigation', { name: 'Jira issue pages' })
    await expect(pager).toContainText('Showing 1–50 of 226 issues')
    await page.clock.fastForward(9 * 60_000)
    for (const range of ['51–100', '101–150', '151–200']) {
      await pager.getByRole('button', { name: 'Next page' }).click()
      await expect(pager).toContainText(`Showing ${range} of 226 issues`)
    }
    for (const range of ['101–150', '51–100', '1–50']) {
      await pager.getByRole('button', { name: 'Previous page' }).click()
      await expect(pager).toContainText(`Showing ${range} of 226 issues`)
    }
    expect(foreground).toEqual([['all', 0]])
    const refreshed = page.waitForRequest(request => {
      const { pathname, searchParams } = new URL(request.url())
      return pathname.endsWith('/workflow-validation/bugs') && searchParams.get('refresh') === 'true'
    })
    await page.getByRole('button', { name: 'Refresh high-priority Jira bugs' }).click()
    await refreshed
    await expect(pager).toContainText('Showing 1–50 of 226 issues')
    expect(foreground).toEqual([['all', 0], ['all', 0]])
  })

  test('applies Test Results search only on Enter even when another filter changes', async ({ page }) => {
    const requests = []
    await page.route('**/api/modules/workflow-validation/runs?**', route => {
      requests.push(new URL(route.request().url()).searchParams)
      return route.fulfill({ json: { runs: [], total: 0, nextCursor: null } })
    })
    await page.goto('/#/workflow-validation/runs')
    const search = page.getByRole('textbox', { name: 'Search test names…' })
    await expect.poll(() => requests.length).toBe(1)
    await search.fill('guardrails')
    await page.getByRole('combobox', { name: 'Verdict', exact: true }).selectOption('PASS')
    await expect.poll(() => requests.at(-1).get('verdict')).toBe('PASS')
    expect(requests.every(request => !request.has('q'))).toBe(true)
    await expect(search).toHaveValue('guardrails')
    await search.press('Enter')
    await expect.poll(() => requests.at(-1).get('q')).toBe('guardrails')
    await expect(page.getByRole('columnheader', { name: 'When', exact: true })).toHaveAttribute('aria-sort', 'descending')
    const testColumn = page.getByRole('columnheader', { name: 'Test', exact: true })
    await testColumn.getByRole('button', { name: 'Test', exact: true }).click()
    await expect.poll(() => requests.at(-1).get('sortBy')).toBe('workflow')
    await expect(testColumn).toHaveAttribute('aria-sort', 'descending')
  })

  test('shows Jira creation dates across issue pages', async ({ page }) => {
    const order = []
    await page.route('**/api/modules/workflow-validation/bugs?**', route => {
      const params = new URL(route.request().url()).searchParams
      order.push(params.get('sortBy'))
      const secondPage = params.has('cursor')
      const bug = (key, jiraCreatedAt) => ({ id: key, bug_key: key, category: 'PRODUCT_BUG', jiraCreatedAt })
      return route.fulfill({ json: {
        total: 3, kpis: { total: 3, opened: 0, distinctJira: 3 },
        nextCursor: secondPage ? null : 'older-dates',
        bugs: secondPage ? [bug('RHAI-2', '2026-12-02T14:00:00.000Z'), bug('RHAI-3', null)]
          : [bug('RHAI-1', '2026-12-19T17:00:00.000Z')]
      } })
    })
    await page.goto('/#/workflow-validation/activity')
    const pages = page.getByRole('navigation', { name: 'Jira issue pages' })
    await expect(page.getByRole('columnheader', { name: 'Jira Created' })).toHaveAttribute('aria-sort', 'descending')
    await expect(page.getByRole('row', { name: /RHAI-1/ }).locator('time:visible')).toHaveText('19 Dec 2026')
    await expect(pages).toContainText('Showing 1–1 of 3 issues')
    await expect(pages.getByRole('button', { name: 'Previous page' })).toBeDisabled()
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByRole('row', { name: /RHAI-2/ }).locator('time:visible')).toHaveText('2 Dec 2026')
    await expect(page.getByRole('row', { name: /RHAI-3/ }).getByLabel('Jira creation date unavailable').filter({ visible: true })).toBeVisible()
    await expect(pages).toContainText('Showing 2–3 of 3 issues')
    await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await pages.getByRole('button', { name: 'Previous page' }).click()
    await expect(page.getByRole('row', { name: /RHAI-1/ })).toBeVisible()
    expect(order).toEqual(['jiraCreated', 'jiraCreated', 'jiraCreated'])
  })

  test('aligns Jira ticket status, assignee and date on desktop and keeps the fields readable on mobile', async ({ page }, testInfo) => {
    const issues = [
      { id: 'review', bug_key: 'DEMO-104', category: 'PRODUCT_BUG', action: 'EXISTING',
        error_summary: 'A model endpoint returns an error after updating its serving configuration.',
        jira_url: 'https://jira.example.test/browse/DEMO-104', execution_id: 'sample-execution',
        workflow: 'Validate model endpoint after updating permissions', confidence: 'HIGH',
        jiraCreatedAt: '2026-12-19T17:00:00Z', jiraDetails: { status: 'In Review', assignee: 'Test Reviewer' } },
      { id: 'unassigned', bug_key: 'DEMO-103', category: 'UX_DEFECT', action: 'FILED',
        error_summary: 'The deployment form closes without saving the selected runtime.',
        jiraCreatedAt: '2026-12-17T12:30:00Z', jiraDetails: { status: 'To Do', assignee: null } },
      { id: 'unknown', bug_key: 'DEMO-102', category: 'PRODUCT_BUG',
        error_summary: 'Permission changes take effect only after reloading the workbench.',
        jiraDetails: { status: null } }
    ]
    await page.route('**/api/modules/workflow-validation/bugs?**', route => route.fulfill({ json: {
      total: issues.length, bugs: issues, nextCursor: null, kpis: { total: issues.length, opened: 1, distinctJira: issues.length }
    } }))
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/#/workflow-validation/activity')
    const table = page.getByRole('table', { name: 'Jira tickets' })
    await expect(table.getByRole('columnheader')).toHaveText(['Issue', 'Jira status', 'Assignee', 'Jira Created'])
    const row = key => table.getByRole('row', { name: new RegExp(key) })
    await expect(row('DEMO-104').getByRole('cell', { name: 'In Review', exact: true })).toBeVisible()
    await expect(row('DEMO-104').getByRole('cell', { name: 'Test Reviewer', exact: true })).toBeVisible()
    await expect(row('DEMO-103').getByRole('cell', { name: 'Unassigned', exact: true })).toBeVisible()
    await expect(row('DEMO-102').getByRole('cell', { name: 'Unavailable', exact: true })).toHaveCount(2)
    await expect(row('DEMO-104').getByRole('link', { name: 'DEMO-104' })).toHaveAttribute('href', issues[0].jira_url)
    await row('DEMO-104').getByText('Finding details', { exact: true }).press('Enter')
    await expect(row('DEMO-104').getByText(issues[0].workflow, { exact: true })).toBeVisible()
    await row('DEMO-104').getByText('Finding details', { exact: true }).press('Enter')
    await row('DEMO-104').getByText('Finding details', { exact: true }).blur()
    await table.screenshot({ path: testInfo.outputPath('jira-tickets-desktop.png'), animations: 'disabled' })

    await page.setViewportSize({ width: 375, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(table.getByRole('columnheader')).toHaveText(['Issue'])
    await expect(row('DEMO-104').getByText('In Review', { exact: true }).filter({ visible: true })).toBeVisible()
    await expect(row('DEMO-104').getByText('Test Reviewer', { exact: true }).filter({ visible: true })).toBeVisible()
    await expect(row('DEMO-103').getByText('Unassigned', { exact: true }).filter({ visible: true })).toBeVisible()
    await expect(row('DEMO-104').locator('time:visible')).toHaveText('19 Dec 2026')
    await expect(table).toBeVisible()
    await expect.poll(() => table.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await table.screenshot({ path: testInfo.outputPath('jira-tickets-mobile.png'), animations: 'disabled' })
  })

  test('pages Compare results after sorting while counting all matching tests', async ({ page }) => {
    const runs = ['target', 'baseline'].map((invocationId, index) => ({
      invocationId, latestTimestamp: new Date(Date.UTC(2026, 10, 19 - index)).toISOString()
    }))
    const rows = Array.from({ length: 21 }, (_, index) => ({
      workflow: `test-${index + 1}`, workflowLabel: `Comparison ${String(index + 1).padStart(2, '0')}`, change: 'higher'
    }))
    await page.route('**/api/modules/workflow-validation/filters', route =>
      route.fulfill({ json: { testSuites: [{ value: 'release_gate', count: 2 }] } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/compare-runs'), route => route.fulfill({ json: { runs } }))
    await page.route(url => url.pathname.endsWith('/workflow-validation/run-compare'), route => route.fulfill({ json: { rows } }))
    await page.goto('/#/workflow-validation/compare?testRun=release_gate')

    const pages = page.getByRole('navigation', { name: 'Comparison pages' })
    const fixed = page.getByText('Tests Fixed', { exact: true }).locator('..')
    await expect(pages).toContainText('Showing 1–20 of 21 tests')
    await expect(fixed).toContainText('21')
    await expect(page.getByRole('columnheader', { name: 'Last observed' })).toHaveAttribute('aria-sort', 'descending')
    await pages.getByRole('button', { name: 'Next page' }).click()
    await expect(pages).toContainText('Showing 21–21 of 21 tests')
    await expect(page.getByRole('button', { name: 'Comparison 21', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Comparison 01', exact: true })).toHaveCount(0)
    await expect(fixed).toContainText('21')
    await page.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(page.getByRole('columnheader', { name: 'Test', exact: true })).toHaveAttribute('aria-sort', 'descending')
    await expect(pages).toContainText('Showing 1–20 of 21 tests')
    await expect(pages.getByRole('button', { name: 'Previous page' })).toBeDisabled()
  })

  test('pages tasks and findings independently within one test execution', async ({ page }) => {
    const tasks = Array.from({ length: 21 }, (_, index) => ({ id: `task-${index}`, task: `Task ${index + 1}`, status: 'PASS' }))
    const bugs = Array.from({ length: 21 }, (_, index) => ({
      id: `finding-${index}`, category: 'PRODUCT_BUG', error_summary: `Finding ${index + 1}`
    }))
    await page.route('**/api/modules/workflow-validation/runs/paged-execution', route => route.fulfill({ json: {
      run: { execution_id: 'paged-execution', workflow: 'Paged workflow', verdict: 'PASS' }, tasks, bugs
    } }))
    await page.goto('/#/workflow-validation/run-detail?runKey=paged-execution')
    const taskPages = page.getByRole('navigation', { name: 'Test task pages' })
    const findingPages = page.getByRole('navigation', { name: 'Test finding pages' })
    await expect(taskPages).toContainText('Showing 1–20 of 21 tasks')
    await expect(findingPages).toContainText('Showing 1–20 of 21 findings')
    await taskPages.getByRole('button', { name: 'Next page' }).click()
    await expect(page.getByText('Task 21', { exact: true })).toBeVisible()
    await expect(page.getByText('Task 1', { exact: true })).toHaveCount(0)
    await expect(findingPages).toContainText('Showing 1–20 of 21 findings')
    await findingPages.getByRole('button', { name: 'Next page' }).click()
    await expect(findingPages).toContainText('Showing 21–21 of 21 findings')
    await expect(taskPages).toContainText('Showing 21–21 of 21 tasks')
  })

  test('shows live Jira status, unassigned issues, and unavailable metadata independently', async ({ page }) => {
    const keys = ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4']
    const lookups = []
    const bugs = keys.map(key => ({ id: key, category: 'PRODUCT_BUG', bug_key: key,
      jira_url: `https://jira.example.test/browse/${key}`, status: 'Old recorded status' }))
    await page.route('**/api/modules/workflow-validation/runs/jira-metadata', route => route.fulfill({ json: {
      run: { execution_id: 'jira-metadata', workflow: 'Jira workflow', verdict: 'FAIL' }, tasks: [], bugs
    } }))
    await page.route('**/api/modules/workflow-validation/bugs/details?**', route => {
      lookups.push(new URL(route.request().url()).searchParams.get('keys').split(',').sort())
      return route.fulfill({ json: { issues: {
        'DEMO-1': { status: 'In Review', assignee: 'Test Owner' },
        'DEMO-2': { status: 'New', assignee: null },
        'DEMO-3': { status: 'Closed' }
      } } })
    })
    await page.goto('/#/workflow-validation/run-detail?runKey=jira-metadata')
    const issue = key => page.getByRole('link', { name: key, exact: true }).locator('../..')
    for (const [key, status, assignee] of [
      ['DEMO-1', 'In Review', 'Test Owner'],
      ['DEMO-2', 'New', 'Unassigned'],
      ['DEMO-3', 'Closed', 'Unavailable'],
      ['DEMO-4', 'Unavailable', 'Unavailable']
    ]) {
      await expect(issue(key).getByText(`Jira status: ${status}`, { exact: true })).toBeVisible()
      await expect(issue(key).getByText(`Assignee: ${assignee}`, { exact: true })).toBeVisible()
    }
    expect(lookups).toEqual([keys])
  })

  test('shows enabled tabs and keeps hidden Workflow Validation routes working', async ({ page }) => {
    await page.goto('/')
    const moduleButton = page.locator('aside nav button').filter({ hasText: 'Workflow Validation' }).first()
    await expect(moduleButton).toBeVisible()
    await moduleButton.click()
    await expect(page.locator('aside nav').getByRole('button', { name: 'Runs', exact: true })).toHaveCount(1)
    await expect(page.locator('aside nav').getByRole('button', { name: 'Recent Runs', exact: true })).toHaveCount(0)
    await page.locator('aside nav').getByRole('button', { name: 'Runs', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Recent Runs', exact: true })).toBeVisible()
    await expect(page.locator('aside nav').getByRole('button', { name: 'Trends', exact: true })).toHaveCount(0)
    await expect(page.locator('aside nav').getByRole('button', { name: 'Compare', exact: true })).toHaveCount(0)
    await expect(page.locator('aside nav').getByRole('button', { name: 'Jira', exact: true })).toBeVisible()
    await expect(page.locator('aside nav').getByRole('button', { name: 'Customers', exact: true })).toBeVisible()
    await page.goto('/#/workflow-validation')
    await expect(page.getByRole('heading', { name: 'Recent Runs', exact: true })).toBeVisible()
    await expect(page.locator('aside nav').getByText('Test Runs', { exact: true })).toHaveCount(0)
    await expect(page.locator('aside nav').getByText('Test Results', { exact: true })).toHaveCount(0)

    for (const [view, heading] of [
      ['recent-runs', 'Recent Runs'],
      ['overview', 'Workflow Validation'],
      ['workflows', 'Trends'],
      ['compare', 'Compare Test Runs'],
      ['activity', 'Jira']
    ]) {
      await page.goto(`/#/workflow-validation/${view}`)
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
      await expect(page.getByRole('main').getByRole('link', { name: 'Workflow Catalog', exact: true })).toHaveCount(0)
    }

    const reportPath = '/api/modules/workflow-validation/insights-report'
    await page.route(`**${reportPath}`, route => route.fulfill({ contentType: 'text/html',
      body: '<h1>Customer Workflow Validation</h1><p>Report fixture</p>' }))
    await page.locator('aside nav').getByRole('button', { name: 'Customers', exact: true }).click()
    await expect(page).toHaveURL(/#\/workflow-validation\/about/)
    const report = page.getByTitle('Workflow Validation Insights', { exact: true })
    await expect(report).toHaveAttribute('src', `${reportPath}#about`)
    await expect(report.contentFrame().getByRole('heading', { name: 'Customer Workflow Validation', exact: true })).toBeVisible()
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      await expect(report).toHaveCSS('color-scheme', colorScheme)
    }

    await page.locator('aside nav').getByRole('button', { name: 'Workflow Catalog', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Workflow Catalog', exact: true })).toBeVisible()

    await page.goto('/#/workflow-validation/workflows')
    await expect(page.getByRole('heading', { name: 'Pass Rate and Test Volume' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Jira Issue Occurrences Over Time' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Jira Issue Frequency by RHOAI Version' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Run History' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Issues opened' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Existing issues' })).toBeVisible()

    await page.goto('/#/workflow-validation/runs')
    await expect(page.getByRole('option', { name: 'Error', exact: true })).toHaveCount(1)
    await expect(page.getByRole('option', { name: 'Failed or error' })).toHaveCount(1)
    await expect(page.getByRole('columnheader', { name: 'When' })).toHaveAttribute('aria-sort', 'descending')
    await page.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(page.getByRole('columnheader', { name: 'Test' })).toHaveAttribute('aria-sort', 'descending')

  })

  test('restores Customers report lists, profiles, searches, and filters with browser history', async ({ page }) => {
    const { registerInsightsReport } = require('../../server/insights-report')
    const serving = 'Model serving with a dedicated runtime and private network in a multi-tenant cluster'
    const nodes = [
      { id: 'customer:example', type: 'customer', label: 'Example customer' },
      { id: 'journey:example', type: 'journey', label: 'Model fine-tuning', persona: 'data_scientist',
        info: { persona: 'data_scientist', complexityLevel: 'High' } },
      { id: 'pattern:serving', type: 'pattern', label: serving, status: 'in_use', customerCount: 1 },
      { id: 'pattern:training', type: 'pattern', label: 'Model training', status: 'requested' }
    ]
    const edges = [{ source: 'customer:example', target: 'pattern:serving' }]
    let serveReport
    registerInsightsReport({ get(_path, _auth, handler) { serveReport = handler } }, {
      fetchImpl: async () => new Response(
        `<script>const GRAPH_DATA = ${JSON.stringify({ nodes, edges })};</script>`,
        { headers: { 'Content-Type': 'text/html' } }
      )
    })
    await page.route(url => url.pathname === '/api/modules/workflow-validation/insights-report', route => {
      const headers = {}
      return serveReport({}, {
        set(name, value) { headers[name] = value },
        type() { return this },
        send(body) { return route.fulfill({ contentType: 'text/html', headers, body }) }
      })
    })

    await page.setViewportSize({ width: 1060, height: 850 })
    await page.goto('/#/workflow-validation/activity')
    await page.locator('aside nav').getByRole('button', { name: 'Customers', exact: true }).click()
    const report = page.getByTitle('Workflow Validation Insights', { exact: true }).contentFrame()
    const heading = name => report.getByRole('heading', { name, exact: true })
    const openList = type => report.locator(`[data-type="${type}"]`).getByRole('button').press('Enter')
    const stepHistory = direction => page.evaluate(offset => window.history.go(offset), direction)
    const servingBadge = report.getByRole('button', { name: /Model serving/ }).locator('.status-badge')
    const expectUnclipped = async () => {
      await expect(servingBadge).toHaveText('in use')
      expect(await servingBadge.evaluate(element => {
        const badge = element.getBoundingClientRect()
        const row = element.closest('button').getBoundingClientRect()
        return badge.width > 0 && badge.left >= row.left && badge.right <= row.right
      })).toBe(true)
    }
    const expectReadable = async badges => {
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme })
        await expect.poll(() => badges.evaluateAll(elements => {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 1
          const context = canvas.getContext('2d', { willReadFrequently: true })
          function luminance(color) {
            context.fillStyle = color
            context.fillRect(0, 0, 1, 1)
            const pixel = context.getImageData(0, 0, 1, 1).data
            return [0.2126, 0.7152, 0.0722].reduce((total, weight, index) => {
              const channel = pixel[index] / 255
              const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
              return total + weight * linear
            }, 0)
          }
          const contrasts = elements.map(element => {
            const style = getComputedStyle(element)
            const foreground = luminance(style.color)
            const background = luminance(style.backgroundColor)
            return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
          })
          return contrasts.length ? Math.min(...contrasts) : 0
        })).toBeGreaterThanOrEqual(4.5)
      }
    }

    await report.getByRole('button', { name: 'Browse Customers', exact: true }).press('Enter')
    await expect(heading('All Customers (1)')).toBeVisible()
    await report.getByRole('button', { name: 'Example customer', exact: true }).press('Enter')
    await expect(heading('Example customer')).toBeFocused()
    await expectUnclipped()
    await openList('journey')
    await report.getByRole('button', { name: 'Model fine-tuning', exact: true }).press('Enter')
    await expect(heading('Model fine-tuning')).toBeVisible()
    const persona = report.locator('.type-badge.journey').filter({ hasText: 'data_scientist' })
    await expect(persona).toHaveCount(2)
    const complexity = report.locator('.info-brief .type-badge.high')
    await expect(complexity).toHaveText('High')
    await expectReadable(persona.or(complexity))

    await stepHistory(-1)
    await expect(heading('All Journeys (1)')).toBeFocused()
    await stepHistory(-1)
    await expect(heading('Example customer')).toBeVisible()
    await stepHistory(-1)
    await expect(heading('All Customers (1)')).toBeVisible()
    await stepHistory(1)
    await expect(heading('Example customer')).toBeVisible()

    await openList('pattern')
    await expectUnclipped()
    await expectReadable(report.locator('#typeListItems .status-badge'))
    const status = report.getByRole('combobox', { name: 'Status:' })
    await status.selectOption('in_use')
    await stepHistory(-1)
    await expect(heading('Example customer')).toBeVisible()
    await stepHistory(1)
    await expect(heading('All Patterns (1/2)')).toBeVisible()
    await expect(status).toHaveValue('in_use')
    await status.selectOption('')
    await stepHistory(-1)
    await expect(heading('Example customer')).toBeVisible()
    await stepHistory(1)
    await expect(heading('All Patterns (2)')).toBeVisible()
    await expect(status).toHaveValue('')

    await status.selectOption('in_use')
    await report.getByRole('button', { name: /Model serving/ }).press('Enter')
    await expect(heading(serving)).toBeVisible()
    await stepHistory(-1)
    await expect(heading('All Patterns (1/2)')).toBeVisible()
    await expect(status).toHaveValue('in_use')

    const search = report.getByPlaceholder('Search all entities...')
    await search.fill('serving')
    await expectUnclipped()
    await search.fill('fine-tuning')
    await stepHistory(-1)
    await expect(heading('Example customer')).toBeVisible()
    await stepHistory(1)
    await expect(search).toHaveValue('fine-tuning')
    await expect(heading('Search: "fine-tuning" (1 results)')).toBeVisible()
    await report.getByRole('button', { name: /Model fine-tuning/ }).press('Enter')
    await expect(heading('Model fine-tuning')).toBeVisible()
    await stepHistory(-1)
    await expect(search).toHaveValue('fine-tuning')
    await expect(heading('Search: "fine-tuning" (1 results)')).toBeVisible()
    await search.clear()
    await stepHistory(-1)
    await expect(heading('Example customer')).toBeVisible()
    await stepHistory(1)
    await expect(heading('All Patterns (1/2)')).toBeVisible()
    await expect(search).toHaveValue('')
    await expect(status).toHaveValue('in_use')
  })

  test('renders execution and workflow hidden routes from canonical identities', async ({ page }) => {
    const desktop = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/#/workflow-validation/run-detail?runKey=opaque-id')
    await expect(page.getByRole('heading', { name: 'Live workflow' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: 'Test Results' })).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText('This test is marked passed but with a failed task.')
    await expect(page.getByRole('button', { name: 'View test trend' })).toBeVisible()
    const metricCards = page.locator('.wv-metric-card')
    expect(await metricCards.count()).toBeGreaterThanOrEqual(4)
    for (const card of await metricCards.all()) {
      const { x, width, height } = await card.boundingBox()
      expect([width, height]).toEqual([88, 72])
      expect(x + width).toBeLessThanOrEqual(390)
    }
    await page.setViewportSize(desktop)
    await expect(page.getByRole('strong')).toHaveText('Rendered summary')
    await expect(page.getByRole('listitem')).toHaveText('List item')
    await page.getByText('Finding details').click()
    await expect(page.getByText('The failure occurred during automated cleanup.')).toBeVisible()
    await expect(page.getByText('Retry cleanup manually.')).toBeVisible()
    await expect(page.getByText('Hidden automation finding')).toHaveCount(0)
    await expect(page.getByText('Hidden precondition finding')).toHaveCount(0)

    await page.goto('/#/workflow-validation/workflow-history?workflow=live-workflow')
    await expect(page.getByRole('heading', { name: 'Live workflow' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: 'Test Trends' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Execution History' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Compare this test across runs' })).toBeVisible()
    await page.getByRole('row', { name: /PASS.*3\.6/ }).click()
    await expect(page).toHaveURL(/runKey=opaque-id/)
    await expect(page.getByRole('heading', { name: 'Live workflow' })).toBeVisible()

  })
})

test('restores a paged Catalog link and returns from a drill-down @workflow-validation', async ({ page }) => {
  const main = { branch: 'main', is_default_branch: true, synced_at: '2026-12-15T10:00:00Z', sync_status: 'ok' }
  const workflows = Array.from({ length: 27 }, (_, index) => ({
    workflow_id: `workflow-${index + 1}`, title: `Catalog workflow ${index + 1}`, suites: ['release_gate'], latest: null
  }))
  await page.route('**/api/modules/workflow-validation/catalog/**', route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/branches')) return route.fulfill({ json: { branches: [main] } })
    if (url.pathname.endsWith('/workflows')) {
      const offset = Number(url.searchParams.get('cursor')) || 0
      const selected = workflows.filter(row => row.title.includes(url.searchParams.get('search') || ''))
      return route.fulfill({ json: {
        head: main, counts: { defined: selected.length }, comparisons: [], versions: [], total: selected.length,
        entries: selected.slice(offset, offset + 25), nextCursor: offset + 25 < selected.length ? String(offset + 25) : null
      } })
    }
    return route.fulfill({ json: { entry: { ...workflows[25], branch: 'main' }, head: main } })
  })
  await page.goto('/#/workflow-validation/catalog?branch=main&cursor=25')
  const pages = page.getByRole('navigation', { name: 'Catalog pages' })
  await expect(pages).toContainText('Showing 26–27 of 27 workflows')
  await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await pages.getByRole('button', { name: 'Previous page' }).press('Enter')
  await expect(pages).toContainText('Showing 1–25 of 27 workflows')
  await pages.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('link', { name: 'Catalog workflow 26', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Catalog workflow 26', exact: true })).toBeVisible()
  await page.goBack()
  await expect(pages).toContainText('Showing 26–27 of 27 workflows')
  const search = page.getByRole('searchbox', { name: 'Search workflows' })
  await search.fill('Catalog workflow 26')
  await search.press('Enter')
  await expect(page.getByRole('link', { name: 'Catalog workflow 26', exact: true })).toBeVisible()
  await expect(pages).toHaveCount(0)
  await expect(page).not.toHaveURL(/cursor=25/)
})

test('catalog loads results below the filters and preserves the branch and verdict through a run drill-down @workflow-validation', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const branches = Promise.withResolvers()
  const mainResults = Promise.withResolvers()
  const releaseResults = Promise.withResolvers()
  const mainRequested = Promise.withResolvers()
  const definition = Promise.withResolvers()
  const findings = Promise.withResolvers()
  const main = { branch: 'main', is_default_branch: true, synced_at: '2026-12-15T10:00:00Z', sync_status: 'ok' }
  const release = { ...main, branch: 'rhoai-3.6', is_default_branch: false }
  const run = { execution_id: 'catalog-failed-run', verdict: 'FAIL', timestamp: '2026-12-14T10:00:00Z', duration_s: 12 }
  const example = {
    workflow_id: 'sample', title: 'Sample workflow', summary: 'Deploy a model and check its endpoint.',
    description: 'Validate the response from a sample model.', has_committed_plan: true,
    tasks_total: 2, plans_total: 1, primary_area: 'Model serving', suites: ['release_gate'], release_gate: true,
    requirements: ['GPU nodes'],
    tasks: [
      { plan: 'Inference', ordinal: '01', title: 'Deploy the model', summary: 'Select the sample model.', role: 'Developer' },
      { plan: 'Inference', ordinal: '02', title: 'Check the endpoint', summary: 'Send a sample request.' }
    ]
  }
  await page.route('**/api/modules/workflow-validation/catalog/**', async route => {
    const url = new URL(route.request().url())
    const branch = url.searchParams.get('branch') || 'main'
    if (url.pathname.endsWith('/branches')) {
      await branches.promise
      return route.fulfill({ json: { branches: [main, release] } })
    }
    if (url.pathname.endsWith('/workflows')) {
      if (branch === 'main') mainRequested.resolve()
      await (branch === 'main' ? mainResults.promise : releaseResults.promise)
      const row = { ...example, branch, latest: branch === 'main' ? run : null, comparison: 'Definition changed' }
      return route.fulfill({ json: {
        entries: [row], head: branch === 'main' ? main : release,
        counts: { defined: 1, recorded: branch === 'main' ? 1 : 0, failed: branch === 'main' ? 1 : 0,
          historyFailed: branch === 'main' ? 1 : 0, noRun: branch === 'main' ? 0 : 1 },
        versions: [branch === 'main' ? '3.6.0' : '3.5.0'], total: 1, resultsAvailable: true, comparisons: []
      } })
    }
    if (url.pathname.endsWith('/runs')) return route.fulfill({ json: { entries: [run], total: 1 } })
    if (url.pathname.endsWith('/findings')) {
      await findings.promise
      return route.fulfill({ json: { entries: [{
        root_cause_id: 'example-finding', action: 'FILED', bug_key: 'DEMO-42',
        summary: 'Sample inference response was incomplete', execution_id: run.execution_id
      }], total: 1 } })
    }
    await definition.promise
    return route.fulfill({ json: { entry: { ...example, branch: 'main' }, head: main } })
  })
  await page.route('**/api/modules/workflow-validation/runs/catalog-failed-run', route =>
    route.fulfill({ json: { run: { ...run, workflow: 'sample' }, tasks: [], bugs: [] } }))
  const catalog = page.getByTestId('workflow-results')
  const progress = page.getByRole('progressbar', { name: 'Loading workflow catalog…' })
  const row = page.getByRole('row').filter({ hasText: 'Sample workflow' })
  const branchPicker = page.getByLabel('Specs branch')
  const versionPicker = page.getByLabel('Tested RHOAI version')
  try {
    await page.goto('/#/workflow-validation/catalog')
    await expect(progress).toBeVisible()
    await expect(catalog).toHaveCSS('filter', /blur\(/)
    await expect(catalog).toHaveAttribute('inert', '')
    await expect(branchPicker).toBeDisabled()
    await expect(branchPicker.locator('option')).toHaveText('Loading branches…')
    await expect(versionPicker).toBeDisabled()
    await expect(page.getByRole('searchbox', { name: 'Search workflows' })).toBeEnabled()
    await expect(page.getByLabel('Run history window')).toBeEnabled()
    await expect(catalog.locator('select')).toHaveCount(0)
    const initialBar = await progress.elementHandle()

    branches.resolve()
    await mainRequested.promise
    await expect(branchPicker).toHaveValue('main')
    await expect(branchPicker).toBeEnabled()
    await expect(versionPicker).toBeDisabled()
    await expect(catalog).toHaveAttribute('aria-busy', 'true')
    await expect(progress).toBeVisible()
    expect(await initialBar.evaluate(element => element.isConnected)).toBe(true)

    mainResults.resolve()
    await expect(row.getByText('FAIL', { exact: true })).toBeVisible()
    await expect(row.getByText('GPU nodes', { exact: true })).toBeVisible()
    await expect(catalog).toHaveAttribute('aria-busy', 'false')
    await expect(progress).toHaveCount(0)
    await expect(versionPicker).toBeEnabled()
    await expect(versionPicker.getByRole('option', { name: '3.6.0' })).toHaveCount(1)

    const diagramToggle = page.getByText('Test suite structure', { exact: true })
    const diagram = page.getByAltText('A test suite contains four example workflows. Each workflow contains four tasks.')
    await expect(diagram).toBeHidden()
    await diagramToggle.click()
    await expect(diagram).toBeVisible()
    await expect.poll(() => diagram.evaluate(image => image.naturalWidth)).toBe(2720)
    const layout = await diagram.evaluate(image => {
      const panel = image.closest('details')
      const imageBounds = image.getBoundingClientRect()
      const panelBounds = panel.getBoundingClientRect()
      return {
        imageWidth: imageBounds.width,
        panelWidth: panel.clientWidth,
        centerOffset: (imageBounds.left + imageBounds.right - panelBounds.left - panelBounds.right) / 2,
        aspectRatio: imageBounds.width / imageBounds.height
      }
    })
    expect(layout.imageWidth).toBeCloseTo(layout.panelWidth, 0)
    expect(layout.centerOffset).toBeCloseTo(0, 0)
    expect(layout.aspectRatio).toBeCloseTo(2720 / 1530)
    await diagramToggle.press('Enter')
    await expect(diagram).toBeHidden()

    await branchPicker.selectOption('rhoai-3.6')
    await expect(branchPicker).toBeEnabled()
    await expect(versionPicker).toBeDisabled()
    await expect(versionPicker.getByRole('option', { name: '3.6.0' })).toHaveCount(0)
    await expect(catalog).toHaveAttribute('inert', '')
    await expect(progress).toBeVisible()
    await expect(catalog.locator('tbody')).toContainText('Sample workflow')
    releaseResults.resolve()
    await expect(row.getByText('No recorded run', { exact: true })).toBeVisible()
    await expect(versionPicker).toBeEnabled()
    await expect(versionPicker.getByRole('option', { name: '3.5.0' })).toHaveCount(1)
    await expect(catalog).toHaveCSS('filter', 'none')
    await page.getByLabel('Compare with main').check()
    await expect(row.getByText('Definition changed', { exact: true })).toBeVisible()
  } finally {
    branches.resolve()
    mainResults.resolve()
    releaseResults.resolve()
  }
  try {
    await branchPicker.selectOption('main')
    await row.getByRole('link', { name: 'Sample workflow' }).click()
    const workflowProgress = page.getByRole('progressbar', { name: 'Loading workflow…' })
    await expect(workflowProgress).toBeVisible()
    await expect(page.getByRole('link', { name: 'Workflow Catalog', exact: false }).last()).toBeVisible()
    definition.resolve()
    await expect(page.getByRole('heading', { name: 'Sample workflow' })).toBeVisible()
    await expect(workflowProgress).toHaveCount(0)
    await expect(page.getByText('01 · Deploy the model', { exact: true })).toBeVisible()
    await expect(page.getByText('Requirements', { exact: true })).toHaveCount(0)
    await expect(page.getByText('GPU nodes', { exact: true })).toHaveCount(0)
    const info = page.locator('dl').filter({ has: page.getByText('Suites', { exact: true }) })
    await expect(info.getByText('Release Gate', { exact: true })).toBeVisible()
    await expect(info.getByText('Release gate', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Findings' }).click()
    const findingsProgress = page.getByRole('progressbar', { name: 'Loading findings…' })
    await expect(findingsProgress).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run history' })).toBeEnabled()
    findings.resolve()
    await expect(page.getByRole('heading', { name: 'Filed by this workflow' })).toBeVisible()
    await expect(findingsProgress).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'DEMO-42', exact: true })).toHaveAttribute('href', 'https://redhat.atlassian.net/browse/DEMO-42')

    await page.getByRole('button', { name: 'Run history' }).click()
    await page.getByRole('table').getByRole('link').click()
    await expect(page.getByText('FAIL', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Back to workflow catalog' }).click()
    await expect(page.getByRole('heading', { name: 'Sample workflow' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run history' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    definition.resolve()
    findings.resolve()
  }
})

test('catalog search keeps focus while branch options and results load @workflow-validation', async ({ page }) => {
  await page.clock.install()
  const branches = Promise.withResolvers()
  const partialResults = Promise.withResolvers()
  const fullResults = Promise.withResolvers()
  let branchRequests = 0
  const main = { branch: 'main', is_default_branch: true, synced_at: '2026-12-15T10:00:00Z', sync_status: 'ok' }
  await page.route('**/api/modules/workflow-validation/catalog/branches', async route => {
    branchRequests += 1
    await branches.promise
    return route.fulfill({ json: { branches: [main] } })
  })
  await page.route('**/api/modules/workflow-validation/catalog/workflows?**', async route => {
    const query = new URL(route.request().url()).searchParams.get('search') || ''
    if (query === 'ara') await partialResults.promise
    if (query === 'aramco') await fullResults.promise
    const title = query === 'aramco' ? 'Aramco guardrails' : 'Earlier search response'
    return route.fulfill({ json: {
      entries: [{ workflow_id: 'example', title }], head: main,
      counts: { defined: 1, recorded: 0, failed: 0, noRun: 1 },
      versions: [], total: 1, resultsAvailable: true, comparisons: []
    } })
  })
  const search = page.getByRole('searchbox', { name: 'Search workflows' })
  const results = page.getByTestId('workflow-results')
  const progress = page.getByRole('progressbar', { name: 'Loading workflow catalog…' })
  try {
    await page.goto('/#/workflow-validation/catalog')
    await expect(progress).toBeVisible()
    await search.pressSequentially('ara')
    await page.clock.runFor(400)
    await expect(page).not.toHaveURL(/search=ara/)
    await search.press('Enter')
    await expect(page).toHaveURL(/[?&]search=ara(?:&|$)/)
    await expect(search).toBeFocused()

    const partialRequest = page.waitForRequest(request => request.url().includes('/workflows?') &&
      new URL(request.url()).searchParams.get('search') === 'ara')
    branches.resolve()
    await partialRequest
    expect(branchRequests).toBe(1)
    await expect(results).toHaveCSS('filter', /blur\(/)
    await expect(progress).toBeVisible()
    await expect(search).toBeFocused()
    await search.pressSequentially('mco')
    await expect(search).toHaveValue('aramco')
    await page.clock.runFor(400)
    await expect(page).toHaveURL(/[?&]search=ara(?:&|$)/)
    await search.press('Enter')
    await expect(page).toHaveURL(/[?&]search=aramco(?:&|$)/)
    await expect(search).toBeFocused()

    fullResults.resolve()
    await expect(page.getByRole('link', { name: 'Aramco guardrails' })).toBeVisible()
    partialResults.resolve()
    await expect(page.getByRole('link', { name: 'Earlier search response' })).toHaveCount(0)
    await expect(search).toBeFocused()
    await expect(progress).toHaveCount(0)
  } finally {
    branches.resolve()
    partialResults.resolve()
    fullResults.resolve()
  }
})

test('catalog defaults to external suites and finds a failure older than the latest pass @workflow-validation', async ({ page }) => {
  const main = { branch: 'main', is_default_branch: true, synced_at: '2026-12-15T10:00:00Z', sync_status: 'ok' }
  const failed = { execution_id: 'older-failure', verdict: 'FAIL', timestamp: '2026-12-13T10:00:00Z' }
  const passed = { execution_id: 'latest-pass', verdict: 'PASS', timestamp: '2026-12-14T10:00:00Z' }
  const entries = [
    { workflow_id: 'guardrails', title: 'MaaS guardrails', primary_area: 'Model serving', suites: ['aramco', 'regression'], latest: null, lastFailure: null },
    { workflow_id: 'storage', title: 'Connect storage', primary_area: 'Storage', areas: ['Model serving'], suites: ['aramco', 'release_gate'], latest: passed, lastFailure: failed },
    { workflow_id: 'gated', title: 'Release workflow', primary_area: 'Platform', suites: ['release_gate'], latest: passed, lastFailure: null },
    { workflow_id: 'internal', title: 'Internal regression', suites: ['regression'], latest: null, lastFailure: null }
  ]
  const requests = []
  await page.route('**/api/modules/workflow-validation/catalog/**', route => {
    const url = new URL(route.request().url())
    const external = url.searchParams.get('externalOnly') === 'true'
    const suite = url.searchParams.get('suite')
    if (url.pathname.endsWith('/branches')) return route.fulfill({ json: { branches: [main] } })
    if (url.pathname.endsWith('/workflows')) {
      requests.push(url.searchParams)
      const search = url.searchParams.get('search') || ''
      const area = url.searchParams.get('area')
      const suites = suite ? [suite] : external ? ['aramco', 'release_gate'] : []
      const scoped = entries.filter(entry => (!suites.length || entry.suites.some(value => suites.includes(value))) &&
        (!area || entry.primary_area === area || entry.areas?.includes(area)) && entry.title.toLowerCase().includes(search.toLowerCase()))
      const historyFailed = scoped.filter(entry => entry.lastFailure)
      const visible = url.searchParams.get('state') === 'historyFailed' ? historyFailed : scoped
      if (url.searchParams.get('sort') === 'workflow') {
        const direction = url.searchParams.get('direction') === 'desc' ? -1 : 1
        visible.sort((a, b) => a.title.localeCompare(b.title) * direction)
      }
      return route.fulfill({ json: {
        entries: visible.map(entry => ({ ...entry, suites: external ? entry.suites.filter(value => value !== 'regression') : entry.suites })),
        head: main, counts: { defined: scoped.length, recorded: scoped.filter(entry => entry.latest).length,
          failed: 0, noRun: scoped.filter(entry => !entry.latest).length, historyFailed: historyFailed.length },
        suites: ['aramco', 'regression', 'release_gate'], areas: ['Model serving', 'Platform', 'Storage'], versions: ['3.6.0'],
        total: visible.length, resultsAvailable: true, comparisons: []
      } })
    }
    if (url.pathname.endsWith('/runs')) {
      requests.push(url.searchParams)
      return route.fulfill({ json: { entries: [passed, failed], total: 2 } })
    }
    const entry = entries.find(item => url.pathname.endsWith('/' + item.workflow_id))
    return route.fulfill({ json: { entry: { ...entry, branch: 'main' } } })
  })
  await page.route('**/api/modules/workflow-validation/runs/older-failure', route =>
    route.fulfill({ json: { run: { ...failed, workflow: 'storage' }, tasks: [], bugs: [] } }))

  await page.goto('/#/workflow-validation/catalog')
  const moreFilters = page.getByText('More filters', { exact: true })
  const internal = page.getByLabel('Display internal suites', { exact: true })
  const suites = page.getByRole('combobox', { name: 'Test suite', exact: true })
  const areas = page.getByRole('combobox', { name: 'Component', exact: true })
  const search = page.getByRole('searchbox', { name: 'Search workflows' })
  const storage = page.getByRole('row').filter({ hasText: 'Connect storage' })
  await expect(internal).toBeHidden()
  await moreFilters.click()
  await expect(internal).toBeVisible()
  await expect(internal).not.toBeChecked()
  await moreFilters.click()
  await expect(suites.locator('option')).toHaveText(['All suites', 'Aramco', 'Release Gate'])
  await expect(page.getByRole('link', { name: 'Internal regression' })).toHaveCount(0)

  await suites.selectOption('aramco')
  await expect(areas.locator('option')).toHaveText(['All components', 'Model serving', 'Platform', 'Storage'])
  await areas.selectOption('Model serving')
  const workflowColumn = page.getByRole('columnheader', { name: 'Workflow', exact: true })
  const firstWorkflow = page.getByRole('table').locator('tbody tr').first()
  await workflowColumn.getByRole('button').click()
  await expect(workflowColumn).toHaveAttribute('aria-sort', 'descending')
  await expect(firstWorkflow).toContainText('MaaS guardrails')
  await page.reload()
  await expect(areas).toHaveValue('Model serving')
  await expect(workflowColumn).toHaveAttribute('aria-sort', 'descending')
  await workflowColumn.getByRole('button').click()
  await expect(firstWorkflow).toContainText('Connect storage')
  await areas.selectOption('')
  await expect(storage).toContainText('Test suites: Aramco, Release Gate')
  await expect(page.getByRole('link', { name: 'Release workflow' })).toHaveCount(0)
  await search.fill('guardrails')
  await search.press('Enter')
  await expect(page.getByRole('row').filter({ hasText: 'MaaS guardrails' })).toContainText('No recorded run')
  await expect(storage).toHaveCount(0)
  await page.getByRole('link', { name: 'MaaS guardrails' }).click()
  await expect(page.getByRole('heading', { name: 'MaaS guardrails' })).toBeVisible()
  await expect(page.getByText('Suites', { exact: true }).locator('..').locator('dd')).toHaveText('Aramco')
  await page.getByRole('link', { name: 'Workflow Catalog', exact: false }).last().click()
  await expect(suites).toHaveValue('aramco')
  await expect(search).toHaveValue('guardrails')
  await expect(internal).toBeHidden()
  await moreFilters.click()
  await expect(internal).toBeVisible()
  await expect(internal).not.toBeChecked()
  await moreFilters.click()
  await page.reload()
  await expect(suites).toHaveValue('aramco')
  await expect(search).toHaveValue('guardrails')

  await search.fill('')
  await search.press('Enter')
  await page.getByRole('button', { name: /1 Failed or errored in run history/ }).click()
  await expect(storage.getByText('PASS', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'MaaS guardrails' })).toHaveCount(0)
  await storage.getByRole('link', { name: 'Last failure or error' }).click()
  await expect(page.getByText('FAIL', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Back to workflow catalog' }).click()
  await expect(page.getByRole('button', { name: 'Run history' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('table').getByText('FAIL', { exact: true })).toBeVisible()
  expect(requests.at(-1).get('suite')).toBe('aramco')
  expect(requests.at(-1).get('externalOnly')).toBe('true')

  await page.getByRole('link', { name: 'Workflow Catalog', exact: false }).last().click()
  await expect(suites).toHaveValue('aramco')
  await moreFilters.click()
  await internal.check()
  await moreFilters.click()
  await expect(suites.locator('option')).toHaveText(['All suites', 'Aramco', 'Regression', 'Release Gate'])
  await page.getByRole('button', { name: /1 Failed or errored in run history/ }).click()
  await page.getByRole('link', { name: 'MaaS guardrails' }).click()
  await expect(page.getByText('Suites', { exact: true }).locator('..').locator('dd')).toHaveText('Aramco, Regression')
  await page.getByRole('link', { name: 'Workflow Catalog', exact: false }).last().click()
  await suites.selectOption('regression')
  await moreFilters.click()
  await internal.uncheck()
  await moreFilters.click()
  await expect(suites).toHaveValue('')
  await expect(suites.locator('option')).toHaveText(['All suites', 'Aramco', 'Release Gate'])
})
