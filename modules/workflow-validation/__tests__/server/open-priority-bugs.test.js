import { describe, expect, it, vi } from 'vitest'

const { INTERNAL_TEAM_ID, createBugTickets, isInternalJiraIssue } = require('../../server/bug-tickets')
const { readJiraIssueDecisions, readOpenPriorityBugs } = require('../../server/open-priority-bugs')
const { readJiraIssueGroups } = require('../../server/jira-breakdown')
const { BUGS_INDEX, RUNS_INDEX } = require('../../server/opensearch')

const jiraHost = 'https://jira.example.test'
function issueSearchFilter(url) {
  const jql = new URL(url).searchParams.get('jql')
  const ordering = ' ORDER BY created DESC'
  expect(jql.endsWith(ordering)).toBe(true)
  return jql.slice(0, -ordering.length)
}
const finding = (bug_key, run_id, workflow, impacted_workflows = []) => ({ bug_key, run_id, workflow, impacted_workflows })
const jiraIssue = (key, fields = {}) => ({ key, fields: {
  issuetype: { name: 'Bug' }, status: { statusCategory: { key: 'new' } }, priority: { name: 'Blocker' }, labels: [], ...fields
} })
const setup = ({ findings = [], pages = [{ issues: [], isLast: true }], failedSearch = false } = {}) => {
  const jiraRequest = vi.fn()
  for (const page of pages) jiraRequest.mockResolvedValueOnce(page)
  const client = { JIRA_HOST: jiraHost, jiraRequest }
  const lookup = createBugTickets({ getJiraClient: () => client }).lookupPriorityIssues
  const search = vi.fn(async index => {
    if (index === BUGS_INDEX && failedSearch) return { timed_out: true, hits: { hits: [] } }
    const rows = index === BUGS_INDEX ? findings : [
      { invocation_id: 'run-a', workflow: 'workflow-a', workflow_label: 'Deploy a model' },
      { invocation_id: 'run-b', workflow: 'workflow-b', workflow_label: 'Upgrade a model' }
    ]
    return { hits: { hits: rows.map(_source => ({ _source })) } }
  })
  const executionQuery = { term: { telemetry_suite: 'release_gate' } }
  const get = (issueKeys, occurrenceKeys, includeInternal) => readOpenPriorityBugs(search, { findingQuery: { match_all: {} }, executionQuery, lookup,
    isClosed: () => false, issueKeys, occurrenceKeys, includeInternal })
  return { get, jiraRequest, search, executionQuery, lookup }
}

describe('Open Blocker and Critical bugs', () => {
  it('joins matching workflows exactly and deduplicates Jira aliases across runs', async () => {
    const { get, jiraRequest, search, executionQuery } = setup({
      findings: [finding('RHOAIENG-100723', 'run-a', 'workflow-a'), finding('RHAI-10253', 'run-b', 'other', ['workflow-b']),
        finding('RHAI-2', 'run-b', 'workflow-a'), finding('RHAI-3', 'run-a', 'workflow-a'),
        finding('RHAI-4', 'run-b', 'workflow-b'), finding('RHAI-5', 'run-b', 'workflow-b')],
      pages: [{ issues: [jiraIssue('RHAI-10253', { created: '2026-11-17T12:00:00.000+0000',
        status: { name: 'Pending review', statusCategory: { key: 'new' } } })], nextPageToken: 'next' },
        { issues: [jiraIssue('RHAI-3', { priority: { name: 'Critical' }, assignee: null }),
          jiraIssue('RHAI-4', { status: { statusCategory: { key: 'done' } } }),
          jiraIssue('RHAI-5', { labels: ['rca-scope-internal'] })], isLast: true }]
    })
    expect(await get()).toEqual({ total: 2, blocker: 1, critical: 1, incomplete: false, issues: [
      { key: 'RHAI-10253', priority: 'Blocker', workflows: ['Deploy a model', 'Upgrade a model'], assignee: 'Unavailable', statusName: 'Pending review',
        createdAt: '2026-11-17T12:00:00.000Z', url: `${jiraHost}/browse/RHAI-10253` },
      { key: 'RHAI-3', priority: 'Critical', workflows: ['Deploy a model'], assignee: 'Unassigned', statusName: null,
        createdAt: null, url: `${jiraHost}/browse/RHAI-3` }
    ] })
    expect(jiraRequest.mock.calls[0][1].body.jql).toBe('key IN (RHAI-10253, RHAI-3, RHAI-4, RHAI-5)')
    expect(jiraRequest.mock.calls[1][1].body).toMatchObject({ nextPageToken: 'next', fields: expect.arrayContaining(['created']) })
    expect(search.mock.calls[1]).toMatchObject([RUNS_INDEX, { query: { bool: { filter: [executionQuery,
      { terms: { invocation_id: ['run-a', 'run-b'] } }] } } }])
  })

  it('separates verified zero from unavailable and partial counts', async () => {
    const left = finding('RHAI-1', 'run-a', 'workflow-a')
    const right = finding('RHAI-2', 'run-a', 'workflow-a')
    expect(await setup().get()).toMatchObject({ total: 0, incomplete: false, issues: [] })
    expect(await setup({ findings: [left] }).get()).toMatchObject({ total: null, incomplete: true, issues: [] })
    expect(await setup({ findings: [left, right], pages: [{ issues: [jiraIssue('RHAI-1')], isLast: true }] }).get())
      .toMatchObject({ total: 1, blocker: 1, incomplete: true, issues: [{ key: 'RHAI-1' }] })
    expect(await setup({ findings: [left], pages: [{ issues: [jiraIssue('RHAI-1', { status: {} })], isLast: true }] }).get())
      .toMatchObject({ total: null, incomplete: true, issues: [] })
    expect(await setup({ findings: [{ bug_key: 'RHAI-3' }] }).get())
      .toMatchObject({ total: null, incomplete: true, issues: [] })
  })

  it('counts linked Jira imports and skips Jira imports with no run ID', async () => {
    const { get, jiraRequest, search } = setup({
      findings: [
        { ...finding('RHAI-1', 'run-a', 'workflow-a'), source: 'jira' },
        { bug_key: 'RHAI-2', source: 'jira' },
        { ...finding('RHAI-3', ' ', 'workflow-a'), source: 'jira' }
      ],
      pages: [{ issues: [jiraIssue('RHAI-1', { priority: { name: 'Critical' } })], isLast: true }]
    })

    expect(await get()).toMatchObject({ total: 1, critical: 1, incomplete: false,
      issues: [{ key: 'RHAI-1', workflows: ['Deploy a model'] }] })
    expect(jiraRequest.mock.calls[0][1].body.jql).toBe('key IN (RHAI-1)')
    expect(search.mock.calls[0][1]._source).toContain('source')
  })

  it('counts distinct issues in every Jira component and counts only open unassigned bugs', async () => {
    const open = { name: 'In Progress', statusCategory: { key: 'indeterminate' } }
    const closed = { name: 'Closed', statusCategory: { key: 'done' } }
    const { get, jiraRequest } = setup({
      findings: [finding('RHAI-1', 'run-a', 'workflow-a')],
      pages: [{ isLast: true, issues: [
        jiraIssue('RHAI-1', { assignee: null, status: open, components: [{ name: 'Storage' }, { name: 'Platform' }] }),
        jiraIssue('RHAI-2', { assignee: null, status: closed, components: [{ name: 'Platform' }] }),
        jiraIssue('RHAI-3', { assignee: null, status: open, issuetype: { name: 'Story' }, components: [] }),
        jiraIssue('RHAI-4', { labels: ['rca-scope-internal'] })
      ] }]
    })
    const { breakdown, links } = await get(['RHAI-1', 'RHAI-2', 'RHAI-1', 'RHAI-3', 'RHAI-4'], {
      total: ['RHAI-1', 'RHAI-2', 'RHAI-3', 'RHAI-4'],
      opened: ['RHAI-1', 'RHAI-3'], existing: ['RHAI-1', 'RHAI-2'], outcomeUnknown: ['RHAI-4']
    })
    expect(jiraRequest).toHaveBeenCalledTimes(1)
    expect(breakdown).toMatchObject({
      incomplete: false, unassigned: 1,
      tickets: { total: 4, open: 2, closed: 1, internal: 1, statusUnknown: 0,
        openBugs: { total: 1, unassigned: 1, assigned: 0, assignmentUnknown: 0 } },
      components: [{ label: 'Platform', count: 2 }, { label: 'No component', count: 1 }, { label: 'Storage', count: 1 }],
      priorities: [{ label: 'Blocker', count: 3 }],
      statuses: [{ label: 'In Progress', count: 2 }, { label: 'Closed', count: 1 }]
    })
    expect(new URL(breakdown.components[0].url).searchParams.get('jql')).toContain('key IN (RHAI-1, RHAI-2)')
    expect(new URL(breakdown.unassignedUrl).searchParams.get('jql')).toContain('key IN (RHAI-1)')
    const searches = links => Object.fromEntries(Object.entries(links).map(([group, url]) => [group, issueSearchFilter(url)]))
    expect(searches(breakdown.occurrenceLinks)).toEqual({
      total: 'key IN (RHAI-1, RHAI-2, RHAI-3, RHAI-4)', opened: 'key IN (RHAI-1, RHAI-3)',
      existing: 'key IN (RHAI-1, RHAI-2)', outcomeUnknown: 'key IN (RHAI-4)'
    })
    expect(searches(breakdown.ticketLinks)).toMatchObject({
      total: 'key IN (RHAI-1, RHAI-2, RHAI-3, RHAI-4)', open: 'key IN (RHAI-1, RHAI-3)',
      closed: 'key IN (RHAI-2)', internal: 'key IN (RHAI-4)', openBugs: 'key IN (RHAI-1)', unassigned: 'key IN (RHAI-1)',
      assigned: 'statusCategory = Done AND statusCategory != Done'
    })
    expect(searches(links)).toMatchObject({ total: 'key IN (RHAI-1)', blocker: 'key IN (RHAI-1)' })
  })

  it('recovers issues omitted by Jira search and counts a moved issue once by its current key', async () => {
    const fields = {
      assignee: null, status: { name: 'Open', statusCategory: { key: 'new' } },
      components: [{ name: 'Storage' }]
    }
    const { get, jiraRequest } = setup({
      findings: [finding('RHAI-301', 'run-a', 'workflow-a'), finding('RHAI-900', 'run-b', 'workflow-b')],
      pages: [{ issues: [jiraIssue('RHAI-900', fields)], isLast: true }]
    })
    jiraRequest.mockImplementation(async path => {
      if (path.startsWith('/rest/api/3/issue/RHAI-301?')) return jiraIssue('RHAI-900', fields)
      if (path.startsWith('/rest/api/3/issue/RHAI-302?')) return jiraIssue('RHAI-302', fields)
      throw new Error('Unexpected Jira request')
    })
    const result = await get(['RHAI-301', 'RHAI-302', 'RHAI-900'], { existing: ['RHAI-301', 'RHAI-900'] })
    expect(jiraRequest).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({
      incomplete: false,
      issues: [{ key: 'RHAI-900', workflows: ['Deploy a model', 'Upgrade a model'] }],
      breakdown: { incomplete: false, unassigned: 2, components: [{ label: 'Storage', count: 2 }] }
    })
    const link = new URL(result.breakdown.components[0].url).searchParams.get('jql')
    expect(link).toContain('RHAI-900')
    expect(link).toContain('RHAI-302')
    expect(link).not.toContain('RHAI-301')
    expect(issueSearchFilter(result.breakdown.occurrenceLinks.existing)).toBe('key IN (RHAI-900)')
  })

  it('uses one Jira lookup and applies the internal scope to counts, priority bugs, and Jira searches', async () => {
    const component = 'AI Testing + Workflow Validation'
    const fields = { assignee: null, status: { name: 'Open', statusCategory: { key: 'new' } } }
    const keys = ['RHOAIENG-100723', 'RHAI-2', 'RHAI-3', 'RHAI-4']
    const { get, jiraRequest, lookup } = setup({
      findings: keys.map(key => finding(key, 'run-a', 'workflow-a')),
      pages: [{ isLast: true, issues: [
        jiraIssue('RHAI-10253', { ...fields, components: [{ name: component }] }),
        jiraIssue('RHAI-2', { ...fields, labels: ['rca-scope-internal'], components: [] }),
        jiraIssue('RHAI-3', { ...fields, components: [{ name: 'Storage' }], customfield_10001: { id: 'another-team' } }),
        jiraIssue('RHAI-4', { ...fields, components: [], customfield_10001: { id: INTERNAL_TEAM_ID } })
      ] }]
    })
    const occurrences = { total: keys }
    const [decisions, visible] = await Promise.all([readJiraIssueDecisions(keys, lookup), get(keys, occurrences, false)])
    const hidden = keys.filter(key => isInternalJiraIssue(decisions.get(key)))
    expect(hidden).toEqual(['RHOAIENG-100723', 'RHAI-2', 'RHAI-4'])
    expect(jiraRequest.mock.calls[0][1].body.fields).toContain('customfield_10001')
    expect(visible).toMatchObject({ total: 1, issues: [{ key: 'RHAI-3' }], breakdown: {
      tickets: { total: 1, open: 1, internal: 0 }, components: [{ label: 'Storage', count: 1 }]
    } })
    expect(issueSearchFilter(visible.breakdown.occurrenceLinks.total)).toBe('key IN (RHAI-3)')

    const expanded = await get(keys, occurrences, true)
    expect(expanded).toMatchObject({ total: 4, breakdown: { tickets: { total: 4, open: 4, internal: 3, openBugs: { unassigned: 4 } } } })
    expect(issueSearchFilter(expanded.breakdown.occurrenceLinks.total)).toBe('key IN (RHAI-10253, RHAI-2, RHAI-3, RHAI-4)')
    expect(issueSearchFilter(expanded.breakdown.components.find(slice => slice.label === component).url)).toBe('key IN (RHAI-10253)')
    expect(issueSearchFilter(expanded.breakdown.components.find(slice => slice.label === 'No component').url)).toBe('key IN (RHAI-2, RHAI-4)')
    expect(jiraRequest).toHaveBeenCalledTimes(1)
  })

  it('stops before verifying Jira when OpenSearch returns an incomplete result', async () => {
    const { get, jiraRequest } = setup({ failedSearch: true })
    await expect(get()).rejects.toThrow('Incomplete search')
    expect(jiraRequest).not.toHaveBeenCalled()
  })
})

describe('Jira occurrence query groups', () => {
  it('collects exact memberships from every page of the filtered scope', async () => {
    const bucket = (key, groups) => ({ key: { key }, occurred: {
      doc_count: Object.values(groups).reduce((total, count) => total + count, 0),
      outcomes: { buckets: Object.fromEntries(['opened', 'existing', 'outcomeUnknown'].map(group =>
        [group, { doc_count: groups[group] || 0 }])) }
    } })
    const search = vi.fn()
      .mockResolvedValueOnce({ aggregations: { keys: {
        buckets: [bucket('RHAI-1', { opened: 1, existing: 3 })], after_key: { key: 'RHAI-1' }
      } } })
      .mockResolvedValueOnce({ aggregations: { keys: {
        buckets: [bucket('RHAI-2', { outcomeUnknown: 1 }), bucket('RHAI-3', {})]
      } } })
    const filter = { term: { workflow: 'selected-workflow' } }
    expect(await readJiraIssueGroups(search, filter, () => false)).toEqual({
      keys: ['RHAI-1', 'RHAI-2', 'RHAI-3'],
      occurrences: { total: ['RHAI-1', 'RHAI-2'], opened: ['RHAI-1'], existing: ['RHAI-1'], outcomeUnknown: ['RHAI-2'] }
    })
    expect(search.mock.calls[1][1]).toMatchObject({ query: filter, aggs: { keys: { composite: { after: { key: 'RHAI-1' } } } } })
    expect(search.mock.calls[0][1].aggs.keys.aggs.occurred.filter).toEqual({ exists: { field: 'root_cause_id' } })
  })
})
