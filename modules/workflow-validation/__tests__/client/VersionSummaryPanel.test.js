import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import VersionSummaryPanel from '../../client/components/VersionSummaryPanel.vue'

const props = {
  summary: { suiteRuns: 1, workflows: 10, tasks: 29, passed: 19, failed: 4, skipped: 6, bugs: 3, bugOccurrences: { total: 4, opened: 1, existing: 3, unknown: 0 } }
}

describe('Version summary panel', () => {
  it('groups the task total with its three counts and keeps run and workflow counts separate', () => {
    const wrapper = mount(VersionSummaryPanel, { props })
    expect(wrapper.get('[data-testid="summary-tasks"] dt').text()).toBe('Total tasks')
    expect(wrapper.get('[aria-label="Task outcomes"]').findAll('dd').map(count => count.text())).toEqual(['29', '19', '4', '6'])
    expect(wrapper.get('[data-testid="summary-suiteRuns"] dd').text()).toBe('1')
    expect(wrapper.get('[data-testid="summary-workflows"] dt').text()).toBe('Recorded workflows')
    expect(wrapper.get('[data-testid="summary-workflows"] dd').text()).toBe('10')
    expect(wrapper.get('[role="img"][aria-label$=" tasks"]').attributes('aria-label')).toBe('19 passed, 4 failed, 6 skipped tasks')
    expect(wrapper.text()).toContain('66% passed')
    wrapper.unmount()
  })

  it('shows workflow and task outcomes before suite coverage and the run counts', () => {
    const summary = { ...props.summary,
      workflowOutcomes: { passed: 6, failed: 4, skipped: 0, errors: 0, unknown: 0 },
      workflowCoverage: { verifiedRuns: 1, recorded: 10, missing: 2, planned: 12 }
    }
    const wrapper = mount(VersionSummaryPanel, { props: { summary } })
    expect(wrapper.findAll('h4').map(heading => heading.text())).toEqual([
      'Workflow outcomes', 'Task outcomes', 'Suite coverage', 'Bug occurrences'
    ])
    expect(wrapper.findAll('[role="img"]').map(chart => chart.text())).toEqual([
      '60% passed', '66% passed'
    ])
    wrapper.unmount()
  })

  it('opens the selected preview group using the already displayed counts', async () => {
    const group = { tickets: [{ key: 'TEST-1' }], search: 'https://jira.example.test/issues/' }
    const wrapper = mount(VersionSummaryPanel, { props: { summary: { ...props.summary, bugsIncomplete: true,
      bugPreviews: { total: group, opened: group, existing: group }
    } } })
    const bugs = wrapper.get('[data-testid="summary-bugs"]')
    expect(bugs.find('a').exists()).toBe(false)
    expect(bugs.text()).toContain('Partial total')
    expect(bugs.findAll('dd').map(count => count.text())).toEqual(['4', '1', '3'])
    for (const [groupName, label] of [['total', 'total'], ['opened', 'new'], ['existing', 'existing']]) {
      await bugs.get(`button[aria-label="Preview ${label} Jira issues"]`).trigger('click')
      expect(wrapper.emitted('preview').at(-1)[0]).toBe(groupName)
    }
    await wrapper.setProps({ showBugPreviews: false })
    expect(bugs.findAll('dd button')).toHaveLength(0)
    wrapper.unmount()
  })

  it('shows an empty summary without invalid percentages', () => {
    const wrapper = mount(VersionSummaryPanel, { props: { ...props,
      summary: { suiteRuns: 0, workflows: 0, tasks: 0, passed: 0, failed: 0, skipped: 0, bugs: 0, bugOccurrences: { total: 0, opened: 0, existing: 0, unknown: 0 } }
    } })
    expect(wrapper.text()).toContain('No tasks recorded')
    expect(wrapper.html()).not.toMatch(/NaN|Infinity/)
    expect(wrapper.get('[data-testid="summary-tasks"] dd').text()).toBe('0')
    expect(wrapper.get('[aria-label="Task outcomes"]').findAll('dd').map(count => count.text())).toEqual(['0', '0', '0', '0'])
    expect(wrapper.findAll('[data-testid="summary-bugs"] dd').map(count => count.text())).toEqual(['0', '0', '0'])
    expect(wrapper.find('[role="img"][aria-label$=" tasks"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows missing counters and bug totals as unavailable without a partial outcome chart', () => {
    const wrapper = mount(VersionSummaryPanel, { props: { ...props,
      summary: { ...props.summary, skipped: null, bugs: null, bugOccurrences: null }
    } })
    expect(wrapper.get('[data-testid="summary-skipped"] dd').text()).toContain('Count unavailable')
    expect(wrapper.get('[data-testid="summary-bugs"]').text()).toContain('Counts unavailable.')
    expect(wrapper.text()).toContain('Some task counts are unavailable.')
    expect(wrapper.find('[role="img"][aria-label$=" tasks"]').exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/NaN|Infinity|% passed/)
    wrapper.unmount()
  })

  it('retains the source totals and flags a breakdown that does not add up', () => {
    const wrapper = mount(VersionSummaryPanel, { props: { summary: { ...props.summary, tasks: 30 } } })
    expect(wrapper.get('[data-testid="summary-tasks"] dd').text()).toBe('30')
    expect(wrapper.get('[aria-label="Task outcomes"]').findAll('dd').map(count => count.text())).toEqual(['30', '19', '4', '6'])
    expect(wrapper.text()).toContain('Task outcomes do not add up to Total tasks.')
    expect(wrapper.find('[role="img"][aria-label$=" tasks"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('includes execution errors and unknown verdicts in the workflow denominator', async () => {
    const summary = { ...props.summary, workflowOutcomes: { passed: 6, failed: 1, skipped: 1, errors: 1, unknown: 1 } }
    const wrapper = mount(VersionSummaryPanel, { props: { summary } })
    const [workflows, tasks] = wrapper.findAll('[role="img"]')
    expect(workflows.text()).toBe('60% passed')
    expect(workflows.attributes('aria-label')).toBe('10 recorded workflow executions. Passed 6, Failed 1, Skipped 1, Execution errors 1, Unknown verdict 1.')
    expect(tasks.text()).toBe('66% passed')

    await wrapper.setProps({ summary: { ...summary, workflows: 11 } })
    expect(wrapper.text()).toContain('Workflow outcomes do not add up to recorded executions.')
    expect(wrapper.findAll('[role="img"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows missing results beside recorded outcomes without changing the workflow donut', () => {
    const summary = { ...props.summary, workflowOutcomes: { passed: 6, failed: 4, skipped: 0, errors: 0, unknown: 0 },
      workflowCoverage: { missing: 8, unavailableRuns: 0 } }
    const wrapper = mount(VersionSummaryPanel, { props: { summary } })
    const coverage = wrapper.get('[data-testid="summary-workflow-missing"]')
    expect(coverage.get('dt').text()).toBe('No recorded results')
    expect(coverage.findAll('dd').map(count => count.text())).toEqual(['8'])
    const outcomes = wrapper.get('[aria-label="Recorded workflow outcomes"]')
    expect(outcomes.findAll('dt').map(label => label.text())).toEqual(['Recorded workflows', 'Passed 60%', 'Failed 40%', 'Skipped 0%'])
    expect(outcomes.findAll('dd').map(value => value.text())).toEqual(['10', '6', '4', '0'])
    expect(wrapper.get('[role="img"][aria-label^="10 recorded workflow"]').text()).toBe('60% passed')
    expect(wrapper.get('[data-testid="summary-skipped"] dd').text()).toBe('6')
    wrapper.unmount()
  })

  it.each([
    [undefined, ['— Count unavailable'], 'Suite coverage is unavailable.'],
    [{ missing: null, unavailableRuns: 76, suiteRuns: 0 }, ['— Count unavailable'], 'Suite plans could not be verified.'],
    [{ missing: null, unavailableRuns: 1 }, ['— Count unavailable'], 'Suite coverage is unavailable for 1 run.'],
    [{ missing: 0, unavailableRuns: 0 }, ['0']],
    [{ missing: 8, unavailableRuns: 2 }, ['8 confirmed'], 'Suite coverage is unavailable for 2 runs.']
  ])('shows only verified coverage from %j', (workflowCoverage, expected, notice) => {
    const wrapper = mount(VersionSummaryPanel, { props: { summary: { ...props.summary, workflowCoverage } } })
    expect(wrapper.get('[data-testid="summary-workflow-missing"]').findAll('dd').map(count => count.text())).toEqual(expected)
    expect(wrapper.find('[data-testid="suite-coverage-notice"]').exists()).toBe(Boolean(notice))
    if (notice) expect(wrapper.get('[data-testid="suite-coverage-notice"]').text()).toBe(notice)
    wrapper.unmount()
  })

  it.each([[999, '>99%'], [1, '<1%'], [1000, '100%'], [0, '0%']])('shows %i of 1000 accurately as %s', (passed, rate) => {
    const wrapper = mount(VersionSummaryPanel, { props: { summary: { ...props.summary, tasks: 1000, passed, failed: 1000 - passed, skipped: 0 } } })
    expect(wrapper.text()).toContain(`${rate} passed`)
    wrapper.unmount()
  })
})
