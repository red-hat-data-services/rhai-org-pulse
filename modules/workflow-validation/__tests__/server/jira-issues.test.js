import { describe, expect, it } from 'vitest'
import { combineJiraIssues } from '../../server/jira-issues'

const older = '2026-12-10T12:00:00Z'
const newest = '2026-12-15T12:00:00Z'
const jiraIssues = new Map([
  ['RHAI-43677', { details: { components: ['Storage'], statusName: 'New', created: newest, summary: 'Shared finding' } }],
  ['RHAI-12', { details: { components: [], statusName: 'Closed', created: older } }]
])
const runIssues = {
  visibleKeys: ['AIPCC-27925', 'RHAI-13', 'RHAI-14'],
  aliases: new Map([['AIPCC-27925', 'RHAI-43677']]),
  decisions: new Map([['RHAI-13', { details: { components: ['Networking'], priority: 'Critical', created: newest } }]])
}

describe('combined Jira issue groups', () => {
  it('deduplicates a renamed issue and sorts the full union by Jira creation date', () => {
    const result = combineJiraIssues({ jiraIssues, runIssues, filters: {} })
    expect(result.groups).toEqual({
      all: ['RHAI-13', 'RHAI-43677', 'RHAI-12', 'RHAI-14'],
      both: ['RHAI-43677'], jiraOnly: ['RHAI-12'], runsOnly: ['RHAI-13', 'RHAI-14']
    })
    expect(result.originalKeys.get('RHAI-43677')).toEqual(['AIPCC-27925'])
  })

  it('keeps source membership when search and metadata filters reduce the union', () => {
    const result = combineJiraIssues({ jiraIssues, runIssues, searchMatches: new Set(['RHAI-13']),
      filters: { q: 'shared', jiraStatus: 'name:New' } })
    expect(result.groups).toEqual({ all: ['RHAI-43677'], both: ['RHAI-43677'], jiraOnly: [], runsOnly: [] })
    expect(result.options.jiraComponent).toEqual([
      { label: 'Networking', value: 'name:Networking' }, { label: 'Storage', value: 'name:Storage' }
    ])
  })

  it('limits run-scoped views to run-linked issues and suppresses source groups if a source fails', () => {
    expect(combineJiraIssues({ jiraIssues, runIssues, requireRun: true, filters: {} }).groups.jiraOnly).toEqual([])
    const partial = combineJiraIssues({ runIssues, filters: {} })
    expect(partial.incomplete).toBe(true)
    expect(partial.groups.runsOnly).toEqual([])
    expect(partial.groups.all).toHaveLength(3)
    expect(partial.sourceByKey.get('RHAI-13')).toBe('unclassified')
  })
})
