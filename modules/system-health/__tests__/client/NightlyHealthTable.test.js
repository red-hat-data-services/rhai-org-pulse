import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import NightlyHealthTable from '../../client/components/NightlyHealthTable.vue'

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../fixtures/system-health/test-execution/nightly_health.json'
)

describe('NightlyHealthTable', () => {
  const mountOptions = { attachTo: document.body }
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('renders date-column matrix from fixture', async () => {
    const payload = JSON.parse(readFileSync(fixturePath, 'utf8'))
    // Oct 28–31 omit stream_key (→ default); Nov 1–2 use example-stream.
    wrapper = mount(NightlyHealthTable, {
      props: { payload, selectedStreamKey: 'default' },
      ...mountOptions
    })
    await nextTick()

    expect(wrapper.find('.nightly-matrix').exists()).toBe(true)
    expect(wrapper.text()).toContain('Cluster Health')
    expect(wrapper.text()).toContain('RHOAI Deployment')
    expect(wrapper.find('.pager-job-select').exists()).toBe(true)
    expect(wrapper.text()).toContain('Showing all 4 UTC days in this snapshot')
  })

  it('shows RHOAI deployment label when gate still has legacy Operator health name', () => {
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-01',
        latest_run_id: 'run-a',
        runs: [{
          run_id: 'run-a',
          gates: [{
            id: 'operator-health',
            name: 'Operator health',
            source_status: 'failed',
            tests: { passed: 3, failed: 1, skipped: 0 }
          }],
          components: []
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    expect(wrapper.text()).toContain('RHOAI Deployment')
    expect(wrapper.text()).not.toContain('Operator health')
  })

  it('shows day detail panel with all builds when a date column is clicked', async () => {
    const payload = JSON.parse(readFileSync(fixturePath, 'utf8'))
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })

    await wrapper.find('.pager-job-select').setValue('example-stream')
    await nextTick()

    const headerBtn = wrapper.findAll('.date-header-btn').find((b) => b.text().includes('Nov 1'))
    expect(headerBtn).toBeTruthy()
    await headerBtn.trigger('click')
    await nextTick()

    expect(document.body.querySelector('.day-panel')).toBeTruthy()
    expect(document.body.textContent).toContain('Runs on 2026-11-01')
    expect(document.body.textContent).toContain('Blocked')
    expect(document.body.textContent).toContain('DSC: failed')
    expect(document.body.textContent).toContain('Jenkins Tests')
    expect(document.body.textContent).toContain('#101')
    expect(document.body.textContent).toContain('#102')
    expect(document.body.textContent).toContain('RHOAI 3.6.0')
    expect(document.body.textContent).not.toContain('Product under test:')
    expect(document.body.textContent).not.toContain('Selected for column')
    expect(document.body.textContent).not.toContain('Product payload (ODS build)')
    expect(document.body.textContent).not.toContain('Test source:')
    expect(document.body.textContent).not.toContain('Unavailable')

    const items = document.body.querySelectorAll('.run-list-item')
    expect(items[0].textContent).toContain('#102')
    expect(items[0].classList.contains('run-list-item--selected')).toBe(true)
  })

  it('filters the column and the day panel by version (#1925 behavior)', async () => {
    const run = (id, build, version, startedAt) => ({
      run_id: id,
      build_number: build,
      started_at: startedAt,
      jenkins_url: `https://jenkins.example.com/job/devops/job/rhoai-nightly-bvt/${build}/`,
      promotion_gate: { rhoai_version: version },
      components: []
    })
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-04',
        stream_key: 'rhoai-nightly-bvt',
        latest_run_id: 'bvt:23',
        runs: [
          run('bvt:21', 21, '3.6.0', '2026-11-04T01:00:00Z'),
          run('bvt:22', 22, '3.5.4', '2026-11-04T02:00:00Z'),
          run('bvt:23', 23, '3.6.0', '2026-11-04T03:00:00Z')
        ]
      }]
    }
    wrapper = mount(NightlyHealthTable, {
      props: {
        payload,
        versionFilter: { version: '3.5.4', release: 'GA' },
        dateWindow: { from: '2026-11-04', to: '2026-11-04' }
      },
      ...mountOptions
    })
    await nextTick()

    const headerBtn = wrapper.find('.date-header-btn')
    expect(headerBtn.text()).toContain('#22')
    await headerBtn.trigger('click')
    await nextTick()

    const items = document.body.querySelectorAll('.nightly-day-popup .run-list-item')
    expect(items).toHaveLength(1)
    expect(items[0].textContent).toContain('#22')
  })

  it('shows Leader PR link in day popup when the run has leader_pr', async () => {
    const leaderPr = 'https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/194'
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-01',
        latest_run_id: 'run-lp',
        runs: [{
          run_id: 'run-lp',
          build_number: 7,
          promotion_gate: { leader_pr: leaderPr },
          gates: [],
          components: []
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    await nextTick()

    const headerBtn = wrapper.findAll('.date-header-btn').find((b) => b.text().includes('Nov 1'))
    expect(headerBtn).toBeTruthy()
    await headerBtn.trigger('click')
    await nextTick()

    expect(document.body.textContent).toContain('Leader PR:')
    const link = document.body.querySelector('a.run-inline-link')
    expect(link?.getAttribute('href')).toBe(leaderPr)
    expect(link?.textContent).toContain('#194')
  })

  it('shows Jenkins job filter when multiple stream_key values are present', async () => {
    const payload = {
      schema_version: 1,
      jenkins_jobs: [
        { stream_key: 'job-a', label: 'folder/job-a', jenkins_job: 'folder/job-a' },
        { stream_key: 'job-b', label: 'folder/job-b', jenkins_job: 'folder/job-b' }
      ],
      days: [
        {
          date: '2026-11-02',
          stream_key: 'job-a',
          latest_run_id: 'job-a:1',
          runs: [{
            run_id: 'job-a:1',
            build_number: 1,
            gates: [{ id: 'cluster-health', name: 'Cluster health', source_status: 'passed' }],
            components: [{ id: 'dashboard', name: 'Dashboard', state: 'ready', reason_code: 'ok' }]
          }]
        },
        {
          date: '2026-11-02',
          stream_key: 'job-b',
          latest_run_id: 'job-b:9',
          runs: [{
            run_id: 'job-b:9',
            build_number: 9,
            gates: [{ id: 'cluster-health', name: 'Cluster health', source_status: 'failed' }],
            components: [{ id: 'dashboard', name: 'Dashboard', state: 'blocked', reason_code: 'deployment_failed' }]
          }]
        }
      ]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })

    expect(wrapper.find('.pager-job-select').exists()).toBe(true)
    expect(wrapper.find('.pager-job-select').element.value).toBe('job-a')
    expect(wrapper.text()).toContain('Passed')

    await wrapper.find('.pager-job-select').setValue('job-b')
    expect(wrapper.text()).toContain('Blocked')
  })

  it('hides Jenkins job filter when only one stream is present', () => {
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-01',
        stream_key: 'only-stream',
        latest_run_id: 'run-a',
        runs: [{
          run_id: 'run-a',
          gates: [{ id: 'cluster-health', name: 'Cluster health', source_status: 'passed' }],
          components: [{ id: 'dashboard', name: 'Dashboard', state: 'ready', reason_code: 'ok' }]
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    expect(wrapper.find('.pager-job-select').exists()).toBe(false)
  })

  it('uses selected stream row names when streams disagree on component display names', async () => {
    const payload = {
      schema_version: 1,
      jenkins_jobs: [
        { stream_key: 'job-a', label: 'folder/job-a', jenkins_job: 'folder/job-a' },
        { stream_key: 'job-b', label: 'folder/job-b', jenkins_job: 'folder/job-b' }
      ],
      days: [
        {
          date: '2026-11-02',
          stream_key: 'job-a',
          latest_run_id: 'job-a:1',
          runs: [{
            run_id: 'job-a:1',
            gates: [{ id: 'cluster-health', name: 'Cluster health', source_status: 'passed' }],
            components: [{ id: 'dashboard', name: 'Dashboard Alpha', state: 'ready', reason_code: 'ok' }]
          }]
        },
        {
          date: '2026-11-02',
          stream_key: 'job-b',
          latest_run_id: 'job-b:1',
          runs: [{
            run_id: 'job-b:1',
            gates: [{ id: 'cluster-health', name: 'Cluster health', source_status: 'passed' }],
            components: [{ id: 'dashboard', name: 'Dashboard Beta', state: 'ready', reason_code: 'ok' }]
          }]
        }
      ]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    expect(wrapper.text()).toContain('Dashboard Alpha')
    await wrapper.find('.pager-job-select').setValue('job-b')
    expect(wrapper.text()).toContain('Dashboard Beta')
    expect(wrapper.text()).not.toContain('Dashboard Alpha')
  })

  it('shows unavailable message when latest_run_id is invalid', async () => {
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-01',
        latest_run_id: 'not-in-list',
        runs: [
          {
            run_id: 'run-a',
            gates: [],
            components: [{ id: 'dashboard', name: 'Dashboard', state: 'ready', reason_code: 'ok' }]
          }
        ]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })

    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()
    expect(document.body.querySelector('.selection-error')).toBeTruthy()
    expect(document.body.textContent).toContain('not-in-list')
  })

  it('puts S3 Artifacts link on the Jenkins line in the day panel', async () => {
    const s3Href =
      'https://us-east-1.console.aws.amazon.com/s3/buckets/b?region=us-east-1&prefix=ci/7/'
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-08',
        latest_run_id: 'job:7',
        runs: [{
          run_id: 'job:7',
          build_number: 7,
          jenkins_url: 'https://jenkins.example/job/1/7/',
          promotion_gate: { status: 'passed' },
          artifacts: { s3_artifacts: s3Href },
          gates: [],
          components: []
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()

    const item = document.body.querySelector('.run-list-item')
    expect(item).toBeTruthy()
    const line = item.querySelector('.run-line')
    expect(line.textContent).toContain('Jenkins Tests')
    expect(line.textContent).toContain('#7')
    expect(line.textContent).toContain('S3 Artifacts')
    expect(line.textContent).not.toContain('passed')
    expect(line.textContent).not.toContain('Open')
    const s3Anchor = Array.from(line.querySelectorAll('a')).find((a) => a.textContent === 'Artifacts')
    expect(s3Anchor?.getAttribute('href')).toBe(s3Href)
    const jenkinsAnchor = line.querySelector('a.run-inline-link')
    expect(jenkinsAnchor?.textContent).toContain('Jenkins Tests')
    expect(jenkinsAnchor?.textContent).not.toBe('Artifacts')
  })

  it('shows S3 Artifacts without Jenkins label when Jenkins metadata is absent', async () => {
    const s3Href =
      'https://us-east-1.console.aws.amazon.com/s3/buckets/b?region=us-east-1&prefix=ci/9/'
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-09',
        latest_run_id: 'job:9',
        runs: [{
          run_id: 'job:9',
          artifacts: { s3_artifacts: s3Href },
          gates: [],
          components: []
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()

    const item = document.body.querySelector('.run-list-item')
    const line = item.querySelector('.run-line')
    expect(line.textContent).not.toContain('Jenkins')
    expect(line.textContent).toContain('S3 Artifacts')
    const s3Anchor = line.querySelector('a.run-inline-link')
    expect(s3Anchor?.getAttribute('href')).toBe(s3Href)
    expect(s3Anchor?.textContent).toBe('Artifacts')
  })

  it('renders org_pulse_links in the day panel', async () => {
    const ticketHref = 'https://example.invalid/notes/999'
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-09',
        latest_run_id: 'job:1',
        runs: [{
          run_id: 'job:1',
          build_number: 1,
          jenkins_url: 'https://jenkins.example/job/1/1/',
          org_pulse_links: [{ label: 'Release notes', href: ticketHref }],
          gates: [],
          components: []
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()

    const anchors = Array.from(document.body.querySelectorAll('.run-list-item a.run-inline-link'))
    const ticketAnchor = anchors.find((a) => a.getAttribute('href') === ticketHref)
    expect(ticketAnchor).toBeTruthy()
    expect(ticketAnchor?.textContent).toBe('Open')
    expect(document.body.textContent).toContain('Release notes')
  })

  function mountSingleRun(run) {
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-11-09',
        latest_run_id: 'job:1',
        runs: [{
          run_id: 'job:1',
          build_number: 1,
          jenkins_url: 'https://jenkins.example/job/1/1/',
          gates: [],
          components: [],
          ...run
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    return wrapper.find('.date-header-btn').trigger('click').then(() => nextTick())
  }

  it('opens and closes the S3 access help popover from the Runs on header', async () => {
    await mountSingleRun({})
    const btn = document.body.querySelector('.s3-help-btn')
    expect(btn).toBeTruthy()
    expect(btn.textContent).toContain('S3 access help')
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(document.body.querySelector('.s3-help-popover')).toBeNull()

    btn.click()
    await nextTick()
    const pop = document.body.querySelector('.s3-help-popover')
    expect(pop).toBeTruthy()
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(pop.getAttribute('id')).toBe(btn.getAttribute('aria-controls'))
    expect(pop.textContent).toContain('qe-rhods-general')
    expect(pop.textContent).toContain('rhoai-testops')
    expect(pop.textContent).toContain('#rhoai-devtestops-requests')
    const login = pop.querySelector('a')
    expect(login.getAttribute('href')).toBe('https://auth.redhat.com/auth/realms/EmployeeIDP/protocol/saml/clients/itaws')
    expect(login.getAttribute('target')).toBe('_blank')

    pop.querySelector('.s3-help-close').click()
    await nextTick()
    expect(document.body.querySelector('.s3-help-popover')).toBeNull()
  })

  it('renders Jira keys as hyperlinks with created/reused action', async () => {
    const href1 = 'https://redhat.atlassian.net/browse/RHOAIENG-1'
    const href2 = 'https://redhat.atlassian.net/browse/RHOAIENG-2'
    await mountSingleRun({
      jira: {
        status: 'live',
        issues: [
          { key: 'RHOAIENG-1', href: href1, action: 'created' },
          { key: 'RHOAIENG-2', href: href2, action: 'reused' }
        ]
      }
    })
    const line = document.body.querySelector('[data-testid="run-jira-line"]')
    expect(line.textContent.replace(/\s+/g, ' ')).toContain('Jira: RHOAIENG-1 (created) · RHOAIENG-2 (reused)')
    const anchors = Array.from(line.querySelectorAll('a'))
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual([href1, href2])
    expect(anchors.map((a) => a.textContent)).toEqual(['RHOAIENG-1', 'RHOAIENG-2'])
    expect(anchors[0].getAttribute('target')).toBe('_blank')
    expect(anchors[0].getAttribute('rel')).toContain('noopener')
  })

  it('renders a Jira key as plain text when its href is missing or invalid', async () => {
    await mountSingleRun({
      jira: {
        status: 'live',
        issues: [
          { key: 'RHOAIENG-9', href: '', action: 'created' },
          { key: 'RHOAIENG-10', href: 'javascript:alert(1)', action: '' },
          { key: 'RHOAIENG-11', href: 'https://redhat.atlassian.net/browse/RHOAIENG-11', action: 'reused' }
        ]
      }
    })
    const line = document.body.querySelector('[data-testid="run-jira-line"]')
    expect(line.textContent).toContain('RHOAIENG-9')
    expect(line.textContent).toContain('RHOAIENG-10')
    expect(line.textContent).toContain('RHOAIENG-11')
    expect(line.textContent).not.toContain('No Jira tied in this run')
    const hrefs = Array.from(line.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['https://redhat.atlassian.net/browse/RHOAIENG-11'])
  })

  it('shows "No Jira tied in this run" when there are no tickets', async () => {
    await mountSingleRun({ jira: { status: 'live', issues: [] } })
    const line = document.body.querySelector('[data-testid="run-jira-line"]')
    expect(line.textContent.trim()).toBe('No Jira tied in this run')
    expect(line.querySelector('a')).toBeNull()
  })

  it('notes dry-run mode when no Jira tickets were created', async () => {
    await mountSingleRun({ jira: { status: 'dry_run', issues: [] } })
    const line = document.body.querySelector('[data-testid="run-jira-line"]')
    expect(line.textContent).toContain('No Jira tied in this run')
    expect(line.textContent).toContain('dry-run')
  })

  it('falls back to legacy Jira links in org_pulse_links', async () => {
    const href = 'https://redhat.atlassian.net/browse/RHOAIENG-77'
    await mountSingleRun({ org_pulse_links: [{ label: 'RHOAIENG-77', href }] })
    const line = document.body.querySelector('[data-testid="run-jira-line"]')
    expect(line.querySelector('a')?.getAttribute('href')).toBe(href)
    const openAnchors = Array.from(document.body.querySelectorAll('.run-list-item a.run-inline-link'))
      .filter((a) => a.textContent === 'Open')
    expect(openAnchors).toHaveLength(0)
  })

  it('renders component rows as plain text without heatmap drill-down links', async () => {
    const payload = JSON.parse(readFileSync(fixturePath, 'utf8'))
    const heatmapComponents = [
      { component: 'Dashboard' },
      { component: 'AI Gateway' }
    ]
    wrapper = mount(NightlyHealthTable, {
      props: { payload, heatmapComponents },
      ...mountOptions
    })

    expect(wrapper.findAll('.comp-name a.comp-link')).toHaveLength(0)
    expect(wrapper.findAll('.comp-name span.comp-label').length).toBeGreaterThanOrEqual(2)
    expect(wrapper.emitted('component-click')).toBeFalsy()
  })
})

describe('NightlyHealthTable promotion gate panel', () => {
  const mountOptions = { attachTo: document.body }
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function mountGateRun(run) {
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-12-16',
        stream_key: 'promotion-gate',
        latest_run_id: 'devops-promotion-gate-tests:16',
        runs: [{
          run_id: 'devops-promotion-gate-tests:16',
          build_number: 16,
          started_at: '2026-12-16T16:54:32Z',
          completed_at: '2026-12-16T17:09:11Z',
          jenkins_url: 'https://jenkins.example/job/devops/job/promotion-gate-tests/16/',
          source_result: 'FAILURE',
          promotion_gate: {
            status: 'failed',
            rhoai_version: '3.7.0',
            update_channel: 'stable-3.x',
            cluster_name: 'nmanos-stage',
            openshift_version: '4.20-latest',
            jenkins_path: '/job/devops/job/promotion-gate-tests/16/',
            build: '16'
          },
          gates: [
            { id: 'cluster-health', name: 'Cluster health', source_status: 'passed', state: 'ready', reason_code: 'promotion_gate_yaml', tests: { passed: 1, failed: 0, skipped: 0, total: 1 } },
            { id: 'operator-health', name: 'RHOAI deployment', source_status: 'failed', state: 'failed', reason_code: 'promotion_gate_yaml', tests: { passed: 3, failed: 1, skipped: 0, total: 4 } }
          ],
          components: [
            { id: 'kserve', name: 'Serving Orchestration', dsc_component: 'kserve', state: 'ready', source_status: 'Ready', tests: { passed: 30, failed: 2, skipped: 0, total: 32 } },
            { id: 'trainer', name: 'Trainer', dsc_component: 'trainer', state: 'ready', source_status: 'Ready', tests: { passed: 5, failed: 0, skipped: 0, total: 5 } },
            { id: 'ai-safety', name: 'AI Safety Orchestration', state: 'ready', source_status: 'Ready', tests: { passed: 0, failed: 0, skipped: 15, total: 15 } }
          ],
          jira: { issues: [{ key: 'RHAI-153781', href: 'https://redhat.atlassian.net/browse/RHAI-153781', action: 'created' }] },
          unmapped_components: ['testops'],
          ...run
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload }, ...mountOptions })
    return wrapper.find('.date-header-btn').trigger('click').then(() => nextTick())
  }

  it('renders the status badge with tooltip; Jira key lives on the Jira line only', async () => {
    await mountGateRun({})
    const jenkinsLine = document.body.querySelector('.run-line-jenkins')
    const badge = jenkinsLine.querySelector('.status-badge')
    expect(badge.textContent).toBe('Failed')
    expect(badge.getAttribute('title')).toContain('Promotion gate status: failed')
    expect(badge.getAttribute('title')).toContain('RHOAI 3.7.0')
    expect(badge.parentElement).toBe(jenkinsLine)
    expect(document.body.querySelector('[data-testid="run-status-line"]')).toBeNull()
    const jiraLine = document.body.querySelector('[data-testid="run-jira-line"]')
    expect(jiraLine.querySelector('a[href="https://redhat.atlassian.net/browse/RHAI-153781"]')).toBeTruthy()
  })

  it('renders the promotion-gate rows with per-gate counts', async () => {
    await mountGateRun({})
    expect(document.body.textContent).toContain('Jenkins Tests #16')
    expect(document.body.textContent).not.toContain('BVT gates')
    const block = document.body.querySelector('[data-testid="run-gates"]')
    expect(block).toBeTruthy()
    expect(block.textContent).toContain('Cluster health')
    expect(block.textContent).toContain('passed')
    expect(block.textContent).toContain('RHOAI deployment')
    expect(block.textContent).toContain('failed')
    expect(block.textContent).toContain('3 passed · 1 failed · 0 skipped')
  })

  it('renders the component tests list, failures first, with totals and DSC caption', async () => {
    await mountGateRun({})
    const block = document.body.querySelector('[data-testid="run-component-tests"]')
    expect(block).toBeTruthy()
    expect(block.textContent).toContain('Component tests · 35 passed · 2 failed · 15 skipped')
    expect(document.body.querySelector('[data-testid="run-unmapped"]').textContent).toContain('testops')
    const names = [...block.querySelectorAll('.gate-comp-name')].map((el) => el.textContent)
    expect(names).toEqual(['Serving Orchestration', 'AI Safety Orchestration', 'Trainer'])
    expect(block.querySelector('.gate-comp-name--failed').textContent).toContain('Serving Orchestration')
    expect(block.textContent).toContain('DSC kserve')
  })

  it('shows the empty state when no component tests ran', async () => {
    await mountGateRun({ components: [] })
    expect(document.body.querySelector('[data-testid="run-component-tests"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="run-component-tests-empty"]')).toBeTruthy()
    expect(document.body.querySelector('[data-testid="run-component-tests-empty"]').textContent).toContain('No component tests reported')
  })

  it('omits the panel when the run carries no promotion-gate data', async () => {
    wrapper = mount(NightlyHealthTable, {
      props: {
        payload: {
          schema_version: 1,
          days: [{
            date: '2026-12-16',
            latest_run_id: 'job:8',
            runs: [{ run_id: 'job:8', gates: [], components: [] }]
          }]
        }
      },
      ...mountOptions
    })
    await wrapper.find('.date-header-btn').trigger('click')
    await nextTick()
    expect(document.body.querySelector('[data-testid="run-status-line"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="run-gates"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="run-component-tests"]')).toBeNull()
  })
})

describe('NightlyHealthTable promotion gate panel focus', () => {
  const mountOptions = { attachTo: document.body }
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  async function mountAndClickComponent(rowLabel, runOverrides = {}) {
    const payload = {
      schema_version: 1,
      days: [{
        date: '2026-12-16',
        stream_key: 'promotion-gate',
        latest_run_id: 'devops-promotion-gate-tests:16',
        runs: [{
          run_id: 'devops-promotion-gate-tests:16',
          build_number: 16,
          started_at: '2026-12-16T16:54:32Z',
          completed_at: '2026-12-16T17:09:11Z',
          jenkins_url: 'https://jenkins.example/job/16/',
          promotion_gate: { status: 'failed', rhoai_version: '3.7.0', update_channel: 'stable-3.x', cluster_name: 'nmanos-stage', openshift_version: '4.20-latest', build: '16' },
          gates: [
            { id: 'cluster-health', name: 'Cluster health', source_status: 'passed', state: 'ready', tests: { passed: 1, failed: 0, skipped: 0, total: 1 } },
            { id: 'operator-health', name: 'RHOAI deployment', source_status: 'failed', state: 'failed', tests: { passed: 3, failed: 1, skipped: 0, total: 4 } }
          ],
          components: [
            { id: 'kserve', name: 'Serving Orchestration', dsc_component: 'kserve', jira_component: 'Serving Orchestration', state: 'failed', source_status: 'NotReady', tests: { passed: 30, failed: 2, skipped: 0, total: 32 } },
            { id: 'trainer', name: 'Trainer', dsc_component: 'trainer', jira_component: 'Trainer', state: 'ready', source_status: 'Ready', tests: { passed: 5, failed: 1, skipped: 0, total: 6 } }
          ],
          ...runOverrides
        }]
      }]
    }
    wrapper = mount(NightlyHealthTable, { props: { payload, 'cells-open-day-panel': true }, ...mountOptions })
    const rows = wrapper.findAll('tbody tr')
    const target = rows.find((row) => row.text().includes(rowLabel))
    if (!target) throw new Error(`row not found: ${rowLabel}`)
    await target.find('.cell-btn').trigger('click')
    await nextTick()
  }

  it('marks a Ready component with failed tests as fail in the scoped panel', async () => {
    await mountAndClickComponent('Trainer')
    const scoped = document.body.querySelector('[data-testid="run-scoped-row"]')
    expect(scoped.textContent).toContain('Trainer')
    expect(scoped.querySelector('.gate-result').className).toContain('gate-result--fail')
  })

  it('marks a Not Ready component as fail when prerequisite gates pass', async () => {
    await mountAndClickComponent('Serving Orchestration', {
      gates: [
        { id: 'cluster-health', name: 'Cluster health', source_status: 'passed', state: 'ready', tests: { passed: 1, failed: 0, skipped: 0, total: 1 } },
        { id: 'operator-health', name: 'RHOAI deployment', source_status: 'passed', state: 'ready', tests: { passed: 4, failed: 0, skipped: 0, total: 4 } }
      ],
      components: [
        { id: 'kserve', name: 'Serving Orchestration', dsc_component: 'kserve', jira_component: 'Serving Orchestration', state: 'failed', source_status: 'NotReady', tests: { passed: 30, failed: 0, skipped: 0, total: 30 } }
      ]
    })
    const scoped = document.body.querySelector('[data-testid="run-scoped-row"]')
    expect(scoped).toBeTruthy()
    expect(scoped.textContent).toContain('Not Ready')
    expect(scoped.querySelector('.gate-result').className).toContain('gate-result--fail')
  })

  it('scopes the day panel to the clicked component and offers Show all', async () => {
    await mountAndClickComponent('Serving Orchestration')
    const focus = document.body.querySelector('[data-testid="run-scoped-row"]')
    expect(focus).toBeTruthy()
    expect(focus.textContent).toContain('Serving Orchestration')
    const scoped = document.body.querySelector('[data-testid="run-scoped-row"]')
    expect(scoped).toBeTruthy()
    expect(scoped.textContent).toContain('30 passed · 2 failed · 0 skipped')
    expect(scoped.querySelector('.gate-result').className).toContain('gate-result--fail')
    expect(document.body.querySelector('[data-testid="run-gates"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="run-component-tests"]')).toBeNull()
    document.querySelector('[data-testid="day-panel-focus-clear"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(document.body.querySelector('[data-testid="run-scoped-row"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="day-panel-expanded"]')).toBeTruthy()
    expect(document.body.querySelector('[data-testid="run-gates"]')).toBeTruthy()
    document.querySelector('[data-testid="day-panel-hide-rest"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(document.body.querySelector('[data-testid="day-panel-expanded"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="run-scoped-row"]')).toBeTruthy()
    expect(document.body.querySelector('[data-testid="run-gates"]')).toBeNull()
  })
})
