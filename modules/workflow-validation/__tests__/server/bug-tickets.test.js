import { afterEach, describe, expect, it, vi } from 'vitest'

const { createBugTickets, jiraGroupLinks, jiraIssueFields } = require('../../server/bug-tickets')
const row = { suite: 'release_gate', invocationId: 'run-1', rhoaiVersion: '3.6', timestamp: '2026-11-01T00:00:00Z' }
const execution = { telemetry_suite: row.suite, invocation_id: row.invocationId, workflow: 'workflow-a' }
const finding = { run_id: row.invocationId, workflow: 'workflow-a', bug_key: 'RHOAIENG-1' }
const hit = source => ({ _source: source })
const issue = (key, labels = [], components = []) => ({ key, fields: { labels, components } })

/** Exercise the real association and label resolver against explicit service responses. */
function setup({ executions = [execution], findings = [finding], issues = [issue('RHOAIENG-1')] } = {}) {
  const search = vi.fn(async index => ({ hits: { hits: (index === 'workflow-executions' ? executions : findings).map(hit) } }))
  const client = { JIRA_HOST: 'https://redhat.atlassian.net', jiraRequest: vi.fn(async () => ({ issues, isLast: true })) }
  const getJiraClient = vi.fn(() => client)
  return { search, client, getJiraClient, enrich: createBugTickets({ getJiraClient }) }
}

/** Include runs with complete, partial, unresolved, internal-only, and empty bug scopes. */
function batchedLookup() {
  const keys = Array.from({ length: 201 }, (_, index) => `RHOAIENG-${1000 + index}`)
  const rows = [row, ...['mixed', 'pending', 'internal', 'empty'].map(invocationId => ({ ...row, invocationId }))]
  const test = setup({
    executions: rows.map(item => ({ ...execution, invocation_id: item.invocationId })),
    findings: [
      { ...finding, bug_key: keys[0] },
      ...keys.map(bug_key => ({ ...finding, run_id: 'mixed', bug_key })),
      { ...finding, run_id: 'pending', bug_key: keys.at(-1) },
      { ...finding, run_id: 'internal', bug_key: keys[1] }
    ]
  })
  const labels = key => issue(key, key === keys[1] ? ['rca-scope-internal'] : [])
  test.client.jiraRequest.mockImplementation(async (_path, { body }) => ({
    issues: body.jql.match(/RHOAIENG-\d+/g).map(labels), isLast: true
  }))
  return { ...test, rows, keys, labels }
}

function expectPartialCounts(results) {
  expect(results[0]).toMatchObject({ bugs: 1, hasBugs: true, _bugKeys: ['RHOAIENG-1000'], bugTickets: { status: 'ready' } })
  expect(results[1]).toMatchObject({ bugs: null, hasBugs: true, _bugKeysIncomplete: true, bugTickets: { status: 'unavailable' } })
  expect(results[1]._bugKeys).toContain('RHOAIENG-1000')
  expect(results[1]._bugKeys).not.toContain('RHOAIENG-1001')
  expect(results[2]).toMatchObject({ bugs: null, hasBugs: null, _bugKeys: [], _bugKeysIncomplete: true, bugTickets: { status: 'unavailable' } })
  for (const result of results.slice(3)) expect(result).toMatchObject({ bugs: 0, hasBugs: false, _bugKeys: [], bugTickets: { status: 'empty' } })
}

afterEach(() => vi.useRealTimers())

describe('recent-run bug ticket links', () => {
  it('uses Jira summaries only when Jira returns text', () => {
    expect(jiraIssueFields({ summary: 'Model serving failure' }).summary).toBe('Model serving failure')
    expect(jiraIssueFields({ summary: { content: [] } }).summary).toBeUndefined()
  })

  it('keeps the full JQL when a dashboard group exceeds the Jira URL limit', () => {
    const keys = Array.from({ length: 550 }, (_, index) => `RHOAIENG-${1000000 + index}`)
    const host = 'https://jira.example.test'
    const links = jiraGroupLinks(host, { small: keys.slice(0, 1), large: keys })
    expect(new URL(links.small).searchParams.get('jql')).toBe(`key IN (${keys[0]}) ORDER BY created DESC`)
    expect(links.large).toEqual({ url: `${host}/issues/`, jql: `key IN (${keys.join(', ')}) ORDER BY created DESC` })
  })

  it('keeps existing and new tickets of every RCA category and excludes only the Jira label', async () => {
    const test = setup({ findings: [
      { ...finding, category: 'PRODUCT_BUG', action: 'FILED', opened: true },
      { ...finding, bug_key: 'RHOAIENG-2', category: 'AUTOMATION_BUG', action: 'EXISTING', opened: false },
      { ...finding, bug_key: 'RHOAIENG-3', category: 'PRODUCT_BUG' },
      { ...finding, bug_key: 'RHOAIENG-1', impacted_workflows: ['workflow-a'] },
      { ...finding, bug_key: 'RHOAIENG-99', run_id: 'other-run' },
    ], issues: [issue('RHOAIENG-1'), issue('RHOAIENG-2', ['other-label']), issue('RHOAIENG-3', ['rca-scope-internal'])] })
    const [result] = await test.enrich([row], test)
    expect(result).toMatchObject({ ...row, bugTickets: { status: 'ready', outcomes: { opened: 1, existing: 1, unknown: 0 } } })
    expect(new URL(result.bugTickets.url).searchParams.get('jql')).toBe(
      'key IN (RHOAIENG-1, RHOAIENG-2) AND (labels IS EMPTY OR labels NOT IN ("rca-scope-internal")) ORDER BY created DESC')
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(1)
    expect(test.client.jiraRequest.mock.calls[0][1].body).toMatchObject({ fields: ['labels', 'components'], jql: 'key IN (RHOAIENG-1, RHOAIENG-2, RHOAIENG-3)' })
    expect(test.search.mock.calls[1][1]._source).toEqual(expect.arrayContaining(['action', 'opened']))
    expect(JSON.stringify(test.search.mock.calls)).not.toMatch(/category|rhoai_version/)
  })

  it('excludes the Workflow Validation component from the summary and preserves the run link', async () => {
    const test = setup({
      findings: [finding, { ...finding, bug_key: 'RHOAIENG-2' }, { ...finding, bug_key: 'RHOAIENG-3' }],
      issues: [issue('RHOAIENG-1'), issue('RHOAIENG-2', [], [
        { name: 'Dashboard' }, { name: 'AI Testing + Workflow Validation' }
      ]), { key: 'RHOAIENG-3', fields: { labels: [] } }]
    })
    const [rowWithBugs] = await test.enrich([row], { ...test, includeKeys: true })
    expect(rowWithBugs).toMatchObject({ bugs: 3, hasBugs: true, _bugKeys: ['RHOAIENG-1'],
      _summaryBugKeysIncomplete: true, bugTickets: { status: 'ready' } })
    expect(new URL(rowWithBugs.bugTickets.url).searchParams.get('jql')).toMatch(/^key IN \(RHOAIENG-1, RHOAIENG-2, RHOAIENG-3\)/)
  })

  it('keeps two suites sharing an invocation separate and honors impacted workflows', async () => {
    const other = { ...row, suite: 'ad_hoc' }
    const test = setup({ executions: [execution, { ...execution, telemetry_suite: other.suite, workflow: 'workflow-b' }], findings: [
      { ...finding, workflow: 'representative-elsewhere', impacted_workflows: ['workflow-a'] },
      { ...finding, workflow: 'workflow-b', bug_key: 'RHOAIENG-2' },
    ], issues: [issue('RHOAIENG-1'), issue('RHOAIENG-2')] })
    const results = await test.enrich([row, other], test)
    expect(new URL(results[0].bugTickets.url).searchParams.get('jql')).toMatch(/^key IN \(RHOAIENG-1\)/)
    expect(new URL(results[1].bugTickets.url).searchParams.get('jql')).toMatch(/^key IN \(RHOAIENG-2\)/)
    expect(test.search.mock.calls[0][1].query.bool.should).toHaveLength(2)
  })

  it('counts cached historical and current Jira keys once in a run and its summary', async () => {
    const oldKey = 'RHOAIENG-1'
    const currentKey = 'RHAI-1'
    const test = setup({ findings: [
      { ...finding, action: 'FILED' }, { ...finding, bug_key: currentKey, action: 'MATCH' }
    ], issues: [issue(currentKey)] })
    test.client.jiraRequest.mockResolvedValueOnce({ issues: [issue(currentKey)], isLast: true })
      .mockResolvedValueOnce(issue(currentKey))
    await test.enrich.lookupPriorityIssues([oldKey, currentKey])

    const [rowWithBugs] = await test.enrich([row], { ...test, includeKeys: true })
    expect(rowWithBugs).toMatchObject({ bugs: 1, hasBugs: true, _bugKeys: [currentKey],
      bugTickets: { status: 'ready', outcomes: { opened: 1, existing: 0, unknown: 0 } } })
    expect(new URL(rowWithBugs.bugTickets.url).searchParams.get('jql')).toMatch(/^key IN \(RHAI-1\)/)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(2)
  })

  it('uses the canonical issue in the preview and its recorded key for details', async () => {
    const currentKey = 'RHAI-1'
    const oldKey = finding.bug_key
    const test = setup({ findings: [{ ...finding, action: 'FILED' }] })
    test.client.jiraRequest.mockResolvedValueOnce({ issues: [issue(currentKey)], isLast: true })
      .mockResolvedValueOnce(issue(currentKey))

    const [run] = await test.enrich([row], { ...test, includeKeys: true })
    const ticket = { key: currentKey, recordedKey: oldKey }
    expect(run.bugTickets.previews.total.tickets).toEqual([ticket])
    expect(run.bugTickets.previews.opened.tickets).toEqual([ticket])
    expect(run.bugTickets.previews.existing).toBeUndefined()
    expect(new URL(run.bugTickets.previews.opened.search).searchParams.get('jql')).toMatch(/^key IN \(RHAI-1\)/)
    expect(run._bugGroups.opened).toEqual([ticket])
    expect(test.client.jiraRequest).toHaveBeenNthCalledWith(2,
      `/rest/api/3/issue/${oldKey}?fields=labels%2Ccomponents`)
  })

  it('returns empty for an Internal-only run and for a run with no recorded tickets', async () => {
    const internal = setup({ issues: [issue('RHOAIENG-1', ['rca-scope-internal'])] })
    expect((await internal.enrich([row], internal))[0].bugTickets).toEqual({ status: 'empty' })
    const none = setup({ findings: [] })
    expect((await none.enrich([row], none))[0].bugTickets).toEqual({ status: 'empty' })
    expect(none.getJiraClient).not.toHaveBeenCalled()
  })

  it('does not call services for an empty page', async () => {
    const test = setup()
    expect(await test.enrich([], test)).toEqual([])
    expect(test.search).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'an inaccessible ticket', issues: [] },
    { name: 'missing labels', issues: [{ key: 'RHOAIENG-1', fields: {} }] },
  ])('keeps $name unknown instead of reporting no tickets', async ({ issues }) => {
    const test = setup({ issues })
    expect((await test.enrich([row], test))[0].bugTickets).toEqual({ status: 'unavailable' })
  })

  it('preserves metadata and known-empty rows when Jira fails or credentials are absent', async () => {
    const empty = { ...row, invocationId: 'run-2' }
    const test = setup({ executions: [execution, { ...execution, invocation_id: empty.invocationId }] })
    test.client.jiraRequest.mockRejectedValue(new Error('Jira unavailable'))
    const results = await test.enrich([row, empty], test)
    expect(results[0]).toEqual({ ...row, bugTickets: { status: 'unavailable' } })
    expect(results[1].bugTickets).toEqual({ status: 'empty' })
    test.getJiraClient.mockImplementation(() => { throw new Error('Missing credentials') })
    expect((await test.enrich([row], test))[0].bugTickets).toEqual({ status: 'unavailable' })
  })

  it.each([
    { executions: [], findings: [finding] },
    { executions: [{ ...execution, workflow: undefined }], findings: [finding] },
    { executions: [execution], findings: [{ ...finding, workflow: undefined }] },
    { executions: [execution], findings: [{ ...finding, bug_key: 'BAD) OR project = SECRET' }] },
  ])('does not invent associations for missing or invalid data: %j', async (data) => {
    const test = setup(data)
    expect((await test.enrich([row], test))[0].bugTickets).toEqual({ status: 'unavailable' })
    expect(test.client.jiraRequest).not.toHaveBeenCalled()
  })

  it('reads root-cause pages beyond 500 occurrences and deduplicates ticket keys', async () => {
    const test = setup({ issues: [issue('RHOAIENG-1'), issue('RHOAIENG-2')] })
    test.search.mockImplementation(async (index, body) => {
      if (index === 'workflow-executions') return { hits: { hits: [hit(execution)] } }
      if (!body.search_after) return { hits: { hits: Array.from({ length: 500 }, (_, i) => ({ ...hit(finding), sort: [String(i)] })) } }
      expect(body.search_after).toEqual(['499'])
      return { hits: { hits: [hit({ ...finding, bug_key: 'RHOAIENG-2' })] } }
    })
    const [result] = await test.enrich([row], test)
    expect(new URL(result.bugTickets.url).searchParams.get('jql')).toContain('key IN (RHOAIENG-1, RHOAIENG-2)')
  })

  it('follows Jira cursors and requires complete label results', async () => {
    const test = setup({ findings: [finding, { ...finding, bug_key: 'RHOAIENG-2' }] })
    test.client.jiraRequest.mockResolvedValueOnce({ issues: [issue('RHOAIENG-1')], isLast: false, nextPageToken: 'page-2' })
      .mockResolvedValueOnce({ issues: [issue('RHOAIENG-2')], isLast: true })
    expect((await test.enrich([row], test))[0].bugTickets.status).toBe('ready')
    expect(test.client.jiraRequest.mock.calls[1][1].body.nextPageToken).toBe('page-2')
    test.client.jiraRequest.mockResolvedValue({ issues: [issue('RHOAIENG-1')], isLast: false })
    expect((await test.enrich([row], { ...test, refresh: true }))[0].bugTickets.status).toBe('unavailable')
  })

  it('bounds Jira batches and includes every key in the link', async () => {
    const findings = Array.from({ length: 105 }, (_, i) => ({ ...finding, bug_key: `RHOAIENG-${i + 1}` }))
    const test = setup({ findings })
    test.client.jiraRequest.mockImplementation(async (_path, { body }) => ({
      issues: body.jql.match(/RHOAIENG-\d+/g).map(key => issue(key)), isLast: true
    }))
    const [result] = await test.enrich([row], test)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(2)
    const jql = new URL(result.bugTickets.url).searchParams.get('jql')
    expect(jql.match(/RHOAIENG-\d+/g)).toHaveLength(105)
  })

  it('retains completed batch decisions when a later Jira batch fails', async () => {
    const test = batchedLookup()
    test.client.jiraRequest.mockImplementationOnce(test.client.jiraRequest.getMockImplementation())
      .mockRejectedValueOnce(new Error('Later Jira batch failed'))
    expectPartialCounts(await test.enrich(test.rows, { ...test, includeKeys: true }))
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(2)
  })

  it('retains cached decisions when the uncached Jira lookup fails', async () => {
    const test = batchedLookup()
    await test.enrich([test.rows[0], test.rows[3]], test)
    test.client.jiraRequest.mockRejectedValue(new Error('Jira unavailable'))
    expectPartialCounts(await test.enrich(test.rows, { ...test, includeKeys: true }))
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(2)
  })

  it('retains completed batches at the deadline and ignores late results without starting another batch', async () => {
    vi.useFakeTimers()
    const test = batchedLookup()
    let finishLateBatch
    test.client.jiraRequest.mockImplementationOnce(test.client.jiraRequest.getMockImplementation())
      .mockImplementationOnce(() => new Promise(resolve => { finishLateBatch = resolve }))
    const pending = test.enrich(test.rows, { ...test, includeKeys: true })
    await vi.advanceTimersByTimeAsync(10_001)
    const results = await pending
    expectPartialCounts(results)
    const beforeLateResult = JSON.stringify(results)
    finishLateBatch({ issues: test.keys.slice(100, 200).map(test.labels), isLast: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(JSON.stringify(results)).toBe(beforeLateResult)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('caches verified labels for one minute and refreshes label changes explicitly', async () => {
    vi.useFakeTimers()
    const test = setup()
    await test.enrich([row], test)
    await test.enrich([row], test)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(1)
    test.client.jiraRequest.mockResolvedValue({ issues: [issue('RHOAIENG-1', ['rca-scope-internal'])], isLast: true })
    expect((await test.enrich([row], { ...test, refresh: true }))[0].bugTickets.status).toBe('empty')
    await vi.advanceTimersByTimeAsync(60_001)
    await test.enrich([row], test)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(3)
  })

  it('keeps a failed priority refresh unknown when the issue feed reloads', async () => {
    const key = 'RHOAIENG-1'
    const test = setup({ issues: [issue(key, ['rca-scope-internal'])] })
    const lookup = test.enrich.lookupPriorityIssues
    expect((await lookup([key])).decisions.get(key).eligible).toBe(false)

    test.client.jiraRequest.mockResolvedValueOnce({ issues: [], isLast: true })
      .mockRejectedValueOnce(new Error('Issue details unavailable'))
    expect((await lookup([key], true)).decisions.has(key)).toBe(false)
    expect((await lookup([key])).decisions.has(key)).toBe(false)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(3)

    test.client.jiraRequest.mockResolvedValue({ issues: [issue(key)], isLast: true })
    expect((await lookup([key], true)).decisions.get(key).eligible).toBe(true)
    expect((await lookup([key])).decisions.get(key).eligible).toBe(true)
  })

  it('serves refreshed Jira metadata to feed requests while an older lookup is still pending', async () => {
    const key = 'RHOAIENG-1'
    const test = setup({ issues: [issue(key, ['rca-scope-internal'])] })
    const delayed = Promise.withResolvers()
    test.client.jiraRequest.mockReturnValueOnce(delayed.promise)
    const lookup = test.enrich.lookupPriorityIssues
    const older = lookup([key])
    const refresh = lookup([key], true)
    const duringRefresh = lookup([key])
    expect((await refresh).decisions.get(key).eligible).toBe(false)
    const afterRefresh = lookup([key])
    delayed.resolve({ issues: [issue(key)], isLast: true })
    await older
    for (const feed of [duringRefresh, afterRefresh]) {
      expect((await feed).decisions.get(key).eligible).toBe(false)
    }
    expect((await lookup([key])).decisions.get(key).eligible).toBe(false)
    expect(test.client.jiraRequest).toHaveBeenCalledTimes(2)
  })

  it('bounds the wait for an unresponsive Jira service', async () => {
    vi.useFakeTimers()
    const test = setup()
    test.client.jiraRequest.mockImplementation(() => new Promise(() => {}))
    const result = test.enrich([row], test)
    await vi.advanceTimersByTimeAsync(10_001)
    expect((await result)[0].bugTickets.status).toBe('unavailable')
  })

  it('does not treat a partial OpenSearch response as empty', async () => {
    const test = setup()
    test.search.mockResolvedValue({ timed_out: true, hits: { hits: [] } })
    expect((await test.enrich([row], test))[0].bugTickets.status).toBe('unavailable')
  })
})
