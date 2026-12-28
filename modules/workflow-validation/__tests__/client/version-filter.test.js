import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import FilterBar from '../../client/components/FilterBar.vue'
import {
  buildQuery,
  compareVersionNumbers,
  defaultDateRange,
  displayedOutcomeCounts,
  displayedTestOutcome,
  filters,
  formatBuildId,
  formatSuiteName,
  highestNumberedVersion,
  recordedTestOutcome,
  resetFilters,
  useWorkflowValidation
} from '../../client/composables/useWorkflowValidation'
import { loadReleaseDefault, SCHEDULED_RELEASE } from '../../client/composables/useReleaseDefault'
import { apiRequest } from '@shared/client/services/api'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn((path) => {
    if (path.endsWith('/release-default')) return Promise.resolve({ release: { family: '3.7' } })
    if (path.endsWith('/filters')) return Promise.resolve({
      versions: [
        { value: 'release-3.9.20', count: 1 },
        { value: 'RHOAI_3-10', count: 2 },
        { value: 'version 3.10.1-rc2', count: 1 },
        { value: 'unknown', count: 1 }
      ],
      providers: [], models: [], workflows: []
    })
    return Promise.resolve({})
  })
}))

describe('workflow-validation default version filter', () => {
  beforeEach(() => {
    resetFilters()
    apiRequest.mockClear()
  })

  it('compares every numeric run without assuming a version format', () => {
    expect(compareVersionNumbers('release-3.10', 'v3_9_99')).toBeGreaterThan(0)
    expect(compareVersionNumbers('3.10.1-rc2', '3.10.1')).toBeGreaterThan(0)
    expect(compareVersionNumbers('build-0003.010', '3.9.999')).toBeGreaterThan(0)
    expect(highestNumberedVersion(['unknown', '3.9.20', '3-10', '3.10.1-rc2']))
      .toBe('3.10.1-rc2')
  })

  it('creates inclusive calendar-day defaults without relying on UTC conversion', () => {
    expect(defaultDateRange(7, new Date(2026, 8, 14, 23, 30))).toEqual({
      dateFrom: '2026-09-08', dateTo: '2026-09-14'
    })
  })

  it('presents suite and RHODS build identifiers without exposing implementation labels', () => {
    expect(formatSuiteName('gitlab_mr-validation')).toBe('Gitlab Mr Validation')
    expect(formatBuildId('sha256:abcdef0123456789')).toBe('abcdef01')
    expect(formatBuildId('unknown')).toBe('Unknown')
    expect(formatBuildId(null)).toBe('Unknown')
  })

  it('distinguishes Jira-linked issue failures from other unsuccessful tests', () => {
    expect(displayedTestOutcome({ verdict: 'PASS' })).toBe('PASS')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'PRODUCT_BUG', bug_key: 'RHOAIENG-1' }] })).toBe('FAIL')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'UX_DEFECT', bug_key: 'RHOAIENG-99762' }] })).toBe('FAIL')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'FEATURE_REQUEST', bug_key: 'RHAIRFE-123' }] })).toBe('FAIL')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'FUTURE_CATEGORY', bug_key: 'RHOAIENG-234' }] })).toBe('FAIL')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'UX_DEFECT' }] })).toBe('SKIP')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'PRODUCT_BUG' }] })).toBe('SKIP')
    expect(displayedTestOutcome({ verdict: 'ERROR', productBugs: [{ category: 'ENVIRONMENT' }] })).toBe('SKIP')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'CREDENTIAL_EXPOSURE', bug_key: 'RHOAIENG-5' }] })).toBe('SKIP')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'MISSING_PRECONDITION', bug_key: 'RHOAIENG-6' }] })).toBe('SKIP')
    expect(displayedTestOutcome({ verdict: 'FAIL', productBugs: [{ category: 'AUTOMATION_BUG', bug_key: 'RHOAIENG-7' }] })).toBe('SKIP')
    expect(displayedOutcomeCounts([
      { verdict: 'PASS' },
      { verdict: 'FAIL', productBugs: [{ category: 'PRODUCT_BUG', bug_key: 'RHOAIENG-1' }] },
      { verdict: 'FAIL', productBugs: [] }
    ])).toEqual({ pass: 1, fail: 1, skip: 1 })
  })

  it('uses recorded verdicts independently of Jira and preserves explicit skips', () => {
    expect(recordedTestOutcome({ verdict: 'ERROR', passed: true })).toBe('ERROR')
    expect(recordedTestOutcome({ verdict: ' skipped ', passed: false })).toBe('SKIP')
    expect(recordedTestOutcome({ passed: false })).toBe('FAIL')
    expect(recordedTestOutcome({ passed: true })).toBe('PASS')
    expect(recordedTestOutcome({})).toBe('UNKNOWN')
    expect(displayedOutcomeCounts([
      { verdict: 'PASS' }, { verdict: 'FAIL' }, { verdict: 'ERROR' }, { verdict: 'SKIP' }, {}
    ], recordedTestOutcome)).toEqual({ pass: 1, fail: 2, skip: 1 })
  })

  it('shares the release lookup and respects an explicit All versions selection', async () => {
    await Promise.all([loadReleaseDefault(), loadReleaseDefault()])
    const wrapper = mount(FilterBar)
    await vi.waitFor(() => expect(wrapper.find('select').text()).toContain('3.7 (all phases)'))

    expect(apiRequest.mock.calls.filter(([path]) => path.endsWith('/release-default'))).toHaveLength(1)
    expect(buildQuery({ version: SCHEDULED_RELEASE }, {})).toBe('?version=family%3A3.7')
    await useWorkflowValidation().getOverview()
    expect(filters.version).toBe('')
    expect(apiRequest).toHaveBeenCalledWith(expect.stringMatching(/\/overview(?:\?(?!.*version=).*)?$/))
    wrapper.unmount()
  })
})
