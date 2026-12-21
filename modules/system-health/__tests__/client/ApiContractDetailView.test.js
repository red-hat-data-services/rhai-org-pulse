import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import fixture from '../fixtures/api-contracts.js'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn()
}))

import { apiRequest } from '@shared/client/services/api'
import ApiContractDetailView from '../../client/views/ApiContractDetailView.vue'

function mountView(repoKey = 'example-org--breaking-provider', payload = null) {
  const navigateTo = vi.fn()
  const params = ref({ repo: repoKey })
  vi.mocked(apiRequest).mockResolvedValue(payload || {
    ...fixture.repos[repoKey],
    id: repoKey,
    lastSyncedAt: fixture.lastSyncedAt
  })

  return {
    navigateTo,
    params,
    wrapper: mount(ApiContractDetailView, {
      global: {
        provide: {
          moduleNav: { params, navigateTo }
        }
      }
    })
  }
}

describe('ApiContractDetailView', () => {
  beforeEach(() => {
    vi.mocked(apiRequest).mockReset()
  })

  it('renders repo status, checks and contract reports', async () => {
    const { wrapper } = mountView()
    await vi.waitFor(() => expect(wrapper.text()).toContain('breaking-provider'))

    const text = wrapper.text()
    expect(text).toContain('example-org/breaking-provider')
    expect(text).toContain('Failing')
    expect(text).toContain('api-contract (catalog-v1) / check')
    expect(text).toContain('catalog-v1')
    expect(text).toContain('catalog-internal-v1')
    expect(text).toContain('1 breaking')
    expect(text).toContain('Recent runs')
  })

  it('expands a report to show breaking findings', async () => {
    const { wrapper } = mountView()
    await vi.waitFor(() => expect(wrapper.text()).toContain('catalog-v1'))

    expect(wrapper.text()).not.toContain('backordered enum value')

    const reportButton = wrapper.findAll('button').find((button) => button.text().includes('catalog-v1'))
    expect(reportButton).toBeDefined()
    await reportButton.trigger('click')

    expect(wrapper.text()).toContain('backordered enum value')
    expect(wrapper.text()).toContain('response-property-enum-value-added')
    expect(wrapper.text()).not.toContain('Showing the first')
  })

  it('navigates back to the API contracts list', async () => {
    const { wrapper, navigateTo } = mountView()
    await vi.waitFor(() => expect(wrapper.text()).toContain('breaking-provider'))

    const back = wrapper.findAll('button').find((button) => button.text().includes('Back to API contracts'))
    await back.trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('api-contracts')
  })

  it.each(['success', 'error'])('ignores stale detail %s after navigating to a different repo', async (kind) => {
    const deferred = Promise.withResolvers()
    vi.mocked(apiRequest).mockReturnValueOnce(deferred.promise)
    const { wrapper, params } = mountView()
    const second = 'example-org--new-provider'
    vi.mocked(apiRequest).mockResolvedValueOnce({ ...fixture.repos[second], id: second })
    params.value = { repo: second }
    await nextTick()
    await flushPromises()
    expect(wrapper.text()).toContain('example-org/new-provider')

    if (kind === 'success') deferred.resolve(fixture.repos['example-org--breaking-provider'])
    else deferred.reject(new Error('Old request failed'))
    await flushPromises()

    expect(wrapper.text()).toContain('example-org/new-provider')
    expect(wrapper.text()).not.toContain('breaking-provider')
    expect(wrapper.text()).not.toContain('Old request failed')
    wrapper.unmount()
  })

  it('renders an empty workflow state when no runs exist', async () => {
    const repoKey = 'opendatahub-io--empty-repo'
    const emptyRepo = {
      id: repoKey,
      repo: 'opendatahub-io/empty-repo',
      name: 'empty-repo',
      url: 'https://github.com/opendatahub-io/empty-repo',
      status: 'no-runs',
      kinds: [],
      workflowCount: 1,
      checkCount: 0,
      passedChecks: 0,
      failedChecks: 0,
      pendingChecks: 0,
      neutralChecks: 0,
      reportCount: 0,
      breakingFindings: 0,
      warningCount: 0,
      validationFindings: 0,
      latestRunAt: null,
      latestResultAt: null,
      workflows: [{
        id: 1,
        name: 'API contract',
        path: '.github/workflows/api-contract.yml',
        state: 'active',
        status: 'no-runs',
        latestRun: null,
        latestResult: null,
        checks: [],
        reports: [],
        history: []
      }]
    }
    const { wrapper } = mountView(repoKey, emptyRepo)
    await vi.waitFor(() => expect(wrapper.text()).toContain('empty-repo'))

    expect(wrapper.text()).toContain('No runs')
    expect(wrapper.text()).toContain('This workflow has not run yet.')
  })
})
