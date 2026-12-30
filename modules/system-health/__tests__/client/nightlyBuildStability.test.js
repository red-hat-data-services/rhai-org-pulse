import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import NightlyHealthTable from '../../client/components/NightlyHealthTable.vue'
import FilterBar from '../../client/components/FilterBar.vue'
import { compareVersionRelease, parseVersionRelease } from '../../client/utils/versionFilter.js'
import {
  EMPTY_DAY_REASON,
  calendarDatesDesc,
  collectNightlyVersionReleases,
  defaultNightlyVersionRelease,
  deploymentReasonTooltip,
  emptyNightlyDayMessage,
  filterNightlyDayByVersionRelease,
  newestBuildWindow,
  nightlyBuildDates,
  stepBuildWindow,
  useNightlyHealthMatrix
} from '../../client/composables/useNightlyHealthMatrix'

/** One nightly BVT run of an RHOAI build version. */
function run(id, rhoaiVersion, startedAt, state = 'ready') {
  return {
    run_id: id,
    build_number: Number(id.split(':')[1]),
    started_at: startedAt,
    promotion_gate: { rhoai_version: rhoaiVersion },
    gates: [{ id: 'operator-health', source_status: 'passed', state: 'ready' }],
    components: [{ id: 'dashboard', name: 'Dashboard', state }]
  }
}

/** Nov 24: 3.7-EA1 (newer) + 3.6 GA; Nov 23: 3.6 GA only; Nov 22: 3.7-EA1 only. */
const payload = {
  schema_version: 1,
  days: [
    {
      date: '2026-11-24',
      stream_key: 'rhoai-nightly-bvt',
      latest_run_id: 'bvt:12',
      runs: [
        run('bvt:11', '3.6.0', '2026-11-24T01:00:00Z', 'failed'),
        run('bvt:12', '3.7.0-ea.1', '2026-11-24T05:00:00Z')
      ]
    },
    {
      date: '2026-11-23',
      stream_key: 'rhoai-nightly-bvt',
      latest_run_id: 'bvt:10',
      runs: [run('bvt:10', '3.6.0', '2026-11-23T05:00:00Z')]
    },
    {
      date: '2026-11-22',
      stream_key: 'rhoai-nightly-bvt',
      latest_run_id: 'bvt:9',
      runs: [run('bvt:9', '3.7.0-ea.1', '2026-11-22T05:00:00Z')]
    }
  ]
}

describe('parseVersionRelease / compareVersionRelease', () => {
  it('maps build versions to the filter version and release', () => {
    expect(parseVersionRelease('3.7.0-ea.1')).toEqual({ version: '3.7', release: 'EA1' })
    expect(parseVersionRelease('v3.6.0-ea.2')).toEqual({ version: '3.6', release: 'EA2' })
    expect(parseVersionRelease('3.6.0')).toEqual({ version: '3.6', release: 'GA' })
    expect(parseVersionRelease('3.5.3')).toEqual({ version: '3.5.3', release: 'GA' })
    expect(parseVersionRelease('3.6')).toEqual({ version: '3.6', release: 'GA' })
    expect(parseVersionRelease('rhoai-nightly')).toBeNull()
    expect(parseVersionRelease(null)).toBeNull()
  })

  it('orders 3.x-EA1 < 3.x-EA2 < 3.x < 3.x.1 < 3.(x+1)-EA1', () => {
    const order = [
      { version: '3.6', release: 'EA1' },
      { version: '3.6', release: 'EA2' },
      { version: '3.6', release: 'GA' },
      { version: '3.6.1', release: 'GA' },
      { version: '3.7', release: 'EA1' }
    ]
    const shuffled = [order[3], order[0], order[4], order[2], order[1]]
    expect(shuffled.sort(compareVersionRelease)).toEqual(order)
  })
})

describe('nightly version and date window helpers', () => {
  it('collects version/release pairs newest first', () => {
    expect(collectNightlyVersionReleases(payload)).toEqual([
      { version: '3.7', release: 'EA1' },
      { version: '3.6', release: 'GA' }
    ])
    expect(collectNightlyVersionReleases(null)).toEqual([])
  })

  it('opens on the newest version built inside the window, else the newest overall', () => {
    expect(defaultNightlyVersionRelease(payload, '2026-11-20', '2026-11-24')).toEqual({ version: '3.7', release: 'EA1' })
    // Nov 23 only has a 3.6 run
    expect(defaultNightlyVersionRelease(payload, '2026-11-23', '2026-11-23')).toEqual({ version: '3.6', release: 'GA' })
    expect(defaultNightlyVersionRelease(payload, '2026-12-01', '2026-12-05')).toEqual({ version: '3.7', release: 'EA1' })
    expect(defaultNightlyVersionRelease(null, '2026-12-01', '2026-12-05')).toBeNull()
    // reversed bounds mean the same window (without the Nov 22 run it only has the 3.6 one)
    const recent = { ...payload, days: payload.days.slice(0, 2) }
    expect(defaultNightlyVersionRelease(recent, '2026-11-23', '2026-11-20')).toEqual({ version: '3.6', release: 'GA' })
  })

  it('keeps only the matching runs of a day and re-selects the newest one', () => {
    const nov24 = payload.days[0]
    const ga = filterNightlyDayByVersionRelease(nov24, { version: '3.6', release: 'GA' })
    expect(ga.runs.map((r) => r.run_id)).toEqual(['bvt:11'])
    expect(ga.latest_run_id).toBe('bvt:11')

    const ea = filterNightlyDayByVersionRelease(nov24, { version: '3.7', release: 'EA1' })
    expect(ea.latest_run_id).toBe('bvt:12')

    expect(filterNightlyDayByVersionRelease(nov24, { version: '3.7', release: 'GA' })).toBeNull()
    expect(filterNightlyDayByVersionRelease(nov24, null)).toBe(nov24)
  })

  it('lists calendar dates newest first, inclusive', () => {
    expect(calendarDatesDesc('2026-11-20', '2026-11-24')).toEqual([
      '2026-11-24', '2026-11-23', '2026-11-22', '2026-11-21', '2026-11-20'
    ])
    expect(calendarDatesDesc('2026-11-28', '2026-12-01')).toEqual([
      '2026-12-01', '2026-11-30', '2026-11-29', '2026-11-28'
    ])
    expect(calendarDatesDesc('2026-11-24', '2026-11-20')).toEqual([])
    expect(calendarDatesDesc('bad', '2026-11-20')).toEqual([])
  })

  it('explains empty columns', () => {
    const filter = { version: '3.7', release: 'EA1' }
    expect(emptyNightlyDayMessage({ empty_reason: EMPTY_DAY_REASON.NO_RUNS }, filter))
      .toBe('No available nightly builds')
    expect(emptyNightlyDayMessage({ empty_reason: EMPTY_DAY_REASON.NO_MATCHING_RUNS }, filter))
      .toBe('No available 3.7 EA1 nightly builds')
    expect(emptyNightlyDayMessage({ empty_reason: EMPTY_DAY_REASON.NO_MATCHING_RUNS }, null))
      .toBe('No available nightly builds')
    expect(emptyNightlyDayMessage(payload.days[0], filter)).toBe('')
  })

  it('lists the days that have a build of a version, newest first', () => {
    expect(nightlyBuildDates(payload, { version: '3.7', release: 'EA1' })).toEqual(['2026-11-24', '2026-11-22'])
    expect(nightlyBuildDates(payload, { version: '3.6', release: 'GA' })).toEqual(['2026-11-24', '2026-11-23'])
    expect(nightlyBuildDates(payload, { version: '9.9', release: 'GA' })).toEqual([])
    expect(nightlyBuildDates(payload, { version: '3.7', release: 'EA1' }, '2026-11-23')).toEqual(['2026-11-24'])
    expect(nightlyBuildDates(null, null)).toEqual([])
  })

  it('pages by days with builds, however far apart they are', () => {
    // 3.7 GA in December: with 5 calendar days per page each build had a page of its own
    const dates = ['2026-12-25', '2026-12-23', '2026-12-15', '2026-12-14']
    expect(newestBuildWindow(dates, 5, '2026-12-30')).toEqual({ from: '2026-12-14', to: '2026-12-30' })
    expect(newestBuildWindow([], 5, '2026-12-30')).toBeNull()

    const newest = newestBuildWindow(dates, 2, '2026-12-30')
    expect(newest).toEqual({ from: '2026-12-23', to: '2026-12-30' })
    const older = stepBuildWindow(newest, -1, dates, 2, '2026-12-30')
    expect(older).toEqual({ from: '2026-12-14', to: '2026-12-15' })
    expect(stepBuildWindow(older, 1, dates, 2, '2026-12-30')).toEqual(newest)
    // nothing further on either side
    expect(stepBuildWindow(older, -1, dates, 2, '2026-12-30')).toEqual(older)
    expect(stepBuildWindow(newest, 1, dates, 2, '2026-12-30')).toEqual(newest)
    // several newer pages: the nearest one
    expect(stepBuildWindow({ from: '2026-12-10', to: '2026-12-14' }, 1, dates, 1, '2026-12-30'))
      .toEqual({ from: '2026-12-15', to: '2026-12-15' })
  })

  it('picks the deployment failure reason for the RHOAI Deployment cell', () => {
    const failed = {
      deployment: { state: 'failed', reason: '  Deploy RHOAI operator failed: Can Install RHODS Operator  ' }
    }
    expect(deploymentReasonTooltip(failed, 'operator-health'))
      .toBe('Deploy RHOAI operator failed: Can Install RHODS Operator')
    expect(deploymentReasonTooltip(failed, 'cluster-health')).toBeUndefined()
    expect(deploymentReasonTooltip(failed, 'dashboard')).toBeUndefined()
    expect(deploymentReasonTooltip({ deployment: { state: 'ready', reason: 'stale' } }, 'operator-health'))
      .toBeUndefined()
    expect(deploymentReasonTooltip({ deployment: { state: 'failed' } }, 'operator-health')).toBeUndefined()
    expect(deploymentReasonTooltip({}, 'operator-health')).toBeUndefined()
    expect(deploymentReasonTooltip(null, 'operator-health')).toBeUndefined()
  })

  it('builds one column per date in the window, with placeholders', () => {
    const options = ref({
      versionFilter: { version: '3.6', release: 'GA' },
      dateWindow: { from: '2026-11-21', to: '2026-11-24' }
    })
    const { visibleDays } = useNightlyHealthMatrix(ref(payload), null, null, options)
    expect(visibleDays.value.map((d) => [d.date, d.latest_run_id, d.empty_reason ?? null])).toEqual([
      ['2026-11-24', 'bvt:11', null],
      ['2026-11-23', 'bvt:10', null],
      ['2026-11-22', null, EMPTY_DAY_REASON.NO_MATCHING_RUNS],
      ['2026-11-21', null, EMPTY_DAY_REASON.NO_RUNS]
    ])
  })

  it('keeps the snapshot pager when no date window is given', () => {
    const { visibleDays } = useNightlyHealthMatrix(ref(payload))
    expect(visibleDays.value.map((d) => d.date)).toEqual(['2026-11-24', '2026-11-23', '2026-11-22'])
  })

  it('still applies the version filter on the snapshot pager (From or To cleared)', () => {
    const options = ref({ versionFilter: { version: '3.7', release: 'EA1' }, dateWindow: null })
    const { visibleDays } = useNightlyHealthMatrix(ref(payload), null, null, options)
    expect(visibleDays.value.map((d) => [d.date, d.latest_run_id, d.empty_reason ?? null])).toEqual([
      ['2026-11-24', 'bvt:12', null],
      ['2026-11-23', null, EMPTY_DAY_REASON.NO_MATCHING_RUNS],
      ['2026-11-22', 'bvt:9', null]
    ])
  })
})

describe('NightlyHealthTable in Nightly Build Stability mode', () => {
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function mountTable(props = {}) {
    wrapper = mount(NightlyHealthTable, {
      props: {
        payload,
        versionFilter: { version: '3.7', release: 'EA1' },
        dateWindow: { from: '2026-11-21', to: '2026-11-24' },
        cellsOpenDayPanel: false,
        ...props
      },
      attachTo: document.body
    })
    return wrapper
  }

  it('shows a message on dates without a run for the selected version', async () => {
    mountTable()
    await nextTick()
    const headers = wrapper.findAll('th.date-header')
    expect(headers).toHaveLength(4)
    expect(headers[1].text()).toContain('No available 3.7 EA1 nightly builds')
    // Only a 3.6 run that day: the date does not open a panel of other versions' runs
    expect(headers[1].find('button').exists()).toBe(false)
    expect(headers[3].text()).toContain('No available nightly builds')
    // Window pager only: no snapshot pager notice, hint or stream selector
    expect(wrapper.findAll('.pager-toolbar')).toHaveLength(1)
    expect(wrapper.find('.pager-job-select').exists()).toBe(false)
    expect(wrapper.find('.day-snapshot-hint').exists()).toBe(false)
  })

  it('shows the deployment failure reason in a card on hover or focus of the RHOAI Deployment cell', async () => {
    const reason = 'Cluster Health Check was aborted before it finished (the Jenkins agent went offline)'
    const withReason = structuredClone(payload)
    withReason.days[0].runs[1].deployment = { state: 'failed', reason_code: 'build_aborted', reason }
    mountTable({ payload: withReason, showDeploymentReason: true })
    await nextTick()
    const deploymentRow = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('RHOAI Deployment'))
    const cells = deploymentRow.findAll('.cell')
    // Nov 24 (3.7 EA1, bvt:12) has the reason; Nov 22 (bvt:9) has none
    expect(cells[0].classes()).toContain('cell--has-reason')
    expect(cells[0].attributes('tabindex')).toBe('0')
    expect(cells[1].classes()).not.toContain('cell--has-reason')
    expect(wrapper.findAll('.cell--has-reason')).toHaveLength(1)
    expect(document.body.querySelector('.nightly-reason-tip')).toBeNull()

    await cells[1].trigger('mouseenter')
    expect(document.body.querySelector('.nightly-reason-tip')).toBeNull()

    await cells[0].trigger('mouseenter')
    const tip = document.body.querySelector('.nightly-reason-tip')
    expect(tip?.getAttribute('role')).toBe('tooltip')
    expect(tip.textContent).toContain(reason)
    expect(cells[0].attributes('aria-describedby')).toBe(tip.id)

    await cells[0].trigger('mouseleave')
    expect(document.body.querySelector('.nightly-reason-tip')).toBeNull()

    await cells[0].trigger('focus')
    expect(document.body.querySelector('.nightly-reason-tip')).not.toBeNull()
    await cells[0].trigger('blur')
    expect(document.body.querySelector('.nightly-reason-tip')).toBeNull()
  })

  it('shows no deployment reason card unless enabled, nor on tables whose cells are buttons', async () => {
    const withReason = structuredClone(payload)
    withReason.days[0].runs[1].deployment = { state: 'failed', reason: 'Deploy RHOAI operator failed' }
    for (const props of [{}, { showDeploymentReason: true, cellsOpenDayPanel: true }]) {
      mountTable({ payload: withReason, ...props })
      await nextTick()
      expect(wrapper.findAll('.cell--has-reason')).toHaveLength(0)
      expect(wrapper.findAll('.cell[tabindex]')).toHaveLength(0)
      for (const cell of wrapper.findAll('.cell')) await cell.trigger('mouseenter')
      expect(document.body.querySelector('.nightly-reason-tip')).toBeNull()
      wrapper.unmount()
      wrapper = null
    }
  })

  it('opens the day panel from the date header only', async () => {
    mountTable()
    await nextTick()
    expect(wrapper.find('button.cell-btn').exists()).toBe(false)
    await wrapper.find('div.cell-btn').trigger('click')
    expect(document.body.querySelector('.nightly-day-popup')).toBeNull()

    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()
    const popup = document.body.querySelector('.nightly-day-popup')
    expect(popup?.textContent).toContain('Runs on 2026-11-24')
    // Nov 24 has a 3.6 run and a 3.7 EA1 run: the panel lists the selected version's run only
    expect(popup.querySelectorAll('.run-list-item')).toHaveLength(1)
  })

  it('shows Newer / Older above the table and asks the parent to move the window', async () => {
    mountTable({ windowMaxDate: '2026-11-24' })
    await nextTick()
    const toolbar = wrapper.find('.pager-toolbar')
    expect(toolbar.text()).toContain('Nov 24 – Nov 21')
    const [newer, older] = toolbar.findAll('.pager-btn')
    expect(newer.text()).toContain('Newer builds')
    expect(newer.attributes('disabled')).toBeDefined()
    await older.trigger('click')
    expect(wrapper.emitted('step-window')).toEqual([[-1]])
  })

  it('disables Older once the window starts on the min date', async () => {
    mountTable({ windowMinDate: '2026-11-21' })
    await nextTick()
    const older = wrapper.find('.pager-toolbar').findAll('.pager-btn')[1]
    expect(older.attributes('disabled')).toBeDefined()
    expect(older.attributes('title')).toBe('No builds before Nov 21')
    await older.trigger('click')
    expect(wrapper.emitted('step-window')).toBeUndefined()
  })

  it('shows More info under dates with runs only, opening the day panel with Jira', async () => {
    mountTable({ showMoreInfo: true })
    await nextTick()
    const headers = wrapper.findAll('th.date-header')
    expect(headers[0].find('.more-info-label').text()).toBe('More info')
    expect(headers[1].find('.more-info-label').exists()).toBe(false)
    expect(headers[3].find('.more-info-label').exists()).toBe(false)
    await headers[0].find('.date-header-btn').trigger('click')
    await nextTick()
    const popup = document.body.querySelector('.nightly-day-popup')
    expect(popup?.querySelector('[data-testid="run-jira-line"]')).not.toBeNull()
  })

  it('hides More info by default (Promotion Gate tab)', async () => {
    mountTable()
    await nextTick()
    expect(wrapper.find('.more-info-label').exists()).toBe(false)
  })

  it('highlights only the date header of the open day, not the column cells', async () => {
    mountTable()
    await nextTick()
    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()
    expect(wrapper.find('th.date-header--selected').exists()).toBe(true)
    expect(wrapper.find('td.data-cell--selected').exists()).toBe(false)
  })

  it('does not make a date without any run clickable', async () => {
    mountTable()
    await nextTick()
    const nov21 = wrapper.findAll('th.date-header')[3]
    expect(nov21.find('button').exists()).toBe(false)
  })

  it('keeps clickable cells by default (Promotion Gate tab)', async () => {
    wrapper = mount(NightlyHealthTable, { props: { payload }, attachTo: document.body })
    await nextTick()
    expect(wrapper.find('button.cell-btn').exists()).toBe(true)
  })
})

describe('FilterBar in Nightly Build Stability mode', () => {
  const filters = {
    product: 'RHOAI',
    version: '3.7',
    release: 'EA1',
    useDateRange: true,
    fromDate: '2026-11-16',
    toDate: '2026-11-20'
  }

  function mountBar(props = {}) {
    return mount(FilterBar, {
      props: {
        filters,
        versions: ['3.6', '3.7'],
        releases: ['EA1'],
        allowAll: false,
        showDateToggle: false,
        maxDate: '2026-11-25',
        ...props
      }
    })
  }

  it('offers RHOAI as the only product, no "All" and no date toggle', () => {
    const bar = mountBar()
    expect(bar.find('#te-filter-product').findAll('option').map((o) => o.text())).toEqual(['RHOAI'])
    expect(bar.text()).not.toContain('Environment')
    const releaseOptions = bar.findAll('select').at(1).findAll('option').map((o) => o.text())
    expect(releaseOptions).toEqual(['EA1'])
    expect(bar.find('.date-toggle-input').exists()).toBe(false)
    expect(bar.find('#te-filter-from').exists()).toBe(true)
    expect(bar.find('#te-filter-to').exists()).toBe(true)
  })

  it('limits From and To to the min date', () => {
    const bar = mountBar({ minDate: '2026-11-10', filters: { ...filters, fromDate: null } })
    expect(bar.find('#te-filter-from').attributes('min')).toBe('2026-11-10')
    expect(mountBar({ minDate: '2026-11-10' }).find('#te-filter-to').attributes('min')).toBe('2026-11-16')
  })

  it('does not fall back to "All" for an empty release when "All" is not allowed', () => {
    const bar = mountBar({ filters: { ...filters, release: null } })
    expect(bar.vm.$.setupState.localFilters.release).toBeNull()
  })

  it('keeps the default behavior for other views', () => {
    const bar = mount(FilterBar, { props: { filters: { ...filters, version: 'All', release: 'All' } } })
    expect(bar.find('.date-toggle-input').exists()).toBe(true)
    expect(bar.findAll('select').at(1).findAll('option').map((o) => o.text())).toContain('All')
  })
})
