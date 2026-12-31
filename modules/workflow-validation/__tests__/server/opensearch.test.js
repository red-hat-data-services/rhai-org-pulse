import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../shared/server/jira', () => ({ createJiraClient: vi.fn() }))

const {
  RUNS_INDEX,
  TASKS_INDEX,
  BUGS_INDEX,
  CATALOG_INDEX,
  IMAGES_INDEX,
  SUITE_RUNS_INDEX,
  getOpenSearchConfig,
  createOpenSearchClient,
  readAll,
  bugFilters,
  runFilters,
  taskFilters,
  timestampRange
} = require('../../server/opensearch')
const registerRoutes = require('../../server/index')
const { EventEmitter } = require('node:events')

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** True for a build-metadata search by run invocation IDs. */
function isImagesQuery(url, body) {
  return url.endsWith(`/${IMAGES_INDEX}/_search`) && Boolean(body?.query?.terms?.['invocation_id.keyword'] || body?.query?.terms?.invocation_id)
}

/** Stub fetch for a server whose suite-run announcement index does not exist; every other request reaches the handler. */
function stubFetchWithoutAnnouncements(handler) {
  vi.stubGlobal('fetch', (url, options) => url.includes(`/${SUITE_RUNS_INDEX}/`)
    ? Promise.resolve(jsonResponse({ error: { type: 'index_not_found_exception' } }, 404)) : handler(url, options))
}

/** Image aggregation fixtures contain the newest verified hit for each invocation. */
function imageResponse(entries = []) {
  return jsonResponse({ aggregations: { builds: { buckets: entries.map(([key, date, version]) => ({ key,
    verified: { latest: { hits: { hits: date === undefined ? [] : [{ _source: { operator_image: { build_date: date } } }] } } },
    latestImage: { hits: { hits: version === undefined ? [] : [{ _source: { operator_image: { version } } }] } }
  })) } } })
}

function makeRouter() {
  const routes = {}
  return {
    get(path, ...handlers) { routes[path] = handlers },
    post(path, ...handlers) { routes[path] = handlers },
    routes
  }
}

function makeResponse() {
  const response = Object.assign(new EventEmitter(), {
    statusCode: 200,
    body: null,
    status(code) { response.statusCode = code; return response },
    json(body) { response.body = body; return response }
  })
  return response
}

function register(secrets = {}, imageMapping = 'text') {
  const fetch = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn((url, options) => url.includes(`/${IMAGES_INDEX}/_field_caps?`)
    ? Promise.resolve(jsonResponse({ fields: imageMapping === 'text'
      ? { invocation_id: { text: { searchable: true, aggregatable: false } },
        'invocation_id.keyword': { keyword: { searchable: true, aggregatable: true } } }
      : { invocation_id: { [imageMapping]: { searchable: true, aggregatable: true } } } }))
    : fetch(url, options)))
  const router = makeRouter()
  registerRoutes(router, { requireAuth: vi.fn(), secrets })
  return router.routes
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.WORKFLOW_VALIDATION_OPENSEARCH_URL
})

describe('OpenSearch runtime client', () => {
  it('rejects a repeated search cursor instead of consuming the same page again', async () => {
    const hits = Array.from({ length: 500 }, (_, id) => ({ _source: { id }, sort: [id] }))
    const search = vi.fn().mockResolvedValue({ hits: { hits: [] } })
      .mockResolvedValueOnce({ hits: { hits } }).mockResolvedValueOnce({ hits: { hits } })
    await expect(readAll(search, RUNS_INDEX, { sort: ['id'] }, () => false)).rejects.toThrow(/repeated.*cursor/i)
    expect(search).toHaveBeenCalledTimes(2)
    expect(search.mock.calls[1][1].search_after).toEqual([499])
  })

  it('uses runtime URL configuration and preserves the local POC default', () => {
    expect(getOpenSearchConfig({}, {})).toEqual({
      url: 'http://localhost:9200', httpProxy: '', httpsProxy: '', username: '', password: '', authenticated: false, authenticationValid: true
    })
    expect(getOpenSearchConfig({}, { WORKFLOW_VALIDATION_OPENSEARCH_URL: 'https://search.example/' }).url)
      .toBe('https://search.example')
  })

  it('queries both legacy and current 3.6 GA spellings without including EA phases', () => {
    for (const version of ['3.6', '3.6.0']) {
      expect(runFilters({ version }).bool.filter).toEqual([{ terms: { rhoai_version: ['3.6', '3.6.0'] } }])
    }
    expect(runFilters({ version: '3.6.0-ea.1' }).bool.filter).toEqual([{ term: { rhoai_version: '3.6.0-ea.1' } }])
  })

  it('rejects invalid, non-HTTP, and credential-bearing endpoint configuration', () => {
    expect(() => getOpenSearchConfig({}, { WORKFLOW_VALIDATION_OPENSEARCH_URL: 'not a URL' }))
      .toThrow(/valid HTTP/)
    expect(() => getOpenSearchConfig({}, { WORKFLOW_VALIDATION_OPENSEARCH_URL: 'file:///tmp/opensearch' }))
      .toThrow(/credential-free HTTP/)
    expect(() => getOpenSearchConfig({}, { WORKFLOW_VALIDATION_OPENSEARCH_URL: 'https://user:secret@search.example' }))
      .toThrow(/credential-free HTTP/)
  })

  it('adds backend-only Basic authentication without putting credentials in the URL', async () => {
    const request = vi.fn().mockResolvedValue(jsonResponse({ count: 1 }))
    const client = createOpenSearchClient({
      url: 'https://search.example', username: 'reader', password: 'secret'
    }, request)

    await client.search(RUNS_INDEX, { size: 0 })

    const [url, options] = request.mock.calls[0]
    expect(url).toBe(`https://search.example/${RUNS_INDEX}/_search`)
    expect(options.headers.Authorization).toBe(`Basic ${Buffer.from('reader:secret').toString('base64')}`)
    expect(JSON.stringify(options)).not.toContain('WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD')
  })

  it('reads field capabilities with the same authenticated client', async () => {
    const request = vi.fn().mockResolvedValue(jsonResponse({ fields: {} }))
    const client = createOpenSearchClient({ url: 'https://search.example', username: 'reader', password: 'secret' }, request)
    await client.fieldCaps(IMAGES_INDEX, ['invocation_id', 'invocation_id.keyword'])
    expect(request.mock.calls[0][0]).toBe(`https://search.example/${IMAGES_INDEX}/_field_caps?fields=invocation_id,invocation_id.keyword`)
    expect(request.mock.calls[0][1].headers.Authorization).toBe(`Basic ${Buffer.from('reader:secret').toString('base64')}`)
  })

  it('supports an unauthenticated local POC and rejects partial credentials', async () => {
    const request = vi.fn().mockResolvedValue(jsonResponse({ hits: { hits: [] } }))
    await createOpenSearchClient({ url: 'http://localhost:9200' }, request)
      .search(RUNS_INDEX, { query: { match_all: {} } })
    expect(request.mock.calls[0][1].headers).not.toHaveProperty('Authorization')
    expect(() => createOpenSearchClient({ username: 'reader' }, request)).toThrow(/configured together/)
  })

  it('checks all three index shapes without requiring cluster-level permissions', async () => {
    const counts = { [RUNS_INDEX]: 146, [TASKS_INDEX]: 1082, [BUGS_INDEX]: 43 }
    const request = vi.fn((url) => {
      const index = Object.keys(counts).find((name) => url.includes(`/${name}/`))
      return Promise.resolve(jsonResponse({ count: counts[index] }))
    })
    const result = await createOpenSearchClient({}, request).status()
    expect(result).toEqual({ executions: 146, tasks: 1082, rootCauses: 43 })
    expect(request.mock.calls.every(([url]) => url.endsWith('/_count'))).toBe(true)
  })

  it('registers secret validation and redacted module diagnostics', async () => {
    process.env.WORKFLOW_VALIDATION_OPENSEARCH_URL = 'https://search.example'
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse({ count: 1 }))))
    const router = makeRouter()
    let validator
    let diagnostics
    registerRoutes(router, {
      requireAuth: vi.fn(),
      secrets: { WORKFLOW_VALIDATION_OPENSEARCH_USERNAME: 'reader', WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD: 'secret' },
      registerSecretValidator: vi.fn((key, fn) => {
        expect(key).toBe('WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD')
        validator = fn
      }),
      registerDiagnostics: vi.fn((fn) => { diagnostics = fn })
    })

    expect(await validator()).toEqual({
      valid: true, message: 'Read-only OpenSearch indices are reachable'
    })
    const result = await diagnostics()
    expect(result).toMatchObject({
      status: 'ok', endpoint: 'https://search.example', authenticationConfigured: true
    })
    expect(JSON.stringify(result)).not.toContain('reader')
    expect(JSON.stringify(result)).not.toContain('secret')
  })
})

describe('workflow-validation live schema routes', () => {
  it('looks up catalog text by workflow ID or by an unambiguous legacy name', async () => {
    const runs = [
      { workflow: 'legacy-name', workflow_id: 'stable-id' },
      { workflow: 'legacy-name' },
      { workflow: 'legacy-name', workflow_id: 'missing-id' },
      { workflow: 'shared-name' },
      { workflow: 'uncataloged' }
    ]
    const catalog = [
      { workflow_id: 'stable-id', workflow: 'renamed', summary: 'Stable summary', description: 'Stable description' },
      { workflow_id: 'legacy-id', workflow: 'legacy-name', summary: 'Legacy summary', description: 'Legacy description' },
      { workflow_id: 'shared-id-1', workflow: 'shared-name', description: 'First shared workflow' },
      { workflow_id: 'shared-id-2', workflow: 'shared-name', description: 'Second shared workflow' }
    ]
    const fetchMock = vi.fn((url) => {
      if (url.includes(`/${RUNS_INDEX}/`)) {
        return Promise.resolve(jsonResponse({ hits: { hits: runs.map((_source) => ({ _source })) } }))
      }
      return Promise.resolve(jsonResponse({ hits: { hits: catalog.map((_source) => ({ _source })) } }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const response = makeResponse()

    await register()['/runs'].at(-1)({ query: {} }, response)

    const catalogCalls = fetchMock.mock.calls.filter(([url]) => url.includes(`/${CATALOG_INDEX}/`))
    expect(catalogCalls).toHaveLength(1)
    expect(JSON.parse(catalogCalls[0][1].body).query.bool.should).toEqual([
      { terms: { workflow_id: ['stable-id', 'missing-id'] } },
      { terms: { workflow: ['legacy-name', 'shared-name', 'uncataloged'] } }
    ])
    expect(response.body.runs.map((run) => run.workflowCatalog)).toEqual([
      { summary: 'Stable summary', description: 'Stable description' },
      { summary: 'Legacy summary', description: 'Legacy description' },
      undefined, undefined, undefined
    ])
  })

  it.each([
    ['missing index', 404, {}],
    ['partial search', 200, { _shards: { failed: 1 } }]
  ])('preserves execution results when the catalog has a %s', async (_reason, status, body) => {
    vi.stubGlobal('fetch', vi.fn((url) => {
      if (url.includes(`/${CATALOG_INDEX}/`)) return Promise.resolve(jsonResponse(body, status))
      return Promise.resolve(jsonResponse({ hits: { hits: [{
        _id: 'execution-1', _source: { workflow: 'workflow-a', verdict: 'PASS' }
      }] } }))
    }))
    const response = makeResponse()

    await register()['/runs'].at(-1)({ query: {} }, response)

    expect(response.statusCode).toBe(200)
    expect(response.body.runs).toMatchObject([{ id: 'execution-1', verdict: 'PASS' }])
    expect(response.body.runs[0].workflowCatalog).toBeUndefined()
  })

  it('adds verified-empty ticket states only for the selected page when requested', async () => {
    const searches = []
    stubFetchWithoutAnnouncements(vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (!isImagesQuery(url, body)) searches.push({ url, body })
      if (body.aggs?.suite_runs) return Promise.resolve(jsonResponse({ aggregations: { suite_runs: { buckets: [{
        key: { suite: 'release_gate', invocation: 'run-1' }, latest: { hits: { hits: [{ _source: { timestamp: '2026-11-01T00:00:00Z' } }] } }
      }] } } }))
      if (url.includes(`/${RUNS_INDEX}/`)) return Promise.resolve(jsonResponse({ hits: { hits: [{ _source: {
        telemetry_suite: 'release_gate', invocation_id: 'run-1', workflow: 'workflow-a'
      } }] } }))
      return Promise.resolve(jsonResponse({ hits: { hits: [] } }))
    }))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '20', includeBugs: 'false', includeBugTickets: 'true' } }, response)
    expect(response.statusCode).toBe(200)
    expect(response.body.rows[0]).toMatchObject({ suite: 'release_gate', invocationId: 'run-1', bugTickets: { status: 'empty' } })
    expect(searches).toHaveLength(3)
    expect(searches[2].body.query.bool.filter).toContainEqual({ terms: { run_id: ['run-1'] } })
    expect(JSON.stringify(searches[2])).not.toContain('category')
  })

  it.each([
    { includeBugTickets: 'true' },
    { pageSize: '20', includeBugTickets: 'invalid' },
  ])('rejects invalid bug ticket enrichment parameters before searches: %j', async query => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query }, response)
    expect(response.statusCode).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses canonical workflow identity and never maps run verdict to task status', () => {
    expect(JSON.stringify(runFilters({ workflow: 'wf-a', verdict: 'PASS' })))
      .toContain('"workflow":"wf-a"')
    const tasks = JSON.stringify(taskFilters({ workflow: 'wf-a', verdict: 'PASS' }))
    expect(tasks).toContain('"workflow":"wf-a"')
    expect(tasks).not.toContain('verdict')
    expect(tasks).not.toContain('status')
  })

  it('scopes executions to a concrete test run invocation', () => {
    expect(runFilters({ testSuite: 'productization', invocationId: 'invocation-2' }).bool.filter)
      .toEqual(expect.arrayContaining([
        { term: { telemetry_suite: 'productization' } },
        { term: { invocation_id: 'invocation-2' } }
      ]))
  })

  it('uses telemetry_suite, never telemetry_origin, for stakeholder suite filters', async () => {
    const suiteFilter = JSON.stringify(runFilters({ testSuite: 'release-gate' }))
    expect(suiteFilter).toContain('telemetry_suite')
    expect(suiteFilter).not.toContain('telemetry_origin')
    expect(bugFilters({ testSuite: 'release-gate' }).bool.filter)
      .toContainEqual({ term: { telemetry_suite: 'release-gate' } })

    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      expect(url).toContain(`/${RUNS_INDEX}/`)
      expect(body.aggs.test_suites.terms.field).toBe('telemetry_suite')
      expect(JSON.stringify(body)).not.toContain('telemetry_origin')
      return Promise.resolve(jsonResponse({ aggregations: {} }))
    }))
    const routes = register()
    await routes['/filters'].at(-1)({ query: {} }, makeResponse())
  })

  it('searches text that is visible in each list', () => {
    const tests = JSON.stringify(runFilters({ q: 'fraud' }))
    expect(tests).toContain('workflow_label')
    expect(tests).toContain('workflow')
    expect(tests).not.toContain('summary_text')

    const activity = JSON.stringify(bugFilters({ q: 'timed out' }))
    expect(activity).toContain('error_summary')
    expect(activity).toContain('reasoning')
    expect(activity).not.toContain('suggested_remediation')
    expect(activity).not.toContain('workaround')
  })

  it('only filters RCA categories when explicitly requested', () => {
    expect(bugFilters()).toEqual({ match_all: {} })
    expect(bugFilters({ category: 'FEATURE_REQUEST' }).bool.filter).toEqual([{ term: { category: 'FEATURE_REQUEST' } }])
    expect(bugFilters({ category: 'PRODUCT_BUG,UX_DEFECT' }).bool.filter).toEqual([
      { terms: { category: ['PRODUCT_BUG', 'UX_DEFECT'] } }
    ])
  })

  it('queries every Jira-linked category except hidden findings on the bugs route', async () => {
    let query
    vi.stubGlobal('fetch', vi.fn((_url, options) => {
      query = JSON.parse(options.body).query
      return Promise.resolve(jsonResponse({ hits: { hits: [], total: { value: 0 } }, aggregations: {} }))
    }))
    const response = makeResponse()
    await register()['/bugs'].at(-1)({ query: {} }, response)

    expect(response.statusCode).toBe(200)
    expect(query.bool.filter).toContainEqual({ exists: { field: 'bug_key' } })
    expect(query.bool.filter).toContainEqual({
      bool: { must_not: [{ terms: { category: [
        'ENVIRONMENT', 'CREDENTIAL_EXPOSURE', 'MISSING_PRECONDITION', 'AUTOMATION_BUG'
      ] } }] }
    })
    expect(JSON.stringify(query)).not.toContain('PRODUCT_BUG')
    expect(JSON.stringify(query)).not.toContain('UX_DEFECT')
  })

  it('pages distinct Jira keys and returns the latest occurrence for each key', async () => {
    const requests = []
    vi.stubGlobal('fetch', vi.fn((_url, options) => {
      const body = JSON.parse(options.body)
      requests.push(body)
      const nextPage = Boolean(body.aggs.issues.composite.after)
      const key = nextPage ? 'RHOAIENG-2' : 'RHOAIENG-1'
      return Promise.resolve(jsonResponse({
        hits: { total: { value: 4 }, hits: [] },
        aggregations: {
          total: { value: 4 }, opened: { doc_count: 1, count: { value: 1 } },
          matched: { doc_count: 3, count: { value: 2 } }, distinct_jira: { value: 2 },
          issues: {
            buckets: [{ key: { jiraKey: key }, doc_count: nextPage ? 1 : 3,
              latest: { hits: { hits: [{ _id: nextPage ? 'second' : 'latest', _source: {
                bug_key: key, category: nextPage ? 'FEATURE_REQUEST' : 'PRODUCT_BUG',
                error_summary: nextPage ? 'Feature request' : 'Latest occurrence'
              } }] } } }],
            ...(nextPage ? {} : { after_key: { jiraKey: key } })
          }
        }
      }))
    }))
    const routes = register()
    const first = makeResponse()
    await routes['/bugs'].at(-1)({ query: { distinct: 'true', size: '1' } }, first)
    expect(first.body).toMatchObject({ total: 2, kpis: { total: 4, opened: 1, existing: 2, distinctJira: 2 },
      bugs: [{ id: 'latest', bug_key: 'RHOAIENG-1', occurrenceCount: 3 }] })
    expect(first.body.nextCursor).toBeTruthy()
    expect(requests[0]).toMatchObject({ size: 0, aggs: { issues: { composite: { size: 1 } } } })
    expect(requests[0].aggs.opened.filter).toEqual({
      bool: { should: [{ term: { opened: true } }, { term: { action: 'FILED' } }], minimum_should_match: 1 }
    })
    expect(requests[0].aggs.matched.filter.bool).toEqual({
      filter: [{ terms: { action: ['EXISTING', 'MATCH'] } }],
      must_not: [requests[0].aggs.opened.filter]
    })
    expect(requests[0].aggs.issues.aggs.latest.top_hits.sort).toEqual([
      { timestamp: 'desc' }, { root_cause_id: 'asc' }
    ])
    expect(requests[0].query.bool.filter).toContainEqual({ exists: { field: 'bug_key' } })

    const second = makeResponse()
    await routes['/bugs'].at(-1)({ query: { distinct: 'true', size: '1', cursor: first.body.nextCursor } }, second)
    expect(requests[1].aggs.issues.composite.after).toEqual({ jiraKey: 'RHOAIENG-1' })
    expect(second.body).toMatchObject({ total: 2,
      bugs: [{ id: 'second', bug_key: 'RHOAIENG-2', occurrenceCount: 1 }] })
    expect(second.body.nextCursor).toBeNull()
  })

  it('reconciles Jira aliases before counting and paging distinct issues with the same creation date', async () => {
    const previousKey = 'AIPCC-27925'
    const currentKey = 'RHAI-43677'
    const nextKey = 'RHAI-43678'
    const keys = [previousKey, currentKey, nextKey]
    const created = '2026-12-20T14:00:00.000Z'
    const jiraCreated = Date.parse(created)
    const requests = []
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (url.endsWith('/rest/api/3/search/jql')) return jsonResponse({
        isLast: true, issues: [
          { key: currentKey, fields: { labels: [], components: [], created, status: { name: 'In Review' }, assignee: { displayName: 'Test Owner' } } },
          { key: nextKey, fields: { labels: [], components: [], created, status: { name: 'New' }, assignee: null } }
        ]
      })
      if (body.aggs.keys) return jsonResponse({ aggregations: { keys: { buckets: keys.map(key => ({
        key: { key }, occurred: { doc_count: 1, outcomes: { buckets: {
          opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 }
        } } }
      })) } } })
      requests.push(body)
      const bucket = (jiraKey, recorded, doc_count) => ({
        key: { jiraKey, jiraCreated }, doc_count,
        latest: { hits: { hits: [{ _id: recorded, _source: { bug_key: recorded } }] } }
      })
      const next = bucket(nextKey, nextKey, 1)
      return jsonResponse({ aggregations: { issues: { buckets: body.aggs.issues.composite.after
        ? [next] : [bucket(currentKey, previousKey, 2), next] } } })
    }))
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs'].at(-1)
    const query = { distinct: 'true', size: '1', sortBy: 'jiraCreated', q: 'RHAI-4367' }
    const first = makeResponse()
    await route({ query }, first)
    expect(first.body).toMatchObject({ total: 2, kpis: { distinctJira: 2 },
      bugs: [{ bug_key: currentKey, occurrenceCount: 2, jiraCreatedAt: created,
        jiraDetails: { status: 'In Review', assignee: 'Test Owner' } }] })
    expect(new URL(first.body.bugs[0].jira_url).pathname).toBe('/browse/' + currentKey)
    expect(requests[0].aggs.issues.composite.sources).toMatchObject([
      { jiraCreated: { terms: { script: { params: { dates: Object.fromEntries(keys.map(key => [key, jiraCreated])) } } } } },
      { jiraKey: { terms: { script: { params: { aliases: { [previousKey]: currentKey } } } } } }
    ])
    expect(requests[0].query.bool.must[0].bool.should).toContainEqual({ terms: { bug_key: [previousKey, currentKey] } })

    const second = makeResponse()
    await route({ query: { ...query, cursor: first.body.nextCursor } }, second)
    expect(requests[1].aggs.issues.composite.after).toEqual({ jiraCreated, jiraKey: currentKey })
    expect(second.body).toMatchObject({ total: 2, nextCursor: null,
      bugs: [{ bug_key: nextKey, jiraDetails: { status: 'New', assignee: null } }] })
  })

  it('returns current Jira metadata only for tickets linked to visible findings', async () => {
    const keys = ['RHAI-11', 'RHAI-12', 'RHAI-13', 'RHAI-14']
    const fields = [
      { status: { name: 'Verified', statusCategory: { key: 'done' } }, assignee: { displayName: 'Test Owner' } },
      { status: { name: 'New', statusCategory: { key: 'new' } }, assignee: null },
      {}
    ]
    const fetch = vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (url.endsWith('/rest/api/3/search/jql')) {
        expect(body.jql).toBe('key IN (RHAI-11, RHAI-12, RHAI-13)')
        return jsonResponse({ isLast: true, issues: fields.map((details, i) => ({ key: keys[i], fields: { labels: [], ...details } })) })
      }
      expect(url).toContain(`/${BUGS_INDEX}/`)
      expect(body.query.bool.filter).toContainEqual({ terms: { bug_key: keys } })
      expect(body.query.bool.filter).toContainEqual({ bool: { must_not: [{ terms: {
        category: ['ENVIRONMENT', 'CREDENTIAL_EXPOSURE', 'MISSING_PRECONDITION', 'AUTOMATION_BUG']
      } }] } })
      return jsonResponse({ aggregations: { linked: { buckets: keys.slice(0, 3).map(key => ({ key })) } } })
    })
    vi.stubGlobal('fetch', fetch)
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs/details'].at(-1)
    const result = makeResponse()
    await route({ query: { keys: keys.join(',') } }, result)
    expect(result.statusCode).toBe(200)
    expect(JSON.parse(JSON.stringify(result.body))).toEqual({ issues: {
      'RHAI-11': { status: 'Verified', assignee: 'Test Owner' },
      'RHAI-12': { status: 'New', assignee: null },
      'RHAI-13': { status: null }
    } })
    expect(fetch).toHaveBeenCalledTimes(2)
    const invalid = makeResponse()
    await route({ query: { keys: 'RHAI-11,invalid-key' } }, invalid)
    expect(invalid.statusCode).toBe(400)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('matches priority findings stored under an old Jira key when searching by the current key', async () => {
    const oldKey = 'AIPCC-27925'
    const currentKey = 'RHAI-43677'
    const run = { invocation_id: 'run-a', workflow: 'workflow-a' }
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (url.endsWith('/rest/api/3/search/jql')) return jsonResponse({ isLast: true, issues: [{
        key: currentKey, fields: { labels: [], components: [], issuetype: { name: 'Bug' },
          status: { statusCategory: { key: 'new' } }, priority: { name: 'Blocker' } }
      }] })
      if (url.endsWith(`/${RUNS_INDEX}/_search`)) return jsonResponse({ hits: { hits: [{ _source: run }] } })
      const { query } = JSON.parse(options.body)
      expect(query.bool.must[0].bool.should).toContainEqual({ terms: { bug_key: [oldKey, currentKey] } })
      return jsonResponse({ hits: { hits: [{ _source: { run_id: run.invocation_id, workflow: run.workflow, bug_key: oldKey } }] } })
    }))
    const result = makeResponse()
    const routes = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })
    await routes['/bugs/open-priority'].at(-1)({ query: { q: currentKey } }, result)
    expect(result.body).toMatchObject({ total: 1, blocker: 1, issues: [{ key: currentKey, workflows: [run.workflow] }] })
  })

  it('keeps invocation and workflow together when finding Jira issues for a suite', async () => {
    let findingQuery
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (url.endsWith(`/${RUNS_INDEX}/_search`)) return jsonResponse({ hits: { hits: [
        { _source: { invocation_id: 'run-a', workflow: 'workflow-a' } },
        { _source: { invocation_id: 'run-b', workflow: 'workflow-b' } }
      ] } })
      findingQuery = JSON.parse(options.body).query
      return jsonResponse({ hits: { hits: [], total: { value: 0 } } })
    }))
    const result = makeResponse()
    await register()['/bugs'].at(-1)({ query: { testSuite: 'release_gate' } }, result)
    expect(result.statusCode).toBe(200)
    expect(findingQuery.bool.filter).toContainEqual({ bool: {
      should: ['a', 'b'].map(suffix => ({ bool: {
        filter: [{ terms: { run_id: [`run-${suffix}`] } }],
        should: [{ term: { workflow: `workflow-${suffix}` } }, { term: { impacted_workflows: `workflow-${suffix}` } }],
        minimum_should_match: 1
      } })),
      minimum_should_match: 1
    } })
  })

  it.each(['true', 'false'])('pages Jira creation dates newest first with distinct=%s', async (distinct) => {
    const recent = '2026-12-20T14:00:00.000Z'
    const older = '2026-12-03T09:00:00.000Z'
    const keys = ['RHAI-1', 'RHAI-2', 'RHAI-3']
    const fixture = [
      { key: keys[1], time: Date.parse(recent), timestamp: Date.parse('2026-12-20T17:00:00Z') },
      { key: keys[0], time: Date.parse(older), timestamp: Date.parse('2026-12-21T17:00:00Z') },
      { key: keys[2], time: Number.MIN_SAFE_INTEGER, timestamp: Date.parse('2026-12-21T18:00:00Z') }
    ]
    const requests = []
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (url.endsWith('/rest/api/3/search/jql')) {
        return jsonResponse({ isLast: true, issues: keys.map((key, index) => ({
          key, fields: { labels: [], components: [], created: [older, recent, null][index] }
        })) })
      }
      if (body.aggs.keys) {
        return jsonResponse({ aggregations: { keys: { buckets: keys.map(key => ({ key: { key }, occurred: {
          doc_count: 1, outcomes: { buckets: { opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 } } }
        } })) } } })
      }
      requests.push(body)
      const composite = body.aggs.issues?.composite
      const after = composite?.after?.jiraCreated ?? body.search_after?.[0]
      const first = after === undefined ? 0 : fixture.findIndex(row => row.time === after) + 1
      const rows = fixture.slice(first, first + 2)
      const hit = row => ({ _id: row.key, _source: { bug_key: row.key, timestamp: new Date(row.timestamp).toISOString() },
        sort: [row.time, row.timestamp, row.key] })
      return jsonResponse({ hits: { total: { value: 3 }, hits: composite ? [] : rows.map(hit) }, aggregations: {
        distinct_jira: { value: 3 },
        ...(composite ? { issues: { buckets: rows.map(row => ({
          key: { jiraKey: row.key, jiraCreated: row.time }, doc_count: 1, latest: { hits: { hits: [hit(row)] } }
        })) } } : {})
      } })
    }))
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs'].at(-1)
    const dates = { [keys[0]]: Date.parse(older), [keys[1]]: Date.parse(recent) }
    const query = { distinct, size: '1', sortBy: 'jiraCreated' }
    const first = makeResponse()
    await route({ query }, first)
    expect(first.body.bugs).toMatchObject([{ bug_key: keys[1], jiraCreatedAt: recent }])
    if (distinct === 'true') {
      expect(requests[0].aggs.issues.composite.sources[0]).toMatchObject({ jiraCreated: { terms: {
        order: 'desc', script: { params: { dates, missing: Number.MIN_SAFE_INTEGER } }
      } } })
    } else {
      expect(requests[0].sort[0]).toMatchObject({ _script: {
        order: 'desc', script: { params: { dates, missing: Number.MIN_SAFE_INTEGER } }
      } })
    }

    const second = makeResponse()
    await route({ query: { ...query, cursor: first.body.nextCursor } }, second)
    expect(second.body.bugs).toMatchObject([{ bug_key: keys[0], jiraCreatedAt: older }])
    const third = makeResponse()
    await route({ query: { ...query, cursor: second.body.nextCursor } }, third)
    expect(third.body.bugs).toMatchObject([{ bug_key: keys[2], jiraCreatedAt: null }])
    expect(third.body.nextCursor).toBeNull()
    const stale = makeResponse()
    await route({ query: { ...query, size: '2', cursor: first.body.nextCursor } }, stale)
    expect(stale.statusCode).toBe(409)
    expect(stale.body.code).toBe('STALE_CURSOR')
  })

  it('filters run-linked Jira metadata before paging, counting and building Jira links', async () => {
    const [newest, older, wrongStatus, wrongPriority, noComponent, unknownComponent] =
      ['RHAI-1', 'RHAI-2', 'RHAI-3', 'RHAI-4', 'RHAI-5', 'RHAI-6']
    const fields = (components, status, priority, created = '2026-12-01') => ({ labels: [],
      components: components?.map(name => ({ name })), status: { name: status }, priority: { name: priority }, created })
    const issues = [
      [newest, fields(['Networking', 'Storage'], 'In Progress', 'Critical', '2026-12-02')],
      [older, fields(['Storage'], 'In Progress', 'Critical')],
      [wrongStatus, fields(['Storage'], 'New', 'Critical')],
      [wrongPriority, fields(['Storage'], 'In Progress', 'Major')],
      [noComponent, fields([], 'In Progress', 'Critical')],
      [unknownComponent, fields(undefined, 'In Progress', 'Critical')]
    ]
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (url.endsWith('/rest/api/3/search/jql')) {
        return jsonResponse({ isLast: true, issues: issues.map(([key, issueFields]) => ({ key, fields: issueFields })) })
      }
      if (body.aggs.keys) {
        return jsonResponse({ aggregations: { keys: { buckets: issues.map(([key]) => ({ key: { key }, occurred: {
          doc_count: 1, outcomes: { buckets: { opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 } } }
        } })) } } })
      }
      const matching = body.query.bool.filter.find(filter => filter.terms?.bug_key).terms.bug_key
      const composite = body.aggs.issues.composite
      const dates = composite.sources[0].jiraCreated.terms.script.params.dates
      const candidates = matching.slice(composite.after ? matching.indexOf(composite.after.jiraKey) + 1 : 0)
      return jsonResponse({ aggregations: { issues: { buckets: candidates.map(key => ({
        key: { jiraKey: key, jiraCreated: dates[key] }, doc_count: 1,
        latest: { hits: { hits: [{ _id: key, _source: { bug_key: key } }] } }
      })) } } })
    }))
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs'].at(-1)
    const query = { distinct: 'true', size: '1', sortBy: 'jiraCreated', includeLinks: 'true', includeInternal: 'false',
      jiraComponent: 'name:Storage', jiraStatus: 'name:In Progress', jiraPriority: 'name:Critical' }
    const first = makeResponse()
    await route({ query }, first)
    expect(first.body.total).toBe(2)
    expect(first.body.bugs.map(bug => bug.bug_key)).toEqual([newest])
    expect(first.body.filterOptions.jiraComponent).toEqual([
      { value: 'name:Networking', label: 'Networking' }, { value: 'none', label: 'No component' }, { value: 'name:Storage', label: 'Storage' }
    ])
    expect(new URL(first.body.links.tickets).searchParams.get('jql')).toBe(`key IN (${newest}, ${older}) ORDER BY created DESC`)
    const second = makeResponse()
    await route({ query: { ...query, cursor: first.body.nextCursor } }, second)
    expect(second.body.bugs.map(bug => bug.bug_key)).toEqual([older])
    expect(second.body.nextCursor).toBeNull()
    const empty = makeResponse()
    await route({ query: { ...query, jiraComponent: 'none' } }, empty)
    expect(empty.body.bugs.map(bug => bug.bug_key)).toEqual([noComponent])
  })

  it('keeps an unmatched test suite empty after applying issue visibility', async () => {
    let rootCauseQuery
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${BUGS_INDEX}/`)) rootCauseQuery = body.query
      return Promise.resolve(jsonResponse({ hits: { hits: [], total: { value: 0 } }, aggregations: {} }))
    }))
    const response = makeResponse()
    await register()['/bugs'].at(-1)({ query: { testSuite: 'not-a-suite' } }, response)

    expect(rootCauseQuery).toEqual({ match_none: {} })
    expect(response.body.total).toBe(0)
  })

  it('applies the same inclusive date range to execution, task, and RCA queries', () => {
    const dates = { dateFrom: '2026-09-01', dateTo: '2026-09-14' }
    const expected = { range: { timestamp: {
      gte: '2026-09-01', lte: '2026-09-14T23:59:59.999Z'
    } } }
    expect(timestampRange(dates)).toEqual(expected)
    for (const query of [runFilters(dates), taskFilters(dates), bugFilters(dates)]) {
      expect(query.bool.filter).toContainEqual(expected)
    }
  })

  it('links tasks by execution_id and RCAs by invocation_id to run_id plus workflow', async () => {
    process.env.WORKFLOW_VALIDATION_OPENSEARCH_URL = 'https://search.example'
    const fetchMock = vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${RUNS_INDEX}/`)) {
        return Promise.resolve(jsonResponse({ hits: { hits: [{
          _id: 'opaque-execution',
          _source: {
            execution_id: 'opaque-execution', invocation_id: 'invocation-1',
            workflow: 'workflow-a'
          }
        }] } }))
      }
      if (url.includes(`/${TASKS_INDEX}/`)) {
        expect(body.query).toEqual({ term: { execution_id: 'opaque-execution' } })
        return Promise.resolve(jsonResponse({ hits: { hits: [{
          _id: 'task-1', _source: { task_execution_id: 'task-1', execution_id: 'opaque-execution', task: 'step', status: 'PASS' }
        }] } }))
      }
      expect(url).toContain(`/${BUGS_INDEX}/`)
      expect(body.query.bool.filter).toContainEqual({ term: { run_id: 'invocation-1' } })
      expect(JSON.stringify(body.query)).toContain('CREDENTIAL_EXPOSURE')
      expect(JSON.stringify(body.query)).toContain('MISSING_PRECONDITION')
      expect(JSON.stringify(body.query)).toContain('AUTOMATION_BUG')
      expect(JSON.stringify(body.query)).toContain('workflow-a')
      expect(JSON.stringify(body.query)).toContain('impacted_workflows')
      return Promise.resolve(jsonResponse({ hits: { hits: [{
        _id: 'rca-1', _source: { root_cause_id: 'rca-1', run_id: 'invocation-1', workflow: 'workflow-a' }
      }] } }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const routes = register({ WORKFLOW_VALIDATION_OPENSEARCH_USERNAME: 'reader', WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD: 'secret' })
    const response = makeResponse()

    await routes['/runs/:executionId'].at(-1)({ params: { executionId: 'opaque-execution' } }, response)

    expect(response.body.run.execution_id).toBe('opaque-execution')
    expect(response.body.tasks[0].task_execution_id).toBe('task-1')
    expect(response.body.bugs[0].root_cause_id).toBe('rca-1')
    expect(response.body.run).not.toHaveProperty('tasks_total')
  })

  it('links workflow history RCAs through workflow or impacted_workflows', async () => {
    process.env.WORKFLOW_VALIDATION_OPENSEARCH_URL = 'https://search.example'
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${RUNS_INDEX}/`)) {
        return Promise.resolve(jsonResponse({ hits: { hits: [{
          _id: 'storage-id',
          _source: {
            execution_id: 'execution-1', invocation_id: 'invocation-1',
            workflow: 'workflow-a'
          }
        }] } }))
      }
      expect(url).toContain(`/${BUGS_INDEX}/`)
      expect(body.query.bool.filter).toContainEqual({ terms: { run_id: ['invocation-1'] } })
      expect(JSON.stringify(body.query)).toContain('ENVIRONMENT')
      expect(body.query.bool.should).toEqual([
        { term: { workflow: 'workflow-a' } },
        { term: { impacted_workflows: 'workflow-a' } }
      ])
      expect(body.query.bool.minimum_should_match).toBe(1)
      return Promise.resolve(jsonResponse({ hits: { hits: [{
        _id: 'rca-1',
        _source: { root_cause_id: 'rca-1', run_id: 'invocation-1', impacted_workflows: ['workflow-a'] }
      }] } }))
    }))
    const routes = register()
    const response = makeResponse()

    await routes['/workflow-history'].at(-1)({ query: { workflow: 'workflow-a' } }, response)

    expect(response.statusCode).toBe(200)
    expect(response.body.runs[0].execution_id).toBe('execution-1')
    expect(response.body.bugs[0].root_cause_id).toBe('rca-1')
  })

  it('correlates filtered Jira occurrences through workflow or impacted_workflows', async () => {
    process.env.WORKFLOW_VALIDATION_OPENSEARCH_URL = 'https://search.example'
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${RUNS_INDEX}/`)) {
        return Promise.resolve(jsonResponse({ hits: { hits: [{
          _source: {
            execution_id: 'execution-1', invocation_id: 'invocation-1',
            workflow: 'workflow-a'
          }
        }] } }))
      }
      expect(url).toContain(`/${BUGS_INDEX}/`)
      expect(body.query.bool.filter).toContainEqual({ terms: { run_id: ['invocation-1'] } })
      const workflowCorrelation = body.query.bool.filter.find((filter) => filter.bool?.should)
      expect(workflowCorrelation.bool.should).toEqual([
        { terms: { workflow: ['workflow-a'] } },
        { terms: { impacted_workflows: ['workflow-a'] } }
      ])
      return Promise.resolve(jsonResponse({
        hits: { total: { value: 0 }, hits: [] }, aggregations: {}
      }))
    }))
    const routes = register()

    await routes['/bugs'].at(-1)({ query: { verdict: 'FAIL' } }, makeResponse())
  })

  it('logs the Jira summary error class and sends a generic 502 response', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const routes = register()
    const response = makeResponse()

    await routes['/bugs/jira-summary'].at(-1)({ query: {} }, response)

    expect(response.statusCode).toBe(502)
    expect(response.body).toEqual({ error: 'Jira summary unavailable' })
    expect(warn).toHaveBeenCalledWith('[workflow-validation] Jira summary unavailable', 'Error')
  })

  it('uses the combined table keys for the Jira status summary and its links on prefetched pages', async () => {
    let runLinksAvailable = false
    const issue = (key, closed, assigned) => ({ key, fields: { labels: [], components: [],
      issuetype: { name: 'Bug' }, priority: { name: 'Major' }, created: '2026-12-12T12:00:00Z',
      status: closed ? { name: 'Closed', statusCategory: { key: 'done' } } : { name: 'New', statusCategory: { key: 'new' } },
      assignee: assigned ? { displayName: 'Test Owner' } : null } })
    const reported = [issue('RHAI-101'), issue('RHAI-102', true), issue('RHAI-103', false, true)]
    const runIssues = [reported[0], issue('RHAI-104')]
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const endpoint = new URL(url)
      const query = options.body ? JSON.parse(options.body) : {}
      if (endpoint.pathname === '/rest/api/3/search/jql') {
        const jql = endpoint.searchParams.get('jql') || query.jql
        return jsonResponse({ isLast: true, issues: jql.includes('reporter') ? reported : runIssues })
      }
      if (query.aggs?.keys) return jsonResponse({ aggregations: { keys: { buckets: (query.query.match_none ? [] : runIssues).map(({ key }) => ({
        key: { key }, occurred: { doc_count: 1, outcomes: { buckets: {
          opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 }
        } } }
      })) } } })
      if (endpoint.pathname.includes(`/${BUGS_INDEX}/`)) return jsonResponse({ hits: { hits: [{ _source: {
        bug_key: 'RHAI-101', run_id: 'combined-run', workflow: 'model-serving', action: 'FILED'
      } }] } })
      if (endpoint.pathname.includes(`/${RUNS_INDEX}/`)) {
        if (!runLinksAvailable) return jsonResponse({}, 503)
        return jsonResponse({ hits: { hits: [{ _source: {
          invocation_id: 'combined-run', workflow: 'model-serving', execution_id: 'combined-execution', telemetry_suite: 'release_gate'
        } }] } })
      }
      return jsonResponse({ hits: { hits: [] } })
    }))
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs'].at(-1)
    const read = async query => {
      const response = makeResponse()
      await route({ query: { combined: 'true', ...query } }, response)
      expect(response.statusCode).toBe(200)
      return response.body
    }
    expect(await read({ includeAdjacent: 'true' })).toMatchObject({ cacheMs: 0, views: [] })
    const partial = await read({})
    expect(partial).toMatchObject({ total: 4, cacheMs: 0, sources: { jira: true, runs: true, runLinks: false } })
    expect(partial.bugs.find(row => row.bug_key === 'RHAI-101')).toMatchObject({ linkedRuns: [], runRecorded: true })
    runLinksAvailable = true
    const initial = await read({})
    expect(initial.total).toBe(4)
    expect(initial.bugs.find(row => row.bug_key === 'RHAI-101')).toMatchObject({
      execution_id: 'combined-execution', action: 'FILED', linkedRuns: [{ invocation_id: 'combined-run' }]
    })
    expect(initial.breakdown.tickets).toMatchObject({ total: 4, open: 3, closed: 1,
      openBugs: { total: 3, assigned: 1, unassigned: 2 } })
    const jql = new URL(initial.breakdown.ticketLinks.unassigned).searchParams.get('jql')
    expect(jql).toBe('key IN (RHAI-101, RHAI-104) ORDER BY created DESC')

    const filtered = await read({ jiraStatus: 'name:New' })
    expect(filtered.total).toBe(3)
    expect(filtered.breakdown.tickets).toMatchObject({ total: 3, open: 3, closed: 0 })
    const prefetched = await read({ jiraStatus: 'name:New', includeAdjacent: 'true' })
    expect(prefetched.views.find(view => view.bucket === 'all').breakdown).toEqual(filtered.breakdown)
    const noMatchingFragment = await read({ fbc: '3.6.0-absent-fragment' })
    expect(noMatchingFragment.total).toBe(0)

    const firstPage = await read({ size: '1' })
    const filteredResponse = makeResponse()
    await route({ query: { combined: 'true', size: '1', jiraPriority: 'name:Major', cursor: firstPage.nextCursor } }, filteredResponse)
    expect(filteredResponse.statusCode).toBe(409)
    expect(filteredResponse.body).toMatchObject({ code: 'STALE_CURSOR' })
  })

  it('reloads run metadata on a combined Jira refresh while the metadata cache is warm', async () => {
    let hasRun = false
    let scans = 0
    const execution = { invocation_id: 'new-run', telemetry_suite: 'release_gate', workflow: 'model-serving',
      execution_id: 'new-execution', rhoai_version: '3.6.0' }
    const issue = { key: 'RHAI-99', fields: { labels: [], components: [], priority: null,
      status: { name: 'New', statusCategory: { key: 'new' } } } }
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const endpoint = new URL(url)
      const query = options.body ? JSON.parse(options.body) : {}
      if (endpoint.pathname === '/rest/api/3/search/jql') {
        const jql = endpoint.searchParams.get('jql') || query.jql
        return jsonResponse({ isLast: true, issues: jql.includes('reporter') ? [] : [issue] })
      }
      if (query.aggs?.suite_runs) {
        scans++
        return jsonResponse({ aggregations: { suite_runs: { buckets: hasRun ? [{
          key: { suite: execution.telemetry_suite, invocation: execution.invocation_id },
          latest: { hits: { hits: [{ _source: execution }] } }
        }] : [] } } })
      }
      if (query.aggs?.keys) {
        const buckets = query.query.match_none ? [] : [{ key: { key: issue.key }, occurred: {
          doc_count: 1, outcomes: { buckets: {
            opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 }
          } }
        } }]
        return jsonResponse({ aggregations: { keys: { buckets } } })
      }
      if (endpoint.pathname.includes(`/${RUNS_INDEX}/`)) return jsonResponse({ hits: { hits: [{ _source: execution }] } })
      if (endpoint.pathname.includes(`/${BUGS_INDEX}/`)) return jsonResponse({ hits: { hits: [{ _source: {
        bug_key: issue.key, run_id: execution.invocation_id, workflow: execution.workflow
      } }] } })
      if (endpoint.pathname.includes(`/${IMAGES_INDEX}/`)) return imageResponse()
      return jsonResponse({ hits: { hits: [] } })
    }))
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs'].at(-1)
    const query = { combined: 'true', versions: '3.6.0' }
    const initial = makeResponse()
    await route({ query }, initial)
    expect(initial.body.total).toBe(0)
    expect(scans).toBe(1)
    hasRun = true
    const refreshed = makeResponse()
    await route({ query: { ...query, refresh: 'true' } }, refreshed)
    expect(scans).toBe(2)
    expect(refreshed.body).toMatchObject({ total: 1, bugs: [{ bug_key: issue.key, execution_id: execution.execution_id }] })
  })

  it.each([false, true])('retries incomplete Jira details when Jira returned partial metadata: %s', async partial => {
    let jiraRecovered = false
    const fields = { labels: [], components: [], issuetype: { name: 'Bug' }, assignee: null,
      status: { name: 'New', statusCategory: { key: 'new' } } }
    const issue = { key: 'RHAI-99', fields: { ...fields, priority: { name: 'Major' } } }
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const endpoint = new URL(url)
      const query = options.body ? JSON.parse(options.body) : {}
      if (endpoint.pathname === '/rest/api/3/search/jql') {
        const jql = endpoint.searchParams.get('jql') || query.jql
        const issues = jql.includes('reporter') ? [] : jiraRecovered ? [issue] : partial ? [{ key: issue.key, fields }] : []
        return jsonResponse({ isLast: true, issues })
      }
      if (endpoint.pathname.endsWith('/issue/RHAI-99')) return jiraRecovered ? jsonResponse(issue) : jsonResponse({}, 503)
      if (query.aggs?.keys) return jsonResponse({ aggregations: { keys: { buckets: [{
        key: { key: 'RHAI-99' }, occurred: { doc_count: 1, outcomes: { buckets: {
          opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 }
        } } }
      }] } } })
      return jsonResponse({ hits: { hits: [] } })
    }))
    const route = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })['/bugs'].at(-1)
    const read = async () => {
      const res = makeResponse()
      await route({ query: { combined: 'true', jiraPriority: 'name:Major' } }, res)
      expect(res.statusCode).toBe(200)
      return res.body
    }
    expect(await read()).toMatchObject({ total: 0, cacheMs: 0, breakdown: { incomplete: true } })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
    jiraRecovered = true
    expect(await read()).toMatchObject({ total: 1, bugs: [{ bug_key: 'RHAI-99' }], breakdown: { incomplete: false } })
  })

  it.each([
    ['3.7.0-ea.1', '3.7.0-ea.1', { term: { rhoai_version: '3.7.0-ea.1' } }],
    ['3.6.0', '3.6', { terms: { rhoai_version: ['3.6', '3.6.0'] } }],
    ['3.6', '3.6.0', { terms: { rhoai_version: ['3.6', '3.6.0'] } }]
  ])('filters Jira by linked execution versions for %s', async (version, executionVersion, versionFilter) => {
    const query = { version }
    const execution = { invocation_id: 'ea-run', workflow: 'workflow-a', execution_id: 'ea-execution', rhoai_version: executionVersion }
    const finding = { source: 'jira', run_id: 'ea-run', workflow: 'different-title', impacted_workflows: ['workflow-a'],
      rhoai_version: '3.7', bug_key: 'RHAI-1' }
    const requests = []
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      requests.push(body.query)
      const hits = url.includes(`/${RUNS_INDEX}/`) ? [{ _source: execution }] : [{ _source: finding, _id: 'finding' }]
      return jsonResponse({ hits: { hits, total: { value: hits.length } } })
    }))
    const routes = register()
    const issues = makeResponse()
    await routes['/bugs'].at(-1)({ query }, issues)

    expect(requests[0].bool.filter).toContainEqual(versionFilter)
    expect(JSON.stringify(requests[1])).not.toContain('rhoai_version')
    expect(requests[1].bool.filter).toContainEqual({ bool: { should: [{ bool: {
      filter: [{ terms: { run_id: ['ea-run'] } }],
      should: [{ term: { workflow: 'workflow-a' } }, { term: { impacted_workflows: 'workflow-a' } }],
      minimum_should_match: 1
    } }], minimum_should_match: 1 } })
    expect(requests[2].bool.filter).toContainEqual(versionFilter)
    expect(issues.body.bugs).toMatchObject([{ source: 'jira', bug_key: 'RHAI-1', rhoai_version: '3.7', execution_id: 'ea-execution',
      execution_rhoai_version: executionVersion }])

    await routes['/bugs/open-priority'].at(-1)({ query }, makeResponse())
    expect(JSON.stringify(requests[3])).not.toContain('rhoai_version')
    expect(requests[3].bool.filter).not.toContainEqual({ bool: { must_not: [{ term: { source: 'jira' } }] } })
    expect(requests[4].bool.filter).toContainEqual({ bool: { filter: [versionFilter] } })
  })

  it('excludes confirmed internal Jira keys before counting or paging findings', async () => {
    const keys = ['RHAI-1', 'RHAI-2', 'RHAI-3']
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const { aggs, query } = JSON.parse(options.body)
      if (url.endsWith('/rest/api/3/search/jql')) return jsonResponse({ isLast: true, issues: [
        { key: keys[0], fields: { labels: [], components: [{ name: 'AI Testing + Workflow Validation' }] } },
        { key: keys[1], fields: { labels: ['rca-scope-internal'], components: [] } },
        { key: keys[2], fields: { labels: [], components: [{ name: 'Storage' }] } }
      ] })
      if (aggs.keys) return jsonResponse({ aggregations: { keys: { buckets: keys.map(key => ({ key: { key }, occurred: {
        doc_count: 1, outcomes: { buckets: { opened: { doc_count: 1 }, existing: { doc_count: 0 }, outcomeUnknown: { doc_count: 0 } } }
      } })) } } })
      expect(query.bool.filter).toContainEqual({ bool: { must_not: [{ terms: { bug_key: keys.slice(0, 2) } }] } })
      return jsonResponse({ hits: { total: { value: 1 }, hits: [{ _id: 'public', _source: { bug_key: keys[2] } }] },
        aggregations: { total: { value: 1 }, distinct_jira: { value: 1 } } })
    }))
    const routes = register({ JIRA_EMAIL: 'demo@example.test', JIRA_TOKEN: 'synthetic-test-token' })
    const response = makeResponse()
    await routes['/bugs'].at(-1)({ query: { includeInternal: 'false', size: '1' } }, response)
    expect(response.statusCode).toBe(200)
    expect(response.body).toMatchObject({ total: 1, kpis: { total: 1, distinctJira: 1 }, bugs: [{ bug_key: keys[2] }] })
  })

  it('compares execution results for each test across two exact test runs', async () => {
    const bugQueries = []
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${BUGS_INDEX}/`)) {
        bugQueries.push(body.query)
        return Promise.resolve(jsonResponse({ hits: { hits: [] } }))
      }
      const serialized = JSON.stringify(body.query)
      const invocation = serialized.includes('run-old') ? 'run-old' : 'run-new'
      const version = invocation === 'run-old' ? '3.5' : '3.6'
      const passed = invocation === 'run-old' ? 1 : 3
      return Promise.resolve(jsonResponse({ aggregations: { tests: { buckets: [{
        key: { workflow: 'shared-test' },
        doc_count: 4,
        passed: { doc_count: passed },
        failed: { doc_count: 4 - passed },
        latest: { hits: { hits: [{
          _id: `${version}-latest`,
          _source: { execution_id: `${version}-latest`, invocation_id: invocation, workflow: 'shared-test', rhoai_version: version }
        }] } }
      }] } } }))
    }))
    const routes = register()
    const response = makeResponse()

    await routes['/run-compare'].at(-1)({ query: { baselineInvocation: 'run-old', targetInvocation: 'run-new', testSuite: 'productization' } }, response)

    expect(response.body.baseline).toEqual({ invocationId: 'run-old', version: '3.5', tests: 1 })
    expect(response.body.target).toEqual({ invocationId: 'run-new', version: '3.6', tests: 1 })
    expect(response.body.rows[0]).toMatchObject({
      workflow: 'shared-test', change: 'higher', passRateChange: 0.5,
      baseline: { executions: 4, passed: 1, failed: 3, passRate: 0.25, latest: { execution_id: '3.5-latest' } },
      target: { executions: 4, passed: 3, failed: 1, passRate: 0.75, latest: { execution_id: '3.6-latest' }, productBugs: [] }
    })
    expect(bugQueries).toHaveLength(2)
    expect(bugQueries[0].bool.filter).toContainEqual({ terms: { run_id: ['run-old'] } })
    expect(bugQueries[1].bool.filter).toContainEqual({ terms: { run_id: ['run-new'] } })
  })

  it('treats errors as unsuccessful without collapsing them into failed verdicts', () => {
    expect(runFilters({ verdict: 'ERROR' }).bool.filter)
      .toContainEqual({ term: { verdict: 'ERROR' } })
    expect(runFilters({ verdict: 'UNSUCCESSFUL' }).bool.filter)
      .toContainEqual({ terms: { verdict: ['FAIL', 'ERROR'] } })
  })

  it('groups test runs by explicit suite and invocation', async () => {
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${BUGS_INDEX}/`)) return Promise.resolve(jsonResponse({ hits: { hits: [] } }))
      expect(body.aggs.suite_runs.composite.sources).toEqual([
        { suite: { terms: { field: 'telemetry_suite' } } },
        { invocation: { terms: { field: 'invocation_id' } } }
      ])
      return Promise.resolve(jsonResponse({ aggregations: { suite_runs: { buckets: [{
        key: { suite: 'productization', invocation: 'invocation-1' }, doc_count: 3,
        pass_rate: { value: 2 / 3 }, passed: { doc_count: 2 }, failed: { doc_count: 1 }, errors: { doc_count: 0 },
        duration: { value: 180 }, duration_count: { value: 3 },
        latest: { hits: { hits: [{ _source: {
          timestamp: '2026-09-15T10:00:00Z', rhoai_version: '3.6',
          rhods_operator_digest: 'abcdef0123456789'
        } }] } }
      }] } } }))
    }))
    const routes = register()
    const response = makeResponse()
    await routes['/test-suites'].at(-1)({ query: { suite: 'productization', latest: 'true' } }, response)
    expect(response.body.rows).toEqual([expect.objectContaining({
      suite: 'productization', invocationId: 'invocation-1', tests: 3,
      passed: 2, failed: 1, passRate: 2 / 3, duration: 180, rhodsOperatorDigest: 'abcdef0123456789'
    })])
  })

  it('adds only verified RHOAI build dates to paged rows', async () => {
    const rows = [
      { key: { suite: 'release_gate', invocation: 'run-verified' }, doc_count: 1,
        latest: { hits: { hits: [{ _source: { timestamp: '2026-11-11T10:00:00Z', rhoai_version: '3.6' } }] } } },
      { key: { suite: 'release_gate', invocation: 'run-unavailable' }, doc_count: 1,
        latest: { hits: { hits: [{ _source: { timestamp: '2026-11-10T10:00:00Z', rhoai_version: '3.6' } }] } } },
      { key: { suite: 'release_gate', invocation: 'run-no-doc' }, doc_count: 1,
        latest: { hits: { hits: [{ _source: { timestamp: '2026-11-09T10:00:00Z', rhoai_version: '3.6' } }] } } }
    ]
    const requests = []
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) {
        requests.push({ url, body })
        return imageResponse([['run-verified', '2026-11-05T05:14:40Z', 'v3.7.0-ea.1'], ['run-unavailable']])
      }
      return jsonResponse({ aggregations: { suite_runs: { buckets: rows } } })
    }))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '20', includeBugs: 'false' } }, response)
    expect(response.body.rows.map(({ invocationId, rhoaiVersion, buildDate, buildDateStatus }) => ({ invocationId, rhoaiVersion, buildDate, buildDateStatus })))
      .toEqual([
        { invocationId: 'run-verified', rhoaiVersion: '3.7.0-ea.1', buildDate: '2026-11-05T05:14:40.000Z', buildDateStatus: 'verified' },
        { invocationId: 'run-unavailable', rhoaiVersion: '3.6', buildDate: null, buildDateStatus: 'unavailable' },
        { invocationId: 'run-no-doc', rhoaiVersion: '3.6', buildDate: null, buildDateStatus: null }
      ])
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toMatch(new RegExp(`/${IMAGES_INDEX}/_search$`))
    expect(requests[0].body.query).toEqual({ terms: { 'invocation_id.keyword': ['run-verified', 'run-unavailable', 'run-no-doc'] } })
    expect(requests[0].body.size).toBe(0)
    expect(requests[0].body.aggs.builds).toEqual({
      terms: { field: 'invocation_id.keyword', size: 500 },
      aggs: {
        verified: {
          filter: { term: { 'operator_image.build_date_status': 'verified' } },
          aggs: { latest: { top_hits: { size: 1,
            sort: [{ 'operator_image.build_date': { order: 'desc', missing: '_last' } }],
            _source: ['operator_image.build_date'] } } }
        },
        latestImage: {
          top_hits: {
            size: 1,
            sort: [{ 'operator_image.observed_at': { order: 'desc' } }],
            _source: ['operator_image.version']
          }
        }
      }
    })
  })

  it('uses the root invocation field when the image index maps it as keyword', async () => {
    const queries = []
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) {
        queries.push(body)
        return imageResponse([['run-1', '2026-11-05T05:14:40Z']])
      }
      return jsonResponse({ aggregations: { suite_runs: { buckets: [
        { key: { suite: 'release_gate', invocation: 'run-1' }, latest: { hits: { hits: [] } } }
      ] } } })
    }))
    const response = makeResponse()
    await register({}, 'keyword')['/test-suites'].at(-1)({ query: { pageSize: '20' } }, response)
    expect(response.statusCode).toBe(200)
    expect(response.body.rows[0].buildDate).toBe('2026-11-05T05:14:40.000Z')
    expect(queries[0].query).toEqual({ terms: { invocation_id: ['run-1'] } })
    expect(queries[0].aggs.builds.terms.field).toBe('invocation_id')
  })

  it.each([
    ['v3.7.0-ea.1', '3.7.0-ea.1'],
    ['3.7.0-ea.1', '3.7.0-ea.1'],
    ['  v3.7.0-ea.1  ', '3.7.0-ea.1'],
    ['', '3.4'],
    ['   ', '3.4'],
    [null, '3.4'],
    [undefined, '3.4'],
    [37, '3.4'],
    ['v', '3.4']
  ])('resolves image version %j without requiring a verified build date', async (version, expected) => {
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) return imageResponse([['run-1', undefined, version]])
      return jsonResponse({ aggregations: { suite_runs: { buckets: [{
        key: { suite: 'release_gate', invocation: 'run-1' }, doc_count: 1,
        latest: { hits: { hits: [{ _source: { timestamp: '2026-11-11T10:00:00Z', rhoai_version: '3.4' } }] } }
      }] } } })
    }))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '20' } }, response)
    expect(response.body.rows).toEqual([expect.objectContaining({
      invocationId: 'run-1', rhoaiVersion: expected, buildDate: null, buildDateStatus: 'unavailable'
    })])
  })

  it('filters and sorts recent runs using image versions while preserving legacy versions', async () => {
    const rows = [
      ['run-image', '3.4'], ['run-current', '3.6.0'], ['run-legacy', '3.5.0']
    ].map(([invocation, version]) => ({
      key: { suite: 'release_gate', invocation }, doc_count: 1,
      latest: { hits: { hits: [{ _source: { timestamp: '2026-11-11T10:00:00Z', rhoai_version: version } }] } }
    }))
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) return imageResponse([
        ['run-image', undefined, 'v3.7.0-ea.1'], ['run-current', undefined, '3.6.0']
      ])
      return jsonResponse({ aggregations: { suite_runs: { buckets: rows } } })
    }))
    const routes = register()
    const sorted = makeResponse()
    await routes['/test-suites'].at(-1)({ query: { pageSize: '20', sortField: 'version', sortDir: 'asc' } }, sorted)
    expect(sorted.body.rows.map(row => row.invocationId)).toEqual(['run-legacy', 'run-current', 'run-image'])
    expect(sorted.body.options.versions).toContain('3.7.0-ea.1')
    expect(sorted.body.options.versions).not.toContain('3.4')
    const filtered = makeResponse()
    await routes['/test-suites'].at(-1)({ query: { pageSize: '20', version: '3.7.0-ea.1' } }, filtered)
    expect(filtered.body.rows.map(row => row.invocationId)).toEqual(['run-image'])
  })

  it('sorts the complete row set by RHOAI build date and keeps missing values last', async () => {
    const rows = ['oldest', 'missing', 'newest'].map((name, index) => ({
      key: { suite: 'release_gate', invocation: `run-${name}` }, doc_count: 1,
      latest: { hits: { hits: [{ _source: { timestamp: new Date(Date.UTC(2026, 10, index + 1)).toISOString(), rhoai_version: '3.6' } }] } }
    }))
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) {
        return imageResponse([['run-oldest', '2026-07-03T09:28:12Z'], ['run-newest', '2026-11-05T05:14:40Z']])
      }
      return jsonResponse({ aggregations: { suite_runs: { buckets: rows } } })
    }))
    const routes = register()
    const desc = makeResponse()
    await routes['/test-suites'].at(-1)({ query: { pageSize: '3', includeBugs: 'false', sortField: 'buildDate', sortDir: 'desc' } }, desc)
    expect(desc.body.rows.map(row => row.invocationId)).toEqual(['run-newest', 'run-oldest', 'run-missing'])
    const asc = makeResponse()
    await routes['/test-suites'].at(-1)({ query: { pageSize: '3', includeBugs: 'false', sortField: 'buildDate', sortDir: 'asc' } }, asc)
    expect(asc.body.rows.map(row => row.invocationId)).toEqual(['run-oldest', 'run-newest', 'run-missing'])
  })

  it.each([10_001, 65_537])('bounds image queries for %i invocations before global sorting', async count => {
    let imageQueries = 0
    const last = `run-${count - 1}`
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) {
        imageQueries++
        expect(body.query.terms['invocation_id.keyword'].length).toBeLessThanOrEqual(500)
        expect(body.size).toBe(0)
        expect(body.aggs.builds.terms.size).toBe(500)
        return imageResponse(body.query.terms['invocation_id.keyword'].includes(last) ? [[last, '2026-11-05T05:14:40Z']] : [])
      }
      const offset = Number(body.aggs.suite_runs.composite.after?.invocation || 0)
      const end = Math.min(offset + 500, count)
      return jsonResponse({ aggregations: { suite_runs: {
        buckets: Array.from({ length: end - offset }, (_, index) => ({ key: { suite: 's', invocation: `run-${offset + index}` },
          latest: { hits: { hits: [{ _source: { timestamp: '2026-11-11T00:00:00Z' } }] } } })),
        ...(end < count ? { after_key: { suite: 's', invocation: String(end) } } : {})
      } } })
    }))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '1', sortField: 'buildDate' } }, response)
    expect(response.statusCode).toBe(200)
    expect(response.body.total).toBe(count)
    expect(response.body.rows[0].invocationId).toBe(last)
    expect(imageQueries).toBe(Math.ceil(count / 500))
  })

  it('uses grouped verified hits so duplicate documents cannot crowd out another invocation', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) {
        expect(body.aggs.builds.terms).toEqual({ field: 'invocation_id.keyword', size: 500 })
        expect(body.aggs.builds.aggs.verified.filter).toEqual({ term: { 'operator_image.build_date_status': 'verified' } })
        expect(body.aggs.builds.aggs.verified.aggs.latest.top_hits.sort)
          .toEqual([{ 'operator_image.build_date': { order: 'desc', missing: '_last' } }])
        return jsonResponse({ hits: { total: { value: 4 } }, aggregations: { builds: { buckets: [
          { key: 'a', doc_count: 3, verified: { latest: { hits: { hits: [{ _id: 'b',
            _source: { operator_image: { build_date: '2026-11-06T05:14:40Z' } } }] } } } },
          { key: 'b', doc_count: 1, verified: { latest: { hits: { hits: [{ _id: 'a',
            _source: { operator_image: { build_date: '2026-11-05T05:14:40Z' } } }] } } } }
        ] } } })
      }
      return jsonResponse({ aggregations: { suite_runs: { buckets: ['a', 'b'].map(invocation => ({
        key: { suite: 's', invocation }, latest: { hits: { hits: [] } }
      })) } } })
    }))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '20', sortField: 'buildDate' } }, response)
    expect(response.body.rows.map(row => [row.invocationId, row.buildDate])).toEqual([
      ['a', '2026-11-06T05:14:40.000Z'], ['b', '2026-11-05T05:14:40.000Z']
    ])
  })

  it.each([
    ['2026-02-30T05:14:40Z', null], ['2026-11-05T05:14:40', null], ['not-a-date', null],
    ['2026-11-05', null], ['2026-11-05T24:00:00Z', null], [undefined, null],
    ['2024-02-29T23:30:00-02:00', '2024-03-01T01:30:00.000Z'],
    ['2026-11-05T07:14:40.123456+02:00', '2026-11-05T05:14:40.123Z']
  ])('validates build calendar dates and explicit timezones: %s', async (date, expected) => {
    vi.stubGlobal('fetch', vi.fn(async (url, options) => isImagesQuery(url, JSON.parse(options.body))
      ? imageResponse([['run', date]]) : jsonResponse({ aggregations: { suite_runs: { buckets: [
        { key: { suite: 's', invocation: 'run' }, latest: { hits: { hits: [] } } }
      ] } } })))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '20' } }, response)
    expect(response.body.rows[0]).toMatchObject({ buildDate: expected, buildDateStatus: expected ? 'verified' : 'unavailable' })
  })

  it('caches build metadata with run groups until refresh or expiry, preserving next-page membership', async () => {
    let now = 1000, scans = 0, images = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    stubFetchWithoutAnnouncements(vi.fn(async (url, options) => {
      if (isImagesQuery(url, JSON.parse(options.body))) {
        images++
        return imageResponse([['a', '2026-11-05T00:00:00Z'], ['b', ...(images > 1 ? ['2026-11-06T00:00:00Z'] : [])]])
      }
      scans++
      return jsonResponse({ aggregations: { suite_runs: { buckets: ['a', 'b'].map(invocation => ({
        key: { suite: 's', invocation }, latest: { hits: { hits: [] } }
      })) } } })
    }))
    const route = register()['/test-suites'].at(-1), first = makeResponse(), next = makeResponse()
    const query = { pageSize: '1', sortField: 'buildDate' }
    await route({ query }, first)
    await route({ query: { ...query, cursor: first.body.nextCursor } }, next)
    expect(next.body.rows[0]).toMatchObject({ invocationId: 'b', buildDate: null })
    expect([scans, images]).toEqual([1, 1])
    const refreshed = makeResponse()
    await route({ query: { ...query, refresh: 'true' } }, refreshed)
    expect(refreshed.body.rows[0].invocationId).toBe('b')
    expect([scans, images]).toEqual([2, 2])
    now += 10_001
    await route({ query }, makeResponse())
    expect([scans, images]).toEqual([3, 3])
  })

  it('returns a restart response when an image version changes after cache expiry', async () => {
    let now = 1000, imageVersion = null
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    stubFetchWithoutAnnouncements(vi.fn(async (url, options) => {
      if (isImagesQuery(url, JSON.parse(options.body))) return imageResponse(
        imageVersion ? [['b', undefined, imageVersion]] : [])
      return jsonResponse({ aggregations: { suite_runs: { buckets: [['a', '3.5.0'], ['b', '3.6.0']].map(([invocation, rhoai_version]) => ({
        key: { suite: 's', invocation }, latest: { hits: { hits: [{ _source: { rhoai_version } }] } }
      })) } } })
    }))
    const route = register()['/test-suites'].at(-1), first = makeResponse(), cached = makeResponse()
    const query = { pageSize: '1', sortField: 'version', sortDir: 'asc' }
    await route({ query }, first)
    imageVersion = 'v3.4.0'
    const next = { ...query, cursor: first.body.nextCursor }
    await route({ query: next }, cached)
    expect(cached.body.rows[0].invocationId).toBe('b')
    now += 10_001
    const stale = makeResponse()
    await route({ query: next }, stale)
    expect(stale.statusCode).toBe(409)
    expect(stale.body).toMatchObject({ code: 'STALE_CURSOR', error: expect.stringContaining('first page') })
    const restarted = makeResponse()
    await route({ query }, restarted)
    expect(restarted.body.rows[0]).toMatchObject({ invocationId: 'b', rhoaiVersion: '3.4.0' })
  })

  it('stops image batches after disconnect and does not cache incomplete enrichment', async () => {
    const response = makeResponse()
    let images = 0, scans = 0
    stubFetchWithoutAnnouncements(vi.fn(async (url, options) => {
      if (isImagesQuery(url, JSON.parse(options.body))) {
        if (++images === 1) response.emit('close')
        return imageResponse()
      }
      scans++
      return jsonResponse({ aggregations: { suite_runs: { buckets: Array.from({ length: 501 }, (_, index) => ({
        key: { suite: 's', invocation: `run-${index}` }, latest: { hits: { hits: [] } }
      })) } } })
    }))
    const route = register()['/test-suites'].at(-1)
    await route({ query: { pageSize: '20', includeBugTickets: 'true' } }, response)
    expect(images).toBe(1)
    expect(response.body).toBeNull()
    expect(response.listenerCount('close')).toBe(0)
    await route({ query: { pageSize: '20' } }, makeResponse())
    expect([scans, images]).toEqual([2, 3])
  })

  it('does not cache a failed image lookup', async () => {
    let images = 0, scans = 0
    stubFetchWithoutAnnouncements(vi.fn(async (url, options) => {
      if (isImagesQuery(url, JSON.parse(options.body))) {
        if (++images === 1) throw new Error('image lookup failed')
        return imageResponse()
      }
      scans++
      return jsonResponse({ aggregations: { suite_runs: { buckets: [
        { key: { suite: 's', invocation: 'run' }, latest: { hits: { hits: [] } } }
      ] } } })
    }))
    const route = register()['/test-suites'].at(-1), failed = makeResponse(), retry = makeResponse()
    await route({ query: { pageSize: '20' } }, failed)
    expect(failed.statusCode).toBe(503)
    await route({ query: { pageSize: '20' } }, retry)
    expect(retry.statusCode).toBe(200)
    expect([scans, images]).toEqual([2, 2])
  })

  it('keeps newer enriched metadata cached when an older image query finishes later', async () => {
    const pending = []
    stubFetchWithoutAnnouncements(vi.fn(async (url, options) => isImagesQuery(url, JSON.parse(options.body))
      ? new Promise(resolve => pending.push(resolve))
      : jsonResponse({ aggregations: { suite_runs: { buckets: [
        { key: { suite: 's', invocation: 'run' }, latest: { hits: { hits: [] } } }
      ] } } })))
    const route = register()['/test-suites'].at(-1)
    const older = route({ query: { pageSize: '20' } }, makeResponse())
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    const newer = route({ query: { pageSize: '20', refresh: 'true' } }, makeResponse())
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    pending[1](imageResponse([['run', '2026-11-06T00:00:00Z']]))
    await newer
    pending[0](imageResponse([['run', '2026-11-05T00:00:00Z']]))
    await older
    const cached = makeResponse()
    await route({ query: { pageSize: '20' } }, cached)
    expect(cached.body.rows[0].buildDate).toBe('2026-11-06T00:00:00.000Z')
    expect(pending).toHaveLength(2)
  })

  it('paginates and filters complete run groups across composite pages without loading bugs', async () => {
    const all = Array.from({ length: 45 }, (_, index) => ({
      key: { suite: 'release_gate', invocation: `run-${index}` }, doc_count: 2,
      latest: { hits: { hits: [{ _source: { timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString(), rhoai_version: index === 0 ? '3.0' : '3.6' } }] } }
    }))
    const requests = []
    stubFetchWithoutAnnouncements(vi.fn(async (url, options) => {
      const body = JSON.parse(options.body)
      if (isImagesQuery(url, body)) {
        return imageResponse(body.query.terms['invocation_id.keyword'].map(id => [id, '2026-11-05T05:14:40Z']))
      }
      requests.push(body)
      return jsonResponse({ aggregations: { suite_runs: body.aggs.suite_runs.composite.after
        ? { buckets: all.slice(25) }
        : { buckets: all.slice(0, 25), after_key: { suite: 'release_gate', invocation: 'run-24' } } } })
    }))
    const route = register()['/test-suites'].at(-1)
    const first = makeResponse()
    await route({ query: { pageSize: '20', includeBugs: 'false' } }, first)
    expect(first.body).toMatchObject({ total: 45, start: 1, end: 20, previousCursor: null })
    expect(first.body.rows[0].invocationId).toBe('run-44')
    const next = makeResponse()
    await route({ query: { pageSize: '20', includeBugs: 'false', cursor: first.body.nextCursor } }, next)
    expect(next.body).toMatchObject({ start: 21, end: 40 })
    const old = makeResponse()
    await route({ query: { pageSize: '20', version: '3.0', includeBugs: 'false' } }, old)
    expect(old.body.rows.map(row => row.invocationId)).toEqual(['run-0'])
    expect(requests).toHaveLength(2) // Page and filter changes reuse the complete metadata snapshot.
    expect(requests.every(body => Object.keys(body.aggs.suite_runs.aggs).join() === 'latest')).toBe(true)
    expect(requests.at(-1).query.bool.filter).not.toContainEqual({ term: { rhoai_version: '3.0' } })
  })

  it('expires metadata after 10 seconds, bypasses it on refresh, and isolates connections', async () => {
    let now = 1000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const fetch = vi.fn(async url => url.includes(`/${SUITE_RUNS_INDEX}/`)
      ? jsonResponse({ hits: { hits: [] } })
      : jsonResponse({ aggregations: { suite_runs: { buckets: [] } } }))
    vi.stubGlobal('fetch', fetch)
    const route = register()['/test-suites'].at(-1)
    const read = query => route({ query: { pageSize: '20', ...query } }, makeResponse())
    await read({})
    await read({ version: '3.6' })
    expect(fetch).toHaveBeenCalledTimes(2)
    await read({ refresh: 'true' })
    expect(fetch).toHaveBeenCalledTimes(4)
    now += 10_001
    await read({})
    expect(fetch).toHaveBeenCalledTimes(6)
    process.env.WORKFLOW_VALIDATION_OPENSEARCH_URL = 'https://changed.example'
    await read({})
    expect(fetch).toHaveBeenCalledTimes(8)
    expect(fetch.mock.lastCall[0]).toMatch(/^https:\/\/changed.example\//)
    await route({ query: { includeBugs: 'false' } }, makeResponse())
    await route({ query: { includeBugs: 'false' } }, makeResponse())
    expect(fetch).toHaveBeenCalledTimes(10) // Legacy callers remain uncached.
  })

  it('keeps newer refresh results cached when an older scan finishes later', async () => {
    const pending = []
    const fetch = vi.fn((url, options) => isImagesQuery(url, JSON.parse(options.body))
      ? Promise.resolve(jsonResponse({ hits: { hits: [] } }))
      : new Promise(resolve => pending.push(resolve)))
    stubFetchWithoutAnnouncements(fetch)
    const route = register()['/test-suites'].at(-1)
    const older = route({ query: { pageSize: '20' } }, makeResponse())
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    const refreshed = makeResponse()
    const newer = route({ query: { pageSize: '20', refresh: 'true' } }, refreshed)
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    pending[1](jsonResponse({ aggregations: { suite_runs: { buckets: [{
      key: { suite: 'release_gate', invocation: 'new-run' },
      latest: { hits: { hits: [{ _source: { timestamp: '2026-01-01T00:00:00Z' } }] } }
    }] } } }))
    await newer
    expect(refreshed.body.rows[0].invocationId).toBe('new-run')
    pending[0](jsonResponse({ aggregations: { suite_runs: { buckets: [] } } }))
    await older
    const cached = makeResponse()
    await route({ query: { pageSize: '20' } }, cached)
    expect(cached.body.rows[0].invocationId).toBe('new-run')
    expect(fetch.mock.calls.filter(([url, options]) => !isImagesQuery(url, JSON.parse(options.body)))).toHaveLength(2)
  })

  it('stops a disconnected composite scan and never caches its partial rows', async () => {
    const response = makeResponse()
    const fetch = vi.fn().mockImplementationOnce(async () => {
      response.emit('close')
      return jsonResponse({ aggregations: { suite_runs: { buckets: [], after_key: { suite: 's', invocation: 'i' } } } })
    }).mockImplementation(async () => jsonResponse({ aggregations: { suite_runs: { buckets: [] } } }))
    vi.stubGlobal('fetch', fetch)
    const route = register()['/test-suites'].at(-1)
    await route({ query: { pageSize: '20' } }, response)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(response.body).toBeNull()
    expect(response.listenerCount('close')).toBe(0)
    const connected = makeResponse()
    await route({ query: { pageSize: '20' } }, connected)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(connected.body.total).toBe(0)
  })

  it('does not start a search after an early disconnect or cache a failed search', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('network failed'))
      .mockImplementation(async () => jsonResponse({ aggregations: { suite_runs: { buckets: [] } } }))
    vi.stubGlobal('fetch', fetch)
    const route = register()['/test-suites'].at(-1)
    const closed = makeResponse()
    const pending = route({ query: { pageSize: '20' } }, closed)
    closed.emit('close')
    await pending
    expect(fetch).not.toHaveBeenCalled()
    const failed = makeResponse()
    await route({ query: { pageSize: '20' } }, failed)
    expect(failed.statusCode).toBe(503)
    const retry = makeResponse()
    await route({ query: { pageSize: '20' } }, retry)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(retry.body.total).toBe(0)
  })

  it('rejects invalid recent-run pagination before querying OpenSearch', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { pageSize: '20', sortDir: 'wrong' } }, response)
    expect(response.statusCode).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('selects the newest 20 run groups across all composite pages without loading bugs', async () => {
    const buckets = Array.from({ length: 25 }, (_, i) => ({
      key: { suite: i % 2 ? 'release_gate' : 'exploratory_specs', invocation: `run-${i}` },
      doc_count: 1,
      latest: { hits: { hits: [{ _source: { timestamp: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), rhoai_version: '3.6' } }] } }
    }))
    const request = vi.fn((url, options) => {
      expect(url).toContain(`/${RUNS_INDEX}/`)
      const body = JSON.parse(options.body)
      expect(body.query.bool.filter).toEqual([
        { exists: { field: 'telemetry_suite' } }, { exists: { field: 'invocation_id' } }
      ])
      const after = body.aggs.suite_runs.composite.after
      return Promise.resolve(jsonResponse({ aggregations: { suite_runs: after
        ? { buckets: buckets.slice(15) }
        : { buckets: buckets.slice(0, 15), after_key: { suite: 'release_gate', invocation: 'run-14' } }
      } }))
    })
    vi.stubGlobal('fetch', request)
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { limit: '20', includeBugs: 'false' } }, response)
    expect(request).toHaveBeenCalledTimes(2)
    expect(response.body.rows.map(row => row.invocationId)).toEqual(Array.from({ length: 20 }, (_, i) => `run-${24 - i}`))
    expect(response.body.rows.every(row => Object.keys(row).sort().join(',') === 'invocationId,rhoaiVersion,suite,timestamp')).toBe(true)
  })

  it('keeps missing metadata and orders tied or missing timestamps consistently', async () => {
    const sources = [
      ['z', '2026-01-01T12:00:00Z'], ['a', '2026-01-01T10:00:00-02:00'], ['missing', null], ['invalid', 'not-a-date']
    ]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ aggregations: { suite_runs: {
      buckets: sources.map(([invocation, timestamp]) => ({
        key: { suite: 'suite', invocation }, doc_count: 1,
        latest: { hits: { hits: [{ _source: { timestamp } }] } }
      }))
    } } })))
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { limit: '20', includeBugs: 'false' } }, response)
    expect(response.body.rows.map(row => row.invocationId)).toEqual(['a', 'z', 'invalid', 'missing'])
    expect(response.body.rows.every(row => row.rhoaiVersion === null)).toBe(true)
  })

  it.each(['0', '-1', '201', '1.5', '20junk', ''])('rejects invalid run limit %j before querying OpenSearch', async (limit) => {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const response = makeResponse()
    await register()['/test-suites'].at(-1)({ query: { limit } }, response)
    expect(response.statusCode).toBe(400)
    expect(request).not.toHaveBeenCalled()
  })

  it('returns exact tests for one test run', async () => {
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${BUGS_INDEX}/`)) return Promise.resolve(jsonResponse({ hits: { hits: [] } }))
      expect(body.query.bool.filter).toContainEqual({ term: { telemetry_suite: 'productization' } })
      expect(body.query.bool.filter).toContainEqual({ term: { invocation_id: 'invocation-1' } })
      return Promise.resolve(jsonResponse({ hits: { hits: [{
        _id: 'execution-1', _source: {
          execution_id: 'execution-1', invocation_id: 'invocation-1',
          workflow: 'test-a', verdict: 'PASS',
          timestamp: '2026-09-15T10:00:00Z', rhoai_version: '3.6', rhods_operator_digest: 'abcdef0123456789'
        }
      }] } }))
    }))
    const routes = register()
    const response = makeResponse()
    await routes['/test-suites/:suite/:invocationId'].at(-1)({ params: { suite: 'productization', invocationId: 'invocation-1' } }, response)
    expect(response.body.summary).toMatchObject({ tests: 1, passed: 1, failed: 0, errors: 0, passRate: 1 })
    expect(response.body.tests[0]).toMatchObject({ execution_id: 'execution-1', productBugs: [] })
  })

  it('returns every test and separates new from known product bugs for a test run', async () => {
    const rootCauseQueries = []
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (url.includes(`/${RUNS_INDEX}/`) && body._source?.includes('execution_id')) {
        const dashboardShape = body._source.includes('tasks_passed')
        return Promise.resolve(jsonResponse({ hits: { hits: dashboardShape ? [{
          _id: 'execution-a', _source: { execution_id: 'execution-a', invocation_id: 'invocation-1', workflow: 'test-a', verdict: 'PASS' }, sort: ['2026-09-16', 'execution-a']
        }, {
          _id: 'execution-b', _source: { execution_id: 'execution-b', invocation_id: 'invocation-1', workflow: 'test-b', verdict: 'FAIL' }, sort: ['2026-09-16', 'execution-b']
        }] : [{
          _source: { execution_id: 'execution-a', invocation_id: 'invocation-1', workflow: 'test-a' }, sort: ['2026-09-16', 'execution-a']
        }, {
          _source: { execution_id: 'execution-b', invocation_id: 'invocation-1', workflow: 'test-b' }, sort: ['2026-09-16', 'execution-b']
        }] } }))
      }
      if (url.includes(`/${RUNS_INDEX}/`)) return Promise.resolve(jsonResponse({ aggregations: {} }))
      if (url.includes(`/${BUGS_INDEX}/`)) rootCauseQueries.push(body.query)
      if (body.size === 0) return Promise.resolve(jsonResponse({ aggregations: {} }))
      return Promise.resolve(jsonResponse({ hits: { hits: [{
        _id: 'new-bug', _source: { root_cause_id: 'new-bug', run_id: 'invocation-1', workflow: 'test-a', category: 'PRODUCT_BUG', opened: true, bug_key: 'RHOAIENG-1' }, sort: ['2026-09-16', 'new-bug']
      }, {
        _id: 'known-bug', _source: { root_cause_id: 'known-bug', run_id: 'invocation-1', workflow: 'test-b', category: 'PRODUCT_BUG', opened: false, action: 'EXISTING', bug_key: 'RHOAIENG-2' }, sort: ['2026-09-16', 'known-bug']
      }, {
        _id: 'ux-defect', _source: { root_cause_id: 'ux-defect', run_id: 'invocation-1', workflow: 'test-a', category: 'UX_DEFECT', opened: true, action: 'FILED', bug_key: 'RHOAIENG-3' }, sort: ['2026-09-16', 'ux-defect']
      }, {
        _id: 'rfe', _source: { root_cause_id: 'rfe', run_id: 'invocation-1', workflow: 'test-a', category: 'FEATURE_REQUEST', opened: true, action: 'FILED', bug_key: 'RHAIRFE-123' }, sort: ['2026-09-16', 'rfe']
      }] } }))
    }))
    const routes = register()
    const response = makeResponse()
    await routes['/charts'].at(-1)({ query: {
      version: '3.6', testSuite: 'productization', invocationId: 'invocation-1'
    } }, response)

    expect(response.body.tests).toHaveLength(2)
    expect(response.body.tests[0].productBugs).toEqual(expect.arrayContaining([
      expect.objectContaining({ bug_key: 'RHOAIENG-1', category: 'PRODUCT_BUG' }),
      expect.objectContaining({ bug_key: 'RHOAIENG-3', category: 'UX_DEFECT' }),
      expect.objectContaining({ bug_key: 'RHAIRFE-123', category: 'FEATURE_REQUEST' })
    ]))
    expect(response.body.newProductBugs).toEqual(expect.arrayContaining([
      expect.objectContaining({ bug_key: 'RHOAIENG-1', category: 'PRODUCT_BUG' }),
      expect.objectContaining({ bug_key: 'RHOAIENG-3', category: 'UX_DEFECT' }),
      expect.objectContaining({ bug_key: 'RHAIRFE-123', category: 'FEATURE_REQUEST' })
    ]))
    expect(response.body.knownProductBugs).toEqual([expect.objectContaining({ bug_key: 'RHOAIENG-2' })])
    expect(response.body).not.toHaveProperty('failedTests')
    expect(response.body).not.toHaveProperty('recentTests')
    expect(rootCauseQueries.length).toBeGreaterThan(0)
    expect(rootCauseQueries.every((query) => !JSON.stringify(query).includes('telemetry_suite'))).toBe(true)
    expect(rootCauseQueries.some((query) => JSON.stringify(query).includes('invocation-1'))).toBe(true)
    expect(rootCauseQueries.some((query) => JSON.stringify(query).includes('ENVIRONMENT'))).toBe(true)
    expect(rootCauseQueries.some((query) => JSON.stringify(query).includes('CREDENTIAL_EXPOSURE'))).toBe(true)
    expect(rootCauseQueries.some((query) => JSON.stringify(query).includes('MISSING_PRECONDITION'))).toBe(true)
    expect(rootCauseQueries.some((query) => JSON.stringify(query).includes('AUTOMATION_BUG'))).toBe(true)
    expect(rootCauseQueries.every((query) => !JSON.stringify(query).includes('PRODUCT_BUG'))).toBe(true)
    expect(rootCauseQueries.every((query) => !JSON.stringify(query).includes('UX_DEFECT'))).toBe(true)
    expect(rootCauseQueries.every((query) => JSON.stringify(query).includes('bug_key'))).toBe(true)
  })

  it('requires charts to be scoped to one concrete test run', async () => {
    const routes = register()
    const response = makeResponse()
    await routes['/charts'].at(-1)({ query: { testSuite: 'release-gate' } }, response)
    expect(response.statusCode).toBe(400)
    expect(response.body.error).toMatch(/test suite and test run/i)
  })

  it('deduplicates infrastructure cost by invocation_id with a legacy run_id fallback', async () => {
    const bodies = []
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      bodies.push(JSON.parse(options.body))
      return Promise.resolve(jsonResponse({ aggregations: {} }))
    }))
    const routes = register()
    const response = makeResponse()

    await routes['/overview'].at(-1)({ query: {} }, response)

    const infraQueries = bodies.filter((body) => body.aggs?.runs?.composite)
    expect(infraQueries).toHaveLength(2)
    expect(infraQueries[0].aggs.runs.composite.sources)
      .toEqual([{ correlationId: { terms: { field: 'invocation_id' } } }])
    expect(infraQueries[1].aggs.runs.composite.sources)
      .toEqual([{ correlationId: { terms: { field: 'run_id' } } }])
    expect(JSON.stringify(infraQueries[1].query)).toContain('must_not')
    expect(infraQueries.every((body) => body.aggs.runs.aggs.infraCost.max.field === 'infra_cost_usd')).toBe(true)
    expect(JSON.stringify(bodies)).not.toMatch(/run_key|test_name|spec_path|artifact_dir|playwright_project/)
  })

  it('uses opaque search-after cursors and rejects malformed cursors', async () => {
    const requests = []
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      requests.push(body)
      return Promise.resolve(jsonResponse({
        hits: { total: { value: 3 }, hits: [
          { _id: 'a', sort: [100, 'a'], _source: { execution_id: 'a' } },
          { _id: 'b', sort: [90, 'b'], _source: { execution_id: 'b' } }
        ] }
      }))
    }))
    const routes = register()
    const first = makeResponse()
    await routes['/runs'].at(-1)({ query: { size: '1' } }, first)
    expect(first.body.runs).toHaveLength(1)
    expect(first.body.nextCursor).toBeTruthy()
    expect(requests[0]).not.toHaveProperty('from')
    expect(requests[0].sort[0]).toEqual({ timestamp: { order: 'desc', missing: '_last' } })

    const second = makeResponse()
    await routes['/runs'].at(-1)({ query: { size: '1', cursor: first.body.nextCursor } }, second)
    expect(requests[1].search_after).toEqual([100, 'a'])

    const sorted = makeResponse()
    await routes['/runs'].at(-1)({ query: { size: '1', sortBy: 'workflow', sortDir: 'asc' } }, sorted)
    expect(requests[2].sort[0]).toEqual({ workflow: { order: 'asc', missing: '_last' } })

    await routes['/runs'].at(-1)({ query: { size: '-10' } }, makeResponse())
    expect(requests[3].size).toBe(2)
    await routes['/runs'].at(-1)({ query: { size: '10000' } }, makeResponse())
    expect(requests[4].size).toBe(201)

    const invalid = makeResponse()
    await routes['/runs'].at(-1)({ query: { cursor: 'not-a-cursor' } }, invalid)
    expect(invalid.statusCode).toBe(400)
  })

  it('clamps bug page sizes to the supported range', async () => {
    const requests = []
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      requests.push(JSON.parse(options.body))
      return Promise.resolve(jsonResponse({ hits: { total: { value: 0 }, hits: [] }, aggregations: {} }))
    }))
    const routes = register()
    await routes['/bugs'].at(-1)({ query: { size: '-1' } }, makeResponse())
    await routes['/bugs'].at(-1)({ query: { size: '10000' } }, makeResponse())
    expect(requests.map((body) => body.size)).toEqual([2, 201])
  })

  it('returns null for incomplete optional aggregate metrics', async () => {
    vi.stubGlobal('fetch', vi.fn((url, options) => {
      const body = JSON.parse(options.body)
      if (body.aggs?.runs?.composite) {
        return Promise.resolve(jsonResponse({ aggregations: { runs: { buckets: [] } } }))
      }
      if (body.aggs?.values && body.aggs?.linkable) {
        return Promise.resolve(jsonResponse({ aggregations: {
          values: { value: 0 }, linkable: { values: { value: 0 } }
        } }))
      }
      if (url.includes(`/${RUNS_INDEX}/`)) {
        return Promise.resolve(jsonResponse({ aggregations: {
          runs: { value: 2 }, pass_rate: { value: null }, passed: { doc_count: 0 }, failed: { doc_count: 0 },
          tasks_total: { value: 4 }, tasks_total_count: { value: 1 },
          tasks_passed: { value: 3 }, tasks_passed_count: { value: 1 },
          tasks_failed: { value: 1 }, tasks_failed_count: { value: 1 },
          ai_cost: { value: 2 }, ai_cost_count: { value: 1 },
          avg_duration: { value: null }, turns: { value: 5 }, turns_count: { value: 1 },
          suite_duration: { value: 60 }, suite_duration_count: { value: 2 },
          latest_metadata: { hits: { hits: [{ _source: {
            rhoai_version: '3.6.0-ea.1', rhods_operator_digest: 'abcdef0123456789'
          } }] } }
        } }))
      }
      return Promise.resolve(jsonResponse({ aggregations: {} }))
    }))
    const response = makeResponse()
    await register()['/overview'].at(-1)({ query: {} }, response)
    expect(response.body.runs).toMatchObject({
      total: 2, tasksTotal: null, tasksPassed: null, tasksFailed: null,
      aiCost: null, infraCost: null, avgDuration: null, turns: null,
      suiteDuration: 60, version: '3.6.0-ea.1', rhodsOperatorDigest: 'abcdef0123456789'
    })
  })
})
