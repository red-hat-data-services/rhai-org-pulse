import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import OverviewView from '../../client/views/OverviewView.vue'
import FilterBar from '../../client/components/FilterBar.vue'
import RunsView from '../../client/views/RunsView.vue'
import { resetCostVisibility } from '../../client/composables/useCostVisibility'
import { filters, resetFilters } from '../../client/composables/useWorkflowValidation'
import { apiRequest } from '@shared/client/services/api'

const mockOverview = {
  runs: {
    total: 100, passRate: 0.69, passed: 65, failed: 29,
    tasksTotal: 200, tasksPassed: 180, tasksFailed: 20,
    aiCost: 1180.6, infraCost: 9615.34, avgDuration: 3600, suiteDuration: 5400,
    turns: 5000, workflows: 18, versions: 1, version: '3.6.0-ea.1',
    rhodsOperatorDigest: 'a6b5eb9cba3d340e7ffa7ab4864bf4c996b5345e3706bc47f6a9b775931292b3'
  },
  bugs: { total: 27, opened: 16, distinctJira: 18 }
}

const mockCharts = {
  overTime: [{ date: '2026-08-04', total: 5, pass: 3, fail: 2 }],
  byVersion: [{ version: '3.5.18', runs: 17, passRate: 0.82 }],
  byWorkflow: [{ workflow: 'fraud_detection', runs: 3, passRate: 0.33, aiCost: 55.5, avgDuration: 8600, bugs: 4 }],
  bugsByCategory: [{ category: 'ENVIRONMENT', count: 11 }],
  bugsByAction: [{ action: 'FILED', count: 16 }],
  newProductBugs: [{
    id: 'rca-1', bug_key: 'RHOAIENG-123', jira_url: 'https://issues.example/RHOAIENG-123',
    category: 'PRODUCT_BUG', action: 'FILED', opened: true,
    error_summary: 'Deployment failed during validation', workflow: 'fraud_detection',
    rhoai_version: '3.5.18', timestamp: '2026-08-04T20:03:06.825Z'
  }, {
    id: 'rca-rfe', bug_key: 'RHAIRFE-123', jira_url: 'https://issues.example/RHAIRFE-123',
    category: 'FEATURE_REQUEST', action: 'FILED', opened: true,
    error_summary: 'Requested workflow enhancement', workflow: 'fraud_detection',
    rhoai_version: '3.5.18', timestamp: '2026-08-04T20:03:06.825Z'
  }],
  knownProductBugs: [{
    id: 'rca-2', bug_key: 'RHOAIENG-789', jira_url: 'https://issues.example/RHOAIENG-789',
    category: 'PRODUCT_BUG', action: 'EXISTING', opened: false,
    error_summary: 'Previously reported defect encountered', workflow: 'known_defect'
  }],
  tests: [{
    id: 'failed-1', execution_id: 'failed-1', workflow_label: 'Fraud Detection Test', verdict: 'FAIL',
    telemetry_origin: 'gitlab-mr',
    rhoai_version: '3.5.18', tasks_passed: 7, tasks_failed: 2, tasks_total: 9,
    timestamp: '2026-08-04T20:03:06.825Z',
    duration_s: 125,
    productBugs: [{
      id: 'issue-1', category: 'PRODUCT_BUG', action: 'FILED', opened: true,
      bug_key: 'RHOAIENG-456', jira_url: 'https://issues.example/RHOAIENG-456'
    }, {
      id: 'issue-rfe', category: 'FEATURE_REQUEST', action: 'FILED', opened: true,
      bug_key: 'RHAIRFE-123', jira_url: 'https://issues.example/RHAIRFE-123'
    }]
  }, {
    id: 'failed-2', execution_id: 'failed-2', workflow_label: 'Known Product Defect', verdict: 'FAIL',
    tasks_passed: 3, tasks_failed: 1, timestamp: '2026-08-04T19:03:06.825Z',
    productBugs: [{
      id: 'issue-2', category: 'PRODUCT_BUG', action: 'EXISTING', opened: false,
      bug_key: 'RHOAIENG-789', jira_url: 'https://issues.example/RHOAIENG-789'
    }]
  }, {
    id: 'failed-3', execution_id: 'failed-3', workflow_label: 'Environment Failure', verdict: 'FAIL',
    tasks_passed: 0, tasks_failed: 1, timestamp: '2026-08-04T18:03:06.825Z',
    productBugs: [{
      id: 'non-product-1', category: 'ENVIRONMENT', action: 'FILED', opened: true,
      bug_key: 'AIPCC-123', jira_url: 'https://issues.example/AIPCC-123'
    }]
  }, {
    id: 'failed-4', execution_id: 'failed-4', workflow_label: 'Unlinked Product Defect', verdict: 'FAIL',
    tasks_passed: 1, tasks_failed: 1, timestamp: '2026-08-04T17:03:06.825Z',
    productBugs: [{ id: 'issue-3', category: 'PRODUCT_BUG', action: 'NONE', opened: false }]
  }, {
    id: '3.5.18/1/fraud_detection/fraud-detection-tutorial',
    workflow_label: 'fraud_detection / fraud-detection-tutorial',
    rhoai_version: '3.5.18', verdict: 'FAIL',
    tasks_passed: 2, tasks_failed: 7, cost_usd: 1.94,
    timestamp: '2026-08-04T20:03:06.825Z',
    productBugs: [{
      id: 'issue-4', category: 'PRODUCT_BUG', action: 'EXISTING', opened: false,
      bug_key: 'RHOAIENG-999', jira_url: 'https://issues.example/RHOAIENG-999'
    }]
  }]
}

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn((path) => {
    if (path.includes('/overview')) return Promise.resolve(mockOverview)
    if (path.includes('/charts')) return Promise.resolve(mockCharts)
    if (path.includes('/runs')) return Promise.resolve({ total: 0, runs: [], nextCursor: null })
    if (path.includes('/test-suites/')) return Promise.resolve({ suite: 'productization', invocationId: path.split('/').at(-1), rhoaiVersion: null })
    if (path.includes('/test-suites') && path.includes('version=3.5.0')) return Promise.resolve({ rows: [{
      suite: 'legacy-validation', invocationId: 'legacy-invocation', timestamp: '2026-08-15T12:00:00Z',
      rhoaiVersion: '3.5.0'
    }] })
    if (path.includes('/test-suites')) return Promise.resolve({ rows: [{
      suite: 'productization', invocationId: 'invocation-2', timestamp: '2026-09-15T12:00:00Z',
      rhoaiVersion: '3.6.0', rhodsOperatorDigest: 'sha256:abcdef123456'
    }, {
      suite: 'productization', invocationId: 'invocation-1', timestamp: '2026-09-14T12:00:00Z'
    }] })
    if (path.includes('/filters')) return Promise.resolve({
      versions: [{ value: '3.6.0', count: 20 }],
      providers: [], models: [], workflows: [],
      testSuites: [{ value: 'productization', count: 20 }]
    })
    return Promise.resolve({})
  })
}))

describe('Workflow Validation OverviewView', () => {
  let wrapper
  let moduleNav

  beforeEach(async () => {
    vi.clearAllMocks()
    resetCostVisibility()
    filters.verdict = 'FAIL'
    filters.q = 'stale detail search'
    filters.version = '3.6.0'
    filters.testSuite = 'productization'
    filters.invocationId = 'invocation-2'
    moduleNav = { navigateTo: vi.fn(), updateParams: vi.fn(), params: { value: {} } }
    wrapper = mount(OverviewView, {
      global: {
        provide: {
          moduleNav
        },
        stubs: {
          FilterBar: {
            template: '<div />',
            emits: ['ready'],
            mounted() { this.$emit('ready') }
          }
        }
      }
    })
    await vi.dynamicImportSettled?.()
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
  })

  afterEach(() => {
    filters.verdict = ''
    filters.q = ''
    filters.testSuite = ''
    filters.invocationId = ''
    wrapper.unmount()
  })

  it('renders the module heading', () => {
    expect(wrapper.text()).toContain('Workflow Validation')
  })

  it('counts recorded outcomes independently of Jira findings', () => {
    const text = wrapper.text()
    const summary = wrapper.get('section[aria-labelledby="recorded-workflows-heading"]')
    expect(summary.get('[role="img"]').attributes('aria-label'))
      .toBe('5 recorded results. Passed 0, Failed 5. Recorded pass rate 0%.')
    expect(summary.get('figcaption').text()).toContain('0 of 5 recorded results')
    expect(summary.findAll('dd').map(count => count.text())).toEqual(['0', '5'])
    expect(text).toContain('3.6.0-ea.1')
    expect(text).toContain('a6b5eb9c')
    expect(text).toContain('Issues Opened')
    expect(text).toContain('Existing Issues Encountered')
    expect(text).not.toContain('Total Test Time')
    expect(text).not.toContain('Product Bug Occurrences')
    expect(text).not.toContain('Tasks Passed')
    expect(text).not.toContain('distinct linked issues')
  })

  it('renders every test result with Jira issue context and hides task outcomes', () => {
    expect(wrapper.text()).toContain('Test Results')
    expect(wrapper.text()).toContain('Fraud Detection Test')
    expect(wrapper.text()).toContain('Origin: gitlab-mr')
    expect(wrapper.text()).not.toContain('7 tasks passed')
    expect(wrapper.text()).not.toContain('2 tasks failed')
    expect(wrapper.text()).not.toContain('Duration')
    expect(wrapper.text()).toContain('RHOAIENG-456 — New product bug opened.')
    expect(wrapper.text()).toContain('RHAIRFE-123 — New feature request opened.')
    expect(wrapper.get('a[href="https://issues.example/RHOAIENG-456"]').text()).toBe('RHOAIENG-456')
    expect(wrapper.text()).toContain('RHOAIENG-789 — Pre-existing product bug detected.')
    expect(wrapper.findAll('[role="img"][aria-label="No Jira-linked issue recorded."]')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Environmental failure detected. No product or UX issue detected.')
    expect(wrapper.text()).not.toContain('AIPCC-123')
    expect(wrapper.text()).not.toContain('Existing product bug detected. Jira ID missing.')
    expect(wrapper.text()).not.toContain('Most Frequently Failing Tasks')
  })

  it('explains each Jira issue state with a tooltip', () => {
    const tooltips = wrapper.findAll('[title]').map((node) => node.attributes('title'))
    expect(tooltips).toContain('A new product bug was detected. RHOAIENG-456 has been opened.')
    expect(tooltips).toContain('A new feature request was detected. RHAIRFE-123 has been opened.')
    expect(tooltips).toContain('The test encountered an already reported product bug. No new issue was opened.')
    expect(tooltips).not.toContain('A Jira issue exists for this product bug, but its ID is missing from Org Pulse. This may indicate a data import problem or a problem publishing the telemetry.')
    expect(tooltips).toContain('The test failed or was terminated without a Jira-linked issue recorded.')
  })

  it('separates newly opened and existing Jira issues with clear explanations', () => {
    expect(wrapper.text()).toContain('New Jira Issues Opened')
    expect(wrapper.text()).toContain('Jira issues first opened during this test run.')
    expect(wrapper.text()).toContain('RHOAIENG-123')
    expect(wrapper.text()).toContain('RHAIRFE-123')
    expect(wrapper.text()).toContain('Existing Jira Issues Encountered')
    expect(wrapper.text()).toContain('Previously reported Jira issues encountered again during this test run; no new issue was opened.')
    expect(wrapper.text()).toContain('RHOAIENG-789')
    expect(wrapper.text()).not.toContain('Root Causes by Category')
  })

  it('uses one complete suite-execution test table', () => {
    expect(wrapper.text()).toContain('fraud_detection')
    expect(wrapper.text()).toContain('RHOAIENG-999 — Pre-existing product bug detected.')
    expect(wrapper.text()).not.toContain('Recent Tests')
    expect(wrapper.text()).not.toContain('Failed Tests')
  })

  it('loads dashboard tests through the charts endpoint', () => {
    expect(apiRequest.mock.calls.some(([path]) => path.includes('/charts'))).toBe(true)
    expect(apiRequest.mock.calls.some(([path]) => path.includes('/runs'))).toBe(false)
  })

  it('always requests dashboard data without a verdict filter', () => {
    const dashboardRequests = apiRequest.mock.calls
      .map(([path]) => path)
      .filter((path) => path.includes('/overview') || path.includes('/charts'))
    expect(dashboardRequests).toHaveLength(2)
    expect(dashboardRequests.every((path) => !path.includes('verdict=') && !path.includes('q='))).toBe(true)
  })

  it('can hide dashboard-only filter controls', async () => {
    const filter = mount(FilterBar, { props: { showVerdict: false, showSearch: false } })
    await vi.dynamicImportSettled?.()
    expect(filter.find('select[aria-label="Verdict"]').exists()).toBe(false)
    expect(filter.find('input[type="text"]').exists()).toBe(false)
    filter.unmount()
  })

  it('selects the latest concrete test run and replaces date controls', async () => {
    filters.version = ''
    filters.testSuite = ''
    filters.invocationId = ''
    const filter = mount(FilterBar, { props: { showTestSuite: true, suiteExecutionOnly: true } })
    await vi.dynamicImportSettled?.()
    await filter.vm.$nextTick()

    await vi.waitFor(() => expect(filters.invocationId).toBe('invocation-2'))
    expect(filters.version).toBe('3.6.0')
    expect(filter.get('select[aria-label="Test Suite"]').element.value).toBe('productization')
    expect(filters.invocationId).toBe('invocation-2')
    expect(filter.get('select[aria-label="Test Run"]').text()).toContain('Sep 15, 2026')
    expect(filter.find('select[aria-label="Date range"]').exists()).toBe(false)
    expect(filter.get('button').text()).toBe('Latest')
    expect(apiRequest.mock.calls.some(([path]) => path.includes('/test-suites?version=3.6.0'))).toBe(true)
    filter.unmount()
  })

  it('returns to the latest release and test run after browsing older data', async () => {
    filters.version = '3.5.0'
    filters.testSuite = 'productization'
    filters.invocationId = 'invocation-1'
    const filter = mount(FilterBar, { props: { showTestSuite: true, suiteExecutionOnly: true } })
    await vi.dynamicImportSettled?.()
    await filter.vm.$nextTick()

    await vi.waitFor(() => expect(filters.testSuite).toBe('legacy-validation'))
    expect(filter.get('select[aria-label="Test Suite"]').text()).toContain('Legacy Validation')
    expect(filter.get('select[aria-label="Test Suite"]').text()).not.toContain('Productization')

    await filter.get('button').trigger('click')
    await vi.waitFor(() => expect(filters.invocationId).toBe('invocation-2'))

    expect(filters.version).toBe('3.6.0')
    expect(filters.testSuite).toBe('productization')
    expect(filter.emitted('change')).toHaveLength(1)
    filter.unmount()
  })

  it('scopes dashboard requests to one test run without date bounds', async () => {
    filters.testSuite = 'productization'
    filters.invocationId = 'invocation-2'
    await wrapper.vm.loadAll()

    const dashboardRequests = apiRequest.mock.calls
      .map(([path]) => path)
      .filter((path) => path.includes('/overview') || path.includes('/charts'))
      .slice(-2)
    expect(dashboardRequests.every((path) => path.includes('testSuite=productization'))).toBe(true)
    expect(dashboardRequests.every((path) => path.includes('invocationId=invocation-2'))).toBe(true)
    expect(dashboardRequests.every((path) => !path.includes('dateFrom=') && !path.includes('dateTo='))).toBe(true)
  })

  it('applies a navigated verdict on the tests detail page', async () => {
    filters.verdict = 'PASS'
    const testsView = mount(RunsView, {
      global: {
        provide: { moduleNav: { navigateTo: vi.fn(), params: { value: { verdict: 'FAIL' } } } },
        stubs: { FilterBar: true }
      }
    })
    await vi.dynamicImportSettled?.()
    await testsView.vm.$nextTick()
    expect(filters.verdict).toBe('FAIL')
    expect(apiRequest.mock.calls.some(([path]) => path.includes('/runs') && path.includes('verdict=FAIL'))).toBe(true)
    testsView.unmount()
  })

  it('toggles costs each time iddqd is typed', async () => {
    expect(wrapper.text()).not.toContain('AI Cost')
    expect(wrapper.text()).not.toContain('Infra Cost')
    expect(wrapper.text()).not.toContain('$1.94')

    for (const key of 'iddqd') window.dispatchEvent(new KeyboardEvent('keydown', { key }))
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('AI Cost')
    expect(wrapper.text()).toContain('Infra Cost')
    expect(wrapper.text()).toContain('$1.94')

    for (const key of 'iddqd') window.dispatchEvent(new KeyboardEvent('keydown', { key }))
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('AI Cost')
    expect(wrapper.text()).not.toContain('Infra Cost')
    expect(wrapper.text()).not.toContain('$1.94')
  })
})

describe('Dashboard navigation from Recent Runs', () => {
  let wrapper
  let nav
  beforeEach(() => {
    vi.clearAllMocks()
    resetFilters()
    nav = { navigateTo: vi.fn(), updateParams: vi.fn(), params: ref({
      exactRun: '1', testSuite: 'productization', invocationId: 'selected-run', version: '',
      datePreset: 'all', dateFrom: '', dateTo: ''
    }) }
  })
  afterEach(() => wrapper?.unmount())

  it.each(['', '3.6'])('loads all versions in an exact run when the link version is %j', async (version) => {
    nav.params.value.version = version
    filters.version = 'stale-version'
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    const requests = apiRequest.mock.calls.map(([path]) => path).filter(path => /\/(overview|charts)/.test(path))
    expect(requests).toHaveLength(2)
    for (const path of requests) {
      const params = new URL(path, 'http://localhost').searchParams
      expect(params.get('testSuite')).toBe('productization')
      expect(params.get('invocationId')).toBe('selected-run')
      for (const key of ['version', 'dateFrom', 'dateTo', 'verdict', 'q']) expect(params.has(key)).toBe(false)
    }
    expect(wrapper.findComponent(FilterBar).exists()).toBe(false)
    expect(nav.updateParams).not.toHaveBeenCalled()
    expect(wrapper.get('a[href="#/workflow-validation/recent-runs"]').text()).toBe('Recent Runs')
  })

  it('distinguishes recorded results from the planned workflow coverage', async () => {
    const run = { suite: 'productization', invocationId: 'selected-run', rhoaiVersion: '3.6', suiteRun: true, suiteName: 'release-gate',
      workflowsExpected: 30, workflowsRan: 28, workflowsMissing: [
        { workflowId: 'documentation-fraud-detection', title: 'Fraud Detection' },
        { workflowId: 'demos-pipelines', title: 'PRD-required metadata (consumed by director/Playwright)' }] }
    const responses = apiRequest.getMockImplementation()
    apiRequest.mockImplementation((path, ...rest) => path.includes('/test-suites/') ? Promise.resolve(run) : responses(path, ...rest))
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    const coverage = wrapper.get('section[aria-label="Suite coverage"]')
    const summary = wrapper.get('section[aria-labelledby="recorded-workflows-heading"]')
    expect(coverage.text()).toContain('Suite run: release-gate')
    expect(coverage.text()).toContain('Their execution outcomes are unknown.')
    expect(coverage.text()).toContain('2 workflows without a recorded result')
    expect(summary.text()).toContain('28 of 30 planned workflows recorded')
    expect(summary.findAll('dt').map(item => item.text())).toEqual(['Passed', 'Failed', 'No recorded results'])
    expect(summary.findAll('dd').at(-1).text()).toBe('2')
    expect(summary.text()).toContain('0 of 5 recorded results')
    expect(coverage.findAll('li').map(item => item.findAll('p').map(text => text.text()))).toEqual([
      ['Fraud Detection', 'documentation-fraud-detection'], ['demos-pipelines']
    ])
    apiRequest.mockImplementation(responses)
  })

  it.each([
    [{ suiteRun: true, suiteName: 'release-gate', workflowsExpected: 30, workflowsRan: 30, workflowsMissing: [] }, 'No recorded results0', 'workflows without a recorded result'],
    [{ suiteRun: true, suiteName: 'release-gate', workflowsExpected: 30, workflowsRan: null, workflowsMissing: null }, 'Suite coverage is unavailable', 'No recorded results'],
    [{ suiteRun: true, suiteName: null, workflowsExpected: null, workflowsRan: null, workflowsMissing: null }, 'Suite coverage is unavailable', 'planned workflows recorded'],
    [{ suiteRun: false }, 'Ad hoc run', 'No recorded results']
  ])('describes the coverage of %j', async (fields, shown, hidden) => {
    const responses = apiRequest.getMockImplementation()
    apiRequest.mockImplementation((path, ...rest) => path.includes('/test-suites/')
      ? Promise.resolve({ suite: 'productization', invocationId: 'selected-run', ...fields }) : responses(path, ...rest))
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(wrapper.text()).toContain(shown)
    expect(wrapper.text()).not.toContain(hidden)
    apiRequest.mockImplementation(responses)
  })

  it.each([
    { newProductBugs: [], knownProductBugs: [], shown: [] },
    { newProductBugs: mockCharts.newProductBugs, knownProductBugs: [], shown: ['New Jira Issues Opened'] },
    { newProductBugs: [], knownProductBugs: mockCharts.knownProductBugs, shown: ['Existing Jira Issues Encountered'] }
  ])('only renders Jira panels with visible issues ($shown)', async ({ newProductBugs, knownProductBugs, shown }) => {
    const responses = apiRequest.getMockImplementation()
    apiRequest.mockImplementation((path, ...rest) => path.includes('/charts')
      ? Promise.resolve({ ...mockCharts, newProductBugs, knownProductBugs }) : responses(path, ...rest))
    try {
      wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
      await flushPromises()
      const headings = wrapper.findAll('h3').map(heading => heading.text())
      expect(headings.filter(heading => heading.includes('Jira Issues'))).toEqual(shown)
      const details = wrapper.get('section[aria-labelledby="workflow-run-details-heading"]')
      expect(details.text()).toContain(`Issues Opened${newProductBugs.length}`)
      expect(details.text()).toContain(`Existing Issues Encountered${knownProductBugs.length}`)
    } finally {
      apiRequest.mockImplementation(responses)
    }
  })

  it('shows unavailable coverage and keeps results when the run kind is missing', async () => {
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(wrapper.get('section[aria-label="Suite coverage"]').text()).toContain('Suite coverage is unavailable')
    expect(wrapper.get('section[aria-labelledby="recorded-workflows-heading"]').text()).toContain('0 of 5 recorded results')
  })

  it.each([
    { tests: [], notice: 'No results were recorded for this run.' },
    { tests: undefined, notice: 'Recorded results are unavailable for this run.' }
  ])('distinguishes empty and unavailable recorded results', async ({ tests, notice }) => {
    const responses = apiRequest.getMockImplementation()
    apiRequest.mockImplementation((path, ...rest) => path.includes('/charts')
      ? Promise.resolve({ ...mockCharts, tests }) : responses(path, ...rest))
    try {
      wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
      expect(wrapper.get('[role="status"]').text()).toBe('Loading selected run…')
      expect(wrapper.find('section[aria-labelledby="recorded-workflows-heading"]').exists()).toBe(false)
      await flushPromises()
      const summary = wrapper.get('section[aria-labelledby="recorded-workflows-heading"]')
      expect(summary.text()).toContain(notice)
      expect(summary.find('[role="img"]').exists()).toBe(false)
    } finally {
      apiRequest.mockImplementation(responses)
    }
  })

  it('includes recorded rows with an unknown verdict in the same outcome denominator', async () => {
    const tests = ['PASS', 'ERROR', 'SKIP', null].map((verdict, id) => ({ id, verdict }))
    const responses = apiRequest.getMockImplementation()
    apiRequest.mockImplementation((path, ...rest) => path.includes('/charts')
      ? Promise.resolve({ ...mockCharts, tests }) : responses(path, ...rest))
    try {
      wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
      await flushPromises()
      const summary = wrapper.get('section[aria-labelledby="recorded-workflows-heading"]')
      expect(summary.get('[role="img"]').attributes('aria-label'))
        .toBe('4 recorded results. Passed 1, Failed 1, Skipped 1, Unknown verdict 1. Recorded pass rate 25%.')
      expect(summary.get('figcaption').text()).toContain('1 of 4 recorded results')
    } finally {
      apiRequest.mockImplementation(responses)
    }
  })

  it('keeps shared filters unchanged while an exact run is open', async () => {
    Object.assign(filters, { version: '3.5', testSuite: 'exploratory-specs', invocationId: 'previous-run',
      datePreset: 'custom', dateFrom: '2026-09-01', dateTo: '2026-09-30' })
    const previous = { ...filters }
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect({ ...filters }).toEqual(previous)
    const requests = apiRequest.mock.calls.map(([path]) => path).filter(path => /\/(overview|charts)/.test(path))
    expect(requests.every(path => new URL(path, 'http://localhost').searchParams.get('invocationId') === 'selected-run')).toBe(true)
  })

  it('reports a removed run without falling back to another invocation', async () => {
    apiRequest.mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404 }))
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This run is no longer available')
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith('/modules/workflow-validation/test-suites/productization/selected-run')
    expect(wrapper.text()).not.toContain('Fraud Detection Test')
  })

  it('reloads a new selected run and ignores the previous run response', async () => {
    let resolveFirst
    apiRequest.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
    wrapper = mount(OverviewView, { global: { provide: { moduleNav: nav } } })
    nav.params.value = { ...nav.params.value, invocationId: 'new-selected-run' }
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledWith('/modules/workflow-validation/test-suites/productization/new-selected-run')
    const count = apiRequest.mock.calls.length
    resolveFirst({ rhoaiVersion: 'outdated-version' })
    await flushPromises()
    expect(apiRequest.mock.calls).toHaveLength(count)
    expect(wrapper.text()).not.toContain('outdated-version')
    expect(wrapper.text()).toContain('new-selected-run')
  })
})
