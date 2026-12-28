/** Read-only OpenSearch client for workflow-validation telemetry. */

const { fetch: undiciFetch, ProxyAgent } = require('undici');
const { DEFAULT_URL, validateHttpUrl } = require('./config');
const DEFAULT_TIMEOUT_MS = 15_000;
const RUNS_INDEX = 'workflow-executions';
const TASKS_INDEX = 'workflow-task-executions';
const BUGS_INDEX = 'workflow-root-causes';
const CATALOG_INDEX = 'workflow-catalog';
const CATALOG_SNAPSHOTS_INDEX = 'workflow-catalog-snapshots';
const IMAGES_INDEX = 'workflow-execution-images';
const SUITE_RUNS_INDEX = 'workflow-suite-runs';

/** Read all hits in a stable sort order, rejecting incomplete results. */
async function readAll(search, index, body, isClosed) {
  const results = [];
  let after;
  do {
    if (isClosed()) throw new Error('Request closed');
    const response = await search(index, { ...body, size: 500, ...(after ? { search_after: after } : {}) });
    if (response.timed_out || response._shards?.failed) throw new Error('Incomplete search');
    const hits = response.hits?.hits;
    if (!Array.isArray(hits)) throw new Error('Invalid search response');
    const next = hits.length === 500 ? hits.at(-1)?.sort : null;
    if (hits.length === 500 && (!Array.isArray(next) || !next.length || JSON.stringify(next) === JSON.stringify(after))) {
      throw new Error('Missing or repeated OpenSearch search cursor');
    }
    results.push(...hits.map(hit => hit._source || {}));
    after = next;
  } while (after);
  return results;
}

function getOpenSearchConfig(secrets = {}, env = process.env, settings = {}) {
  const url = validateHttpUrl(settings.url || env.WORKFLOW_VALIDATION_OPENSEARCH_URL || DEFAULT_URL,
    'WORKFLOW_VALIDATION_OPENSEARCH_URL', { required: true });
  const httpProxy = validateHttpUrl(settings.httpProxy || env.HTTP_PROXY, 'HTTP_PROXY');
  const httpsProxy = validateHttpUrl(settings.httpsProxy || env.HTTPS_PROXY, 'HTTPS_PROXY');
  const username = secrets.WORKFLOW_VALIDATION_OPENSEARCH_USERNAME || '';
  const password = secrets.WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD || '';
  const authenticationValid = Boolean(username) === Boolean(password);
  const indexPrefix = env.WORKFLOW_VALIDATION_OPENSEARCH_INDEX_PREFIX || '';
  if (indexPrefix && !/^workflow-(?:[a-z0-9]+-)+$/.test(indexPrefix)) {
    throw new Error('Invalid Workflow Validation OpenSearch index prefix');
  }
  return { url, httpProxy, httpsProxy, username, password, authenticated: !!(username && password), authenticationValid,
    ...(indexPrefix ? { indexPrefix } : {}) };
}

function createOpenSearchClient(config = {}, fetchImpl) {
  const url = String(config.url || DEFAULT_URL).replace(/\/+$/, '');
  const username = config.username || '';
  const password = config.password || '';
  const timeoutMs = config.timeoutMs || DEFAULT_TIMEOUT_MS;
  const proxyUrl = url.startsWith('https:') ? config.httpsProxy : config.httpProxy;
  // This dispatcher is passed only to this client's requests. Do not set an
  // Undici global dispatcher: proxy settings must not affect other backend I/O.
  const dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
  // Keep fetch and the proxy dispatcher on the same Undici version.
  const transport = fetchImpl || (dispatcher ? undiciFetch : fetch);
  if ((username && !password) || (!username && password)) {
    throw new Error('OpenSearch username and password must be configured together');
  }

  function requestHeaders() {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (username && password) {
      headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    }
    return headers;
  }

  async function request(path, options = {}) {
    let response;
    try {
      response = await transport(`${url}${path}`, {
        ...options,
        headers: { ...requestHeaders(), ...(options.headers || {}) },
        ...(dispatcher ? { dispatcher } : {}),
        signal: options.signal || AbortSignal.timeout(timeoutMs)
      });
    } catch (err) {
      const wrapped = new Error(`Cannot reach OpenSearch: ${err.message}`);
      wrapped.code = 'OS_UNREACHABLE';
      throw wrapped;
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const wrapped = new Error(`OpenSearch request failed with ${response.status}: ${body.slice(0, 300)}`);
      wrapped.code = response.status === 401 || response.status === 403 ? 'OS_AUTH' : 'OS_ERROR';
      wrapped.status = response.status;
      throw wrapped;
    }
    return response.json();
  }

  function indexName(index) {
    if (!config.indexPrefix || index === CATALOG_SNAPSHOTS_INDEX) return index;
    return config.indexPrefix + index.slice('workflow-'.length);
  }

  const search = (index, body) => request(`/${indexName(index)}/_search`, {
    method: 'POST', body: JSON.stringify(body)
  });
  const fieldCaps = (index, fields) => request(`/${indexName(index)}/_field_caps?fields=${fields.map(encodeURIComponent).join(',')}`);

  async function status() {
    const count = async (index) => (await request(`/${indexName(index)}/_count`)).count;
    const [executions, tasks, rootCauses] = await Promise.all([
      count(RUNS_INDEX), count(TASKS_INDEX), count(BUGS_INDEX)
    ]);
    return { executions, tasks, rootCauses };
  }

  return { search, fieldCaps, status };
}

function boolQuery(filter, must) {
  const bool = {};
  if (filter.length) bool.filter = filter;
  if (must.length) bool.must = must;
  return Object.keys(bool).length ? { bool } : { match_all: {} };
}

function timestampRange(q = {}) {
  if (!q.dateFrom && !q.dateTo) return null;
  const range = {};
  if (q.dateFrom) range.gte = q.dateFrom;
  if (q.dateTo) {
    range.lte = /^\d{4}-\d{2}-\d{2}$/.test(q.dateTo)
      ? `${q.dateTo}T23:59:59.999Z`
      : q.dateTo;
  }
  return { range: { timestamp: range } };
}

function selectedVersionFamily(value) {
  return typeof value === 'string' ? /^family:(\d{1,8}\.\d{1,8})$/.exec(value)?.[1] || '' : '';
}

function exactVersionValues(version) {
  return version === '3.6' || version === '3.6.0' ? ['3.6', '3.6.0'] : [version];
}

function versionFilter(version) {
  const family = selectedVersionFamily(version);
  if (!family) {
    const values = exactVersionValues(version);
    return values.length > 1 ? { terms: { rhoai_version: values } } : { term: { rhoai_version: version } };
  }
  const [major, minor] = family.split('.');
  const separators = '([ ._]|-)*';
  const value = `v?${major}\\.${minor}(\\.[0-9]+)?(${separators}((ea|rc|alpha|beta)${separators}[0-9]+|ga))?`;
  return { regexp: { rhoai_version: { value, case_insensitive: true } } };
}

function commonFilters(q = {}, { includeVerdict = true } = {}) {
  const filter = [];
  const must = [];
  if (q.version) filter.push(versionFilter(q.version));
  if (includeVerdict && q.verdict === 'UNSUCCESSFUL') {
    filter.push({ terms: { verdict: ['FAIL', 'ERROR'] } });
  } else if (includeVerdict && q.verdict) {
    filter.push({ term: { verdict: q.verdict } });
  }
  if (q.provider) filter.push({ term: { inference_provider: q.provider } });
  if (q.model) filter.push({ term: { model: q.model } });
  if (q.workflow) filter.push({ term: { workflow: q.workflow } });
  if (q.testSuite) filter.push({ term: { telemetry_suite: q.testSuite } });
  if (q.invocationId) filter.push({ term: { invocation_id: q.invocationId } });
  const dateFilter = timestampRange(q);
  if (dateFilter) filter.push(dateFilter);
  return { filter, must };
}

function runFilters(q = {}) {
  const { filter, must } = commonFilters(q);
  if (q.q) {
    const value = `*${String(q.q).replace(/[\\*?]/g, '\\$&')}*`;
    must.push({ bool: { should: [
      { wildcard: { workflow: { value, case_insensitive: true } } },
      { wildcard: { workflow_label: { value, case_insensitive: true } } }
    ], minimum_should_match: 1 } });
  }
  return boolQuery(filter, must);
}

function bugFilters(q = {}, jiraAliases = []) {
  const filter = [];
  const must = [];
  if (q.version) filter.push(versionFilter(q.version));
  if (q.testSuite) filter.push({ term: { telemetry_suite: q.testSuite } });
  const categories = String(q.category || '').split(',').map((value) => value.trim()).filter(Boolean);
  if (categories.length === 1) filter.push({ term: { category: categories[0] } });
  if (categories.length > 1) filter.push({ terms: { category: categories } });
  if (q.action) filter.push({ term: { action: q.action } });
  if (q.opened === 'true' || q.opened === 'false') filter.push({ term: { opened: q.opened === 'true' } });
  if (q.workflow) {
    filter.push({ bool: { should: [
      { term: { workflow: q.workflow } },
      { term: { impacted_workflows: q.workflow } }
    ], minimum_should_match: 1 } });
  }
  const dateFilter = timestampRange(q);
  if (dateFilter) filter.push(dateFilter);
  if (q.q) {
    const value = `*${String(q.q).replace(/[\\*?]/g, '\\$&')}*`;
    must.push({ bool: { should: [
      { match: { error_summary: q.q } },
      { match: { reasoning: q.q } },
      { wildcard: { bug_key: { value, case_insensitive: true } } },
      ...(jiraAliases.length ? [{ terms: { bug_key: jiraAliases } }] : []),
      { wildcard: { workflow: { value, case_insensitive: true } } },
      { wildcard: { component: { value, case_insensitive: true } } },
      { wildcard: { rhoaieng_component: { value, case_insensitive: true } } }
    ], minimum_should_match: 1 } });
  }
  return boolQuery(filter, must);
}

function taskFilters(q = {}) {
  // A workflow execution verdict is not a task status. The route layer joins
  // verdict-filtered executions to task documents through execution_id.
  const { filter, must } = commonFilters(q, { includeVerdict: false });
  if (q.q) must.push({ match: { reason: q.q } });
  return boolQuery(filter, must);
}

module.exports = {
  RUNS_INDEX, TASKS_INDEX, BUGS_INDEX, CATALOG_INDEX, CATALOG_SNAPSHOTS_INDEX, IMAGES_INDEX, SUITE_RUNS_INDEX,
  getOpenSearchConfig, createOpenSearchClient, readAll,
  runFilters, taskFilters, bugFilters, timestampRange, selectedVersionFamily, versionFilter, exactVersionValues
};
