import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import BuildHealthReport from '../../client/reports/BuildHealthReport.vue'

const latestRun = {
  runKey: 'jenkins/dashboard-e2e-tests#3400',
  jenkins: {
    buildNumber: 3400,
    buildUrl: 'https://jenkins.example.com/3400/'
  },
  run: {
    result: 'FAILURE',
    completedAt: '2026-10-01T12:00:00.000Z',
    durationMs: 1200000
  },
  environment: { name: 'ROSA' },
  agentAnalysis: {
    source: 'agent',
    reviewStatus: 'unverified',
    producedAt: '2026-10-01T12:05:00.000Z',
    summary: '# TFA report\n\nAgent summary.\n\n## Deep Analysis\n\n### Root Cause Summary\n\nA missing service namespace caused the failures.\n\n1. Four MaaS tests failed.\n2. Feature Store tests timed out.\n\n---\n\n### Critical Issue\n\nThe namespace was not recreated.',
    url: null,
    findings: [{
      id: 'agentic-tfa',
      category: null,
      suggestedTeam: null,
      jiraIssue: null,
      explanation: '# TFA report\n\nAgent summary.',
      failedCases: [
        { suite: 'Dashboard search', name: 'search filters return matching projects' },
        { suite: 'Feature Store', name: 'shows feature sets' }
      ]
    }]
  },
  tests: {
    collectionState: 'complete',
    counts: { passed: 2, failed: 2, skipped: 0 },
    passedCases: [
      { suite: 'Settings', name: 'loads settings', status: 'PASSED', area: 'settings' },
      { suite: 'Model Registry', name: 'registers a model', status: 'PASSED', area: 'modelRegistry' }
    ],
    failedCases: [
      {
        suite: 'Dashboard search',
        name: 'search filters return matching projects',
        status: 'FAILED',
        area: 'dataScienceProjects',
        ownership: {
          teamId: 'dashboard-experience',
          teamName: 'Dashboard Experience',
          individuals: [
            { uid: 'jdoe', name: 'Jane Doe', role: 'manager' },
            { uid: 'jsmith', name: 'John Smith', role: 'engineering-lead' }
          ]
        }
      },
      {
        suite: 'Feature Store',
        name: 'shows feature sets',
        status: 'FAILED',
        area: 'featureStore',
        ownership: null
      }
    ]
  }
}

const report = {
  version: 'stream:odh-nightly',
  label: 'ODH nightly',
  days: 14,
  status: 'failing',
  latestRun,
  rolling: { successful: 0, total: 1, rate: 0 },
  recentRuns: [latestRun],
  recentRunCount: 1,
  environments: [{ name: 'ROSA', latestRun, rolling: { successful: 0, total: 1, rate: 0 }, health: 'failing' }],
  runCount: 1,
  dailyTrend: []
}

describe('BuildHealthReport', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.stubGlobal('fetch', vi.fn(url => {
      if (url === '/api/modules/releases/build-health/versions') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ versions: [{ version: 'stream:odh-nightly', label: 'ODH nightly' }] })
        })
      }
      return Promise.resolve({ ok: true, json: async () => report })
    }))
  })

  it('shows team ownership only for failing product areas', async () => {
    const wrapper = mount(BuildHealthReport, {
      global: {
        stubs: { Teleport: true }
      }
    })
    await flushPromises()
    await flushPromises()

    const productAreas = wrapper.get('section[aria-labelledby="latest-product-areas-title"]')
    const failedArea = productAreas.findAll('li').find(item => item.text().includes('Data Science Projects'))
    const unmappedFailedArea = productAreas.findAll('li').find(item => item.text().includes('Feature Store'))
    const passedArea = productAreas.findAll('li').find(item => item.text().includes('Model Registry'))

    expect(failedArea.text()).toContain('Team owner: Dashboard Experience')
    expect(failedArea.text()).toContain('Responsible: Jane Doe (manager), John Smith (engineering lead)')
    expect(unmappedFailedArea.text()).toContain('Team owner not mapped')
    expect(passedArea.text()).not.toContain('Team owner:')
    expect(passedArea.text()).not.toContain('Responsible:')
  })

  it('promotes the root cause summary and hides a generic finding', async () => {
    const wrapper = mount(BuildHealthReport, {
      global: {
        stubs: { Teleport: true }
      }
    })
    await flushPromises()
    await flushPromises()

    const latestBuild = wrapper.get('section[aria-labelledby="release-health-title"]')
    expect(latestBuild.text()).toContain('Root cause analysis')
    expect(latestBuild.text()).toContain('A missing service namespace caused the failures.')
    expect(latestBuild.text()).toContain('Four MaaS tests failed.')
    expect(latestBuild.text()).toContain('Feature Store tests timed out.')

    await wrapper.get('[aria-label="Open details for build #3400"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')

    expect(dialog.findAll('[role="tab"]').map(tab => tab.text())).toEqual(['Agent analysis', 'Product areas'])
    expect(dialog.text()).toContain('Root cause analysis')
    expect(dialog.text()).toContain('A missing service namespace caused the failures.')
    expect(dialog.text()).toContain('Full TFA report')
    expect(dialog.text()).toContain('The namespace was not recreated.')
    expect(dialog.text()).not.toContain('agentic-tfa')
    expect(dialog.text()).not.toContain('linked failed tests')
  })

  it('shows actionable agent analysis findings', async () => {
    const originalFindings = latestRun.agentAnalysis.findings
    latestRun.agentAnalysis.findings = [{
      ...originalFindings[0],
      suggestedTeam: 'Model Serving',
      category: 'product-defect',
      jiraIssue: 'RHOAI-1234',
      explanation: 'Three failed cases share the same deployment error.'
    }]

    try {
      const wrapper = mount(BuildHealthReport, {
        global: {
          stubs: { Teleport: true }
        }
      })
      await flushPromises()
      await flushPromises()

      await wrapper.get('[aria-label="Open details for build #3400"]').trigger('click')
      const dialog = wrapper.get('[role="dialog"]')

      expect(dialog.text()).toContain('Model Serving')
      expect(dialog.text()).toContain('2 linked failed tests')
      expect(dialog.text()).toContain('Three failed cases share the same deployment error.')
      expect(dialog.text()).toContain('Jira: RHOAI-1234')
    } finally {
      latestRun.agentAnalysis.findings = originalFindings
    }
  })
})
