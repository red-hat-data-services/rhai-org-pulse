import { describe, expect, it, vi } from 'vitest'

const { createJiraSummary } = require('../../server/jira-summary')

const jql = value => new URL(value).searchParams.get('jql')
const params = path => new URL(path, 'https://jira.example.test').searchParams
const ticket = (key, fields = {}) => ({
  key,
  fields: {
    summary: 'Jira report', issuetype: { name: 'Bug' },
    status: { name: 'New', statusCategory: { key: 'new' } },
    priority: { name: 'Normal' }, assignee: null, components: [],
    created: '2026-12-22T11:00:00.000+0000', ...fields
  }
})

function setup() {
  const jiraRequest = vi.fn()
  const client = { jiraRequest, JIRA_HOST: 'https://jira.example.test' }
  return { jiraRequest, read: createJiraSummary(() => client) }
}

describe('Workflow Validation reporter summary', () => {
  it('counts all Jira pages once and generates JQL for every live group', async () => {
    const { jiraRequest, read } = setup()
    const first = ticket('RHAI-1', { priority: { name: 'Blocker' }, components: [{ name: 'Storage' }, { name: 'Platform' }] })
    const second = ticket('RHAIRFE-2', { issuetype: { name: 'Feature Request' }, priority: null })
    const third = ticket('RHAI-3', { assignee: { displayName: 'Assigned QA' }, components: [{ name: 'Platform' }],
      status: { name: 'Closed', statusCategory: { key: 'done' } } })
    jiraRequest.mockResolvedValueOnce({ issues: [first, second], isLast: false, nextPageToken: 'next' })
      .mockResolvedValueOnce({ issues: [first, third], isLast: true })
    const { breakdown, priority } = await read(false)
    const base = jql(breakdown.ticketLinks.total)
    expect(base).toContain('project NOT IN ("AIPCC") AND reporter = "712020:48618307-00f0-4ee7-bfc1-bdece5914703"')
    expect(base).toContain('"Team[Team]" NOT IN ("702f36f3-00b7-4faf-b734-ea1b6fb6d097")')
    expect(base).toContain('component NOT IN ("AI Testing + Workflow Validation")')
    expect(params(jiraRequest.mock.calls[0][0]).get('jql')).toBe(base)
    expect(params(jiraRequest.mock.calls[1][0]).get('nextPageToken')).toBe('next')
    const clause = value => base.replace(' ORDER BY', ` AND ${value} ORDER BY`)
    expect(breakdown.tickets).toMatchObject({ total: 3, open: 2, closed: 1,
      openBugs: { total: 1, unassigned: 1, assigned: 0 } })
    expect(breakdown.components).toMatchObject([{ label: 'Platform', count: 2 }, { label: 'No component', count: 1 },
      { label: 'Storage', count: 1 }])
    expect(jql(breakdown.components[0].url)).toBe(clause('component = "Platform"'))
    expect(jql(breakdown.components[1].url)).toBe(clause('component IS EMPTY'))
    expect(jql(breakdown.priorities.find(item => item.label === 'No priority').url)).toBe(clause('priority IS EMPTY'))
    expect(jql(breakdown.statuses.find(item => item.label === 'New').url)).toBe(clause('status = "New"'))
    expect(jql(breakdown.ticketLinks.closed)).toBe(clause('statusCategory = Done'))
    expect(jql(breakdown.ticketLinks.unassigned)).toBe(clause('statusCategory != Done AND issuetype = Bug AND assignee IS EMPTY'))
    expect(priority).toMatchObject({ total: 1, blocker: 1, critical: 0, issues: [{ key: 'RHAI-1', summary: 'Jira report' }] })
    expect(jql(priority.links.total)).toBe(clause('statusCategory != Done AND issuetype = Bug AND priority IN ("Blocker", "Critical")'))
    await read(false)
    expect(jiraRequest).toHaveBeenCalledTimes(2)
  })

  it('shows the internal Jira scope on request and refreshes its own cache', async () => {
    const { jiraRequest, read } = setup()
    const external = ticket('RHAI-1')
    const internal = ticket('RHAI-2')
    jiraRequest.mockResolvedValueOnce({ issues: [external, internal], isLast: true })
      .mockResolvedValueOnce({ issues: [internal], isLast: true })
    const { breakdown } = await read(true)
    expect(jql(breakdown.ticketLinks.total)).not.toContain('Team[Team]')
    expect(jql(breakdown.ticketLinks.internal)).toContain('"Team[Team]" IN')
    expect(breakdown.tickets).toMatchObject({ total: 2, internal: 1 })
    jiraRequest.mockResolvedValueOnce({ issues: [external], isLast: true })
      .mockResolvedValueOnce({ issues: [], isLast: true })
    expect((await read(true, true)).breakdown.tickets).toMatchObject({ total: 1, internal: 0 })
    expect(jiraRequest).toHaveBeenCalledTimes(4)
  })

  it('uses Jira affected-version IDs for each selected release and keeps All versions inclusive', async () => {
    const { jiraRequest, read } = setup()
    jiraRequest.mockResolvedValueOnce({ isLast: true, issues: [
      ticket('RHAI-1', { versions: [{ id: '108914', name: '3.6 GA RHOAI RELEASE' }], priority: { name: 'Blocker' } }),
      ticket('RHOAIENG-2', { versions: [{ id: '107607', name: '3.6 GA RHOAI RELEASE' }] }),
      ticket('RHAI-3', { versions: [{ id: '108911', name: '3.6 EA2 RHOAI RELEASE' }] }),
      ticket('RHAI-4', { versions: [{ id: '108889', name: '3.5.1 GA RHOAI' }] }),
      ticket('RHAI-5', { versions: [{ id: '111859', name: 'rhoai-3.5.EA2' }] }),
      ticket('RHAI-6'),
      ticket('RHAI-7', { versions: [{ id: '113468', name: '3.7 EA1 RHOAI RELEASE' }] })
    ] })
    const all = await read(false, false)
    expect(all.breakdown.tickets.total).toBe(7)
    expect(jql(all.breakdown.ticketLinks.total)).not.toContain('affectedVersion')

    const ga = await read(false, false, '3.6.0')
    expect(ga.breakdown.tickets.total).toBe(2)
    expect(ga.priority.total).toBe(1)
    for (const link of [ga.breakdown.ticketLinks.total, ga.breakdown.statuses[0].url, ga.priority.links.blocker]) {
      expect(jql(link)).toContain('affectedVersion IN (107607, 108914)')
    }
    expect(await read(false, false, '3.6')).toEqual(ga)
    const family = await read(false, false, 'family:3.6')
    expect(family.breakdown.tickets.total).toBe(3)
    expect(jql(family.breakdown.ticketLinks.total)).toContain('affectedVersion IN (107607, 108911, 108914)')
    for (const [selected, id] of [['3.6.0-ea.2', '108911'], ['3.5.1', '108889'], ['3.5.0-ea.2', '111859'], ['3.7.0-ea.1', '113468']]) {
      const { breakdown } = await read(false, false, selected)
      expect(breakdown.tickets.total).toBe(1)
      expect(jql(breakdown.ticketLinks.total)).toContain(`affectedVersion IN (${id})`)
    }
    const multiple = await read(false, false, ['3.7.0-ea.1', '3.6.0'])
    expect(multiple.breakdown.tickets.total).toBe(3)
    expect(jql(multiple.breakdown.ticketLinks.total)).toContain('affectedVersion IN (107607, 108914, 113468)')
    const empty = await read(false, false, '3.5.2')
    expect(empty.breakdown.tickets.total).toBe(0)
    expect(jql(empty.breakdown.ticketLinks.total)).toContain('affectedVersion IS EMPTY AND affectedVersion IS NOT EMPTY')
    expect(jiraRequest).toHaveBeenCalledTimes(1)
  })

  it('adds the selected run issue keys to the Jira scope without broadening its eligibility rules', async () => {
    const { jiraRequest, read } = setup()
    const ga = [{ id: '108914', name: '3.6 GA RHOAI RELEASE' }]
    const early = [{ id: '108911', name: '3.6 EA2 RHOAI RELEASE' }]
    jiraRequest.mockResolvedValueOnce({ isLast: true, issues: [
      ticket('RHAI-1', { versions: ga, priority: { name: 'Blocker' }, components: [{ name: 'Storage' }] }),
      ticket('RHAI-2', { versions: early, priority: { name: 'Critical' } }),
      ticket('RHAI-3', { versions: ga })
    ] })
    const { breakdown, priority } = await read(false, false, '3.6.0', new Set(['RHAI-1', 'RHAI-2', 'RHAI-4']))
    expect(breakdown.tickets.total).toBe(1)
    expect(priority.issues.map(issue => issue.key)).toEqual(['RHAI-1'])
    for (const link of [breakdown.ticketLinks.total, breakdown.components[0].url, priority.links.total]) {
      expect(jql(link)).toContain('affectedVersion IN (108914) AND key IN (RHAI-1, RHAI-2, RHAI-4)')
      expect(jql(link)).toContain('reporter = ')
    }
    const empty = await read(false, false, '3.6.0', new Set())
    expect(empty.breakdown.tickets.total).toBe(0)
    expect(jql(empty.breakdown.ticketLinks.total)).toContain('statusCategory = Done AND statusCategory != Done')
    expect((await read(false, false, '3.6.0')).breakdown.tickets.total).toBe(2)
    expect(jiraRequest).toHaveBeenCalledTimes(1)
  })

  it('does not cache an incomplete summary as a verified count', async () => {
    const { jiraRequest, read } = setup()
    jiraRequest.mockResolvedValueOnce({ issues: [ticket('RHAI-1')], isLast: false })
      .mockResolvedValueOnce({ issues: [], isLast: true })
    await expect(read(false)).rejects.toThrow('Incomplete Jira summary pagination')
    expect((await read(false)).breakdown.tickets.total).toBe(0)
  })
})
