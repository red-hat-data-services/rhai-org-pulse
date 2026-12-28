import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

const registerRoutes = require('../../server/index')
const { groupCounts, recoverSkipped, summarizeRuns } = require('../../server/run-summary')
const execution = (invocation_id, workflow, counters = {}, version = '3.6') => ({
  telemetry_suite: 'release_gate', invocation_id, workflow, workflow_id: workflow, rhoai_version: version,
  timestamp: '2026-11-19T12:00:00Z', tasks_total: 4, tasks_passed: 2, tasks_failed: 1, tasks_skipped: 1, ...counters
})
const executions = [
  execution('run-a', 'repeated', { verdict: 'PASS' }), execution('run-a', 'repeated', { verdict: 'FAIL' }),
  execution('run-a', 'other', { verdict: ' pass ' }),
  execution('run-b', 'legacy', { verdict: 'SKIPPED', execution_id: 'legacy-execution', tasks_total: 2, tasks_passed: 1, tasks_failed: 0, tasks_skipped: undefined,
    tasks: [{ status: 'PASS' }, { status: 'SKIP' }] }),
  execution('run-c', 'older', { verdict: 'ERROR', tasks_total: 3, tasks_passed: 3, tasks_failed: 0, tasks_skipped: 0 }, '3.5.2')
]
const findings = [
  { run_id: 'run-a', workflow: 'repeated', bug_key: 'RHOAIENG-1', action: 'FILED' },
  { run_id: 'run-a', impacted_workflows: ['other'], bug_key: 'RHOAIENG-1', action: 'MATCH' },
  { run_id: 'run-a', workflow: 'other', bug_key: 'RHOAIENG-2' },
  { run_id: 'run-a', workflow: 'other', bug_key: 'RHOAIENG-4', action: 'EXISTING' },
  { run_id: 'run-b', workflow: 'legacy', bug_key: 'RHOAIENG-1', action: 'MATCH' }
]
const json = data => ({ ok: true, json: async () => data })
const hits = data => ({ hits: { hits: data.map(_source => ({ _source })) } })
const announcement = (invocation_id, ...workflowIds) => ({
  telemetry_suite: 'release_gate', invocation_id, suite: 'release-gate',
  expected_workflows: workflowIds.map(workflow_id => ({ workflow_id }))
})
const selected = (doc, body) => body.query.bool.should.some(clause =>
  clause.bool.filter.every(filter => Object.entries(filter.term).every(([key, value]) => doc[key] === value)))
const buckets = ['run-a', 'run-b', 'run-c'].map(invocation => {
  const docs = executions.filter(doc => doc.invocation_id === invocation)
  const verdicts = [...new Set(docs.map(doc => doc.verdict))]
  return { key: { suite: 'release_gate', invocation }, doc_count: docs.length,
    workflow_verdicts: { buckets: verdicts.map(key => ({ key, doc_count: docs.filter(doc => doc.verdict === key).length })) },
    latest: hits([docs[0]]), ...Object.fromEntries(Object.entries({ tasks: 'tasks_total', passed: 'tasks_passed', failed: 'tasks_failed', skipped: 'tasks_skipped' }).flatMap(([key, field]) => [
      [key, { value: docs.reduce((sum, doc) => sum + (doc[field] || 0), 0) }],
      [`${key}_count`, { value: docs.filter(doc => doc[field] !== undefined).length }]
    ])) }
})

function setup({ missingIssue = false, partial = false, partialImages = {}, legacyTasks = executions[3].tasks, indexedTasks = [], repeatCompositeCursor = false, announcements = [], jiraConfigured = true, override } = {}) {
  const requests = []
  let compositeReads = 0
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null
    requests.push({ url, body })
    const replacement = override?.({ url, body })
    if (replacement) return replacement
    if (url.includes('/rest/api/3/search/jql')) return json({ issues: ['RHOAIENG-1', 'RHOAIENG-2', 'RHOAIENG-4']
      .filter(key => body.jql.includes(key) && (!missingIssue || key !== 'RHOAIENG-1'))
      .map(key => ({ key, fields: { labels: key === 'RHOAIENG-2' ? ['rca-scope-internal'] : [], components: [] } })), isLast: true })
    if (url.includes('_field_caps')) return json({ fields: { invocation_id: { keyword: { searchable: true, aggregatable: true } } } })
    if (url.includes('/workflow-execution-images/')) return json({ ...partialImages, aggregations: { builds: { buckets: [{ key: 'run-a',
      latestImage: hits([{ operator_image: { version: 'v3.7.0-ea.1' } }])
    }] } } })
    if (url.includes('/workflow-suite-runs/')) {
      return json(hits(body.query ? announcements.filter(doc => selected(doc, body)) : announcements))
    }
    if (body.aggs?.suite_runs?.aggs?.workflow_ids) {
      const coverageBuckets = buckets.flatMap(({ key }) => {
        const docs = executions.filter(doc => doc.invocation_id === key.invocation && selected(doc, body))
        if (!docs.length) return []
        return [{ key, doc_count: docs.length, identified: { value: docs.length },
          workflow_ids: { buckets: [...new Set(docs.map(doc => doc.workflow_id))].map(key => ({ key })) } }]
      })
      return json({ aggregations: { suite_runs: { buckets: coverageBuckets } } })
    }
    if (body.aggs?.suite_runs) {
      compositeReads += 1
      const after = body.aggs.suite_runs.composite.after
      const group = { buckets: after ? buckets.slice(2) : buckets.slice(0, 2) }
      if (!after || (repeatCompositeCursor && compositeReads === 2)) group.after_key = { suite: 'release_gate', invocation: 'run-b' }
      return json({ ...(partial ? { timed_out: true } : {}), aggregations: { suite_runs: group } })
    }
    if (url.includes('/workflow-executions/') && body.query.bool.must_not) {
      return json(hits([{ ...executions[3], tasks: legacyTasks }]))
    }
    if (url.includes('/workflow-task-executions/')) {
      const { executions: { aggs: { known, skipped } } } = body.aggs
      return json({ aggregations: { executions: { buckets: [{ key: 'legacy-execution', doc_count: indexedTasks.length,
        known: { doc_count: indexedTasks.filter(status => known.filter.terms.status.includes(status)).length },
        skipped: { doc_count: indexedTasks.filter(status => skipped.filter.terms.status.includes(status)).length } }] } } })
    }
    if (url.includes('/workflow-executions/')) return json(hits(executions.filter(doc => selected(doc, body))))
    if (url.includes('/workflow-root-causes/')) return json(hits(findings.filter(doc => body.query.bool.filter[0].terms.run_id.includes(doc.run_id))))
    throw new Error(`Unexpected test request: ${url}`)
  }))
  const routes = {}
  registerRoutes({ get: (path, ...handlers) => { routes[path] = handlers }, post() {} }, {
    requireAuth() {}, secrets: jiraConfigured ? { JIRA_EMAIL: 'reader@example.test', JIRA_TOKEN: 'test-token' } : {}
  })
  async function get(query = {}) {
    const res = Object.assign(new EventEmitter(), { statusCode: 200,
      status(code) { this.statusCode = code; return this }, json(body) { this.body = body; return this } })
    await routes['/test-suites'].at(-1)({ query: { pageSize: '1', includeBugs: 'false', includeBugTickets: 'true', includeSummary: 'true', ...query } }, res)
    return res
  }
  return { get, requests }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Recent Runs version summary API', () => {
  it('returns nearby pages from one read and reuses those prepared rows', async () => {
    const { get, requests } = setup()
    const first = await get({ includeAdjacent: 'true', includeBugTickets: 'false' })
    expect(first.body.adjacentPages.map(page => page.start)).toEqual([2, 3])
    expect(first.body.adjacentPages.flatMap(page => page.rows).every(row => !Object.hasOwn(row, 'bugTickets'))).toBe(true)
    expect(first.body.pageCacheMs).toBeGreaterThan(0)
    const reads = requests.length
    const last = await get({ includeAdjacent: 'true', cursor: first.body.adjacentPages[0].nextCursor })
    expect(last.body).toMatchObject({ start: 3, total: 3, summary: first.body.summary })
    expect(last.body.adjacentPages.map(page => page.start)).toEqual([1, 2])
    expect(requests).toHaveLength(reads)
  })

  it('caches pages on either side of row 300 with the full summary', async () => {
    const docs = Array.from({ length: 402 }, (_, index) => execution(`cached-run-${String(index + 1).padStart(3, '0')}`, 'workflow', {
      timestamp: new Date(Date.UTC(2026, 10, 19, 12, 0, -index)).toISOString()
    }))
    const grouped = docs.map(doc => ({ ...buckets[2], key: { suite: doc.telemetry_suite, invocation: doc.invocation_id }, latest: hits([doc]) }))
    const { get, requests } = setup({
      override({ url, body }) {
        if (body?.aggs?.suite_runs?.aggs?.latest) return json({ aggregations: { suite_runs: { buckets: grouped } } })
        if (url.includes('/workflow-executions/') && body?.query?.bool?.should) return json(hits(docs.filter(doc => selected(doc, body))))
      },
    })
    const first = await get({ pageSize: '100' })
    expect(first.body).toMatchObject({ start: 1, end: 100, total: 402, summary: { suiteRuns: 402, workflows: 402 } })
    const firstReads = requests.length
    const second = await get({ pageSize: '100', cursor: first.body.nextCursor })
    const third = await get({ pageSize: '100', cursor: second.body.nextCursor })
    expect(third.body).toMatchObject({ start: 201, end: 300, total: 402, summary: first.body.summary })
    expect(third.body.rows.at(-1).invocationId).toBe('cached-run-300')
    expect(requests).toHaveLength(firstReads)
    const fourth = await get({ pageSize: '100', cursor: third.body.nextCursor })
    expect(fourth.body).toMatchObject({ start: 301, end: 400, total: 402, summary: first.body.summary })
    expect(fourth.body.rows[0].invocationId).toBe('cached-run-301')
    expect(fourth.body.snapshot).toBe(first.body.snapshot)
    expect(requests.length).toBeGreaterThan(firstReads)
    const recenteredReads = requests.length
    const fifth = await get({ pageSize: '100', cursor: fourth.body.nextCursor })
    expect(fifth.body).toMatchObject({ start: 401, end: 402, total: 402, nextCursor: null, summary: first.body.summary })
    expect(fifth.body.snapshot).toBe(first.body.snapshot)
    expect(requests).toHaveLength(recenteredReads)
  })

  it('reuses unknown Jira counts when Jira credentials are absent', async () => {
    const { get, requests } = setup({ jiraConfigured: false })
    const first = await get()
    expect(first.body.rows[0]).toMatchObject({ bugs: null, bugTickets: { status: 'unavailable' } })
    const initialReads = requests.length
    expect((await get()).body).toEqual(first.body)
    expect(requests).toHaveLength(initialReads)
  })

  it('retries a failed legacy skipped-task lookup before caching the summary', async () => {
    let failing = true
    const { get, requests } = setup({
      override({ body }) { if (failing && body?.query?.bool?.must_not) return json({ timed_out: true }) },
    })
    expect((await get()).body.summary.skipped).toBeNull()
    failing = false
    const recovered = await get()
    expect(recovered.body.summary.skipped).toBe(4)
    const recoveredReads = requests.length
    expect((await get()).body).toEqual(recovered.body)
    expect(requests).toHaveLength(recoveredReads)
  })

  it('reuses completed rows when enrichment outlasts metadata and a run awaits execution', async () => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const { get, requests } = setup({
      announcements: [{ ...announcement('pending', 'first-workflow'), announced_at: '2026-11-20T12:00:00Z' }],
      override({ url }) {
        if (url.includes('/workflow-root-causes/')) now += 11_000
      },
    })
    const first = await get()
    expect(first.body.rows[0]).toMatchObject({ invocationId: 'pending', hasExecutions: false,
      tasks: 0, bugs: null, bugTickets: { status: 'unavailable' }, workflowsExpected: 1, workflowsRan: 0 })
    const findings = requests.find(({ url }) => url.includes('/workflow-root-causes/'))
    expect(findings.body.query.bool.filter[0].terms.run_id).not.toContain('pending')
    const initialReads = requests.length
    expect((await get()).body).toEqual(first.body)
    expect((await get({ cursor: first.body.nextCursor })).body.summary).toEqual(first.body.summary)
    expect(requests).toHaveLength(initialReads)
    await get({ refresh: 'true' })
    expect(requests.length).toBeGreaterThan(initialReads)
    const refreshedReads = requests.length
    now += 9_999
    expect((await get()).body).toEqual(first.body)
    expect(requests).toHaveLength(refreshedReads)
    now += 1
    expect((await get()).body).toEqual(first.body)
    expect(requests.length).toBeGreaterThan(refreshedReads)
  })

  it.each(['announcements', 'planned coverage', 'recorded coverage'])('retries a failed %s read before caching the result', async failedRead => {
    let failing = true
    const { get, requests } = setup({
      announcements: [announcement('run-a', 'repeated', 'other')],
      override({ url, body }) {
        const failed = url.includes('/workflow-suite-runs/')
          ? failedRead === (body.query ? 'planned coverage' : 'announcements')
          : failedRead === 'recorded coverage' && body?.aggs?.suite_runs?.aggs?.workflow_ids
        if (failing && failed) return json({ timed_out: true })
      },
    })
    const degraded = await get()
    expect(degraded.statusCode).toBe(200)
    expect(degraded.body.rows[0].workflowsRan ?? null).toBeNull()
    failing = false
    const recovered = await get()
    expect(recovered.body.rows[0]).toMatchObject({ suiteRun: true, workflowsExpected: 2, workflowsRan: 2 })
    const recoveredReads = requests.length
    expect((await get()).body).toEqual(recovered.body)
    expect(requests).toHaveLength(recoveredReads)
  })

  it('counts every execution including repeated workflows, across composite pages and table pages', async () => {
    const { get, requests } = setup()
    const first = await get()
    expect(first.statusCode).toBe(200)
    expect(first.body.summary).toMatchObject({ suiteRuns: 3, workflows: 5, tasks: 17, passed: 10, failed: 3, skipped: 4, bugs: 2 })
    expect(first.body.summary.workflowOutcomes).toEqual({ passed: 2, failed: 1, skipped: 1, errors: 1, unknown: 0 })
    expect(first.body.summary.bugOccurrences).toEqual({ total: 3, opened: 1, existing: 2, unknown: 0 })
    expect(new URL(first.body.summary.bugUrl).searchParams.get('jql')).toBe(
      'key IN (RHOAIENG-1, RHOAIENG-4) AND (labels IS EMPTY OR labels NOT IN ("rca-scope-internal")) AND (component IS EMPTY OR component NOT IN ("AI Testing + Workflow Validation")) ORDER BY created DESC')
    expect(first.body.rows[0]).toMatchObject({ invocationId: 'run-a', rhoaiVersion: '3.7.0-ea.1', workflows: 3, tasks: 12, passed: 6, failed: 3, skipped: 3, bugs: 2 })
    expect(first.body.rows[0]).not.toHaveProperty('_bugKeys')
    const second = await get({ cursor: first.body.nextCursor })
    expect(second.body.rows[0]).toMatchObject({ invocationId: 'run-b', rhoaiVersion: '3.6', skipped: 1, bugs: 1 })
    expect(second.body.summary).toEqual(first.body.summary)
    const scans = requests.filter(request => request.body?.aggs?.suite_runs)
    expect(scans).toHaveLength(2)
    expect(scans[0].body.aggs.suite_runs.aggs.skipped_count).toEqual({ value_count: { field: 'tasks_skipped' } })
    expect(scans[0].body.aggs.suite_runs.aggs.workflow_verdicts.terms.field).toBe('verdict')
  })

  it('counts missing planned workflows across pages, even when retries increase recorded executions', async () => {
    const { get, requests } = setup({ announcements: [
      announcement('run-a', 'repeated', 'other', 'missing-a'),
      announcement('run-b', 'legacy', 'missing-b1', 'missing-b2'),
      announcement('run-c', 'older', 'missing-c')
    ] })
    const first = await get()
    expect(first.body.rows[0]).toMatchObject({ invocationId: 'run-a', workflows: 3, workflowsRan: 2, workflowsExpected: 3,
      workflowsMissing: [{ workflowId: 'missing-a' }], skipped: 3 })
    expect(first.body.summary).toMatchObject({ workflows: 5,
      workflowCoverage: { planned: 8, recorded: 4, missing: 4, suiteRuns: 3, verifiedRuns: 3, unavailableRuns: 0 } })
    const second = await get({ cursor: first.body.nextCursor })
    expect(second.body.rows[0].workflowsMissing).toHaveLength(2)
    expect(second.body.summary.workflowCoverage).toEqual(first.body.summary.workflowCoverage)
    expect(requests.filter(({ body }) => body?.aggs?.suite_runs?.aggs?.workflow_ids)).toHaveLength(1)
    expect((await get({ bugsOnly: 'true' })).body.summary.workflowCoverage).toMatchObject({ planned: 6, recorded: 3, missing: 3, unavailableRuns: 0 })
    expect((await get({ versions: '3.7.0-ea.1' })).body.summary.workflowCoverage).toMatchObject({ planned: 3, recorded: 2, missing: 1, unavailableRuns: 0 })
  })

  it('keeps verified missing results when other suite coverage is unavailable', async () => {
    const { get } = setup({ announcements: [
      announcement('run-a', 'repeated', 'other', 'missing-a'),
      { ...announcement('run-b'), expected_workflows: null }
    ] })
    expect((await get()).body.summary.workflowCoverage).toEqual({ planned: 3, recorded: 2, missing: 1, suiteRuns: 2, verifiedRuns: 1, unavailableRuns: 1 })
    expect((await get({ runQuery: 'run-b' })).body.summary.workflowCoverage).toEqual({ planned: null, recorded: null, missing: null, suiteRuns: 1, verifiedRuns: 0, unavailableRuns: 1 })
    expect((await get({ runQuery: 'run-c' })).body.summary.workflowCoverage).toEqual({ planned: 0, recorded: 0, missing: 0, suiteRuns: 0, verifiedRuns: 0, unavailableRuns: 0 })
  })

  it('accounts for missing verdicts and leaves an incomplete distribution unavailable', () => {
    const workflow_verdicts = { buckets: [{ key: 'FAILED', doc_count: 1 }, { key: 'PASS', doc_count: 1 }] }
    expect(groupCounts({ doc_count: 3, workflow_verdicts }).workflowOutcomes)
      .toEqual({ passed: 1, failed: 0, skipped: 0, errors: 0, unknown: 2 })
    expect(groupCounts({ doc_count: 3, workflow_verdicts: { ...workflow_verdicts, sum_other_doc_count: 1 } }).workflowOutcomes).toBeNull()
  })

  it('rejects a repeated suite aggregation cursor before sending partial results', async () => {
    const { get, requests } = setup({ repeatCompositeCursor: true })
    expect((await get()).statusCode).toBe(502)
    expect(requests).toHaveLength(2)
  })

  it('uses the resolved image version and execution fallback for summary selection', async () => {
    const { get } = setup()
    expect((await get({ versions: '3.7.0-ea.1' })).body.summary)
      .toMatchObject({ suiteRuns: 1, workflows: 3, tasks: 12, passed: 6, failed: 3, skipped: 3, bugs: 2 })
    const legacy = await get({ versions: '3.6.0' })
    expect(legacy.body.summary).toMatchObject({ suiteRuns: 1, workflows: 1, tasks: 2, skipped: 1, bugs: 1 })
    expect(legacy.body.rows[0].invocationId).toBe('run-b')
    expect((await get({ versions: ['3.6', '3.7.0-ea.1'] })).body.summary).toMatchObject({ skipped: 4, bugs: 2 })
  })

  it('filters verified bug matches before pagination and summarizes all matching runs', async () => {
    const { get } = setup()
    const first = await get({ bugsOnly: 'true' })
    expect(first.body).toMatchObject({ total: 2, bugFilterIncomplete: false, summary: { suiteRuns: 2, bugs: 2 } })
    const second = await get({ bugsOnly: 'true', cursor: first.body.nextCursor })
    expect(second.body.rows.map(row => row.invocationId)).toEqual(['run-b'])
    expect(second.body.nextCursor).toBeNull()
    expect((await get({ runQuery: 'run-c', dateFrom: '2026-11-19' })).body.summary).toMatchObject({ suiteRuns: 1, bugs: 0 })
    const narrow = await get({ suites: ['release_gate', 'aramco'], runQuery: 'run-b', dateTo: '2026-11-19' })
    expect(narrow.body.summary.bugOccurrences).toEqual({ total: 1, opened: 0, existing: 1, unknown: 0 })
    expect(new URL(narrow.body.summary.bugUrl).searchParams.get('jql')).toMatch(/^key IN \(RHOAIENG-1\) /)
    expect((await get({ cursor: first.body.nextCursor })).statusCode).toBe(400)
  })

  it('keeps unverified bugs unknown and reports incomplete bug filtering', async () => {
    const { get } = setup({ missingIssue: true })
    const result = await get({ bugsOnly: 'true' })
    expect(result.body).toMatchObject({ total: 1, bugFilterIncomplete: true, summary: { bugs: 1, bugsIncomplete: true, suiteRuns: 1, tasks: 12 } })
    expect(result.body.summary.bugOccurrences).toEqual({ total: 1, opened: 0, existing: 1, unknown: 0 })
    expect(new URL(result.body.summary.bugUrl).searchParams.get('jql')).toMatch(/^key IN \(RHOAIENG-4\) /)
    expect(result.body.rows[0]).toMatchObject({ invocationId: 'run-a', bugs: null, hasBugs: true, bugTickets: { status: 'unavailable' } })
    expect((await get({ runQuery: 'run-b' })).body).toMatchObject({ summary: { bugs: null, bugsIncomplete: true, bugOccurrences: null },
      rows: [{ bugs: null, hasBugs: null, bugTickets: { status: 'unavailable' } }] })
  })

  it.each([{ indexedTasks: ['PASS'] }, { indexedTasks: ['PASS', 'UNKNOWN'] }])('leaves skipped unknown for incomplete legacy task outcomes: $indexedTasks', async ({ indexedTasks }) => {
    const { get, requests } = setup({ legacyTasks: [{ status: 'PASS' }], indexedTasks })
    const filters = { versions: ['3.6', '3.7.0-ea.1'] }
    const first = await get(filters)
    expect(first.body.summary).toMatchObject({ passed: 7, failed: 3, skipped: null, bugs: 2 })
    const initialReads = requests.length
    expect((await get(filters)).body).toEqual(first.body)
    expect(requests).toHaveLength(initialReads)
  })

  it('reads complete task-index outcomes when a legacy execution lacks embedded tasks', async () => {
    const { get, requests } = setup({ legacyTasks: null, indexedTasks: ['PASS', 'SKIP'] })
    const response = await get({ versions: ['3.6', '3.7.0-ea.1'] })
    expect(response.body.summary).toMatchObject({ passed: 7, failed: 3, skipped: 4, bugs: 2 })
    expect(requests.find(({ url }) => url.includes('/workflow-task-executions/')).body.query)
      .toEqual({ terms: { execution_id: ['legacy-execution'] } })
  })

  it('queries missing skipped outcomes only for matching runs', async () => {
    const { get, requests } = setup()
    await get({ runQuery: 'run-a' })
    expect(requests.filter(({ body }) => body?.query?.bool?.must_not)).toHaveLength(0)
    const response = await get({ suites: 'release_gate', runQuery: 'run-b' })
    expect(response.body.summary.skipped).toBe(1)
    const recovery = requests.filter(({ body }) => body?.query?.bool?.must_not)
    expect(recovery).toHaveLength(1)
    expect(recovery[0].body.query.bool.should).toEqual([{ bool: { filter: [
      { term: { telemetry_suite: 'release_gate' } }, { term: { invocation_id: 'run-b' } }
    ] } }])
  })

  it('scopes bug lookups to selected versions and does not reuse a different version cache', async () => {
    const { get, requests } = setup()
    await get({ versions: '3.7.0-ea.1' })
    const associations = () => requests.filter(({ body }) => body?.query?.bool?.should && !body.query.bool.must_not)
    expect(associations()).toHaveLength(1)
    expect(associations()[0].body.query.bool.should).toHaveLength(1)
    expect(associations()[0].body.query.bool.should[0].bool.filter[1]).toEqual({ term: { invocation_id: 'run-a' } })
    expect(requests.find(({ url }) => url.includes('/workflow-root-causes/')).body.query.bool.filter[0]).toEqual({ terms: { run_id: ['run-a'] } })
    const legacy = await get({ versions: '3.6.0' })
    expect(legacy.body.summary.bugs).toBe(1)
    expect(associations()).toHaveLength(2)
    expect(associations()[1].body.query.bool.should[0].bool.filter[1]).toEqual({ term: { invocation_id: 'run-b' } })
    await get({ versions: '3.6' })
    expect(associations()).toHaveLength(2)
    await get({ versions: '9.9.9' })
    expect(associations()).toHaveLength(2)
    expect(requests.filter(({ url }) => url.includes('/workflow-root-causes/'))).toHaveLength(2)
  })

  it('makes no association or Jira request for an empty version selection result', async () => {
    const { get, requests } = setup()
    expect((await get({ versions: '9.9.9' })).body.summary.bugs).toBe(0)
    expect(requests.some(({ url }) => url.includes('/workflow-root-causes/') || url.includes('/rest/api/3/'))).toBe(false)
    expect(requests.some(({ body }) => body?.query?.bool?.should)).toBe(false)
  })

  it.each([{ timed_out: true }, { _shards: { failed: 1 } }])('rejects partial image responses: %j', async partialImages => {
    const { get } = setup({ partialImages })
    expect((await get()).statusCode).toBe(502)
  })

  it('returns zero for a version with no runs and rejects partial execution aggregations', async () => {
    const { get } = setup()
    expect((await get({ versions: '9.9.9' })).body.summary)
      .toEqual({ suiteRuns: 0, workflows: 0, tasks: 0, passed: 0, failed: 0, skipped: 0, bugs: 0,
        bugOccurrences: { total: 0, opened: 0, existing: 0, unknown: 0 },
        workflowOutcomes: { passed: 0, failed: 0, skipped: 0, errors: 0, unknown: 0 },
        workflowCoverage: { planned: 0, recorded: 0, missing: 0, suiteRuns: 0, verifiedRuns: 0, unavailableRuns: 0 } })
    const partial = setup({ partial: true })
    expect((await partial.get()).statusCode).toBe(502)
  })

  it.each([{ includeSummary: 'yes' }, { bugsOnly: [] }, { pageSize: undefined, bugsOnly: 'true' }])('validates summary and bug-filter parameters: %j', async query => {
    const { get } = setup()
    expect((await get(query)).statusCode).toBe(400)
  })
})

it('retains task-index counts from a successful batch when another has failed shards', async () => {
  const legacy = Array.from({ length: 501 }, (_, index) => ({ _source: {
    execution_id: `exec-${index}`, tasks_total: 1, telemetry_suite: 'release_gate', invocation_id: index < 500 ? 'batch-a' : 'batch-b'
  }, sort: [index] }))
  const rows = [['batch-a', 500], ['batch-b', 1]].map(([invocationId, missing]) => ({
    invocationId, suite: 'release_gate', skipped: null, _skippedCoverage: { missing, recorded: 0 }
  }))
  const search = async (index, body) => {
    if (index === 'workflow-executions') return { hits: { hits: body.search_after ? legacy.slice(500) : legacy.slice(0, 500) } }
    const ids = body.query.terms.execution_id
    return { _shards: { failed: ids.length === 500 ? 1 : 0 }, aggregations: { executions: { buckets: ids.map(key => ({
      key, doc_count: 1, known: { doc_count: 1 }, skipped: { doc_count: 1 }
    })) } } }
  }
  expect((await recoverSkipped(rows, search, () => false)).map(row => row.skipped)).toEqual([null, 1])
})

it('offers the full Jira query separately if its encoded link exceeds the URL limit', () => {
  const keys = Array.from({ length: 600 }, (_, index) => `RHOAIENG-${100000 + index}`)
  const result = summarizeRuns([{ _bugKeys: keys }], 'https://jira.example.test', false)
  expect(result.bugs).toBe(keys.length)
  expect(result.bugUrl).toBe('https://jira.example.test/issues/')
  expect(result.bugJql).toBe(`key IN (${keys.join(', ')}) AND (labels IS EMPTY OR labels NOT IN ("rca-scope-internal")) AND (component IS EMPTY OR component NOT IN ("AI Testing + Workflow Validation")) ORDER BY created DESC`)
})
