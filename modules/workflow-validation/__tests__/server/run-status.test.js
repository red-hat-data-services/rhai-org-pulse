import { describe, expect, it, vi } from 'vitest'

const { currentRunStatus, mergeRunStatuses, readRunStatus } = require('../../server/run-status')

const started = '2026-12-02T10:00:00Z'
const doc = { telemetry_suite: 'release_gate', invocation_id: 'run-id', status: 'running', started_at: started, updated_at: started }
const searchFor = (...docs) => vi.fn(async () => ({ hits: { hits: docs.map(_source => ({ _source })) } }))

describe('Director run status', () => {
  it('adds an execution-free run and joins only the exact suite and invocation', async () => {
    const otherRun = { suite: 'another_suite', invocationId: 'run-id' }
    const search = searchFor(doc)
    const rows = await mergeRunStatuses([otherRun], search, () => false)
    expect(rows).toEqual([otherRun, {
      suite: 'release_gate', invocationId: 'run-id', timestamp: null, rhoaiVersion: null, hasExecutions: false,
      runStatus: { state: 'running', startedAt: started, updatedAt: started }
    }])
    expect(search.mock.calls[0][0]).toBe('workflow-run-status')
  })

  it('expires the running state and preserves a finished state', () => {
    const state = { state: 'running', startedAt: started, updatedAt: started }
    const expiry = Date.parse(started) + 120_000
    expect(currentRunStatus(state, expiry - 1).state).toBe('running')
    expect(currentRunStatus(state, expiry).state).toBe('unknown')
    expect(currentRunStatus({ ...state, state: 'waiting' }, expiry).state).toBe('unknown')
    expect(currentRunStatus({ ...state, state: 'finished' }, expiry).state).toBe('finished')
  })

  it('reads a finished run and keeps older data available if the status index is missing', async () => {
    const search = searchFor({ ...doc, status: 'finished' })
    expect(await readRunStatus('release_gate', 'run-id', search)).toMatchObject({ state: 'finished' })
    expect(search.mock.calls[0][1].query.bool.filter).toEqual([
      { term: { telemetry_suite: 'release_gate' } }, { term: { invocation_id: 'run-id' } }
    ])
    const unavailable = vi.fn().mockRejectedValue(new Error('Missing index'))
    const rows = [{ suite: 'release_gate', invocationId: 'legacy-run' }]
    expect(await mergeRunStatuses(rows, unavailable, () => false)).toBe(rows)
    expect(await readRunStatus('release_gate', 'legacy-run', unavailable)).toBeNull()
  })
})
