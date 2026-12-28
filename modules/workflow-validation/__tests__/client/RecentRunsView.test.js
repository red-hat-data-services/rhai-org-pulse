import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import RecentRunsView from '../../client/views/RecentRunsView.vue'
import RunBugPreview from '../../client/components/RunBugPreview.vue'
import { filters, resetFilters } from '../../client/composables/useWorkflowValidation'
import { apiRequest } from '@shared/client/services/api'
import fixture from '../fixtures/recent-runs.json'
import suiteRuns from '../fixtures/recent-run-suite-runs.json'
import { createHash } from 'node:crypto'
import * as versionRules from '../../lib/versions.js'
const { parseRecentRuns, pageRecentRuns } = require('../../server/recent-runs')(versionRules)

vi.mock('@shared/client/services/api', () => ({ apiRequest: vi.fn() }))
const options = { versions: ['3.6.0-ea.2', '3.5.0', 'older'], suites: ['release_gate', 'exploratory_specs', 'ad-hoc'] }
/** Build a complete page fixture and allow explicit pagination overrides. */
function page(rows = fixture.rows, values = {}) {
  return { rows, total: rows.length, start: rows.length ? 1 : 0, end: rows.length,
    nextCursor: null, previousCursor: null, options, ...values }
}
const request = call => new URL(apiRequest.mock.calls.at(call)[0], 'http://localhost').searchParams

describe('Recent Runs', () => {
  let wrapper
  const button = name => wrapper.findAll('button').find(item => item.text() === name)
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); apiRequest.mockReset().mockResolvedValue(page()); resetFilters() })
  afterEach(() => { wrapper?.unmount(); vi.useRealTimers() })

  it('starts with internal suites hidden, independent of shared filters', async () => {
    Object.assign(filters, { version: 'older', testSuite: 'another-suite', invocationId: 'another-run', dateFrom: '2000-01-01' })
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.get('details summary').text()).toBe('More filters')
    expect(wrapper.get('details input[type="checkbox"]').element.checked).toBe(false)
    expect(request(0).getAll('suites')).toEqual(['aramco', 'release_gate', 'release-gate'])
    expect(Object.fromEntries(request(0))).toMatchObject({ pageSize: '20', includeBugs: 'false', includeBugTickets: 'true', includeSummary: 'true', sortField: 'timestamp', sortDir: 'desc' })
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.findAll('thead th').map(cell => cell.attributes('aria-label'))).toEqual(['Test suite', 'Version', 'FBC fragment', 'Executed at (UTC)', 'Workflows', 'Tasks', 'Passed', 'Failed', 'Skipped', 'Total bugs'])
    expect(wrapper.findAll('th button')).toHaveLength(3)
    expect(wrapper.findAll('th select')).toHaveLength(0)
    expect(wrapper.get('button[aria-label="Sort execution time"]').text()).toContain('↓')
    expect(wrapper.get('nav[aria-label="Recent run pages"]').text()).toContain('Showing 1–3 of 3 runs')
    expect(button('Previous').element.disabled).toBe(true)
    expect(button('Next').element.disabled).toBe(true)
    expect(wrapper.text()).not.toContain('All versions · All suites · All run IDs · All time')
    expect(wrapper.text()).toContain('Version unavailable')
    expect(wrapper.findAll('time')).toHaveLength(2)
    expect(wrapper.text()).toContain('FBC not recorded')
    expect(wrapper.text()).not.toMatch(/Build date|Jenkins|Image release/)
  })

  it('renders API summary totals and applies the bug filter from page one', async () => {
    const summary = { suiteRuns: 47, workflows: 100, tasks: 500, passed: 400, failed: 50, skipped: 50, bugs: 7, bugOccurrences: { total: 9, opened: 2, existing: 7, unknown: 0 } }
    const row = { ...fixture.rows[0], workflows: 3, tasks: 12, passed: 9, failed: 1, skipped: 2, bugs: 2 }
    apiRequest.mockResolvedValue(page([row], { summary, total: 47, nextCursor: 'next-page' }))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="summary-suiteRuns"] dd').text()).toBe('47')
    expect(wrapper.findAll('[data-testid="summary-bugs"] dd').map(count => count.text())).toEqual(['9', '2', '7'])
    expect(wrapper.get('tbody tr').findAll('td').slice(4).map(cell => cell.text())).toEqual(['3', '12', '9', '1', '2', '2'])
    await button('Next').trigger('click')
    await flushPromises()
    expect(request(-1).get('cursor')).toBe('next-page')
    apiRequest.mockResolvedValue(page([row], { summary, bugFilterIncomplete: true }))
    await button('Contains bugs only').trigger('click')
    await flushPromises()
    expect(request(-1).get('bugsOnly')).toBe('true')
    expect(request(-1).has('cursor')).toBe(false)
    expect(wrapper.text()).toContain('This filter shows only verified matches.')
    expect(wrapper.get('[data-testid="summary-suiteRuns"] dd').text()).toBe('47')
  })

  it('shows the FBC fallback and the UTC execution time when build metadata exists', async () => {
    apiRequest.mockResolvedValueOnce(page([{ ...fixture.rows[0], buildDate: '2026-11-05T01:14:40+02:00', timestamp: '2026-11-05T23:14:40Z' }]))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    const cells = wrapper.get('tbody tr').findAll('td')
    expect(cells[2].text()).toBe('FBC not recorded')
    expect(cells[2].find('time').exists()).toBe(false)
    expect(cells[3].get('time').text()).toBe('5 Nov 2026, 23:14:40')
    expect(cells[3].get('time').attributes('datetime')).toBe('2026-11-05T23:14:40Z')
  })

  it('falls back to execution time sorting for a saved build-date sort and cursor', async () => {
    const nav = { params: ref({ recentSortField: 'buildDate', recentSort: 'asc', recentCursor: 'old-build-page' }) }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(request(0).get('sortField')).toBe('timestamp')
    expect(request(0).get('sortDir')).toBe('desc')
    expect(request(0).has('cursor')).toBe(false)
    expect(wrapper.get('th[aria-label="FBC fragment"]').find('button').exists()).toBe(false)
  })

  it('opens exact runs from the whole row by click and Enter without a version filter', async () => {
    const nav = { navigateTo: vi.fn() }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(wrapper.findAll('tbody a')).toHaveLength(0)
    for (const [index, row] of wrapper.findAll('tbody tr').entries()) {
      const run = fixture.rows[index]
      await row.trigger(index % 2 ? 'keydown.enter' : 'click')
      expect(nav.navigateTo).toHaveBeenLastCalledWith('overview', { exactRun: '1', version: '', testSuite: run.suite,
        invocationId: run.invocationId, datePreset: 'all', dateFrom: '', dateTo: '' })
      expect(row.attributes('tabindex')).toBe('0')
    }
  })

  it('opens the run preview without navigating and keeps zero and unavailable counts distinct', async () => {
    const total = { tickets: [{ key: 'RHOAIENG-1' }], search: 'https://redhat.atlassian.net/issues/' }
    apiRequest.mockResolvedValueOnce(page(fixture.rows.map((row, index) => ({ ...row, bugs: [1, 0, null][index],
      bugTickets: index === 0 ? { status: 'ready', outcomes: { opened: 1, existing: 0 }, previews: { total } }
        : { status: index === 1 ? 'empty' : 'unavailable' }
    }))))
    const nav = { navigateTo: vi.fn() }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav }, stubs: { RunBugPreview: true } } })
    await flushPromises()
    const trigger = wrapper.get('tbody button[aria-label="Preview total Jira issues"]')
    await trigger.trigger('click')
    await trigger.trigger('keydown.enter')
    expect(nav.navigateTo).not.toHaveBeenCalled()
    expect(wrapper.getComponent(RunBugPreview).props('preview')).toMatchObject(total)
    const cells = wrapper.findAll('tbody tr').map(row => row.findAll('td').at(-1))
    expect(cells[1].find('button').exists()).toBe(false)
    expect(cells[1].get('div > span').text()).toBe('0')
    expect(cells[2].text()).toBe('—')
    expect(cells[2].find('button').exists()).toBe(false)
    await wrapper.get('tbody tr td').trigger('click')
    expect(nav.navigateTo).toHaveBeenCalledTimes(1)
  })

  it('visits subsequent and previous pages without applying shared filters', async () => {
    apiRequest.mockResolvedValueOnce(page(fixture.rows, { total: 45, nextCursor: 'page-two' }))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    apiRequest.mockResolvedValueOnce(page([fixture.rows[1]], { total: 45, start: 21, end: 21, previousCursor: 'page-one' }))
    await button('Next').trigger('click')
    await flushPromises()
    expect(request(1).get('cursor')).toBe('page-two')
    expect(wrapper.text()).toContain('Showing 21–21 of 45 runs')
    apiRequest.mockResolvedValueOnce(page())
    await button('Previous').trigger('click')
    await flushPromises()
    expect(request(2).get('cursor')).toBe('page-one')
  })

  it('automatically applies multiple versions and custom dates, then clears everything', async () => {
    apiRequest.mockResolvedValueOnce(page(fixture.rows, { nextCursor: 'next-page', total: 40 }))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    await wrapper.findAll('button[aria-controls]')[0].trigger('click')
    const checkbox = value => wrapper.findAll('[role="group"] label').find(label => label.text() === value).get('input')
    await checkbox('older').setValue(true)
    await checkbox('3.5.0').setValue(true)
    await wrapper.findAll('button[aria-controls]')[1].trigger('click')
    await wrapper.findAll('[role="group"]')[1].findAll('label').find(label => label.text() === 'Release Gate').get('input').setValue(true)
    await wrapper.get('input[aria-label="Run ID"]').setValue('original-run')
    await wrapper.get('input[aria-label="Run ID"]').trigger('keydown.enter')
    await wrapper.get('select[aria-label="Date Range"]').setValue('custom')
    await wrapper.get('input[aria-label="Start Date (UTC)"]').setValue('2026-01-01')
    await wrapper.get('input[aria-label="End Date (UTC)"]').setValue('2026-02-01')
    await wrapper.get('button[aria-label="Sort test suite"]').trigger('click')
    await flushPromises()
    expect(request(-1).getAll('versions')).toEqual(['3.5.0', 'older'])
    expect(request(-1).getAll('suites')).toEqual(['release_gate', 'release-gate'])
    expect(Object.fromEntries(request(-1))).toMatchObject({ runQuery: 'original-run', dateFrom: '2026-01-01', dateTo: '2026-02-01', sortField: 'suite', sortDir: 'asc' })
    expect(request(-1).has('cursor')).toBe(false)
    expect(wrapper.find('button[type="submit"]').exists()).toBe(false)
    await button('Clear filters').trigger('click')
    await flushPromises()
    expect(request(-1).getAll('suites')).toEqual(['aramco', 'release_gate', 'release-gate'])
    const cleared = request(-1)
    cleared.delete('suites')
    expect(Object.fromEntries(cleared)).toEqual({ pageSize: '20', includeBugs: 'false', includeBugTickets: 'true', includeSummary: 'true', includeAdjacent: 'true', adjacentPageCount: '3', sortField: 'timestamp', sortDir: 'desc' })
    expect(wrapper.get('select[aria-label="Date Range"]').element.value).toBe('all')
    expect(wrapper.find('input[type="date"]').exists()).toBe(false)
    expect(filters.version).toBe('')
  })

  it('uses only the latest preview and suite results when requests finish out of order', async () => {
    const params = ref({ recentSuites: '["aramco","release_gate"]', recentExternalOnly: 'false' })
    const nav = { params, updateParams: values => { params.value = { ...params.value, ...values } } }
    const jira = key => ({
      bugOccurrences: { total: 1 }, bugPreviews: { total: { tickets: [{ key }], search: `https://jira.example.test/issues/?jql=key%20%3D%20${key}` } }
    })
    apiRequest.mockResolvedValueOnce(page(fixture.rows, { summary: jira('OLD-1') }))
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav }, stubs: { RunBugPreview: true } } })
    await flushPromises()
    const total = wrapper.get('[data-testid="summary-bugs"]')
    expect(total.get('button[aria-label="Preview total Jira issues"]').exists()).toBe(true)
    let finishFirst, finishSecond
    apiRequest.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve }))
    await wrapper.findAll('button[aria-controls]')[1].trigger('click')
    const suite = name => wrapper.findAll('[role="group"] label').find(label => label.text() === name).get('input')
    await suite('Release Gate').setValue(false)
    await suite('Exploratory Specs').setValue(true)
    expect(total.find('button[aria-label="Preview total Jira issues"]').exists()).toBe(false)
    finishSecond(page([{ ...fixture.rows[0], invocationId: 'latest' }], { summary: jira('LATEST-1') }))
    await flushPromises()
    finishFirst(page([{ ...fixture.rows[0], invocationId: 'stale' }], { summary: jira('STALE-1') }))
    await flushPromises()
    expect(wrapper.get('tbody tr').text()).toContain('latest')
    await total.get('button[aria-label="Preview total Jira issues"]').trigger('click')
    expect(wrapper.getComponent(RunBugPreview).props('preview').tickets).toEqual([{ key: 'LATEST-1' }])
    expect(params.value.recentSuites).toBe('["aramco","exploratory_specs"]')
  })

  it('keeps All suites checked when users activate it again', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    await wrapper.get('details input[type="checkbox"]').setValue(true)
    await flushPromises()
    await wrapper.findAll('button[aria-controls]')[1].trigger('click')
    const all = wrapper.get('[role="group"] label input')
    await all.setValue(true)
    await flushPromises()
    expect(all.element.checked).toBe(true)
    await all.setValue(false)
    expect(all.element.checked).toBe(true)
    expect(request(-1).has('suites')).toBe(false)
  })

  it('removes only the selected filter chip and resets pagination', async () => {
    const params = ref({ recentVersions: '["3.6.0","3.5.0"]', recentSuites: '["aramco","release_gate"]',
      recentRun: 'sample-12', recentFrom: '2026-11-18', recentTo: '2026-11-24', recentBugsOnly: 'true', recentCursor: 'page-two' })
    const nav = { params, updateParams: values => { params.value = { ...params.value, ...values } } }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    const list = wrapper.get('[aria-label="Applied filters"]')
    expect(list.findAll('button').map(chip => chip.text())).toEqual([
      'Version: 3.6.0', 'Version: 3.5.0', 'Suite: Aramco', 'Suite: Release Gate', 'Run ID: sample-12',
      'Date: 2026-11-18 to 2026-11-24 (UTC)', 'Contains bugs only'
    ])
    const remove = async label => { await list.get(`button[aria-label="${label}"]`).trigger('click'); await flushPromises() }
    await remove('Remove suite Aramco')
    expect(request(-1).getAll('suites')).toEqual(['release_gate'])
    expect(request(-1).getAll('versions')).toEqual(['3.6.0', '3.5.0'])
    expect(request(-1).get('cursor')).toBeNull()
    await remove('Remove version 3.6.0')
    expect(request(-1).getAll('versions')).toEqual(['3.5.0'])
    await remove('Remove date range filter')
    expect(request(-1).has('dateFrom')).toBe(false)
    expect(request(-1).has('dateTo')).toBe(false)
    expect(wrapper.get('select[aria-label="Date Range"]').element.value).toBe('all')
    await remove('Remove run ID filter')
    expect(request(-1).has('runQuery')).toBe(false)
    await remove('Remove contains bugs only filter')
    expect(request(-1).has('bugsOnly')).toBe(false)
    expect(list.findAll('button').map(chip => chip.text())).toEqual(['Version: 3.5.0', 'Suite: Release Gate'])
  })

  it('removes a chip from the visible results when a draft edit is invalid or failed', async () => {
    const params = ref({ recentSuites: '["aramco","release_gate"]', recentFrom: '2026-11-18', recentTo: '2026-11-24' })
    const nav = { params, updateParams: values => { params.value = { ...params.value, ...values } } }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    const start = wrapper.get('input[aria-label="Start Date (UTC)"]')
    await start.setValue('2026-11-25')
    expect(wrapper.get('[role="alert"]').text()).toContain('Start Date must be on or before End Date')
    await wrapper.get('button[aria-label="Remove suite Aramco"]').trigger('click')
    await flushPromises()
    expect(request(-1).get('dateFrom')).toBe('2026-11-18')
    expect(request(-1).getAll('suites')).toEqual(['release_gate'])
    expect(start.element.value).toBe('2026-11-18')

    apiRequest.mockRejectedValueOnce(new Error('Service unavailable'))
    await wrapper.get('select[aria-label="Date Range"]').setValue('all')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('The previous results are still shown.')
    await wrapper.get('button[aria-label="Remove suite Release Gate"]').trigger('click')
    await flushPromises()
    expect(request(-1).get('dateFrom')).toBe('2026-11-18')
    expect(request(-1).has('suites')).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('restarts stale version pages with the same filters and sorting', async () => {
    const params = ref({ recentVersions: '["3.5.0","3.6.0"]', recentSuite: 'release_gate',
      recentRun: 'original', recentSortField: 'version', recentSort: 'asc',
      recentDatePreset: 'custom', recentFrom: '2026-01-01', recentTo: '2026-02-01' })
    const nav = { params, updateParams: vi.fn(values => { params.value = { ...params.value, ...values } }) }
    apiRequest.mockResolvedValueOnce(page(fixture.rows, { total: 21, nextCursor: 'old-page-two' }))
      .mockRejectedValueOnce(Object.assign(new Error('Run versions changed. Return to the first page to continue.'),
        { status: 409, data: { code: 'STALE_CURSOR' } }))
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    await button('Next').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Run versions changed')
    expect(wrapper.findAll('tbody tr')).toHaveLength(fixture.rows.length)
    await button('Return to first page').trigger('click')
    await flushPromises()
    expect(Object.fromEntries(request(-1))).toMatchObject({ suites: 'release_gate', runQuery: 'original',
      sortField: 'version', sortDir: 'asc', dateFrom: '2026-01-01', dateTo: '2026-02-01', refresh: 'true' })
    expect(request(-1).getAll('versions')).toEqual(['3.6.0', '3.5.0'])
    expect(request(-1).has('cursor')).toBe(false)
    expect(params.value.recentCursor).toBe('')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('waits for Enter before applying a Run ID and returns to the first page', async () => {
    apiRequest.mockResolvedValueOnce(page(fixture.rows, { total: 45, nextCursor: 'page-two' }))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    await button('Next').trigger('click')
    await flushPromises()
    await wrapper.get('input[aria-label="Run ID"]').setValue('or')
    expect(button('Refresh').element.disabled).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(apiRequest).toHaveBeenCalledTimes(2)
    await wrapper.get('input[aria-label="Run ID"]').setValue('original')
    await vi.advanceTimersByTimeAsync(1000)
    expect(apiRequest).toHaveBeenCalledTimes(2)
    await wrapper.get('input[aria-label="Run ID"]').trigger('keydown.enter')
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(3)
    expect(request(-1).get('runQuery')).toBe('original')
    expect(request(-1).has('cursor')).toBe(false)
  })

  it('discards an unsubmitted search when clearing or leaving the page', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    await wrapper.get('input[aria-label="Run ID"]').setValue('queued')
    await button('Clear filters').trigger('click')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(2)
    expect(request(-1).has('runQuery')).toBe(false)
    expect(wrapper.get('input[aria-label="Run ID"]').element.value).toBe('')
    await wrapper.get('input[aria-label="Run ID"]').setValue('leaving')
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(300)
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })

  it('waits for valid custom dates and cancels an older request when the range becomes invalid', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    await wrapper.get('select[aria-label="Date Range"]').setValue('custom')
    let resolve
    apiRequest.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await wrapper.get('input[aria-label="Start Date (UTC)"]').setValue('2026-02-01')
    const calls = apiRequest.mock.calls.length
    await wrapper.get('input[aria-label="End Date (UTC)"]').setValue('2026-01-01')
    expect(apiRequest.mock.calls.at(-1)[1].signal.aborted).toBe(true)
    resolve(page([{ ...fixture.rows[0], invocationId: 'obsolete-date-response' }]))
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(calls)
    expect(wrapper.text()).not.toContain('obsolete-date-response')
    expect(wrapper.get('[role="alert"]').text()).toContain('Start Date must be on or before End Date')
    for (const heading of wrapper.findAll('th button')) await heading.trigger('click')
    expect(apiRequest).toHaveBeenCalledTimes(calls)
    await wrapper.get('input[aria-label="End Date (UTC)"]').setValue('2026-03-01')
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(calls + 1)
    expect(request(-1).get('dateTo')).toBe('2026-03-01')
    expect(request(-1).get('sortField')).toBe('timestamp')
    expect(request(-1).get('sortDir')).toBe('desc')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('waits for a valid restored URL range before fetching, including navigation and refresh', async () => {
    const params = ref({ recentFrom: '2026-02-01', recentTo: '2026-01-01' })
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: { params } } } })
    await flushPromises()
    expect(apiRequest).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('Start Date must be on or before End Date')
    await button('Refresh').trigger('click')
    expect(apiRequest).not.toHaveBeenCalled()
    params.value = { recentFrom: '2026-01-01', recentTo: '2026-02-01' }
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(1)
    params.value = { recentFrom: '2026-03-01', recentTo: '2026-02-01' }
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[role="alert"]').text()).toContain('Start Date must be on or before End Date')
  })

  it('hydrates its own URL state and synchronizes successful selections without duplicate loads', async () => {
    const params = ref({ recentVersion: '3.5.0', recentSort: 'asc', recentCursor: 'saved-page', version: 'unrelated' })
    const nav = { params, updateParams: vi.fn(values => { params.value = { ...params.value, ...values } }) }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(Object.fromEntries(request(0))).toMatchObject({ versions: '3.5.0', sortDir: 'asc', cursor: 'saved-page' })
    expect(apiRequest).toHaveBeenCalledTimes(1)
    await button('Clear filters').trigger('click')
    await flushPromises()
    expect(nav.updateParams).toHaveBeenLastCalledWith(expect.objectContaining({ recentVersion: '', recentSort: 'desc', recentCursor: '' }), { push: false })
    expect(apiRequest).toHaveBeenCalledTimes(2)
    params.value = { recentRun: 'restored-search' }
    await flushPromises()
    expect(request(2).get('runQuery')).toBe('restored-search')
  })

  it.each([1, 2])('preserves a v%s bookmark scope through Refresh, reload, and page navigation', async v => {
    const rows = Array.from({ length: 47 }, (_, index) => ({ suite: 'suite', invocationId: `legacy-${index}`,
      rhoaiVersion: '3.6', timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString() }))
    const hash = value => createHash('sha256').update(value).digest('hex')
    const scope = hash(JSON.stringify([{ version: '3.6', suite: '', runQuery: '', dateFrom: '', dateTo: '' }, 'desc', 20]))
    const origin = rows[27], identity = value => v === 1 ? value : hash(value)
    const cursor = Buffer.from(JSON.stringify({ v, scope, direction: 'after',
      anchor: [Date.parse(origin.timestamp), identity(origin.suite), identity(origin.invocationId)] })).toString('base64url')
    apiRequest.mockImplementation(async url => {
      const query = new URL(url, 'http://localhost').searchParams
      return pageRecentRuns(rows, parseRecentRuns({ ...Object.fromEntries(query), versions: query.getAll('versions') }))
    })
    const params = ref({ recentVersion: '3.6', recentCursor: cursor })
    const nav = { params, updateParams: vi.fn(values => { params.value = { ...params.value, ...values } }) }
    const mountView = () => mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    wrapper = mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('Showing 21–40 of 47 runs')
    expect(wrapper.get('button[aria-controls]').text()).toContain('3.6 GA')
    for (let reload = 0; reload < 2; reload++) {
      await button('Refresh').trigger('click')
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('Showing 21–40 of 47 runs')
      expect(request(-1).getAll('versions')).toEqual(['3.6'])
      expect(request(-1).get('cursor')).toBe(cursor)
      if (!reload) { wrapper.unmount(); wrapper = mountView(); await flushPromises() }
    }
    await button('Next').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Showing 41–47 of 47 runs')
    await button('Refresh').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await button('Previous').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Showing 21–40 of 47 runs')
    await wrapper.get('button[aria-label="Sort version"]').trigger('click')
    await flushPromises()
    expect(request(-1).getAll('versions')).toEqual(['3.6.0'])
    expect(request(-1).has('cursor')).toBe(false)
  })

  it('ignores a late response after a newer filter request and aborts the old fetch', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    let resolve
    apiRequest.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await button('Refresh').trigger('click')
    await wrapper.get('input[aria-label="Run ID"]').setValue('newer')
    apiRequest.mockResolvedValueOnce(page([{ ...fixture.rows[0], invocationId: 'newer' }]))
    await wrapper.get('input[aria-label="Run ID"]').trigger('keydown.enter')
    await flushPromises()
    expect(apiRequest.mock.calls[1][1].signal.aborted).toBe(true)
    resolve(page([{ ...fixture.rows[0], invocationId: 'old-response' }]))
    await flushPromises()
    expect(wrapper.text()).toContain('newer')
    expect(wrapper.text()).not.toContain('old-response')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('keeps unsubmitted search text while the existing results refresh', async () => {
    const params = ref({})
    const nav = { params, updateParams: vi.fn(values => { params.value = { ...params.value, ...values } }) }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    let resolve
    apiRequest.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await button('Refresh').trigger('click')
    expect(request(-1).get('refresh')).toBe('true')
    await wrapper.get('input[aria-label="Run ID"]').setValue('new-search')
    expect(apiRequest.mock.calls[1][1].signal.aborted).toBe(false)
    resolve(page([{ ...fixture.rows[0], invocationId: 'refreshed-run' }]))
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(wrapper.text()).toContain('refreshed-run')
    expect(wrapper.get('input[aria-label="Run ID"]').element.value).toBe('new-search')
    expect(apiRequest).toHaveBeenCalledTimes(2)
    expect(params.value.recentRun).toBe('')
    apiRequest.mockResolvedValueOnce(page([{ ...fixture.rows[0], invocationId: 'new-search' }]))
    await wrapper.get('input[aria-label="Run ID"]').trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.text()).toContain('new-search')
    expect(params.value.recentRun).toBe('new-search')
  })

  it('shows empty results only after success and always keeps pagination visible', async () => {
    let resolve
    apiRequest.mockReturnValue(new Promise(done => { resolve = done }))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="workflow-results"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.text()).not.toContain('No runs are available')
    resolve(page([]))
    await flushPromises()
    expect(wrapper.text()).toContain('No runs match these filters.')
    expect(wrapper.get('nav').text()).toContain('Showing 0–0 of 0 runs')
  })

  it('retries initial failures and retains a previous page after refresh failure', async () => {
    apiRequest.mockRejectedValueOnce(new Error('Service unavailable'))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Service unavailable')
    expect(wrapper.text()).not.toContain('No runs are available')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    apiRequest.mockRejectedValueOnce(new Error('Refresh failed'))
    await button('Refresh').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.get('[role="alert"]').text()).toContain('The previous results are still shown')
  })

  it('rejects an old backend response without pagination instead of presenting a false total', async () => {
    apiRequest.mockResolvedValueOnce({ rows: fixture.rows })
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('invalid page')
    expect(wrapper.find('nav').exists()).toBe(false)
  })
  it('uses inclusive UTC dates for presets and shows date inputs only for Custom', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(new Date('2026-11-05T00:15:00Z'))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.find('input[type="date"]').exists()).toBe(false)
    for (const [preset, from] of [['7', '2026-10-30'], ['30', '2026-10-07'], ['90', '2026-08-08']]) {
      await wrapper.get('select[aria-label="Date Range"]').setValue(preset)
      await flushPromises()
      expect(request(-1).get('dateFrom')).toBe(from)
      expect(request(-1).get('dateTo')).toBe('2026-11-05')
    }
    await wrapper.get('select[aria-label="Date Range"]').setValue('custom')
    expect(wrapper.findAll('input[type="date"]')).toHaveLength(2)
    await wrapper.get('select[aria-label="Date Range"]').setValue('all')
    await flushPromises()
    expect(request(-1).has('dateFrom')).toBe(false)
  })

  it('toggles each heading and resets to its first direction when switching columns', async () => {
    const params = ref({ recentVersions: JSON.stringify(['3.5.0', '3.6.0-ea.2']) })
    const nav = { params, updateParams: vi.fn(values => { params.value = { ...params.value, ...values } }) }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    for (const [index, field, first] of [[0, 'suite', 'asc'], [1, 'version', 'desc'], [3, 'timestamp', 'desc']]) {
      const header = wrapper.findAll('th')[index]
      await header.get('button').trigger('click')
      await flushPromises()
      expect(request(-1).get('sortField')).toBe(field)
      expect(request(-1).get('sortDir')).toBe(first)
      expect(wrapper.findAll('th')[index].attributes('aria-sort')).toBe(first === 'asc' ? 'ascending' : 'descending')
      await header.get('button').trigger('click')
      await flushPromises()
      expect(request(-1).get('sortDir')).not.toBe(first)
    }
    for (const [index, first] of [[0, 'asc'], [1, 'desc'], [3, 'desc']]) {
      const sortButton = wrapper.findAll('th')[index].get('button')
      await sortButton.trigger('click')
      await flushPromises()
      expect(request(-1).get('sortDir')).toBe(first)
      expect(sortButton.text()).toContain(first === 'asc' ? '↑' : '↓')
      expect(request(-1).has('cursor')).toBe(false)
    }
    expect(JSON.parse(params.value.recentVersions)).toEqual(['3.6.0-ea.2', '3.5.0'])
    expect(params.value.recentSortField).toBe('timestamp')
  })

  it('reverses a pending sort on a second click and ignores the earlier response', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    let resolveEarlier
    apiRequest.mockReturnValueOnce(new Promise(resolve => { resolveEarlier = resolve }))
    const suiteHeading = wrapper.get('button[aria-label="Sort test suite"]')
    await suiteHeading.trigger('click')
    expect(request(-1).get('sortDir')).toBe('asc')
    apiRequest.mockResolvedValueOnce(page([{ ...fixture.rows[0], invocationId: 'latest-sort' }]))
    await suiteHeading.trigger('click')
    await flushPromises()
    expect(request(-1).get('sortDir')).toBe('desc')
    expect(apiRequest.mock.calls[1][1].signal.aborted).toBe(true)
    resolveEarlier(page([{ ...fixture.rows[0], invocationId: 'earlier-sort' }]))
    await flushPromises()
    expect(wrapper.text()).toContain('latest-sort')
    expect(wrapper.text()).not.toContain('earlier-sort')
    expect(wrapper.findAll('th')[0].attributes('aria-sort')).toBe('descending')
  })

  it('reverses the displayed sort after a different column request fails', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    apiRequest.mockRejectedValueOnce(new Error('Temporary failure'))
    await wrapper.get('button[aria-label="Sort test suite"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('th')[3].attributes('aria-sort')).toBe('descending')
    await wrapper.get('button[aria-label="Sort execution time"]').trigger('click')
    await flushPromises()
    expect(request(-1).get('sortField')).toBe('timestamp')
    expect(request(-1).get('sortDir')).toBe('asc')
  })

  it('does not fetch malformed saved versions and recovers through Clear', async () => {
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: { params: ref({ recentVersions: '[bad' }) } } } })
    await flushPromises()
    expect(apiRequest).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('saved version selection is invalid')
    await button('Clear filters').trigger('click')
    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(1)
  })

  it('does not navigate while a user is selecting run text', async () => {
    const nav = { navigateTo: vi.fn() }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'copied run ID' })
    await wrapper.get('tbody tr').trigger('click')
    expect(nav.navigateTo).not.toHaveBeenCalled()
    selection.mockRestore()
  })

  it('shows expected versus ran for a suite run and marks every other run ad hoc', async () => {
    apiRequest.mockResolvedValue(page(suiteRuns.rows))
    wrapper = mount(RecentRunsView)
    await flushPromises()
    const [suiteRun, withoutIds, adHoc] = wrapper.findAll('tbody tr')
    const workflows = row => row.findAll('td')[4]
    expect(suiteRun.get('[data-testid="run-kind"]').text()).toBe('Suite run')
    expect(workflows(suiteRun).get('span').text()).toBe('2 / 3')
    expect(workflows(suiteRun).get('[data-testid="run-workflows-missing"]').text()).toBe('1 without a result')
    expect(suiteRun.findAll('td')[8].text()).toBe(String(suiteRuns.rows[0].skipped))
    expect(workflows(suiteRun).attributes('title')).toBe('No result recorded for Fraud Detection Workflow Validation Spec')
    expect(withoutIds.get('[data-testid="run-kind"]').text()).toBe('Suite run')
    expect(workflows(withoutIds).get('span').text()).toBe('— / 3')
    expect(workflows(withoutIds).get('[data-testid="run-workflows-missing"]').text()).toBe('Coverage unavailable')
    expect(workflows(withoutIds).attributes('title')).toBe('Suite coverage is unavailable for this run.')
    // An ad hoc run keeps every result; it only has no expected count.
    expect(adHoc.get('[data-testid="run-kind"]').text()).toBe('Ad hoc')
    expect(adHoc.findAll('td').slice(4).map(cell => cell.get('span').text())).toEqual(['1', '4', '4', '0', '0', '0'])
    expect(workflows(adHoc).attributes('title')).toBeUndefined()
    apiRequest.mockResolvedValue(page([{ ...suiteRuns.rows[0], workflowsRan: 3, workflowsMissing: [] }]))
    await button('Refresh').trigger('click')
    await flushPromises()
    expect(workflows(wrapper.get('tbody tr')).get('span').text()).toBe('3 / 3')
    expect(wrapper.get('[data-testid="run-workflows-missing"]').text()).toBe('0 without a result')
    expect(workflows(wrapper.get('tbody tr')).attributes('title')).toBe('Every planned workflow has a recorded result.')
    // Expected workflows that could not be read leave the plain count.
    apiRequest.mockResolvedValue(page([{ ...suiteRuns.rows[0], suiteName: null, workflowsExpected: null, workflowsRan: null, workflowsMissing: null }]))
    await button('Refresh').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="run-kind"]').text()).toBe('Suite run')
    expect(workflows(wrapper.get('tbody tr')).get('span').text()).toBe('3')
    expect(wrapper.get('[data-testid="run-workflows-missing"]').text()).toBe('Coverage unavailable')
  })

  it('shows no run kind when the service does not report one', async () => {
    wrapper = mount(RecentRunsView)
    await flushPromises()
    expect(wrapper.findAll('[data-testid="run-kind"]')).toHaveLength(0)
  })

  it('filters to suite runs from page one, remembers the choice and removes it by its chip', async () => {
    const nav = { params: ref({}), updateParams: vi.fn() }
    apiRequest.mockResolvedValue(page(suiteRuns.rows))
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(request(-1).has('suiteRunsOnly')).toBe(false)
    await button('Suite runs only').trigger('click')
    await flushPromises()
    expect(request(-1).get('suiteRunsOnly')).toBe('true')
    expect(request(-1).has('cursor')).toBe(false)
    expect(button('Suite runs only').attributes('aria-pressed')).toBe('true')
    expect(nav.updateParams.mock.calls.at(-1)[0]).toMatchObject({ recentSuiteRunsOnly: 'true' })
    await wrapper.get('button[aria-label="Remove suite runs only filter"]').trigger('click')
    await flushPromises()
    expect(request(-1).has('suiteRunsOnly')).toBe(false)
    wrapper.unmount()
    nav.params.value = { recentSuiteRunsOnly: 'true' }
    wrapper = mount(RecentRunsView, { global: { provide: { moduleNav: nav } } })
    await flushPromises()
    expect(request(-1).get('suiteRunsOnly')).toBe('true')
  })

})
