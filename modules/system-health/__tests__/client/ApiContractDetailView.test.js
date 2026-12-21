import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { readFileSync } from 'fs'
import { join } from 'path'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn()
}))

import { apiRequest } from '@shared/client/services/api'
import ApiContractDetailView from '../../client/views/ApiContractDetailView.vue'

const fixture = JSON.parse(readFileSync(
  join(__dirname, '../../../../fixtures/system-health/api-contracts/reports.json'),
  'utf8'
))

function mountView(repoKey = 'opendatahub-io--eval-hub', payload = null) {
  const navigateTo = vi.fn()
  vi.mocked(apiRequest).mockResolvedValue(payload || {
    ...fixture.repos[repoKey],
    id: repoKey,
    lastSyncedAt: fixture.lastSyncedAt
  })

  return {
    navigateTo,
    wrapper: mount(ApiContractDetailView, {
      global: {
        provide: {
          moduleNav: { params: ref({ repo: repoKey }), navigateTo }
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
    await vi.waitFor(() => expect(wrapper.text()).toContain('eval-hub'))

    const text = wrapper.text()
    expect(text).toContain('opendatahub-io/eval-hub')
    expect(text).toContain('Failing')
    expect(text).toContain('api-contract (eval-hub-api-v1) / check')
    expect(text).toContain('eval-hub-api-v1')
    expect(text).toContain('eval-hub-api-internal-v1')
    expect(text).toContain('8 breaking')
    expect(text).toContain('Recent runs')
  })

  it('expands a report to show breaking findings', async () => {
    const { wrapper } = mountView()
    await vi.waitFor(() => expect(wrapper.text()).toContain('eval-hub-api-v1'))

    expect(wrapper.text()).not.toContain('guardrails_output_check enum value')

    const reportButton = wrapper.findAll('button').find((button) => button.text().includes('eval-hub-api-v1'))
    expect(reportButton).toBeDefined()
    await reportButton.trigger('click')

    expect(wrapper.text()).toContain('guardrails_output_check')
    expect(wrapper.text()).toContain('response-property-enum-value-added')
    expect(wrapper.text()).not.toContain('Showing the first')
  })

  it('navigates back to the API contracts list', async () => {
    const { wrapper, navigateTo } = mountView()
    await vi.waitFor(() => expect(wrapper.text()).toContain('eval-hub'))

    const back = wrapper.findAll('button').find((button) => button.text().includes('Back to API contracts'))
    await back.trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('api-contracts')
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
