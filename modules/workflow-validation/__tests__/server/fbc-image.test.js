import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const registerRoutes = require('../../server/index')
const { FBC_RUN_KEY, fbcRunKey, readFbcFragment } = require('../../server/fbc-image')

const timestamp = '2026-11-24T17:00:00Z'
const repo = 'quay.io/rhoai/rhoai-fbc-fragment'
const digest = 'sha256:' + 'a'.repeat(64)
const suite = 'release_gate'
const invocationId = 'invocation-'.repeat(30)
const key = fbcRunKey(suite, invocationId)
const exact = { keyword: { searchable: true, aggregatable: true } }
const response = data => Response.json(data)
const observed = {
  status: 'observed', reference: repo + ':rhoai-3.7-ea.1', digest: null,
  provenance: 'catalog_source', observed_at: timestamp, run_key: key,
}

function hit(fragment, overrides = {}) {
  return { _source: { telemetry_suite: suite, invocation_id: invocationId, fbc_fragment: fragment, ...overrides } }
}

async function callRoute(path, query) {
  const routes = new Map()
  registerRoutes({ get(path, ...handlers) { routes.set(path, handlers.at(-1)) }, post() {} }, { requireAuth() {} })
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200, status(code) { this.statusCode = code; return this }, json(body) { this.body = body; return this },
  })
  await routes.get(path)({ query }, res)
  expect(res.statusCode, JSON.stringify(res.body)).toBe(200)
  return res.body
}

const recentRuns = async () => (await callRoute('/test-suites', { pageSize: '20', includeBugs: 'false' })).rows

describe('FBC image metadata', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('validates the exact run identity and distinguishes an observed tag from a verified pinned reference', () => {
    const row = { suite, invocationId }
    expect(readFbcFragment(hit(observed), row, key)).toMatchObject({ status: 'observed', digest: null })
    const pinned = { ...observed, reference: repo + '@' + digest, digest }
    expect(readFbcFragment(hit(pinned), row, key)).toMatchObject({ status: 'observed', digest })
    expect(readFbcFragment(hit({ ...pinned, status: 'verified', provenance: 'installation_record' }), row, key))
      .toMatchObject({ status: 'verified', digest })
    expect(readFbcFragment(hit({ ...observed, status: 'verified' }), row, key).status).toBe('unavailable')
    expect(readFbcFragment(hit(observed, { telemetry_suite: 'other' }), row, key).reason).toBe('invalid_fbc_observation')
    expect(readFbcFragment(hit(observed, { invocation_id: 'other' }), row, key).reason).toBe('invalid_fbc_observation')
  })

  it('joins legacy and FBC metadata in the same request and keeps unavailable separate from missing', async () => {
    const unavailable = { status: 'unavailable', observed_at: timestamp, reason: 'timeout', run_key: key }
    const suites = [suite, 'aramco']
    const fetch = vi.fn(async (url, options) => {
      if (url.includes('/workflow-suite-runs/')) return new Response('{}', { status: 404 })
      if (url.includes('/_field_caps?')) return response({ fields: {
        'invocation_id.keyword': exact, 'execution_id.keyword': exact, [FBC_RUN_KEY]: exact,
      } })
      if (url.endsWith('/workflow-executions/_search')) return response({
        aggregations: { suite_runs: { buckets: suites.map(name => ({
          key: { suite: name, invocation: invocationId },
          latest: { hits: { hits: [{ _source: { timestamp, rhoai_version: '3.6' } }] } },
        })) } },
      })
      expect(url).toContain('/workflow-execution-images/_search')
      const body = JSON.parse(options.body)
      const keys = suites.map(name => fbcRunKey(name, invocationId))
      expect(body.query.bool.should).toEqual([
        { terms: { 'invocation_id.keyword': [invocationId] } }, { terms: { [FBC_RUN_KEY]: keys } },
      ])
      expect(body.aggs.fragments.terms.include).toEqual(keys)
      expect(body.aggs.fragments.aggs.latest.top_hits.sort).toEqual([
        { 'fbc_fragment.observed_at': { order: 'desc', missing: '_last', unmapped_type: 'date' } },
        { 'execution_id.keyword': 'asc' },
      ])
      return response({ aggregations: {
        imageBuilds: { builds: { buckets: [] } },
        fragments: { buckets: [{ key, latest: { hits: { hits: [hit(unavailable)] } } }] },
      } })
    })
    vi.stubGlobal('fetch', fetch)
    const rows = await recentRuns()
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/workflow-execution-images/_search'))).toHaveLength(1)
    const bySuite = Object.fromEntries(rows.map(row => [row.suite, row]))
    expect(bySuite[suite].fbcFragment).toMatchObject({ status: 'unavailable', reason: 'timeout', reference: null, digest: null })
    expect(bySuite.aramco.fbcFragment).toBeNull()
    expect(bySuite.aramco.rhoaiVersion).toBe('3.6')
  })

  it('offers only the latest FBC reference for a run and rejects superseded references in Jira', async () => {
    const old = { ...observed, reference: repo + ':old', observed_at: '2026-11-24T16:00:00Z' }
    const executions = [hit(old), hit(observed)]
    let jiraQuery
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (url.includes('/_field_caps?')) return response({ fields: {
        invocation_id: exact, execution_id: exact, [FBC_RUN_KEY]: exact,
      } })
      const body = JSON.parse(options.body)
      if (url.endsWith('/workflow-root-causes/_search')) {
        jiraQuery = body.query
        return response({ hits: { hits: [], total: { value: 0 } } })
      }
      if (body.query.term?.['fbc_fragment.reference']) return response({
        hits: { hits: executions.filter(row => row._source.fbc_fragment.reference === body.query.term['fbc_fragment.reference']) }
      })
      const { fragments } = body.aggs
      expect(fragments.aggs.latest.top_hits.sort[0]).toMatchObject({ 'fbc_fragment.observed_at': { order: 'desc' } })
      if (fragments.composite) expect(fragments.composite.sources).toEqual([{ run: { terms: { field: FBC_RUN_KEY } } }])
      return response({ aggregations: {
        imageBuilds: { builds: { buckets: [] } },
        fragments: { buckets: [{
          key: fragments.composite ? { run: key } : key,
          latest: { hits: { hits: [executions.at(-1)] } }
        }] }
      } })
    }))
    expect(await callRoute('/bugs/fbc-fragments', {})).toEqual({ references: [observed.reference] })
    expect(await callRoute('/bugs', { fbc: old.reference })).toMatchObject({ total: 0, bugs: [] })
    expect(jiraQuery).toEqual({ match_none: {} })
  })

  it.each([
    ['a text-only execution ID', { execution_id: { text: { searchable: true } } }],
    ['an incompatible observation date', { execution_id: exact, 'fbc_fragment.observed_at': { text: {} } }],
  ])('keeps build metadata available with %s', async (_description, fields) => {
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (url.includes('/workflow-suite-runs/')) return new Response('{}', { status: 404 })
      if (url.includes('/_field_caps?')) return response({ fields: { invocation_id: exact, [FBC_RUN_KEY]: exact, ...fields } })
      if (url.endsWith('/workflow-executions/_search')) return response({
        aggregations: { suite_runs: { buckets: [{ key: { suite, invocation: invocationId } }] } },
      })
      expect(url).toContain('/workflow-execution-images/_search')
      const body = JSON.parse(options.body)
      expect(body.query).toEqual({ terms: { invocation_id: [invocationId] } })
      expect(body.aggs.fragments).toBeUndefined()
      return response({ aggregations: { builds: { buckets: [{
        key: invocationId,
        verified: { latest: { hits: { hits: [{ _source: { operator_image: { build_date: timestamp } } }] } } },
      }] } } })
    }))
    expect(await recentRuns()).toMatchObject([{ buildDate: '2026-11-24T17:00:00.000Z', fbcFragment: null }])
  })
})
