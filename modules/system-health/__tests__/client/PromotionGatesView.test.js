import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn()
}))

import { apiRequest } from '@shared/client/services/api'
import { Line } from 'vue-chartjs'
import PromotionGatesView from '../../client/views/PromotionGatesView.vue'

function makeJob() {
  return {
    pr_number: 80,
    trigger_id: 'gap-d7deac',
    state: 'OPEN',
    created_at: '2026-11-05T08:06:17Z',
    labels: ['gated-artifacts-promoter', 'early-gate-build-failed'],
    source_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/80',
    state_json: {
      'pull-requests': [
        {
          repo: 'odh-dashboard',
          'pr-url': 'https://github.com/red-hat-data-services/odh-dashboard/pull/2696',
          'pr-status': 'success',
          'build-observations': {
            runs: [{ name: 'odh-dashboard-run', status: 'success', url: 'https://konflux.example.com/runs/1' }]
          }
        },
        {
          repo: 'odh-model-controller',
          'pr-url': 'https://github.com/red-hat-data-services/odh-model-controller/pull/1784',
          'pr-status': 'build-failure',
          'build-observations': {
            'gate-reason': 'Required build failed',
            runs: []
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
          'workflow-url': 'https://github.com/example/workflow'
        },
        {
          repo: 'red-hat-data-services/odh-model-controller',
          'source-branch': 'main',
          'target-branch': 'stable',
          outcome: 'merge-failure',
          reason: 'Auto-merge failed',
          'pr-url': 'https://github.com/red-hat-data-services/odh-model-controller/pull/1784',
          'workflow-url': 'https://github.com/example/workflow-2'
        }
      ],
      'promotion-gates': [
        { id: 'component-builds', required: true, status: 'pending' },
        { id: 'early-gate-build', required: false, status: 'failed' },
        { id: 'early-gate-test', required: false, status: 'pending' }
      ]
    },
    early_gate: {
      build: {
        status: 'failed',
        pipeline_url: 'https://konflux.example.com/pipelinerun/eg-build',
        ephemeral_branch: 'eg-80-abc',
        comment_url: 'https://github.com/example/comment',
        updated_at: '2026-11-05T09:25:43Z'
      },
      test: { status: 'unknown', pipeline_url: null, ephemeral_branch: null, comment_url: null, updated_at: null }
    },
    failure_links: [
      {
        repo: 'odh-model-controller',
        label: 'odh-model-serving-api',
        jira_url: 'https://stage-redhat.atlassian.net/browse/RHAI-219',
        slack_url: 'https://redhat-internal.slack.com/archives/C1/p2'
      }
    ],
    synced_at: '2026-11-06T08:30:00Z'
  }
}

function makeSuccessfulJob(pr = 75) {
  const job = makeJob()
  return {
    ...job,
    pr_number: pr,
    state: 'MERGED',
    source_url: `https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/${pr}`,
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
  }
}

async function mountView() {
  const wrapper = mount(PromotionGatesView, {
    global: {
      provide: {
        // No moduleNav in unit tests — the view falls back to a local tab ref.
      }
    }
  })
  // Wait for the onMounted load to settle.
  await vi.waitFor(() => {
    expect(wrapper.text()).not.toContain('Loading promotion gates')
  })
  return wrapper
}

describe('PromotionGatesView', () => {
  beforeEach(() => {
    vi.mocked(apiRequest).mockReset()
  })

  it('renders the hero verdict, stage strip and early gate details', async () => {
    vi.mocked(apiRequest).mockResolvedValue(makeJob())
    const wrapper = await mountView()

    const leaderLink = wrapper.findAll('a').find((a) => a.text().includes('Leader PR #80'))
    expect(leaderLink).toBeDefined()
    expect(leaderLink.attributes('href')).toBe('https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/80')

    // Label chips and the deployment-health link
    expect(wrapper.text()).toContain('gated-artifacts-promoter')
    const health = wrapper.findAll('a').find((a) => a.text().startsWith('RHOAI Deployment Health'))
    expect(health).toBeDefined()
    expect(health.attributes('href')).toContain('/system-health/test-execution?tab=gates')

    // Hero verdict and progress counts
    expect(wrapper.text()).toContain('Promotion blocked')
    expect(wrapper.text()).toContain('1 of 2 components passed')
    expect(wrapper.text()).toContain('1 ok')
    expect(wrapper.text()).toContain('1 blocked')
    expect(wrapper.text()).toContain('0 pending')

    // Stage strip covers the whole flow, with the early gate details inline
    for (const stage of ['Child PRs', 'Builds', 'Early gate build', 'Early gate test', 'Merge']) {
      expect(wrapper.text()).toContain(stage)
    }
    // Both early gates are required on our side even though state.json
    // still marks them optional; component-builds is required from state.json.
    const hintTexts = wrapper
      .findAll('span')
      .filter((s) => ['required', 'optional'].includes(s.text()))
      .map((s) => s.text())
    expect(hintTexts).toEqual(['required', 'required', 'required'])
    expect(wrapper.text()).toContain('Not run')
    expect(wrapper.text()).toContain('eg-80-abc')
  })

  it('shows failed test components with their Jira tickets', async () => {
    const job = makeJob()
    job.early_gate.test = {
      status: 'failed',
      summary: {
        failure_reason: 'RHOAI Health Check failed',
        failed_components: [
          {
            name: 'testops',
            status: null,
            jira: 'RHAI-150604',
            jira_url: 'https://redhat.atlassian.net/browse/RHAI-150604'
          },
          { name: 'kserve', status: 'NotReady', jira: null, jira_url: null }
        ],
        log_links: [{ label: 'Pod logs', url: 'https://example.com/logs' }],
        jira_issues: [
          // same ticket as testops' row: must not repeat in the footer
          { key: 'RHAI-150604', url: 'https://redhat.atlassian.net/browse/RHAI-150604', action: 'created' }
        ]
      }
    }
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    // a section separate from the build-failure table, both can coexist
    expect(wrapper.text()).toContain('Test failures')
    expect(wrapper.text()).toContain('testops')
    expect(wrapper.text()).toContain('kserve')
    expect(wrapper.text()).toContain('Not ready')
    // exactly one RHAI-150604 badge: on the component row, not the footer
    expect(
      wrapper.findAll('a').filter((a) => a.text() === 'RHAI-150604').length
    ).toBe(1)
    const jiraLink = wrapper.findAll('a').find((a) => a.text() === 'RHAI-150604')
    expect(jiraLink).toBeDefined()
    expect(jiraLink.attributes('href')).toBe(
      'https://redhat.atlassian.net/browse/RHAI-150604'
    )
    const logLink = wrapper.findAll('a').find((a) => a.text() === 'Pod logs')
    expect(logLink).toBeDefined()
  })

  it('shows the failure reason even when no component failed', async () => {
    const job = makeJob()
    job.early_gate.test = {
      status: 'failed',
      summary: {
        failure_reason: 'RHOAI Health Check failed',
        failed_components: [],
        jira_issues: [
          { key: 'RHAI-148349', url: 'https://redhat.atlassian.net/browse/RHAI-148349', action: 'created' }
        ],
        log_links: [{ label: 'Pod logs', url: 'https://example.com/logs' }]
      }
    }
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    // the section survives with just the reason, ticket and log links
    expect(wrapper.text()).toContain('Test failures')
    expect(wrapper.text()).toContain('RHOAI Health Check failed')
    const ticket = wrapper.findAll('a').find((a) => a.text() === 'RHAI-148349')
    expect(ticket).toBeDefined()
    expect(ticket.attributes('href')).toBe('https://redhat.atlassian.net/browse/RHAI-148349')
    expect(wrapper.findAll('a').some((a) => a.text() === 'Pod logs')).toBe(true)
  })

  it('hints the early gates even when state.json omits the gates block', async () => {
    const job = makeJob()
    delete job.state_json['promotion-gates']
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    const hintTexts = wrapper
      .findAll('span')
      .filter((s) => ['required', 'optional'].includes(s.text()))
      .map((s) => s.text())
    expect(hintTexts).toEqual(['required', 'required'])
  })

  it('splits components into blocking and passing tables', async () => {
    vi.mocked(apiRequest).mockResolvedValue(makeJob())
    const wrapper = await mountView()

    const text = wrapper.text()
    expect(text).toContain('Blocking components')
    expect(text).toContain('Succeeded components')
    // Blocking comes first, passing underneath, both visible without a toggle
    expect(text.indexOf('Blocking components')).toBeLessThan(text.indexOf('Succeeded components'))
    expect(text).toContain('Required build failed')

    const blocking = wrapper.find('h2.text-sm.font-semibold')
    expect(blocking.exists()).toBe(true)

    // Both repos rendered, one per table
    const latestPanel = wrapper.find('div[aria-label="Latest job"]')
    expect(latestPanel.text()).toContain('odh-dashboard')
    expect(latestPanel.text()).toContain('odh-model-controller')
  })

  it('renders build links for blocking components', async () => {
    const job = makeJob()
    job.state_json['pull-requests'][1]['build-observations'].runs = [
      { name: 'odh-model-controller-build', status: 'failure', url: 'https://konflux.example.com/runs/2' },
      { name: 'odh-model-serving-api-build', status: 'failure', url: 'https://konflux.example.com/runs/3' }
    ]
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    const buildLink = wrapper.findAll('a').find((a) => a.text() === 'Failing builds' || a.text() === 'odh-model-controller-build')
    expect(buildLink).toBeDefined()
    const runLink = wrapper.findAll('a').find((a) => a.attributes('href') === 'https://konflux.example.com/runs/2')
    expect(runLink).toBeDefined()
  })

  it('hides the issues section when all creator outcomes succeed', async () => {
    const job = makeJob()
    job.state_json['creator-outcomes'] = [job.state_json['creator-outcomes'][0]]
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    expect(wrapper.text()).not.toContain('PR creation and auto-merge issues')
  })

  it('links each blocking repo to its Jira issue and Slack thread', async () => {
    vi.mocked(apiRequest).mockResolvedValue(makeJob())
    const wrapper = await mountView()

    // the chip shows the key and, when known, the failing scope
    // the Jira is paired with the build it belongs to (bare scope -> versioned name)
    const jira = wrapper.findAll('a').find((a) => a.text().startsWith('RHAI-219'))
    expect(jira).toBeDefined()
    expect(jira.attributes('href')).toBe('https://stage-redhat.atlassian.net/browse/RHAI-219')

    // Slack links are not rendered: the bot posts them to private channels
    expect(wrapper.findAll('a').some((a) => a.text().startsWith('Slack'))).toBe(false)
  })

  it('renders the issues table rows for failing outcomes', async () => {
    vi.mocked(apiRequest).mockResolvedValue(makeJob())
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('PR creation and auto-merge issues')
    expect(wrapper.text()).toContain('Auto-merge failed')
  })

  it('shows the friendly empty state on a 404', async () => {
    const err = new Error('HTTP 404')
    err.status = 404
    vi.mocked(apiRequest).mockRejectedValue(err)
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('No promotion gates data yet')
    expect(wrapper.text()).toContain('collector may not have run yet')
  })

  it('points at the settings when the dashboard API is not configured', async () => {
    const err = new Error('HTTP 503')
    err.status = 503
    vi.mocked(apiRequest).mockRejectedValue(err)
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('Dashboard API not configured')
    expect(wrapper.text()).toContain('settings')
  })

  it('renders the release branches tab with diff links', async () => {
    vi.mocked(apiRequest).mockResolvedValue(makeJob())
    const wrapper = await mountView()

    await wrapper.findAll('button').find((b) => b.text() === 'Release branches').trigger('click')

    const diffLink = wrapper.findAll('a').find((a) => a.text() === 'main → stable')
    expect(diffLink).toBeDefined()
    expect(diffLink.attributes('href')).toBe('https://github.com/red-hat-data-services/odh-dashboard/compare/stable...main')
  })

  it('renders every component in the promotion history heatmap', async () => {
    const repos = Array.from({ length: 13 }, (_, index) => `component-${String(index + 1).padStart(2, '0')}`)
    const summary = {
      runs: [
        {
          pr_number: 80,
          date: '2026-11-05',
          attempts: 1,
          attempt_prs: [80],
          state: 'MERGED',
          release: '3.7 EA1',
          components: repos.length,
          passed: repos.length,
          failed: 0,
          pending: 0,
          blocked: 0,
          classes: {},
          repos: [{ repo: repos[0], class: null }],
          creator_issues: 0,
          all_passed: true,
          gates_passed: true,
          links: {}
        }
      ],
      // Deliberately incomplete: the API component list contains blocking
      // frequency rows and can omit clean components.
      components: [{ repo: repos[0], runs: 1, blocks: 0, top_class: null }],
      classes: [],
      releases: [{ release: '3.7 EA1', runs: 1 }],
      totals: { runs: 1, runs_all_passed: 1, components: repos.length, passed: repos.length, failed: 0, pending: 0, blocked: 0, creator_issues: 0 }
    }
    const job = makeSuccessfulJob(80)
    job.state_json['pull-requests'] = repos.map((repo) => ({
      repo,
      'pr-url': `https://github.com/red-hat-data-services/${repo}/pull/1`,
      'pr-status': 'success',
      'build-observations': { runs: [] }
    }))
    job.state_json['creator-outcomes'] = []
    job.failure_links = []
    vi.mocked(apiRequest).mockImplementation((url) => {
      const target = String(url)
      if (target.includes('/jobs/80')) return Promise.resolve(job)
      return Promise.resolve(target.includes('/summary') ? summary : makeJob())
    })
    const wrapper = await mountView()

    await wrapper.findAll('button').find((button) => button.text() === 'Trends').trigger('click')
    let history
    await vi.waitFor(() => {
      history = wrapper.findAll('section').find((section) => section.text().includes('Promotion history'))
      expect(history).toBeDefined()
    })
    expect(history.findAll('tbody tr')).toHaveLength(repos.length)
    expect(history.text()).toContain('component-01')
    expect(history.text()).toContain('component-13')
  })

  it('plots the failure-rate chart left to right, oldest day first', async () => {
    // the API returns runs newest first, like the summary service does
    const summary = {
      runs: [
        { pr_number: 81, date: '2026-11-06', attempts: 1, attempt_prs: [81], state: 'OPEN', release: '3.7 EA1', components: 1, passed: 0, failed: 0, pending: 1, blocked: 0, classes: { build_pending: 1 }, repos: [{ repo: 'odh-kserve', class: 'build_pending' }], creator_issues: 0, all_passed: false, gates_passed: true, links: {} },
        { pr_number: 80, date: '2026-11-05', attempts: 1, attempt_prs: [80], state: 'MERGED', release: '3.7 EA1', components: 2, passed: 1, failed: 1, pending: 0, blocked: 1, classes: { build_failure: 1 }, repos: [{ repo: 'odh-dashboard', class: null }, { repo: 'odh-model-controller', class: 'build_failure' }], creator_issues: 0, all_passed: false, gates_passed: false, links: {} },
        { pr_number: 75, date: '2026-11-03', attempts: 1, attempt_prs: [75], state: 'MERGED', release: '3.7 EA1', components: 1, passed: 1, failed: 0, pending: 0, blocked: 0, classes: {}, repos: [{ repo: 'odh-dashboard', class: null }], creator_issues: 0, all_passed: true, gates_passed: true, links: {} }
      ],
      components: [{ repo: 'odh-model-controller', runs: 1, blocks: 1, top_class: 'build_failure' }],
      classes: [{ class: 'build_failure', label: 'Build failure', count: 1 }],
      releases: [{ release: '3.7 EA1', runs: 3 }],
      totals: { runs: 3, runs_all_passed: 1, components: 4, passed: 2, failed: 1, pending: 1, blocked: 1, creator_issues: 0 }
    }
    const inProgressJob = makeJob()
    inProgressJob.pr_number = 81
    inProgressJob.state = 'OPEN'
    inProgressJob.state_json['pull-requests'] = [{
      repo: 'odh-kserve',
      'pr-url': 'https://github.com/red-hat-data-services/kserve/pull/99',
      'pr-status': 'build-pending',
      'build-observations': { runs: [] }
    }]
    inProgressJob.state_json['creator-outcomes'] = []
    inProgressJob.state_json['promotion-gates'] = [
      { id: 'component-builds', required: true, status: 'pending' },
      { id: 'early-gate-build', required: true, status: 'pending' },
      { id: 'early-gate-test', required: false, status: 'pending' }
    ]
    inProgressJob.early_gate.build.status = 'pending'
    vi.mocked(apiRequest).mockImplementation((url) => {
      const target = String(url)
      if (target.includes('/jobs/75')) return Promise.resolve(makeSuccessfulJob())
      if (target.includes('/jobs/81')) return Promise.resolve(inProgressJob)
      return Promise.resolve(target.includes('/summary') ? summary : makeJob())
    })
    const wrapper = await mountView()

    await wrapper.findAll('button').find((b) => b.text() === 'Trends').trigger('click')
    let chart
    await vi.waitFor(() => {
      chart = wrapper.findComponent(Line)
      expect(chart.exists()).toBe(true)
    })

    // oldest on the left, newest on the right
    expect(chart.props('data').labels).toEqual(['11/03', '11/05', '11/06'])
    const blocked = chart.props('data').datasets.find((d) => d.label === 'Blocked components')
    expect(blocked.data).toEqual([0, 50, 0])
    const promoted = chart.props('data').datasets.find((d) => d.label === 'Fully promoted')
    expect(promoted.data).toEqual([100, 0, 0])

    // the heatmap day headers and the rollup table run oldest first too
    const dayHeaders = wrapper.findAll('th button[aria-label^="Open attempt for leader PR #"]')
    expect(dayHeaders.map((b) => b.attributes('aria-label'))).toEqual([
      'Open attempt for leader PR #75 — promotion succeeded',
      'Open attempt for leader PR #80 — promotion did not succeed',
      'Open attempt for leader PR #81 — promotion in progress'
    ])
    expect(dayHeaders.map((b) => b.text())).toEqual(['#75✓', '#80✕', '#81⟳'])
    expect(wrapper.text().indexOf('2026-11-03')).toBeLessThan(wrapper.text().indexOf('2026-11-05'))
  })
})


describe('PromotionGatesView failing components', () => {
  const baseJob = () => makeJob()

  it('still lists a blocked component whose run has no PipelineRun url', async () => {
    const job = baseJob()
    job.state_json['pull-requests'][1]['build-observations'].runs = [
      { component: 'odh-model-serving-api-v3-6', status: 'missing', reason: 'No PipelineRun found' }
    ]
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('odh-model-serving-api-v3-6')
    expect(wrapper.text()).toContain('No PipelineRun found')
  })

  it('pairs a bare Jira scope with the versioned component name', async () => {
    const job = baseJob()
    job.failure_links = [
      {
        repo: 'odh-model-controller',
        label: 'odh-model-serving-api',
        jira_url: 'https://stage-redhat.atlassian.net/browse/RHAI-219',
        slack_url: null
      }
    ]
    job.state_json['pull-requests'][1]['build-observations'].runs = [
      { component: 'odh-model-serving-api-v3-6', status: 'failure', reason: 'Failed', url: 'https://konflux/runs/1' }
    ]
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    const lines = wrapper.findAll('div').filter((d) => d.text().includes('RHAI-219'))
    const line = lines[lines.length - 1]
    expect(line.text()).toContain('odh-model-serving-api-v3-6')
    expect(line.text()).toContain('Failed')
    expect(line.text()).not.toContain('no build in this run')
  })

  it('marks a Jira whose build now passes', async () => {
    const job = baseJob()
    job.failure_links = [
      {
        repo: 'odh-model-controller',
        label: 'odh-model-serving-api',
        jira_url: 'https://stage-redhat.atlassian.net/browse/RHAI-219',
        slack_url: null
      }
    ]
    job.state_json['pull-requests'][1]['build-observations'].runs = [
      { component: 'odh-model-serving-api-v3-6', status: 'success', reason: 'Completed', url: 'https://konflux/runs/1' }
    ]
    vi.mocked(apiRequest).mockResolvedValue(job)
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('build succeeded')
  })
})

describe('PromotionGatesView attempt view', () => {
  // One day, two attempts (78 superseded by 80): both must open their own job view.
  const summaryWithAttempts = {
    runs: [
      {
        pr_number: 80,
        date: '2026-11-05',
        attempts: 2,
        attempt_prs: [78, 80],
        state: 'OPEN',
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
        links: {}
      }
    ],
    components: [{ repo: 'odh-model-controller', runs: 1, blocks: 1, top_class: 'build_failure' }],
    classes: [{ class: 'build_failure', label: 'Build failure', count: 1 }],
    releases: [{ release: '3.7 EA1', runs: 1 }],
    totals: { runs: 1, runs_all_passed: 0, components: 2, passed: 1, failed: 1, pending: 0, blocked: 1, creator_issues: 0 }
  }

  // Distinct component data from the latest job (odh-kserve, not
  // odh-model-controller) so the attempt panel cannot pass on borrowed data.
  function makeAttemptJob() {
    const job = makeJob()
    return {
      ...job,
      pr_number: 78,
      trigger_id: 'gap-attempt-78',
      source_url: 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/78',
      state_json: {
        'pull-requests': [
          {
            repo: 'odh-kserve',
            'pr-url': 'https://github.com/red-hat-data-services/kserve/pull/99',
            'pr-status': 'build-failure',
            'build-observations': {
              'gate-reason': 'Required build failed',
              runs: [
                { name: 'odh-kserve-run', status: 'failure', reason: 'Step failed', url: 'https://konflux.example.com/runs/9' }
              ]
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
            'workflow-url': 'https://github.com/example/workflow-3'
          }
        ],
        'promotion-gates': [
          { id: 'component-builds', required: true, status: 'pending' },
          { id: 'early-gate-build', required: false, status: 'failed' },
          { id: 'early-gate-test', required: false, status: 'pending' }
        ]
      }
    }
  }

  function mockRoutes({ attemptError } = {}) {
    vi.mocked(apiRequest).mockImplementation((url) => {
      const target = String(url)
      if (target.includes('/summary')) return Promise.resolve(summaryWithAttempts)
      if (target.includes('/jobs/78')) {
        if (attemptError) return Promise.reject(attemptError)
        return Promise.resolve(makeAttemptJob())
      }
      return Promise.resolve(makeJob())
    })
  }

  async function openAttempt(wrapper, pr = 78) {
    await wrapper.findAll('button').find((b) => b.text() === 'Trends').trigger('click')
    let attemptButton
    await vi.waitFor(() => {
      attemptButton = wrapper
        .findAll('button')
        .find((b) => (b.attributes('aria-label') || '').startsWith(`Open attempt for leader PR #${pr}`))
      expect(attemptButton).toBeDefined()
    })
    await attemptButton.trigger('click')
  }

  it('opens the attempt detail view with the same layout as the latest job', async () => {
    mockRoutes()
    const wrapper = await mountView()

    await openAttempt(wrapper)

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('gap-attempt-78')
    })
    // same layout as the latest job view, pinned to this attempt
    const attemptPanel = wrapper.find('div[aria-label="Attempt #78"]')
    expect(attemptPanel.exists()).toBe(true)
    expect(attemptPanel.text()).toContain('Leader PR #78')
    expect(attemptPanel.text()).toContain('Blocking components')
    expect(attemptPanel.text()).toContain('Promotion blocked')
    // the attempt's own component data, not the latest job's
    expect(attemptPanel.text()).toContain('odh-kserve')
    expect(attemptPanel.text()).not.toContain('odh-model-controller')
    // the attempt tab is visible and the GitHub link points at the attempt
    expect(wrapper.findAll('button').some((b) => b.text() === 'Attempt #78')).toBe(true)
  })

  it('renders both superseded attempts as separate rows and columns', async () => {
    mockRoutes()
    const wrapper = await mountView()

    await wrapper.findAll('button').find((b) => b.text() === 'Trends').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.findAll('button').some((b) => (b.attributes('aria-label') || '').startsWith('Open attempt for leader PR #78'))).toBe(true)
    })

    const labels = wrapper.findAll('button').map((b) => b.attributes('aria-label'))
    expect(labels.some((label) => (label || '').startsWith('Open attempt for leader PR #78'))).toBe(true)
    expect(labels.some((label) => (label || '').startsWith('Open attempt for leader PR #80'))).toBe(true)

    const history = wrapper.findAll('section').find((section) => section.text().includes('Promotion history'))
    const historyHeaders = history.findAll('th button').map((button) => button.text())
    expect(historyHeaders).toEqual(['#78✕', '#80✕'])

    const modelRow = history.findAll('tbody tr').find((row) => row.text().includes('odh-model-controller'))
    const childPrAnchor = modelRow
      .findAll('a')
      .find((link) => (link.attributes('href') || '').includes('/odh-model-controller/pull/1784'))
    expect(childPrAnchor).toBeDefined()
    expect(childPrAnchor.text()).toBe('')

    const rollup = wrapper.findAll('section').find((section) => section.text().includes('Run rollup'))
    const rows = rollup.findAll('tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('#78')
    expect(rows[1].text()).toContain('#80')
    expect(rows[0].findAll('td')[1].text()).not.toContain('✕')
    expect(rows[1].findAll('td')[1].text()).not.toContain('✕')
  })

  it('shows an attempt-specific empty state when the stored job is missing', async () => {
    const err = new Error('HTTP 404')
    err.status = 404
    mockRoutes({ attemptError: err })
    const wrapper = await mountView()

    await openAttempt(wrapper)

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Attempt #78 is not in the dashboard data')
    })
    // the latest job view still works after a missing attempt
    await wrapper.findAll('button').find((b) => b.text() === 'Latest job').trigger('click')
    expect(wrapper.text()).toContain('gap-d7deac')
  })

  it('returns to the trends tab from the attempt view', async () => {
    mockRoutes()
    const wrapper = await mountView()

    await openAttempt(wrapper)
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('gap-attempt-78')
    })

    await wrapper.findAll('button').find((b) => b.text() === '← Back to trends').trigger('click')

    const labels = wrapper.findAll('button').map((b) => b.text())
    expect(labels).not.toContain('Attempt #78')
    // trends is visible again: the rollup table renders its attempts
    expect(wrapper.findAll('button').some((b) => b.text() === 'Trends')).toBe(true)
  })
})
