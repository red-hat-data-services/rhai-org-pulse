import { describe, expect, it } from 'vitest'

const { jiraBreakdown } = require('../../server/jira-breakdown')
const host = 'https://jira.example.test'
const issue = (jiraKey, details = {}, scope = {}) => ({
  jiraKey,
  eligible: true,
  eligibleForSummary: true,
  details: { components: [], priority: 'Major', status: 'new', statusName: 'Open', type: 'Bug', assignee: null, ...details },
  ...scope
})

describe('Jira breakdown', () => {
  it('counts each current issue in all its components and distinguishes empty metadata from missing data', () => {
    const shared = issue('RHAI-1', { components: ['Storage', 'Dashboard', 'Storage'] })
    const decisions = new Map([
      ['AIPCC-1', shared],
      ['RHAI-1', shared],
      ['RHAI-2', issue('RHAI-2', { priority: null })],
      ['RHAI-3', issue('RHAI-3', { components: undefined, priority: undefined })]
    ])
    const data = jiraBreakdown([...decisions.keys(), 'RHAI-4'], decisions, host, false)
    expect(data.components.map(({ label, count }) => [label, count]))
      .toEqual([['Dashboard', 1], ['No component', 1], ['Storage', 1]])
    expect(data.priorities.map(({ label, count }) => [label, count])).toEqual([['Major', 1], ['No priority', 1]])
    expect(data.tickets).toMatchObject({ total: 4, open: 3, statusUnknown: 1 })
    expect(data.incomplete).toBe(true)
    expect(new URL(data.ticketLinks.total).searchParams.get('jql'))
      .toBe('key IN (RHAI-1, RHAI-2, RHAI-3, RHAI-4) ORDER BY created DESC')
  })

  it.each([
    [false, { total: 1, open: 0, closed: 1, internal: 0 }],
    [true, { total: 3, open: 2, closed: 1, internal: 2 }],
    [undefined, { total: 3, open: 1, closed: 1, internal: 1 }]
  ])('applies the requested Internal scope (%s) to Jira totals', (includeInternal, totals) => {
    const decisions = new Map([
      ['RHAI-1', issue('RHAI-1', {}, { eligible: false })],
      ['RHAI-2', issue('RHAI-2', { components: ['AI Testing + Workflow Validation'] }, { eligibleForSummary: false })],
      ['RHAI-3', issue('RHAI-3', { status: 'done', statusName: 'Closed' })]
    ])
    const data = jiraBreakdown([...decisions.keys()], decisions, host, includeInternal)
    expect(data.tickets).toMatchObject(totals)
    expect(data.incomplete).toBe(false)
  })

  it('separates known assignments from unavailable assignments for open bugs only', () => {
    const decisions = new Map([
      ['RHAI-1', issue('RHAI-1', { assignee: 'Demo user' })],
      ['RHAI-2', issue('RHAI-2')],
      ['RHAI-3', issue('RHAI-3', { assignee: undefined })],
      ['RHAI-4', issue('RHAI-4', { type: 'Story' })],
      ['RHAI-5', issue('RHAI-5', { status: 'done', statusName: 'Closed' })]
    ])
    const data = jiraBreakdown([...decisions.keys()], decisions, host, false)
    expect(data.tickets.openBugs).toEqual({ total: 3, assigned: 1, unassigned: 1, assignmentUnknown: 1 })
    expect(data.incomplete).toBe(true)
  })
})
