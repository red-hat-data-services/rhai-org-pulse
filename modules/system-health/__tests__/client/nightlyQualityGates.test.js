import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import NightlyHealthTable from '../../client/components/NightlyHealthTable.vue'
import {
  RUN_GATES,
  bvtCellForRun,
  componentRunSlots,
  fbcImagesForRuns,
  gateCellHeadline,
  gateCellTone,
  gateOnlyComponents,
  hasTestCounts,
  payloadVerdict,
  qualityGatesForRun,
  requiredGatesLabel,
  runBvtFailed
} from '../../client/composables/nightlyQualityGates'

const HEALTH_STOP = 'RHOAI Operator Health Check failed!'
const dashboard = { id: 'dashboard', label: 'Dashboard' }

function run(id, startedAt = '2026-12-07T02:00:00Z', { bvtFailed = false, ...fields } = {}) {
  return {
    run_id: id,
    build_number: Number(id.split(':')[1]),
    started_at: startedAt,
    promotion_gate: { rhoai_version: '3.6.0' },
    deployment: { state: bvtFailed ? 'failed' : 'ready' },
    gates: [{ id: 'operator-health', source_status: bvtFailed ? 'failed' : 'passed', state: bvtFailed ? 'failed' : 'ready' }],
    components: [
      { id: 'dashboard', name: 'Dashboard', state: bvtFailed ? 'blocked' : 'ready' },
      { id: 'ai-core-platform', name: 'AI Core Platform', state: bvtFailed ? 'blocked' : 'ready' }
    ],
    ...fields
  }
}

/** A `quality_gates[]` entry as TRD publishes it. */
function gate(id, fields = {}) {
  return {
    gate: id,
    build_number: 1611,
    build_url: 'https://jenkins.example/job/smoke/1611/',
    result: 'UNSTABLE',
    reason: null,
    running: false,
    attempts: [{ build_number: 1611, build_url: 'https://jenkins.example/job/smoke/1611/', result: 'UNSTABLE' }],
    components: [],
    ...fields
  }
}

const counts = (name, passed, failed, fields = {}) => ({ id: name.toLowerCase(), name, passed, failed, skipped: 0, ...fields })

function payloadOf(verdict, fields = {}) {
  return { verdict, required_gates: ['bvt', 'smoke'], blocking: [], waiting: [], known_failures: [], ...fields }
}

function cellsByGate(r, component = dashboard) {
  return Object.fromEntries(qualityGatesForRun(r, component).map((c) => [c.gate, c]))
}

describe('qualityGatesForRun', () => {
  it('reads every gate after BVT from run.quality_gates', () => {
    const cells = cellsByGate(run('bvt:59', undefined, {
      quality_gates: [
        gate('smoke', { components: [counts('Dashboard', 20, 1, { known_issues: ['RHAI-155294'] })] }),
        gate('sanity', { running: true, result: null }),
        gate('fresh-install', { components: [counts('AI Core Platform', 5, 0)] })
      ]
    }))
    expect(Object.keys(cells)).toEqual(RUN_GATES.map((g) => g.id))
    expect(cells.smoke).toMatchObject({ state: 'tested', passed: 20, failed: 1, knownIssues: ['RHAI-155294'] })
    expect(cells.sanity.state).toBe('running')
    expect(cells['fresh-install']).toMatchObject({ state: 'no_tests', reason: 'Fresh install has no tests for this component.' })
    expect(cells.tier1.state).toBe('not_reported')
  })

  it('matches a component by its Jira name when the ids differ', () => {
    const r = run('bvt:59', undefined, { quality_gates: [gate('smoke', { components: [counts('AI Core Dashboard', 7, 0)] })] })
    expect(cellsByGate(r, { id: 'dashboard', label: 'AI Core Dashboard' }).smoke.passed).toBe(7)
  })

  it('follows a component whose id and name changed between runs, in BVT and in the later gates', () => {
    const renamed = { id: 'new-id', label: 'AI Core Dashboard' }
    const old = run('bvt:58', undefined, { quality_gates: [gate('smoke', { components: [counts('Old Dashboard', 7, 0)] })] })
    old.components = [{ id: 'old-id', name: 'Old Dashboard', jira_component: 'Dashboard Jira', state: 'ready' }]
    const recent = run('bvt:59')
    recent.components = [{ id: 'new-id', name: 'AI Core Dashboard', jira_component: 'Dashboard Jira', state: 'ready' }]
    const days = [{ date: '2026-12-07', runs: [old, recent] }]
    expect(qualityGatesForRun(old, renamed)[0].state).toBe('no_tests')
    const [bvt, smoke] = qualityGatesForRun(old, renamed, days)
    expect(bvt.headline).toBe('Ready')
    expect(smoke).toMatchObject({ state: 'tested', passed: 7 })
    expect(componentRunSlots(old, renamed, days).slice(0, 2).map((s) => s.tone)).toEqual(['green', 'green'])
  })

  it('does not pick one of several components that share a name', () => {
    const r = run('bvt:59', undefined, { quality_gates: [gate('smoke', { components: [counts('Trainer A', 3, 0), counts('Trainer B', 0, 1)] })] })
    r.components = ['a', 'b'].map((id) => ({ id: `trainer-${id}`, name: `Trainer ${id}`, jira_component: 'Training Kubeflow', state: 'ready' }))
    const cells = cellsByGate(r, { id: 'trainer', label: 'Training Kubeflow' })
    expect([cells.bvt.state, cells.smoke.state]).toEqual(['no_tests', 'no_tests'])
    expect(cellsByGate(r, { id: 'trainer-b', label: 'Training Kubeflow' }).smoke.failed).toBe(1)
  })

  it('tries the component\'s own name when several results share its Jira name', () => {
    const shared = { jira_component: 'Training Kubeflow' }
    const r = run('bvt:59', undefined, {
      quality_gates: [gate('smoke', { components: [counts('Trainer A', 3, 0, shared), counts('Trainer B', 0, 1, shared)] })]
    })
    r.components = ['a', 'b'].map((id) => ({ id: `bvt-${id}`, name: `Trainer ${id}`, ...shared, state: 'ready' }))
    expect(cellsByGate(r, { id: 'bvt-b', label: 'Training Kubeflow' }).smoke).toMatchObject({ state: 'tested', failed: 1 })
  })

  it('keeps the Jenkins builds of every gate that ran', () => {
    const cells = cellsByGate(run('bvt:59', undefined, {
      jenkins_url: 'https://jenkins.example/job/bvt/59/',
      quality_gates: [gate('smoke', { components: [counts('Dashboard', 1, 0)] }), gate('sanity', { running: true }), gate('tier1', { reason: HEALTH_STOP })]
    }))
    expect(cells.bvt.builds).toMatchObject([{ url: 'https://jenkins.example/job/bvt/59/', number: 59, counts: true }])
    for (const id of ['smoke', 'sanity', 'tier1']) {
      expect(cells[id].builds).toMatchObject([{ url: 'https://jenkins.example/job/smoke/1611/', number: 1611, counts: true }])
    }
    expect(cells.upgrade.builds).toEqual([])
  })

  it('does not make up results for a run published without gate data', () => {
    const cells = cellsByGate(run('bvt:59'))
    expect(cells.bvt.headline).toBe('Ready')
    for (const g of RUN_GATES.slice(1)) {
      expect(cells[g.id].state).toBe('not_reported')
      expect(gateCellHeadline(cells[g.id])).toBe('Not reported')
      expect(gateCellTone(cells[g.id])).toBe('pending')
    }
  })

  it('blocks only the gates that wait for BVT when BVT failed', () => {
    const r = run('bvt:60', undefined, { bvtFailed: true, quality_gates: [gate('fresh-install', { components: [counts('Dashboard', 1, 0)] })] })
    expect(runBvtFailed(r)).toBe(true)
    const cells = cellsByGate(r)
    for (const id of ['smoke', 'sanity', 'tier1', 'tier2', 'tier3']) expect(cells[id].state).toBe('blocked')
    expect(cells['fresh-install'].state).toBe('tested')
    expect(cells.upgrade.state).toBe('not_reported')
  })

  it('shows why a gate stopped, unless the component itself has failed tests', () => {
    const smoke = (fields) => cellsByGate(run('bvt:59', undefined, { quality_gates: [gate('smoke', fields)] })).smoke
    // two installation tests passed before the health check stopped the build: that is not a pass
    expect(smoke({ reason: HEALTH_STOP, components: [counts('Dashboard', 2, 0)] })).toMatchObject({ state: 'deployment_blocked', reason: HEALTH_STOP })
    expect(smoke({ reason: HEALTH_STOP, components: [counts('Dashboard', 2, 1)] })).toMatchObject({ state: 'tested', failed: 1 })
    expect(gateCellHeadline(smoke({ result: 'ABORTED', reason: 'The build was aborted before it finished.' }))).toBe('Aborted')
    expect(smoke({ result: 'FAILURE', reason: 'The build failed without any component test result.' }).state).toBe('failed')
  })
})

describe('BVT cell and slots', () => {
  it('reads the BVT row from the run: Ready, Not Ready, deploy / health stop', () => {
    expect(bvtCellForRun(run('bvt:1'), dashboard)).toMatchObject({ state: 'tested', headline: 'Ready' })
    const notReady = run('bvt:2')
    notReady.components[0].state = 'failed'
    expect(bvtCellForRun(notReady, dashboard)).toMatchObject({ state: 'failed', headline: 'Not Ready' })
    expect(bvtCellForRun(run('bvt:3', undefined, { bvtFailed: true }), dashboard).state).toBe('deployment_blocked')
    expect(bvtCellForRun(run('bvt:4'), { id: 'nope', label: 'Nope' }).state).toBe('no_tests')
    const failedTest = run('bvt:5')
    failedTest.components[0].tests = { passed: 9, failed: 1, skipped: 0 }
    expect(bvtCellForRun(failedTest, dashboard)).toMatchObject({ state: 'failed', failed: 1 })
    // BVT often reports readiness without any test
    expect(hasTestCounts(bvtCellForRun(run('bvt:1'), dashboard))).toBe(false)
  })

  it('shows a failing source_status on a Ready component as Not Ready', () => {
    const r = run('bvt:7')
    r.components[0].source_status = 'NotReady'
    expect(bvtCellForRun(r, dashboard)).toMatchObject({ state: 'failed', headline: 'Not Ready' })
    r.components[0].source_status = 'passed'
    expect(bvtCellForRun(r, dashboard)).toMatchObject({ state: 'tested', headline: 'Ready' })
  })

  it.each([['unknown', 'Unknown'], ['not_run', 'Not run'], [undefined, 'Unknown']])('does not show state %s as Ready', (state, headline) => {
    const r = run('bvt:6')
    r.components[0].state = state
    const cell = bvtCellForRun(r, dashboard)
    expect(cell).toMatchObject({ state: 'not_reported', headline })
    expect(cell.reason).not.toBe('')
    expect(componentRunSlots(r, dashboard)[0]).toMatchObject({ tone: 'pending', text: `BVT: ${headline} — ${cell.reason}` })
    r.components[0].tests = { passed: 1, failed: 1, skipped: 0 }
    expect(bvtCellForRun(r, dashboard)).toMatchObject({ state: 'failed', reason: 'A BVT test failed.' })
  })

  it('colors a slot by the gate result of the build', () => {
    const cell = (state, passed = 0, failed = 0) => ({ gate: 'smoke', state, passed, failed, skipped: 0 })
    expect(gateCellTone(cell('tested', 100, 0))).toBe('green')
    // one failed test fails the gate, however high the pass rate
    expect(gateCellTone(cell('tested', 999, 1))).toBe('red')
    expect(gateCellHeadline(cell('tested', 999, 1))).toBe('Failed')
    for (const state of ['failed', 'deployment_blocked', 'aborted']) expect(gateCellTone(cell(state))).toBe('red')
    // it never started: not a failure of this gate, and not "no tests" either
    expect(gateCellTone(cell('blocked'))).toBe('blocked')
    expect(gateCellTone(cell('no_tests'))).toBe('grey')
    expect(gateCellTone(cell('running'))).toBe('pending')
  })

  it('has one slot per gate; a known failure stays red and says so', () => {
    const r = run('bvt:58', undefined, {
      quality_gates: [gate('smoke', { components: [counts('Dashboard', 20, 1, { known_issues: ['RHAI-1'] })], attempts: [{}, {}] })]
    })
    const slots = componentRunSlots(r, dashboard)
    expect(slots.map((s) => s.gate)).toEqual(RUN_GATES.map((g) => g.id))
    expect(slots[1].tone).toBe('red')
    expect(slots[1].text).toBe('Smoke: Failed (20 passed · 1 failed · 0 skipped) · known failure, has an open Jira · ran ×2')
  })
})

describe('gateOnlyComponents', () => {
  it('skips components that have a row, and unmapped suites that passed', () => {
    const r = run('bvt:1', undefined, {
      quality_gates: [gate('smoke', {
        components: [
          { ...counts('AI Core Dashboard', 1, 0), id: 'dashboard' },
          counts('OGX Core', 1, 0),
          counts('Model Runtimes', 1, 0),
          counts('Passing Suite', 1, 0, { unmapped: true }),
          counts('Failing Suite', 0, 1, { unmapped: true }),
          // stored before uploads were checked
          { passed: 1, failed: 1, skipped: 0 },
          null
        ]
      })]
    })
    expect(gateOnlyComponents([r, null], ['OGX Core'])).toEqual(['Failing Suite', 'Model Runtimes'])
    expect(cellsByGate(r, { id: 'ogx', label: 'OGX Core' }).smoke).toMatchObject({ state: 'tested', passed: 1 })
  })
})

describe('fbcImagesForRuns', () => {
  const withImage = (id, startedAt, image) => run(id, startedAt, { promotion_gate: { operator_image_ref: image } })

  it('marks the later build of the same image as a rerun and skips runs without an image', () => {
    const image = 'quay.io/x/fbc@sha256:abcdef0123456789'
    const images = fbcImagesForRuns([
      withImage('bvt:58', '2026-12-07T18:14:00Z', image),
      run('bvt:56', '2026-12-07T04:36:00Z'),
      withImage('bvt:57', '2026-12-07T15:07:00Z', image)
    ])
    expect(images.has('bvt:56')).toBe(false)
    expect(images.get('bvt:57')).toMatchObject({ image, short: '…456789', attempt: 1, rerunOf: null })
    expect(images.get('bvt:58').attempt).toBe(2)
    expect(images.get('bvt:58').rerunOf.run_id).toBe('bvt:57')
  })
})

describe('payloadVerdict', () => {
  const reasons = (payload, r = run('bvt:1')) => payloadVerdict({ ...r, payload }).reasons

  it('has no verdict for a run without one', () => {
    expect(payloadVerdict(run('bvt:1'))).toBeNull()
    expect(payloadVerdict({ payload: { verdict: 'something-new' } })).toBeNull()
    expect(payloadVerdict(null)).toBeNull()
  })

  it('words a candidate', () => {
    expect(payloadVerdict({ payload: payloadOf('candidate') })).toMatchObject({ verdict: 'candidate', symbol: '✓' })
    expect(reasons(payloadOf('candidate'))).toEqual(['No component failed the BVT and Smoke gates'])
  })

  it('names the components or the reason that rejected the build', () => {
    const smoke = (fields) => payloadOf('rejected', { blocking: [{ gate: 'smoke', reason: null, components: [], ...fields }] })
    expect(reasons(smoke({ components: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'] }))).toEqual(['Smoke failed for C1, C2, C3, C4, C5 and 2 more'])
    expect(reasons(smoke({ reason: HEALTH_STOP }))).toEqual([`Smoke: ${HEALTH_STOP}`])
  })

  it('names the stage that failed BVT, not its reason', () => {
    const payload = payloadOf('rejected', { blocking: [{ gate: 'bvt', reason: 'Deploy RHOAI operator failed', components: [] }] })
    const failed = run('bvt:2', undefined, { bvtFailed: true })
    expect(reasons(payload, failed)).toEqual(['BVT failed at RHOAI Deployment, so Smoke did not run'])
    failed.gates = [{ id: 'cluster-health', state: 'failed' }, { id: 'operator-health', state: 'failed' }]
    expect(reasons(payload, failed)).toEqual(['BVT failed at Cluster Health, so Smoke did not run'])
  })

  it('says what an unfinished build waits for', () => {
    expect(reasons(payloadOf('in_progress', { waiting: ['smoke'] }))).toEqual(['Waiting for Smoke'])
  })

  it('takes the required gates from the data', () => {
    expect(requiredGatesLabel([run('bvt:1'), { payload: payloadOf('candidate') }])).toBe('BVT and Smoke')
    expect(requiredGatesLabel([run('bvt:1'), null])).toBe('')
  })
})

describe('NightlyHealthTable build view', () => {
  let wrapper
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  const IMAGE = `quay.io/rhoai/rhoai-fbc-fragment@sha256:${'ab'.repeat(32)}`
  const payload = {
    schema_version: 1,
    days: [
      {
        date: '2026-12-07',
        stream_key: 'rhoai-nightly-bvt',
        latest_run_id: 'bvt:59',
        runs: [
          run('bvt:58', '2026-12-07T02:12:00Z'),
          run('bvt:59', '2026-12-07T04:36:00Z', {
            promotion_gate: { rhoai_version: '3.6.0', operator_image_ref: IMAGE },
            quality_gates: [gate('smoke', {
              components: [counts('AI Core Platform', 9, 1, { known_issues: ['RHAI-3', 'RHAI-2', 'RHAI-1'] }), counts('Dashboard', 4, 0)]
            })],
            payload: payloadOf('candidate', { known_failures: [{ gate: 'smoke', component: 'AI Core Platform', issues: ['RHAI-3'] }] })
          })
        ]
      }
    ]
  }

  function mountTable(buildView, data = payload) {
    return mount(NightlyHealthTable, {
      props: {
        payload: data,
        cellsOpenDayPanel: false,
        dateWindow: { from: '2026-12-07', to: '2026-12-07' },
        buildView,
        showDeploymentReason: true
      },
      attachTo: document.body
    })
  }

  it('shows one column per build with gate slots, and opens that build\'s gates on click', async () => {
    wrapper = mountTable(true)
    // one date band over two build columns, newest build first
    expect(wrapper.find('.date-band').attributes('colspan')).toBe('2')
    const heads = wrapper.findAll('.build-header')
    expect(heads.map((h) => h.find('.build-head-num').text())).toEqual(['BVT #59', 'BVT #58'])
    const cell = wrapper.findAll('.cell--opens-gates').find((c) => c.attributes('aria-label').startsWith('AI Core Platform, build #59'))
    expect(cell.findAll('.gate-slot').length).toBe(RUN_GATES.length)
    await cell.trigger('click')
    await nextTick()
    const dialog = document.body.querySelector('.gmt-dialog')
    expect(dialog).not.toBeNull()
    expect(dialog.querySelector('.gmt-title').textContent).toBe('AI Core Platform · #59')
    expect(dialog.querySelector('.gmt-image').textContent).toBe(IMAGE)
    const rows = [...dialog.querySelectorAll('.gmt-gates tbody tr')]
    expect(rows.map((row) => row.querySelector('th').textContent.trim())).toEqual(RUN_GATES.map((g) => g.label))
    expect(rows[1].textContent).toContain('9 · 1 · 0')
    expect(rows[1].textContent.replace(/\s+/g, ' ')).toContain('Known failure: RHAI-3, RHAI-2 and 1 more open')
    expect(rows[1].querySelector('a').href).toBe('https://redhat.atlassian.net/browse/RHAI-3')
    expect(rows[2].textContent).toContain('Not reported')
    expect(document.body.textContent).not.toMatch(/mock|preview|placeholder/i)
  })

  async function openDashboardGates(data) {
    wrapper = mountTable(true, data)
    const cell = wrapper.findAll('.cell--opens-gates').find((c) => c.attributes('aria-label').startsWith('Dashboard, build #59'))
    cell.element.focus()
    await cell.trigger('click')
    await nextTick()
    return { cell, dialog: document.body.querySelector('.gmt-dialog') }
  }

  it('links the Jenkins build of each gate, but only web addresses', async () => {
    const data = JSON.parse(JSON.stringify(payload))
    const shown = data.days[0].runs[1]
    shown.jenkins_url = 'https://jenkins.example/job/bvt/59/'
    const unsafe = 'javascript:alert(1)'
    shown.quality_gates.push(gate('sanity', { build_url: unsafe, attempts: [{ build_number: 1611, build_url: unsafe, result: 'UNSTABLE' }] }))
    const { dialog } = await openDashboardGates(data)
    const links = [...dialog.querySelectorAll('.gmt-gates tbody tr')].map((row) => row.querySelector('.gmt-build a'))
    expect(links[0].getAttribute('href')).toBe('https://jenkins.example/job/bvt/59/')
    expect(links[1].getAttribute('href')).toBe('https://jenkins.example/job/smoke/1611/')
    expect(links[1].textContent).toBe('#1611')
    expect(links[1].rel).toBe('noopener noreferrer')
    expect(links.slice(2)).toEqual([null, null, null, null, null, null])
  })

  it('links every run of a gate that ran again and marks the one that counts', async () => {
    const data = JSON.parse(JSON.stringify(payload))
    const attempt = (n, result) => ({ build_number: n, build_url: `https://jenkins.example/job/smoke/${n}/`, result })
    // the aborted rerun does not replace the finished first run
    data.days[0].runs[1].quality_gates[0].attempts = [attempt(1611, 'UNSTABLE'), attempt(1612, 'ABORTED'), attempt(1613, null), attempt(1614, 1)]
    const { dialog } = await openDashboardGates(data)
    const cell = dialog.querySelectorAll('.gmt-gates tbody tr')[1].querySelector('.gmt-build')
    expect([...cell.children].map((div) => div.textContent.replace(/\s+/g, ' ').trim())).toEqual(['#1611 shown', '#1612 aborted', '#1613 running', '#1614 1'])
    expect([...cell.querySelectorAll('a')].map((a) => a.pathname)).toEqual(['/job/smoke/1611/', '/job/smoke/1612/', '/job/smoke/1613/', '/job/smoke/1614/'])
    // a gate that ran once needs no note
    expect(dialog.querySelector('.gmt-gates tbody tr').querySelector('.gmt-build-note')).toBeNull()
  })

  it.each([['ready', 'Ready'], ['failed', 'Not Ready'], ['unknown', 'Unknown'], ['not_run', 'Not run']])(
    'shows the BVT result in the BVT row of the dialog (%s)', async (state, headline) => {
      const data = JSON.parse(JSON.stringify(payload))
      data.days[0].runs[1].components[0].state = state
      const { dialog } = await openDashboardGates(data)
      expect(dialog.querySelector('.gmt-gates tbody tr .gmt-cell').textContent.trim()).toBe(headline)
    }
  )

  it('keeps focus inside the dialog and gives it back to the cell on close', async () => {
    const { cell, dialog } = await openDashboardGates(payload)
    expect(document.activeElement).toBe(dialog)
    const press = (shiftKey) => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
      document.activeElement.dispatchEvent(event)
      return event.defaultPrevented
    }
    const close = dialog.querySelector('.gmt-close')
    const last = [...dialog.querySelectorAll('a[href]')].at(-1)
    expect(press(true)).toBe(true)
    expect(document.activeElement).toBe(last)
    expect(press(false)).toBe(true)
    expect(document.activeElement).toBe(close)
    // between the ends the browser moves focus itself
    expect(press(false)).toBe(false)
    close.click()
    await nextTick()
    await nextTick()
    expect(document.body.querySelector('.gmt-dialog')).toBeNull()
    expect(document.activeElement).toBe(cell.element)
  })

  it('shows a nightly build verdict per build and separates pipeline stages from components', async () => {
    const data = JSON.parse(JSON.stringify(payload))
    data.days[0].runs[1].gates[0].tests = { passed: 4, failed: 0, skipped: 0 }
    wrapper = mountTable(true, data)
    const cells = wrapper.findAll('.verdict-row .verdict-cell')
    // #58 was published without gate results: no verdict rather than a guess
    expect(cells.map((c) => c.text())).toEqual(['✓ Candidate', '–'])
    await cells[0].find('.verdict').trigger('mouseenter')
    const tip = document.body.querySelector('.nightly-reason-tip')
    expect(tip.textContent).toContain('Candidate:')
    expect(tip.textContent).toContain('No component failed the BVT and Smoke gates')
    await cells[0].find('.verdict').trigger('mouseleave')
    expect(document.body.querySelector('.nightly-reason-tip')).toBeNull()
    expect(wrapper.find('.gate-strip-legend-verdicts').text()).toContain('BVT and Smoke must pass for every component')
    expect(wrapper.findAll('.row-group').map((g) => g.text())).toEqual(['BVT Pipeline stages', 'Components'])
    // "4 0 0" read as four deployments
    expect(wrapper.find('.cell-counts').exists()).toBe(false)
    // a passed stage has no hover card
    expect(wrapper.findAll('.cell--has-reason')).toHaveLength(0)
  })

  it('says where a failed build stopped on its verdict, and why on the failed stage', async () => {
    const failed = JSON.parse(JSON.stringify(payload))
    failed.days[0].runs.forEach((r) => {
      r.gates = [{ id: 'cluster-health', state: 'ready' }, { id: 'operator-health', state: 'failed', tests: { passed: 3, failed: 1, skipped: 0 } }]
      r.deployment = { state: 'failed', reason: 'Deploy RHOAI operator failed' }
      r.payload = payloadOf('rejected', { blocking: [{ gate: 'bvt', reason: 'Deploy RHOAI operator failed', components: [] }] })
    })
    wrapper = mountTable(true, failed)
    const cells = wrapper.findAll('.verdict-row .verdict-cell')
    expect(cells.map((c) => c.text())).toEqual(['✕ Rejected', '✕ Rejected'])
    const tipOf = async (el) => {
      await el.trigger('mouseenter')
      return document.body.querySelector('.nightly-reason-tip').textContent
    }
    const verdictTip = await tipOf(cells[0].find('.verdict'))
    expect(verdictTip).toContain('Not a candidate:BVT failed at RHOAI Deployment, so Smoke did not run')
    expect(cells[0].find('.verdict').attributes('aria-label')).toMatch(/^Rejected, not a candidate: BVT failed/)
    expect(verdictTip).not.toContain('Deploy RHOAI operator failed')
    const stageTip = await tipOf(wrapper.find('.cell--has-reason'))
    expect(stageTip).toContain('Deploy RHOAI operator failed')
    expect(stageTip).toContain('Health checks: 3 passed · 1 failed · 0 skipped')

    // Cluster Health failed first: it carries the reason, and the deployment cell points to it
    failed.days[0].runs.forEach((r) => {
      r.gates[0].state = 'failed'
      r.gates[1].state = 'blocked'
    })
    wrapper.unmount()
    wrapper = mountTable(true, failed)
    const stages = wrapper.findAll('.cell--has-reason')
    expect(stages).toHaveLength(4)
    expect(stages[0].classes()).toContain('cell-red')
    expect(stages[2].classes()).toContain('cell-blocked')
    expect(await tipOf(stages[0])).toContain('Deploy RHOAI operator failed')
    const deploymentTip = await tipOf(stages[2])
    expect(deploymentTip).toContain('Cluster Health failed first')
    expect(deploymentTip).not.toContain('Deploy RHOAI operator failed')
  })

  it('adds the start date when a build started on the day before its column', () => {
    const late = { ...payload.days[0], runs: [run('bvt:58', '2026-12-06T23:51:00Z'), run('bvt:59', '2026-12-07T04:36:00Z')] }
    wrapper = mount(NightlyHealthTable, {
      props: { payload: { ...payload, days: [late] }, cellsOpenDayPanel: false, dateWindow: { from: '2026-12-07', to: '2026-12-07' }, buildView: true }
    })
    expect(wrapper.findAll('.build-header .build-head-time').map((t) => t.text())).toEqual(['04:36 UTC', 'Dec 6, 23:51 UTC'])
  })

  it('adds a row for a component that only a later gate reports', () => {
    const data = JSON.parse(JSON.stringify(payload))
    data.days[0].runs[1].quality_gates[0].components = [counts('Model Runtimes', 3, 1), counts('Dashboard', 4, 0)]
    wrapper = mountTable(true, data)
    const names = wrapper.findAll('.comp-name').map((c) => c.text())
    expect(names.filter((n) => n === 'Dashboard')).toHaveLength(1)
    expect(names.at(-1)).toBe('Model Runtimes')
    const slots = wrapper.findAll('tbody tr').at(-1).findAll('.data-cell')[0].findAll('.gate-slot')
    expect(slots[0].classes()).toContain('gate-slot--grey')
    expect(slots[1].classes()).toContain('gate-slot--red')
  })

  it('has no column for a day without a build of the version, only a count', async () => {
    wrapper = mountTable(true)
    await wrapper.setProps({ dateWindow: { from: '2026-12-05', to: '2026-12-07' } })
    expect(wrapper.findAll('.date-band')).toHaveLength(1)
    expect(wrapper.findAll('.build-header')).toHaveLength(2)
    expect(wrapper.find('.pager-label').text()).toContain('(3 days, 2 without a build)')
    expect(wrapper.find('.no-builds').exists()).toBe(false)

    await wrapper.setProps({ versionFilter: { version: '9.9', release: 'EA1' } })
    expect(wrapper.find('.nightly-matrix').exists()).toBe(false)
    expect(wrapper.find('.no-builds').text()).toBe('No available 9.9 EA1 nightly builds in these dates.')
    expect(wrapper.find('.pager-label').text()).toContain('3 without a build')
  })

  it('hides the verdict legend while no build has a verdict', () => {
    const data = { ...payload, days: [{ ...payload.days[0], runs: [run('bvt:59', '2026-12-07T04:36:00Z')] }] }
    wrapper = mountTable(true, data)
    expect(wrapper.find('.gate-strip-legend').exists()).toBe(true)
    expect(wrapper.find('.gate-strip-legend-verdicts').exists()).toBe(false)
  })

  it('keeps cells static without the flag', () => {
    wrapper = mountTable(false)
    expect(wrapper.findAll('.cell--opens-gates').length).toBe(0)
    expect(wrapper.find('.verdict-row').exists()).toBe(false)
    expect(wrapper.find('.row-group').exists()).toBe(false)
  })
})
