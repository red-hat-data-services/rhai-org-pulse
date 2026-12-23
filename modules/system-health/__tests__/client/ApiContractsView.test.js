import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn()
}))

const authState = vi.hoisted(() => ({ isAdmin: false }))
vi.mock('@shared/client/composables/useAuth', () => ({
  useAuth: () => ({ isAdmin: ref(authState.isAdmin) })
}))

import { apiRequest } from '@shared/client/services/api'
import ApiContractsView from '../../client/views/ApiContractsView.vue'

function makeSummary() {
  return {
    lastSyncedAt: '2026-12-18T16:05:00.000Z',
    totals: {
      repoCount: 3,
      workflowCount: 3,
      checkCount: 7,
      contractReports: 3,
      breakingFindings: 2,
      validationFindings: 4,
      passingRepos: 2,
      failingRepos: 1,
      pendingRepos: 0,
      noRunRepos: 0
    },
    repos: [
      {
        id: 'opendatahub-io--model-registry',
        repo: 'opendatahub-io/model-registry',
        name: 'model-registry',
        status: 'pass',
        kinds: ['openapi'],
        checkCount: 3,
        passedChecks: 3,
        failedChecks: 0,
        pendingChecks: 0,
        breakingFindings: 0,
        latestResultAt: '2026-12-17T18:14:52Z'
      },
      {
        id: 'opendatahub-io--feast',
        repo: 'opendatahub-io/feast',
        name: 'feast',
        status: 'pass',
        kinds: ['crd'],
        checkCount: 2,
        passedChecks: 2,
        failedChecks: 0,
        pendingChecks: 0,
        breakingFindings: 0,
        latestResultAt: '2026-12-18T12:14:08Z'
      },
      {
        id: 'opendatahub-io--eval-hub',
        repo: 'opendatahub-io/eval-hub',
        name: 'eval-hub',
        status: 'fail',
        kinds: ['openapi'],
        checkCount: 2,
        passedChecks: 1,
        failedChecks: 1,
        pendingChecks: 0,
        breakingFindings: 2,
        latestResultAt: '2026-12-18T15:31:48Z'
      }
    ],
    recentFailures: [{
      repo: 'opendatahub-io/eval-hub',
      repoId: 'opendatahub-io--eval-hub',
      workflowName: 'API contract',
      status: 'fail',
      run: { number: 300, url: 'https://github.com/opendatahub-io/eval-hub/actions/runs/50327478964' },
      reason: 'api-contract (eval-hub-api-v1) / check failed'
    }]
  }
}

function mountView({ summary = makeSummary(), navigateTo = vi.fn() } = {}) {
  vi.mocked(apiRequest).mockImplementation(async (path) => {
    if (path === '/modules/system-health/api-contracts/summary') return summary
    if (path === '/modules/system-health/api-contracts/refresh') return { status: 'success', repoCount: summary.totals.repoCount }
    throw new Error('Unexpected API path: ' + path)
  })

  return {
    navigateTo,
    wrapper: mount(ApiContractsView, {
      global: {
        provide: {
          moduleNav: { params: ref({}), navigateTo }
        }
      }
    })
  }
}

describe('ApiContractsView', () => {
  beforeEach(() => {
    vi.mocked(apiRequest).mockReset()
    authState.isAdmin = false
  })

  it('renders KPI cards, repository rows and the needs-attention panel', async () => {
    const { wrapper } = mountView()
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.text()).toContain('model-registry'))

    const text = wrapper.text()
    expect(text).toContain('API contracts')
    expect(text).toContain('Repositories')
    expect(text).toContain('Passing')
    expect(text).toContain('Failing')
    expect(text).toContain('Breaking findings')
    expect(text).toContain('3 of 3 repos')
    expect(text).toContain('eval-hub')
    expect(text).toContain('Needs attention')
    expect(text).toContain('API contract: api-contract (eval-hub-api-v1) / check failed')
  })

  it('navigates to repo detail when a row is clicked', async () => {
    const { wrapper, navigateTo } = mountView()
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.findAll('tbody tr')).toHaveLength(3))

    await wrapper.findAll('tbody tr')[2].trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('api-contract-detail', { repo: 'opendatahub-io--eval-hub' })
  })

  it('filters by search text and status', async () => {
    const { wrapper } = mountView()
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.findAll('tbody tr')).toHaveLength(3))

    await wrapper.find('input[type="text"]').setValue('feast')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('1 of 3 repos')

    await wrapper.find('input[type="text"]').setValue('')
    await wrapper.findAll('select')[0].setValue('fail')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('eval-hub')
    expect(wrapper.text()).not.toContain('model-registry')
  })

  it('shows the empty state when no repositories are onboarded', async () => {
    const summary = makeSummary()
    summary.repos = []
    summary.totals.repoCount = 0
    summary.totals.passingRepos = 0
    summary.totals.failingRepos = 0
    summary.recentFailures = []

    const { wrapper } = mountView({ summary })
    await vi.waitFor(() => expect(wrapper.text()).toContain('No API-contract workflows discovered yet.'))
    expect(wrapper.text()).toContain('Repositories appear here once a GitHub Actions workflow')
  })

  it('hides refresh for non-admins and refreshes for admins', async () => {
    const first = mountView()
    await vi.waitFor(() => expect(first.wrapper.text()).toContain('model-registry'))
    expect(first.wrapper.findAll('button').some((button) => button.text().includes('Refresh'))).toBe(false)

    authState.isAdmin = true
    const second = mountView()
    await vi.waitFor(() => {
      const refresh = second.wrapper.findAll('button').find((button) => button.text().includes('Refresh'))
      expect(refresh).toBeDefined()
    })

    const refreshButton = second.wrapper.findAll('button').find((button) => button.text().includes('Refresh'))
    await refreshButton.trigger('click')
    await vi.waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/modules/system-health/api-contracts/refresh', { method: 'POST' })
    })
  })
})
