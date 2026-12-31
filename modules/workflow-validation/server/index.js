/**
 * Workflow Validation module — server routes.
 *
 * Read-only proxy over workflow execution, task execution, and root-cause indices.
 * All heavy aggregation happens in OpenSearch; these handlers just
 * shape query bodies and project the response for the UI.
 */

const { createHash } = require('node:crypto');
const {
  RUNS_INDEX,
  TASKS_INDEX,
  BUGS_INDEX,
  CATALOG_INDEX,
  IMAGES_INDEX,
  getOpenSearchConfig,
  createOpenSearchClient,
  readAll,
  runFilters,
  bugFilters
} = require('./opensearch');
const { getEffectiveSettings, getSavedSettings, saveSettings } = require('./config');
const { createJiraClient, JIRA_HOST } = require('../../../shared/server/jira');
const { createBugTickets, isInternalJiraIssue, jiraGroupLinks } = require('./bug-tickets');
const { createJiraSummary, summarizePriority } = require('./jira-summary');
const { FBC_RUN_KEY, fbcRunKey, latestFbcObservation, exactKeyword, normalizeImageTimestamp, readFbcFragment } = require('./fbc-image');
const { taskAggregations, workflowVerdictAggregation, recoverSkipped, groupCounts, emptyExecutionCounts } = require('./run-summary');
const { readOpenPriorityBugs, readJiraIssueDecisions, jiraIssueMetadata, jiraKey, matchingJiraAliases, issueUrl } = require('./open-priority-bugs');
const { readJiraIssueGroups, occurrenceFilters, jiraFilterFields, jiraTableFilters, jiraBreakdown } = require('./jira-breakdown');
const { combineJiraIssues, sources: jiraSources } = require('./jira-issues');
const { markSuiteRuns, addCoverage, suiteRunDetail, readCiJobReferences } = require('./suite-runs');
const { registerCatalog } = require('./catalog');
const { registerInsightsReport } = require('./insights-report');
const { createCiStatusLookup } = require('./ci-status');
const { RELEASE_REGISTRY, selectReleaseDefault } = require('./release-default');
const recentRunTools = import('../lib/versions.js').then(rules => require('./recent-runs')(rules));
const RECENT_RUN_CACHE_MS = 10_000;
const JIRA_SCOPE_CACHE_MS = 10 * 60_000;
const JIRA_SCOPE_CACHE_SIZE = 8;
const pageWindowRules = import('../lib/page-window.js');
const jiraRunScopeFields = ['testSuite', 'invocationId', 'dateFrom', 'dateTo', 'fbc', 'category', 'action', 'opened',
  'workflow', 'provider', 'model', 'verdict'];
const jiraScopeFields = ['version', 'versions', 'q', 'includeInternal', 'jiraScope',
  ...jiraRunScopeFields, ...Object.keys(jiraFilterFields)];

/** Wrap an async handler so OpenSearch connectivity errors become clean HTTP responses. */
function safe(handler) {
  return async function (req, res) {
    try {
      await handler(req, res);
    } catch (err) {
      if (err.code === 'STALE_CURSOR') {
        return res.status(409).json({ error: err.message, code: err.code });
      }
      if (err.code === 'BAD_REQUEST') {
        return res.status(400).json({ error: err.message, code: err.code });
      }
      if (err.code === 'OS_UNREACHABLE') {
        return res.status(503).json({ error: err.message, code: 'OS_UNREACHABLE' });
      }
      if (err.code === 'OS_AUTH') {
        return res.status(502).json({ error: 'OpenSearch authentication failed', code: 'OS_AUTH' });
      }
      return res.status(502).json({ error: err.message || 'OpenSearch query failed' });
    }
  };
}

const bucketList = (agg) => (agg && agg.buckets ? agg.buckets : []);
const valueOrNull = (agg) => agg?.value ?? null;
const HIDDEN_ISSUE_CATEGORIES = [
  'ENVIRONMENT', 'CREDENTIAL_EXPOSURE', 'MISSING_PRECONDITION', 'AUTOMATION_BUG'
];

function decodeCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed)) throw new Error('not an array');
    return parsed;
  } catch {
    const err = new Error('Invalid pagination cursor');
    err.code = 'BAD_REQUEST';
    throw err;
  }
}

function paginationSize(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Math.min(Math.max(Number.isFinite(parsed) ? parsed : fallback, 1), 200);
}

const encodeCursor = (sort) => sort ? Buffer.from(JSON.stringify(sort)).toString('base64url') : null;

/** Reuse the verified Jira dates for a stable OpenSearch sort before paging. */
function jiraCreatedOrder({ keys, aliases, decisions, query, distinct, size, cursor }) {
  const datesByIssue = new Map();
  for (const key of keys) {
    const created = decisions.get(key)?.details?.created;
    const time = typeof created === 'string' ? Date.parse(created) : NaN;
    if (Number.isFinite(time)) datesByIssue.set(aliases.get(key) ?? key, time);
  }
  const dates = Object.fromEntries(keys.flatMap(key => {
    const time = datesByIssue.get(aliases.get(key) ?? key);
    return Number.isFinite(time) ? [[key, time]] : [];
  }));
  const snapshot = createHash('sha256').update(JSON.stringify([query, distinct, size, keys, dates, [...aliases]])).digest('hex');
  if (cursor) {
    if (cursor.length !== (distinct ? 3 : 4) || typeof cursor[0] !== 'string' || !Number.isSafeInteger(cursor[1])
      || (distinct && typeof cursor[2] !== 'string')) {
      throw Object.assign(new Error('Invalid Jira creation date cursor'), { code: 'BAD_REQUEST' });
    }
    if (cursor[0] !== snapshot) {
      throw Object.assign(new Error('Jira results changed. Reload the first page.'), { code: 'STALE_CURSOR' });
    }
  }
  const script = {
    lang: 'painless',
    source: "return doc['bug_key'].size() == 0 ? params.missing : params.dates.getOrDefault(doc['bug_key'].value, params.missing);",
    params: { dates, missing: Number.MIN_SAFE_INTEGER }
  };
  return { dates, script, snapshot };
}

function addFilter(query, clause) {
  if (!clause) return query;
  if (query.match_none) return query;
  if (query.match_all) return { bool: { filter: [clause] } };
  const bool = { ...(query.bool || {}) };
  bool.filter = [...(bool.filter || []), clause];
  return { bool };
}

function withoutHiddenIssues(query) {
  return addFilter(query, {
    bool: { must_not: [{ terms: { category: HIDDEN_ISSUE_CATEGORIES } }] }
  });
}

function visibleJiraIssues(query) {
  return addFilter(withoutHiddenIssues(query), { exists: { field: 'bug_key' } });
}

function withRunIdentity(query) {
  return addFilter(addFilter(query, { exists: { field: 'telemetry_suite' } }), { exists: { field: 'invocation_id' } });
}

/** Read complete run groups; stop between searches when the response closes.
 * Paged callers can add task counters. Legacy callers retain their aggregates.
 */
async function readSuiteRunGroups(query, search, { isClosed = () => false, metadataOnly = false, includeCounts = false } = {}) {
  const buckets = [];
  let after;
  do {
    if (isClosed()) return null;
    const response = await search(RUNS_INDEX, {
      size: 0,
      query,
      aggs: {
        suite_runs: {
          composite: {
            size: 500,
            sources: [
              { suite: { terms: { field: 'telemetry_suite' } } },
              { invocation: { terms: { field: 'invocation_id' } } }
            ],
            ...(after ? { after } : {})
          },
          aggs: {
            ...(includeCounts ? { ...taskAggregations, workflow_verdicts: workflowVerdictAggregation } : {}),
            ...(!metadataOnly ? {
              pass_rate: { avg: { field: 'passed_int' } },
              passed: { filter: { term: { verdict: 'PASS' } } },
              failed: { filter: { term: { verdict: 'FAIL' } } },
              errors: { filter: { term: { verdict: 'ERROR' } } },
              duration: { sum: { field: 'duration_s' } },
              duration_count: { value_count: { field: 'duration_s' } },
            } : {}),
            latest: { top_hits: {
              size: 1,
              sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
              _source: metadataOnly ? ['timestamp', 'rhoai_version'] : ['timestamp', 'rhoai_version', 'rhods_operator_digest', 'cluster_name']
            } }
          }
        }
      }
    });
    if (isClosed()) return null;
    if (response.timed_out || response._shards?.failed) throw new Error('Incomplete execution aggregation');
    const aggregation = response.aggregations?.suite_runs;
    const next = aggregation?.after_key;
    if (next && after && next.suite === after.suite && next.invocation === after.invocation) {
      throw new Error('Repeated OpenSearch suite run cursor');
    }
    buckets.push(...bucketList(aggregation));
    after = next;
  } while (after);

  return buckets.map((bucket) => {
    const latest = bucket.latest?.hits?.hits?.[0]?._source || {};
    return {
      suite: bucket.key.suite,
      invocationId: bucket.key.invocation,
      timestamp: latest.timestamp || null,
      ...(includeCounts ? groupCounts(bucket) : {}),
      ...(!metadataOnly ? {
        tests: bucket.doc_count,
        passed: bucket.passed?.doc_count || 0,
        failed: bucket.failed?.doc_count || 0,
        errors: bucket.errors?.doc_count || 0,
        duration: bucket.duration_count?.value === bucket.doc_count ? valueOrNull(bucket.duration) : null,
        passRate: bucket.pass_rate?.value ?? null,
      } : {}),
      rhoaiVersion: latest.rhoai_version || null,
      ...(!metadataOnly ? {
        rhodsOperatorDigest: latest.rhods_operator_digest || null,
        clusterName: latest.cluster_name || null
      } : {})
    };
  });
}

/** Read image and catalog metadata in bounded batches before sorting and paging. */
async function addImageMetadata(rows, search, { invocationField, fbcExecutionField }, isClosed = () => false) {
  const batchSize = 500;
  const subjects = fbcExecutionField
    ? Array.from(new Map(rows.map(row => [fbcRunKey(row.suite, row.invocationId), row])))
    : [...new Set(rows.map(row => row.invocationId).filter(Boolean))].map(invocationId => [null, { invocationId }]);
  const byId = new Map(), fragments = new Map();
  for (let offset = 0; offset < subjects.length; offset += batchSize) {
    if (isClosed()) return null;
    const batch = subjects.slice(offset, offset + batchSize);
    const invocations = { terms: { [invocationField]: [...new Set(batch.map(([, row]) => row.invocationId))] } };
    const builds = {
        terms: { field: invocationField, size: batchSize },
        aggs: {
          verified: {
            filter: { term: { 'operator_image.build_date_status': 'verified' } },
            aggs: { latest: { top_hits: {
              size: 1,
              sort: [{ 'operator_image.build_date': { order: 'desc', missing: '_last' } }],
              _source: ['operator_image.build_date']
            } } }
          },
          latestImage: {
            top_hits: {
              size: 1,
              sort: [{ 'operator_image.observed_at': { order: 'desc' } }],
              _source: ['operator_image.version']
            }
          }
        }
    };
    const request = { size: 0, query: invocations, aggs: { builds } };
    if (fbcExecutionField) {
      const keys = batch.map(([key]) => key);
      request.query = { bool: { should: [invocations, { terms: { [FBC_RUN_KEY]: keys } }], minimum_should_match: 1 } };
      request.aggs = {
        imageBuilds: { filter: invocations, aggs: { builds } },
        fragments: {
          terms: { field: FBC_RUN_KEY, include: keys, size: batchSize },
          aggs: { latest: latestFbcObservation(fbcExecutionField) }
        }
      };
    }
    const response = await search(IMAGES_INDEX, request);
    if (isClosed()) return null;
    if (response.timed_out || response._shards?.failed) throw new Error('Incomplete image aggregation');
    const imageBuilds = fbcExecutionField ? response.aggregations?.imageBuilds?.builds : response.aggregations?.builds;
    if (fbcExecutionField) {
      const returned = response.aggregations?.fragments;
      if (!Array.isArray(returned?.buckets) || !Array.isArray(imageBuilds?.buckets)
        || returned.sum_other_doc_count || imageBuilds.sum_other_doc_count) throw new Error('Incomplete image aggregation');
      const lookup = new Map(batch);
      for (const bucket of returned.buckets) {
        const row = lookup.get(bucket.key);
        if (row) fragments.set(bucket.key, readFbcFragment(bucket.latest?.hits?.hits?.[0], row, bucket.key));
      }
    }
    for (const bucket of bucketList(imageBuilds)) {
      const date = bucket.verified?.latest?.hits?.hits?.[0]?._source?.operator_image?.build_date;
      const rawVersion = bucket.latestImage?.hits?.hits?.[0]?._source?.operator_image?.version;
      const version = typeof rawVersion === 'string'
        ? rawVersion.trim().replace(/^v/, '') || null
        : null;

      if (!byId.has(bucket.key)) byId.set(bucket.key, { buildDate: normalizeImageTimestamp(date), version });
    }
  }
  return rows.map(row => {
    const image = byId.get(row.invocationId) || null;
    const buildDate = image?.buildDate || null;
    const imageVersion = image?.version || null;

    return {
      ...row,
      rhoaiVersion: imageVersion ?? row.rhoaiVersion,
      buildDate,
      buildDateStatus: buildDate ? 'verified' : image ? 'unavailable' : null,
      ...(fragments.size ? { fbcFragment: fragments.get(fbcRunKey(row.suite, row.invocationId)) ?? null } : {})
    };
  });
}

/** Mount read-only routes and a short-lived metadata cache for this connection. */
module.exports = function registerRoutes(router, context) {
  const { requireAuth, requireAdmin } = context;
  const lookupCiStatus = createCiStatusLookup(() => context.secrets?.WORKFLOW_VALIDATION_GITLAB_TOKEN);
  const { readFromStorage, writeToStorage } = context.storage || {};
  let cachedClient;
  let cachedSignature;
  let recentGroupsCache;
  let recentRunCountsCache;
  let recentScanSequence = 0;
  const imageFields = new WeakMap();
  let jiraClient;
  let jiraSignature;
  const jiraHost = process.env.JIRA_HOST || JIRA_HOST;
  function getJiraClient() {
    const email = context.secrets?.JIRA_EMAIL;
    const token = context.secrets?.JIRA_TOKEN;
    if (!email || !token) throw new Error('Jira credentials are unavailable');
    const signature = JSON.stringify([email, token, jiraHost]);
    if (!jiraClient || jiraSignature !== signature) {
      jiraClient = createJiraClient({ email, token, host: jiraHost });
      jiraSignature = signature;
    }
    return jiraClient;
  }
  const enrichBugTickets = createBugTickets({ getJiraClient });
  const readJiraSummary = createJiraSummary(getJiraClient);
  const combinedJiraScopes = new Map();
  let jiraScopeSequence = 0;
  let jiraRefreshGeneration = 0;

  async function getRuntimeClient() {
    const settings = await getEffectiveSettings(readFromStorage);
    const config = getOpenSearchConfig(context.secrets, process.env, settings);
    const runtime = { config, settings };
    const signature = JSON.stringify({
      url: config.url,
      httpProxy: config.httpProxy,
      httpsProxy: config.httpsProxy,
      indexPrefix: config.indexPrefix,
      authenticated: config.authenticated,
      authenticationValid: config.authenticationValid
    });
    if (!cachedClient || cachedSignature !== signature) {
      cachedClient = createOpenSearchClient(config);
      cachedSignature = signature;
    }
    runtime.client = cachedClient;
    return runtime;
  }

  const osSearch = async function(...args) {
    return (await getRuntimeClient()).client.search(...args);
  };

  registerCatalog(router, { requireAuth, safe, search: osSearch, visibleJiraIssues });
  registerInsightsReport(router, {
    requireAuth,
    readFromStorage,
    writeToStorage,
    registerRefresh: context.registerRefresh,
    demoMode: process.env.DEMO_MODE === 'true'
  });

  /** Resolve exact fields for both the legacy and the current image mapping. */
  function imageMetadataFields(client) {
    const saved = imageFields.get(client);
    if (saved && Date.now() < saved.expiresAt) return saved.pending;
    const pending = client.fieldCaps(IMAGES_INDEX, ['invocation_id', 'invocation_id.keyword',
      'execution_id', 'execution_id.keyword', FBC_RUN_KEY, 'fbc_fragment.observed_at']).then(({ fields }) => {
        const invocationField = exactKeyword(fields, 'invocation_id');
        if (!invocationField) throw new Error('Image index invocation_id must be a keyword field or have a keyword subfield');
        const key = fields?.[FBC_RUN_KEY]?.keyword;
        const observedAt = fields?.['fbc_fragment.observed_at'];
        const fbcExecutionField = key?.searchable && key.aggregatable && (!observedAt || observedAt.date?.aggregatable)
          ? exactKeyword(fields, 'execution_id') : undefined;
        return { invocationField, fbcExecutionField };
      }).catch((error) => {
        if (imageFields.get(client)?.pending === pending) imageFields.delete(client);
        throw error;
      });
    imageFields.set(client, { pending, expiresAt: Date.now() + 10_000 });
    return pending;
  }

  if (context.registerSecretValidator) {
    context.registerSecretValidator('WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD', async function() {
      try {
        await (await getRuntimeClient()).client.status();
        return { valid: true, message: 'Read-only OpenSearch indices are reachable' };
      } catch (err) {
        const message = err.code === 'OS_AUTH'
          ? 'OpenSearch rejected the read-only credentials'
          : 'OpenSearch indices are not reachable';
        return { valid: false, message };
      }
    });
  }

  if (context.registerDiagnostics) {
    context.registerDiagnostics(async function() {
      let runtime;
      try {
        const settings = await getEffectiveSettings(readFromStorage);
        const config = getOpenSearchConfig(context.secrets, process.env, settings);
        runtime = { config, settings };
        runtime = await getRuntimeClient();
        const counts = await runtime.client.status();
        return {
          status: 'ok',
          endpoint: runtime.config.url,
          endpointValid: true,
          authenticationConfigured: runtime.config.authenticated,
          authenticationValid: runtime.config.authenticationValid,
          proxy: {
            httpConfigured: Boolean(runtime.config.httpProxy),
            httpsConfigured: Boolean(runtime.config.httpsProxy),
            httpValid: true,
            httpsValid: true
          },
          indices: counts
        };
      } catch (err) {
        return {
          status: 'unavailable',
          endpoint: runtime?.config?.url || null,
          endpointValid: !/OPENSEARCH_URL/.test(err.message),
          authenticationConfigured: runtime?.config?.authenticated || false,
          authenticationValid: runtime?.config?.authenticationValid || false,
          proxy: {
            httpConfigured: Boolean(runtime?.config?.httpProxy),
            httpsConfigured: Boolean(runtime?.config?.httpsProxy),
            httpValid: !/HTTP_PROXY/.test(err.message),
            httpsValid: !/HTTPS_PROXY/.test(err.message)
          },
          errorCode: err.code || 'OS_ERROR'
        };
      }
    });
  }

  /**
   * @openapi
   * /api/modules/workflow-validation/config:
   *   get:
   *     tags: [Workflow Validation]
   *     summary: Get non-secret Workflow Validation connection settings (admin)
   *     responses:
   *       200: { description: Effective non-secret connection settings and their sources }
   */
  router.get('/config', requireAdmin, async function(req, res) {
    const [saved, effective] = await Promise.all([
      getSavedSettings(readFromStorage), getEffectiveSettings(readFromStorage)
    ]);
    res.json({
      url: effective.url,
      httpProxy: effective.httpProxy,
      httpsProxy: effective.httpsProxy,
      sources: effective.sources,
      overrides: saved
    });
  });

  /**
   * @openapi
   * /api/modules/workflow-validation/config:
   *   post:
   *     tags: [Workflow Validation]
   *     summary: Save non-secret Workflow Validation connection settings (admin)
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               url: { type: string, description: Credential-free OpenSearch HTTP(S) URL }
   *               httpProxy: { type: string, description: Credential-free HTTP proxy URL for HTTP OpenSearch requests }
   *               httpsProxy: { type: string, description: Credential-free HTTPS proxy URL for HTTPS OpenSearch requests }
   *     responses:
   *       200: { description: Settings saved }
   *       400: { description: Invalid URL or proxy value }
   */
  router.post('/config', requireAdmin, async function(req, res) {
    try {
      if (!writeToStorage) throw new Error('Configuration storage is unavailable');
      const overrides = await saveSettings(writeToStorage, req.body);
      cachedClient = null;
      cachedSignature = null;
      recentGroupsCache = null;
      recentRunCountsCache = null;
      const effective = await getEffectiveSettings(readFromStorage);
      res.json({ status: 'saved', overrides, ...effective });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  async function searchAll(index, body, pageSize = 500) {
    const hits = [];
    let searchAfter;
    do {
      const response = await osSearch(index, {
        ...body,
        size: pageSize,
        ...(searchAfter ? { search_after: searchAfter } : {})
      });
      if (response.timed_out || response._shards?.failed) {
        const error = new Error('Incomplete OpenSearch result');
        error.code = 'OS_ERROR';
        throw error;
      }
      const page = response.hits?.hits || [];
      hits.push(...page);
      searchAfter = page.length === pageSize ? page.at(-1)?.sort : null;
    } while (searchAfter);
    return hits;
  }

  async function loadWorkflowCatalog(tests) {
    const ids = [...new Set(tests.map((test) => test.workflow_id).filter(Boolean))];
    const names = [...new Set(tests.filter((test) => !test.workflow_id).map((test) => test.workflow).filter(Boolean))];
    const byId = new Map();
    const byName = new Map();
    if (ids.length || names.length) {
      const hits = await searchAll(CATALOG_INDEX, {
        query: { bool: { should: [
          ...(ids.length ? [{ terms: { workflow_id: ids } }] : []),
          ...(names.length ? [{ terms: { workflow: names } }] : [])
        ], minimum_should_match: 1 } },
        sort: [{ workflow_id: 'asc' }],
        _source: ['workflow_id', 'workflow', 'summary', 'description']
      }).catch((error) => {
        // Catalog data is optional. Older clusters and reader roles may lack this index.
        if (['OS_UNREACHABLE', 'OS_AUTH', 'OS_ERROR'].includes(error.code)) return [];
        throw error;
      });
      for (const hit of hits) {
        const { workflow_id, workflow, summary, description } = hit._source || {};
        if (!workflow_id) continue;
        const entry = { summary, description };
        byId.set(workflow_id, entry);
        // A shared directory name cannot identify a workflow on older executions.
        if (workflow) byName.set(workflow, byName.has(workflow) ? undefined : entry);
      }
    }
    return (test) => test.workflow_id ? byId.get(test.workflow_id) : byName.get(test.workflow);
  }

  async function executionLinks(q, query = runFilters(q)) {
    const hits = await searchAll(RUNS_INDEX, {
      query,
      sort: [{ timestamp: 'asc' }, { execution_id: 'asc' }],
      _source: ['execution_id', 'invocation_id', 'workflow']
    });
    return hits.map((hit) => hit._source || {});
  }

  async function rootCauseQuery(q) {
    // telemetry_suite belongs to executions, not RCA documents. Resolve any
    // execution-scoped filters before joining invocation_id to RCA run_id.
    let query = bugFilters({ ...q, testSuite: '' });
    if (q.verdict || q.provider || q.model || q.testSuite || q.invocationId) {
      const links = await executionLinks({ ...q, q: '' });
      // Naming mismatch: RCA run_id stores the execution invocation_id.
      // Execution run_id is obsolete legacy ETL data and is never this join key.
      const invocationIds = [...new Set(links.map((link) => link.invocation_id).filter(Boolean))];
      const workflows = [...new Set(links.map((link) => link.workflow).filter(Boolean))];
      const correlation = invocationIds.length ? { bool: { filter: [
        { terms: { run_id: invocationIds } },
        ...(workflows.length ? [{ bool: { should: [
          { terms: { workflow: workflows } },
          { terms: { impacted_workflows: workflows } }
        ], minimum_should_match: 1 } }] : [])
      ] } } : null;
      query = correlation
        ? addFilter(query, correlation)
        : { match_none: {} };
    }
    return query;
  }

  function jiraFindingFilters(q) {
    return bugFilters({ ...q, version: '', testSuite: '' }, matchingJiraAliases(q.q));
  }

  async function jiraIssueQuery(q, executionQuery, executionDates = false) {
    if (executionQuery?.match_none) return executionQuery;
    const query = jiraFindingFilters(executionDates ? { ...q, dateFrom: '', dateTo: '' } : q);
    if (![q.version, q.versions?.length, q.fbc, q.testSuite, q.invocationId, q.verdict, q.provider, q.model, executionDates && (q.dateFrom || q.dateTo)].some(Boolean)) return query;
    // Keep invocation and workflow paired for each finding. The same invocation
    // can appear in more than one suite, and findings can store shorter versions.
    const runsByWorkflow = new Map();
    const runScope = { ...q, q: '' };
    for (const { invocation_id, workflow } of await executionLinks(runScope, executionQuery ?? runFilters(runScope))) {
      if (!invocation_id || !workflow) continue;
      if (!runsByWorkflow.has(workflow)) runsByWorkflow.set(workflow, new Set());
      runsByWorkflow.get(workflow).add(invocation_id);
    }
    if (!runsByWorkflow.size) return { match_none: {} };
    const matches = [...runsByWorkflow].map(([workflow, invocations]) => ({ bool: {
      filter: [{ terms: { run_id: [...invocations] } }],
      should: [{ term: { workflow } }, { term: { impacted_workflows: workflow } }],
      minimum_should_match: 1
    } }));
    return addFilter(query, { bool: { should: matches, minimum_should_match: 1 } });
  }

  async function resolveJiraIssueGroups(query, excludeInternal, isClosed, refresh = false) {
    const { keys, occurrences } = await readJiraIssueGroups(osSearch, query, isClosed);
    if (isClosed()) return null;
    const decisions = await readJiraIssueDecisions(keys, requested => enrichBugTickets.lookupPriorityIssues(requested, refresh));
    if (isClosed()) return null;
    const hidden = new Set(excludeInternal ? keys.filter(key => isInternalJiraIssue(decisions.get(key))) : []);
    const visibleKeys = keys.filter(key => !hidden.has(key));
    const aliases = new Map();
    for (const key of visibleKeys) {
      const current = jiraKey(decisions.get(key)?.jiraKey) || jiraKey(key);
      if (current && current !== key) aliases.set(key, current);
    }
    return { occurrences, decisions, hidden, visibleKeys, aliases };
  }

  async function jiraFbcRows(rows, isClosed) {
    if (!rows.length) return [];
    const { client } = await getRuntimeClient();
    const fields = await imageMetadataFields(client);
    return fields.fbcExecutionField ? addImageMetadata(rows, osSearch, fields, isClosed) : [];
  }

  async function jiraExecutionQuery(q, isClosed) {
    const query = runFilters({ ...q, q: '' });
    if (!q.fbc) return query;
    if (typeof q.fbc !== 'string' || q.fbc.length > 512) {
      throw Object.assign(new Error('Invalid FBC fragment filter'), { code: 'BAD_REQUEST' });
    }
    const { client } = await getRuntimeClient();
    const fields = await imageMetadataFields(client);
    if (!fields.fbcExecutionField) return { match_none: {} };
    const candidates = await searchAll(IMAGES_INDEX, {
      query: { term: { 'fbc_fragment.reference': q.fbc } },
      sort: [{ 'fbc_fragment.observed_at': 'desc' }, { [fields.fbcExecutionField]: 'asc' }],
      _source: ['telemetry_suite', 'invocation_id']
    });
    const rows = new Map();
    for (const { _source: source } of candidates) {
      if (!source?.telemetry_suite || !source.invocation_id) continue;
      const row = { suite: source.telemetry_suite, invocationId: source.invocation_id };
      rows.set(fbcRunKey(row.suite, row.invocationId), row);
    }
    const bySuite = new Map();
    for (const row of await jiraFbcRows([...rows.values()], isClosed) || []) {
      if (row.fbcFragment?.reference !== q.fbc) continue;
      if (!bySuite.has(row.suite)) bySuite.set(row.suite, []);
      bySuite.get(row.suite).push(row.invocationId);
    }
    if (!bySuite.size) return { match_none: {} };
    const should = [...bySuite].map(([suite, invocationIds]) => ({ bool: { filter: [
      { term: { telemetry_suite: suite } }, { terms: { invocation_id: invocationIds } }
    ] } }));
    return addFilter(query, { bool: { should, minimum_should_match: 1 } });
  }

  async function jiraPageFragments(executions, isClosed) {
    const subjects = new Map();
    for (const { _source: source } of executions) {
      if (source?.telemetry_suite && source.invocation_id) {
        const row = { suite: source.telemetry_suite, invocationId: source.invocation_id };
        subjects.set(fbcRunKey(row.suite, row.invocationId), row);
      }
    }
    const enriched = await jiraFbcRows([...subjects.values()], isClosed);
    return new Map((enriched || []).map(row => [fbcRunKey(row.suite, row.invocationId), row.fbcFragment]));
  }

  /** Reuse resolved versions and the run-group cache owned by Recent Runs. */
  async function recentRunMetadata(client, { refresh = false, includeCounts = false, isClosed }) {
    const metadata = recentGroupsCache?.client === client ? recentGroupsCache : null;
    if (!refresh && metadata && (!includeCounts || metadata.includeCounts) && Date.now() < metadata.expiresAt) return metadata.rows;
    const sequence = ++recentScanSequence;
    const search = (index, body) => client.search(index, body);
    let announcementsAvailable = true;
    let rows = await readSuiteRunGroups(withRunIdentity({ match_all: {} }), search, { metadataOnly: true, includeCounts, isClosed });
    if (!rows || isClosed()) return null;
    rows = await markSuiteRuns(rows, search, isClosed, () => { announcementsAvailable = false; });
    if (isClosed()) return null;
    if (includeCounts) rows = rows.map(row => row.hasExecutions === false ? { ...row, ...emptyExecutionCounts() } : row);
    if (rows.length) {
      const fields = await imageMetadataFields(client);
      if (isClosed()) return null;
      rows = await addImageMetadata(rows, search, fields, isClosed);
      if (!rows || isClosed()) return null;
    }
    if (announcementsAvailable && cachedClient === client && sequence > (recentGroupsCache?.sequence || 0)) {
      recentGroupsCache = { client, rows, includeCounts, sequence, expiresAt: Date.now() + RECENT_RUN_CACHE_MS };
      recentRunCountsCache = null;
    }
    return rows;
  }

  async function resolvedJiraRunScope(scope, isClosed) {
    const executionQuery = await jiraExecutionQuery(scope, isClosed);
    if (executionQuery.match_none || !scope.versions?.length) return { executionQuery };
    const { client } = await getRuntimeClient();
    const rows = await recentRunMetadata(client, { refresh: scope.refresh === 'true', isClosed });
    if (!rows) return { executionQuery: { match_none: {} } };
    const { selectRuns } = await recentRunTools;
    const matching = selectRuns(rows, { versions: scope.versions, suite: scope.testSuite });
    const bySuite = new Map();
    const versionsByRun = new Map();
    for (const row of matching) {
      if (row.hasExecutions === false) continue;
      if (!bySuite.has(row.suite)) bySuite.set(row.suite, []);
      bySuite.get(row.suite).push(row.invocationId);
      versionsByRun.set(fbcRunKey(row.suite, row.invocationId), row.rhoaiVersion);
    }
    if (!bySuite.size) return { executionQuery: { match_none: {} }, versionsByRun };
    const should = [...bySuite].map(([suite, invocationIds]) => ({ bool: {
      filter: [{ term: { telemetry_suite: suite } }, { terms: { invocation_id: invocationIds } }]
    } }));
    return { executionQuery: addFilter(executionQuery, { bool: { should, minimum_should_match: 1 } }), versionsByRun };
  }

  async function combinedRunScope(q, isClosed) {
    const { q: search, ...scope } = q;
    const { executionQuery, versionsByRun } = await resolvedJiraRunScope(scope, isClosed);
    if (isClosed()) return null;
    const query = q.jiraScope === 'suite' && !q.testSuite ? { match_none: {} } : addFilter(
      visibleJiraIssues(await jiraIssueQuery(scope, executionQuery, true)), { exists: { field: 'run_id' } });
    const [groups, searchResults] = await Promise.all([
      resolveJiraIssueGroups(query, q.includeInternal !== 'true', isClosed, q.refresh === 'true'),
      search ? readJiraIssueGroups(osSearch, addFilter(query, jiraFindingFilters({ q: search })), isClosed) : null
    ]);
    if (!groups) return null;
    const searchMatches = new Set(searchResults?.keys.map(key => groups.aliases.get(key) ?? jiraKey(key)));
    return { groups, query, executionQuery, searchMatches, versionsByRun };
  }

  async function combinedRunLinks(keys, dataset, scope, isClosed) {
    const selected = new Map(keys.flatMap(key => (dataset.originalKeys.get(key) ?? []).map(recorded => [recorded, key])));
    if (!scope || !selected.size) return new Map();
    const findings = await readAll(osSearch, BUGS_INDEX, {
      query: addFilter(scope.query, { terms: { bug_key: [...selected.keys()] } }),
      sort: [{ timestamp: 'desc' }, { root_cause_id: 'asc' }]
    }, isClosed);
    if (isClosed() || !findings.length) return new Map();
    const invocationIds = [...new Set(findings.map(finding => finding.run_id).filter(Boolean))];
    const executions = await readAll(osSearch, RUNS_INDEX, {
      query: addFilter(scope.executionQuery, { terms: { invocation_id: invocationIds } }),
      sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
      _source: ['invocation_id', 'telemetry_suite', 'rhoai_version', 'workflow', 'execution_id']
    }, isClosed);
    const executionsByFinding = new Map();
    for (const execution of executions) {
      const key = JSON.stringify([execution.invocation_id, execution.workflow]);
      if (!executionsByFinding.has(key)) executionsByFinding.set(key, []);
      executionsByFinding.get(key).push(execution);
    }
    const grouped = new Map();
    for (const finding of findings) {
      const key = selected.get(finding.bug_key);
      if (!grouped.has(key)) grouped.set(key, { finding, runs: new Map() });
      const item = grouped.get(key);
      for (const workflow of [finding.workflow, ...(finding.impacted_workflows ?? [])].filter(Boolean)) {
        for (const execution of executionsByFinding.get(JSON.stringify([finding.run_id, workflow])) ?? []) {
          if (!execution.execution_id) continue;
          if (finding === item.finding && !item.executionId) item.executionId = execution.execution_id;
          const identity = fbcRunKey(execution.telemetry_suite, execution.invocation_id);
          if (!item.runs.has(identity)) item.runs.set(identity, {
            ...execution, rhoai_version: scope.versionsByRun?.get(identity) ?? execution.rhoai_version
          });
        }
      }
    }
    return grouped;
  }

  function combinedJiraBucket(keys, dataset, includeInternal) {
    const { components, priorities, statuses, incomplete, tickets, ticketLinks } = jiraBreakdown(keys, dataset.records, jiraHost, includeInternal, {
      slice: (_group, _label, members) => jiraGroupLinks(jiraHost, { slice: members }).slice
    });
    return { total: keys.length, breakdown: { components, priorities, statuses, tickets, ticketLinks,
      incomplete: incomplete || dataset.hasUnresolvedDetails },
      priority: summarizePriority(keys, dataset.records, jiraHost, groups => jiraGroupLinks(jiraHost, groups), dataset.incomplete) };
  }

  async function combinedJiraScope(q, isClosed) {
    const refresh = q.refresh === 'true';
    if (refresh) {
      combinedJiraScopes.clear();
      jiraRefreshGeneration += 1;
    }
    const generation = jiraRefreshGeneration;
    const scopeKey = JSON.stringify(jiraScopeFields.map(field => q[field] ?? ''));
    const runtime = await getRuntimeClient().catch(() => null);
    if (isClosed()) return null;
    let jiraClient;
    try { jiraClient = getJiraClient(); } catch { /* Run-linked issues can still be displayed. */ }
    const cached = combinedJiraScopes.get(scopeKey);
    if (!refresh && cached && cached.openSearch === runtime?.client && cached.jiraClient === jiraClient && cached.expiresAt > Date.now()) return cached;
    const version = q.versions ?? q.version?.trim() ?? '';
    const includeInternal = q.includeInternal === 'true';
    const [jira, runs] = await Promise.allSettled([
      readJiraSummary.issues(includeInternal, version, refresh), combinedRunScope(q, isClosed)
    ]);
    if (isClosed()) return null;
    if (jira.status === 'rejected' && runs.status === 'rejected') throw runs.reason;
    const requireRun = ['suite', 'date'].includes(q.jiraScope) || jiraRunScopeFields.some(field => Boolean(q[field]));
    if (requireRun && runs.status === 'rejected') throw runs.reason;
    const runScope = runs.value;
    const dataset = combineJiraIssues({ jiraIssues: jira.value, runIssues: runScope?.groups,
      searchMatches: runScope?.searchMatches, requireRun, filters: q });
    const links = jiraGroupLinks(jiraHost, dataset.groups);
    const entries = jiraSources.map(source => {
      const keys = dataset.groups[source];
      return [source, {
        count: dataset.incomplete && source !== 'all' ? null : keys.length,
        search: keys.length ? links[source] : null
      }];
    });
    const scope = { scopeKey, dataset, runScope, includeInternal, buckets: Object.fromEntries(entries),
      sources: { jira: jira.status === 'fulfilled', runs: runs.status === 'fulfilled' },
      openSearch: runtime?.client, jiraClient, cacheVersion: ++jiraScopeSequence,
      expiresAt: dataset.incomplete || dataset.hasUnresolvedDetails ? 0 : Date.now() + JIRA_SCOPE_CACHE_MS,
      bucketData: new Map(), rows: new Map() };
    if (scope.expiresAt && generation === jiraRefreshGeneration) {
      combinedJiraScopes.delete(scopeKey);
      combinedJiraScopes.set(scopeKey, scope);
      if (combinedJiraScopes.size > JIRA_SCOPE_CACHE_SIZE) combinedJiraScopes.delete(combinedJiraScopes.keys().next().value);
    }
    return scope;
  }

  async function prepareCombinedJiraRows(keys, scope, isClosed) {
    const missing = [...new Set(keys)].filter(key => !scope.rows.has(key));
    if (!missing.length) return { rows: scope.rows, runLinksAvailable: true };
    const { dataset, runScope } = scope;
    let runLinksAvailable = true;
    const linked = await combinedRunLinks(missing, dataset, runScope, isClosed).catch(() => {
      runLinksAvailable = false;
      if (!isClosed()) scope.expiresAt = 0;
      return new Map();
    });
    if (isClosed()) return;
    const rows = runLinksAvailable ? scope.rows : new Map(scope.rows);
    const primary = [...linked.values()].map(item => item.runs.values().next().value).filter(Boolean);
    const fragments = await jiraPageFragments(primary.map(source => ({ _source: source })), isClosed).catch(() => new Map());
    if (isClosed()) return;
    for (const key of missing) {
      const decision = dataset.records.get(key);
      const time = Date.parse(decision?.details?.created);
      const item = linked.get(key);
      const linkedRuns = [...(item?.runs.values() ?? [])];
      const firstRun = linkedRuns[0];
      const details = decision?.details;
      rows.set(key, { ...item?.finding, id: key, bug_key: key, jira_url: issueUrl(jiraHost, key),
        issueSource: dataset.sourceByKey.get(key), linkedRuns, runRecorded: dataset.originalKeys.has(key),
        execution_id: item?.executionId,
        jiraDetails: { ...jiraIssueMetadata(decision), priority: details?.priority, components: details?.components },
        jiraCreatedAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
        error_summary: details?.summary || item?.finding.error_summary,
        execution_rhoai_version: firstRun?.rhoai_version,
        fbcFragment: firstRun ? fragments.get(fbcRunKey(firstRun.telemetry_suite, firstRun.invocation_id)) : undefined });
    }
    return { rows, runLinksAvailable };
  }

  async function serveCombinedJiraIssues(query, res) {
    const q = { ...query };
    const bucket = q.bucket || 'all';
    if (!jiraSources.includes(bucket) || jiraScopeFields.some(field => field !== 'versions' && q[field] !== undefined && typeof q[field] !== 'string')) {
      throw Object.assign(new Error('Invalid Jira issue filter'), { code: 'BAD_REQUEST' });
    }
    if (q.versions !== undefined) {
      const { parseVersionSelection } = await recentRunTools;
      q.versions = parseVersionSelection(q).versions;
    }
    const isClosed = () => Boolean(res.destroyed);
    const scope = await combinedJiraScope(q, isClosed);
    if (!scope || isClosed()) return;
    const { dataset } = scope;
    const activeBucket = dataset.incomplete ? 'all' : bucket;
    const size = paginationSize(q.size, 50);
    const signature = name => createHash('sha256').update(JSON.stringify([scope.scopeKey, name, size, dataset.groups[name]])).digest('hex');
    const cursor = decodeCursor(q.cursor);
    if (cursor && (cursor.length !== 2 || !Number.isSafeInteger(cursor[1]) || cursor[1] < 1 || cursor[1] % size)) {
      throw Object.assign(new Error('Invalid Jira issue cursor'), { code: 'BAD_REQUEST' });
    }
    if (cursor && cursor[0] !== signature(activeBucket)) {
      throw Object.assign(new Error('Jira results changed. Reload the first page.'), { code: 'STALE_CURSOR' });
    }
    const offset = cursor?.[1] ?? 0;
    const windowed = q.includeAdjacent === 'true' && scope.expiresAt > Date.now();
    const { pageWindowOffsets } = await pageWindowRules;
    const windows = (windowed ? jiraSources : [activeBucket]).map(name => {
      const keys = dataset.groups[name];
      const position = name === activeBucket ? offset : 0;
      const positions = windowed ? pageWindowOffsets(position, size, keys.length) : [position];
      return { name, keys, positions, snapshot: signature(name) };
    });
    const prepared = await prepareCombinedJiraRows(windows.flatMap(({ keys, positions }) =>
      positions.flatMap(position => keys.slice(position, position + size))), scope, isClosed);
    if (!prepared || isClosed()) return;
    const { rows, runLinksAvailable } = prepared;
    const cacheMs = Math.max(0, scope.expiresAt - Date.now());
    const sources = runLinksAvailable ? scope.sources : { ...scope.sources, runLinks: false };
    const shared = { filterOptions: dataset.options, sources, buckets: scope.buckets, cacheVersion: scope.cacheVersion, cacheMs };
    function viewFor({ name, keys, positions, snapshot }) {
      if (!scope.bucketData.has(name)) scope.bucketData.set(name, combinedJiraBucket(keys, dataset, scope.includeInternal));
      const pages = positions.map(position => ({
        cursor: position ? encodeCursor([snapshot, position]) : '',
        offset: position,
        nextCursor: position + size < keys.length ? encodeCursor([snapshot, position + size]) : null,
        issues: keys.slice(position, position + size)
      }));
      return { bucket: name, ...scope.bucketData.get(name), pages };
    }
    if (q.includeAdjacent === 'true') {
      const views = windowed && cacheMs ? windows.map(viewFor) : [];
      const keys = new Set(views.flatMap(view => view.pages.flatMap(page => page.issues)));
      return res.json({ ...shared, views, issues: Object.fromEntries([...keys].map(key => [key, rows.get(key)])) });
    }
    const { pages: [page], ...view } = viewFor(windows[0]);
    res.json({ ...shared, ...view, nextCursor: page.nextCursor, bugs: page.issues.map(key => rows.get(key)) });
  }

  async function productBugFindings(q, { invocationIds = [], workflows = [] } = {}) {
    if (!invocationIds.length && !workflows.length) return [];
    // Test suite is execution metadata; the invocationIds argument carries
    // that scope across the execution invocation_id -> RCA run_id join.
    const bugParams = { ...q, q: '', category: '', action: '', opened: '', testSuite: '' };
    // Keep every Jira-linked issue category except known non-issue findings.
    let query = visibleJiraIssues(bugFilters(bugParams));
    // Naming mismatch: RCA run_id stores the Director invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    if (invocationIds.length) query = addFilter(query, { terms: { run_id: invocationIds } });
    if (workflows.length) {
      query = addFilter(query, { bool: { should: [
        { terms: { workflow: workflows } },
        { terms: { impacted_workflows: workflows } }
      ], minimum_should_match: 1 } });
    }
    const hits = await searchAll(BUGS_INDEX, {
      query,
      sort: [{ timestamp: 'desc' }, { root_cause_id: 'asc' }],
      _source: [
        'root_cause_id', 'run_id', 'workflow', 'impacted_workflows',
        'category', 'action', 'opened', 'bug_key', 'jira_url', 'status', 'error_summary',
        'rhoaieng_component', 'component', 'rhoai_version', 'timestamp', 'severity',
        'confidence', 'reproducibility', 'affected_page', 'resolution', 'reasoning',
        'workaround', 'suggested_remediation', 'spec_fix_mr_url'
      ]
    });
    return hits.map((hit) => ({ id: hit._id, ...hit._source }));
  }

  function productBugsForTest(findings, test) {
    // Naming mismatch: RCA run_id matches execution invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    return findings.filter((finding) => (!test.invocation_id || finding.run_id === test.invocation_id) && (
      !test.workflow || finding.workflow === test.workflow || finding.impacted_workflows?.includes(test.workflow)
    ));
  }

  async function sumInfraCost(query) {
    let total = 0;
    async function sumBy(field, scopedQuery) {
      let subtotal = 0;
      let after;
      do {
        const response = await osSearch(RUNS_INDEX, {
          size: 0,
          query: scopedQuery,
          aggs: {
            runs: {
              composite: {
                size: 1000,
                sources: [{ correlationId: { terms: { field } } }],
                ...(after ? { after } : {})
              },
              aggs: { infraCost: { max: { field: 'infra_cost_usd' } } }
            }
          }
        });
        const aggregation = response.aggregations?.runs;
        for (const bucket of bucketList(aggregation)) {
          if (bucket.infraCost?.value != null) subtotal += bucket.infraCost.value;
        }
        after = aggregation?.after_key;
      } while (after);
      return subtotal;
    }
    total += await sumBy('invocation_id', addFilter(query, { exists: { field: 'invocation_id' } }));
    // Historical ETL documents used execution.run_id for the value now carried
    // by invocation_id. It is only a fallback when invocation_id is absent.
    const legacyQuery = addFilter(addFilter(query, { bool: { must_not: [{ exists: { field: 'invocation_id' } }] } }),
      { exists: { field: 'run_id' } });
    total += await sumBy('run_id', legacyQuery);
    const coverage = await osSearch(RUNS_INDEX, {
      size: 0,
      query,
      aggs: {
        values: { value_count: { field: 'infra_cost_usd' } },
        linkable: { filter: { bool: { should: [
          { exists: { field: 'invocation_id' } },
          { exists: { field: 'run_id' } }
        ], minimum_should_match: 1 } }, aggs: {
          values: { value_count: { field: 'infra_cost_usd' } }
        } }
      }
    });
    const values = coverage.aggregations?.values?.value || 0;
    const linkable = coverage.aggregations?.linkable?.values?.value || 0;
    return values > 0 && values === linkable ? total : null;
  }

  /**
   * @openapi
   * /api/modules/workflow-validation/status:
   *   get:
   *     summary: OpenSearch connectivity and document counts
   *     tags: [Workflow Validation]
   *     responses:
   *       200: { description: Status with run/bug counts }
   *       503: { description: OpenSearch unreachable }
   */
  router.get('/status', requireAuth, safe(async function (req, res) {
    const status = await (await getRuntimeClient()).client.status();
    res.json({ ok: true, ...status });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/release-default:
   *   get:
   *     summary: Read the current RHOAI release family from the shared release registry.
   *     tags: [Workflow Validation]
   *     responses:
   *       200: { description: "Release family with GA and switch dates, or null if none is eligible." }
   */
  router.get('/release-default', requireAuth, async function (req, res) {
    let registry;
    try { registry = await readFromStorage?.(RELEASE_REGISTRY); }
    catch { /* The dashboard can use all versions when the release registry is unavailable. */ }
    res.set('Cache-Control', 'no-store').json({ release: selectReleaseDefault(registry) });
  });

  /**
   * @openapi
   * /api/modules/workflow-validation/filters:
   *   get:
   *     summary: Distinct values for the filter bar (versions, providers, workflows)
   *     tags: [Workflow Validation]
   *     responses:
   *       200: { description: Filter option lists }
   */
  router.get('/filters', requireAuth, safe(async function (req, res) {
    const body = {
      size: 0,
      aggs: {
        versions: { terms: { field: 'rhoai_version', size: 100 } },
        providers: { terms: { field: 'inference_provider', size: 20 } },
        models: { terms: { field: 'model', size: 30 } },
        test_suites: { terms: { field: 'telemetry_suite', size: 100, order: { _key: 'asc' } } },
        workflows: {
          terms: { field: 'workflow', size: 100, order: { _key: 'asc' } },
          aggs: { label: { terms: { field: 'workflow_label', size: 1 } } }
        }
      }
    };
    const r = await osSearch(RUNS_INDEX, body);
    const a = r.aggregations || {};
    res.json({
      versions: bucketList(a.versions).map((b) => ({ value: b.key, count: b.doc_count })),
      providers: bucketList(a.providers).map((b) => ({ value: b.key, count: b.doc_count })),
      models: bucketList(a.models).map((b) => ({ value: b.key, count: b.doc_count })),
      testSuites: bucketList(a.test_suites).map((b) => ({ value: b.key, count: b.doc_count })),
      workflows: bucketList(a.workflows).map((b) => ({
        value: b.key,
        label: b.label?.buckets?.[0]?.key || b.key,
        count: b.doc_count
      }))
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/test-suites:
   *   get:
   *     summary: Test runs grouped by telemetry suite and invocation
   *     description: In paged mode, rhoaiVersion uses the latest observed operator_image.version from the image index, with an optional leading v removed. Missing or empty image versions fall back to the execution version. Version filtering and sorting use this resolved value.
   *       fbcFragment is null when there is no recorded FBC observation. Otherwise it contains status, reference, digest, provenance, reason and observedAt for the exact suite and invocation.
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: suite, schema: { type: string } }
   *       - { in: query, name: suites, schema: { type: array, maxItems: 50, items: { type: string } }, style: form, explode: true, description: Match any selected test suite; paged mode only; cannot combine with suite }
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: versions, schema: { type: array, maxItems: 50, items: { type: string } }, style: form, explode: true, description: Match any selected version; paged mode only; cannot combine with version }
   *       - { in: query, name: sortField, schema: { type: string, enum: [timestamp, version, suite, buildDate], default: timestamp }, description: Global sort column in paged mode }
   *       - { in: query, name: latest, schema: { type: boolean } }
   *       - { in: query, name: limit, schema: { type: integer, minimum: 1, maximum: 200 }, description: Limit run groups after ordering newest first }
   *       - { in: query, name: includeBugs, schema: { type: boolean, default: true }, description: Set false for lightweight run metadata without RCA retrieval }
   *       - { in: query, name: includeBugTickets, schema: { type: boolean, default: false }, description: Add per-row Jira search links in paged mode; exclude rca-scope-internal using verified Jira labels }
   *       - { in: query, name: includeAdjacent, schema: { type: boolean, default: false }, description: 'Return nearby pages as adjacentPages and their remaining backend cache lifetime as pageCacheMs. Requires includeSummary.' }
   *       - { in: query, name: adjacentPageCount, schema: { type: integer, minimum: 1, maximum: 3, default: 2 }, description: 'Number of nearby pages to return on each side. Requires includeAdjacent.' }
   *       - { in: query, name: includeSummary, schema: { type: boolean, default: false }, description: 'Add per-run counts and a summary across all filtered runs. workflowOutcomes counts recorded execution verdicts. workflowCoverage gives planned, recorded, and missing workflow totals across verified suite plans, with suiteRuns, verifiedRuns, and unavailableRuns counts. Coverage totals are null if no applicable run can be verified. The summary includes distinct verified Jira issues, bugOccurrences (total, opened, existing, unknown), and bugPreviews grouped as total, opened, and existing. An occurrence counts once per verified issue per matching run. bugOccurrences is null if no issues can be verified and coverage is incomplete. bugsIncomplete indicates unresolved counts. Requires pageSize.' }
   *       - { in: query, name: bugsOnly, schema: { type: boolean, default: false }, description: 'Include runs with at least one verified eligible Jira issue before pagination, even if other keys are unresolved. Exact counts can remain null and bugFilterIncomplete reports incomplete coverage. Requires pageSize.' }
   *       - { in: query, name: suiteRunsOnly, schema: { type: boolean, default: false }, description: 'Include only runs announced as a suite run in the workflow-suite-runs index, before pagination. Requires pageSize.' }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *       - { in: query, name: pageSize, schema: { type: integer, minimum: 1, maximum: 200 }, description: Opt into lightweight pagination across all run groups }
   *       - { in: query, name: cursor, schema: { type: string }, description: Recent-run cursor bound to filters and sort order; version-sorted cursors also track the set of run versions }
   *       - { in: query, name: sortDir, schema: { type: string, enum: [asc, desc], default: desc }, description: Selected column sort direction; requires pageSize }
   *       - { in: query, name: runQuery, schema: { type: string, maxLength: 256 }, description: Run ID substring; requires pageSize }
   *       - { in: query, name: refresh, schema: { type: boolean, default: false }, description: Bypass the Recent Runs caches; requires pageSize }
   *     responses:
   *       200: { description: "Run groups default to recorded execution timestamp descending. Paged mode returns rows, total, start, end, pageSize, nextCursor, previousCursor, options (recorded execution versions for the selected suites and all available suite names), sortField, sortDir, and snapshot. Snapshot identifies the ordered results and summary for a pagination window. includeBugTickets adds bugTickets with ready, empty or unavailable status; ready includes a Jira search URL, distinct issue counts in outcomes (opened, existing, unknown), and previews for the positive total, opened, and existing counts. A ticket opened and matched in the same run counts as opened. buildDate is the newest verified RHOAI operator image build time for the invocation, normalized from a valid explicit-zone ISO timestamp, or null. buildDateStatus is verified, unavailable, or null when no image group exists. sortField buildDate sorts by build date, then time, with missing values last. Run and build metadata share a 10-second cache. Up to 300 prepared rows for the same filters have a separate 10-second cache after enrichment. Totals count every matching run. Refresh bypasses both caches. In paged mode suiteRun is true for an announced run, false for an ad hoc run, and absent when announcements cannot be read. Announced runs without executions have hasExecutions false and a null timestamp. Their announcedAt supplies the time used in sorting and date filters. A suite run adds suiteName, workflowsExpected, workflowsRan (planned workflows with at least one execution, or null when coverage is unknown) and workflowsMissing (workflowId and title of each planned workflow without an execution, or null)." }
   *       400: { description: "Invalid limit, page parameters, or cursor" }
   *       409: { description: "Version-sorted results changed, or the saved version cursor predates change detection. Restart from the first page with the same filters and sort order." }
   */
  router.get('/test-suites', requireAuth, safe(async function (req, res) {
    let disconnected = Boolean(res.destroyed);
    const onEarlyClose = () => { disconnected = true; };
    res.once('close', onEarlyClose);
    let tools;
    try { tools = await recentRunTools; } finally { res.removeListener('close', onEarlyClose); }
    if (disconnected) return;
    const { parseRecentRuns, pageRecentRuns, selectRuns, cacheRecentRuns } = tools;
    const recent = parseRecentRuns(req.query);
    let limit = null;
    if (req.query.limit !== undefined) {
      if (!/^[1-9]\d*$/.test(String(req.query.limit)) || Number(req.query.limit) > 200) {
        return res.status(400).json({ error: 'limit must be an integer between 1 and 200' });
      }
      limit = Number(req.query.limit);
    }
    let query = withRunIdentity(runFilters(recent ? {} : {
      version: req.query.version,
      dateFrom: req.query.dateFrom,
      dateTo: req.query.dateTo
    }));
    if (!recent && req.query.suite) query = addFilter(query, { term: { telemetry_suite: req.query.suite } });

    if (recent) {
      let closed = res.destroyed;
      const onClose = () => { closed = true; };
      res.once('close', onClose);
      try {
        const client = (await getRuntimeClient()).client;
        if (closed) return;
        const search = (index, body) => client.search(index, body);
        const isClosed = () => closed;
        const includeGlobalBugs = recent.includeSummary || recent.filters.bugsOnly;
        const jiraConfigured = Boolean(context.secrets?.JIRA_EMAIL && context.secrets?.JIRA_TOKEN);
        const { bugsOnly: _bugsOnly, ...scopeFilters } = recent.filters;
        const filterScope = JSON.stringify(scopeFilters);
        const metadata = recentGroupsCache?.client === client ? recentGroupsCache : null;
        const counts = recentRunCountsCache;
        // The completed cache gets its own lifetime after enrichment.
        const cached = includeGlobalBugs && !recent.refresh && counts && counts.sourceRows === metadata?.rows
          && counts.filterScope === filterScope && counts.jiraConfigured === jiraConfigured
          && (!recent.includeSummary || counts.includeSummary) && Date.now() < counts.expiresAt ? counts.pages : null;
        const cachedPage = cached ? pageRecentRuns(cached.rows, recent, jiraHost, cached) : null;
        let page = cachedPage;
        let pageExpiresAt = cachedPage ? counts.expiresAt : 0;
        let rows;
        if (!cachedPage) {
          rows = await recentRunMetadata(client, { refresh: recent.refresh, includeCounts: recent.includeSummary, isClosed });
          if (!rows || closed) return;
        }
        if (includeGlobalBugs && !cachedPage) {
          const sourceRows = rows;
          const selectedRows = selectRuns(sourceRows, scopeFilters);
          const enriched = [];
          let readsComplete = true;
          const onUnavailable = () => { readsComplete = false; };
          // Bound the execution correlation query below OpenSearch's Boolean-clause limit.
          for (let offset = 0; offset < selectedRows.length; offset += 200) {
            let batch = selectedRows.slice(offset, offset + 200);
            if (recent.includeSummary) {
              const [recovered, covered] = await Promise.all([
                recoverSkipped(batch, search, isClosed, onUnavailable),
                addCoverage(batch, search, isClosed, onUnavailable)
              ]);
              if (closed) return;
              batch = covered.map((row, index) => row.skipped === recovered[index].skipped
                ? row : { ...row, skipped: recovered[index].skipped });
            }
            enriched.push(...await enrichBugTickets(batch, { search, isClosed, refresh: recent.refresh, includeKeys: true, onUnavailable }));
            if (closed) return;
          }
          const byRun = new Map(enriched.map(row => [JSON.stringify([row.suite, row.invocationId]), row]));
          rows = sourceRows.map(row => byRun.get(JSON.stringify([row.suite, row.invocationId])) || row);
          const jiraComplete = !jiraConfigured || enriched.every(row => (row.hasExecutions === false || !row._bugKeysIncomplete)
            && (!recent.includeSummary || !row._summaryBugKeysIncomplete));
          if (readsComplete && jiraComplete && cachedClient === client && recentGroupsCache?.rows === sourceRows) {
            page = pageRecentRuns(rows, recent, jiraHost);
            const pages = cacheRecentRuns(rows, recent, jiraHost, page);
            pageExpiresAt = Date.now() + RECENT_RUN_CACHE_MS;
            recentRunCountsCache = { sourceRows, filterScope, jiraConfigured, pages,
              includeSummary: recent.includeSummary, expiresAt: pageExpiresAt };
          }
        }
        page ||= pageRecentRuns(rows, recent, jiraHost);
        // Summary requests already have coverage for all selected runs.
        if (!recent.includeSummary) {
          page.rows = await addCoverage(page.rows, search, isClosed);
        }
        if (closed) return;
        if (req.query.includeBugTickets === 'true' && !includeGlobalBugs) {
          page.rows = await enrichBugTickets(page.rows, { search, refresh: recent.refresh, isClosed });
        }
        if (req.query.includeBugTickets !== 'true') {
          for (const result of [page, ...(page.adjacentPages || [])]) {
            for (const row of result.rows) delete row.bugTickets;
          }
        }
        if (recent.includeAdjacent) page.pageCacheMs = Math.max(0, pageExpiresAt - Date.now());
        if (!closed) return res.json(page);
      } catch (err) {
        if (!closed) throw err;
      } finally {
        res.removeListener('close', onClose);
      }
      return;
    }
    let rows = await readSuiteRunGroups(query, osSearch);
    rows.sort((a, b) => {
      const time = row => Number.isFinite(Date.parse(row.timestamp)) ? Date.parse(row.timestamp) : -Infinity;
      const left = time(a), right = time(b);
      if (left !== right) return right > left ? 1 : -1;
      const key = row => JSON.stringify([row.suite, row.invocationId]);
      return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
    });

    if (req.query.latest === 'true' && req.query.suite) rows = rows.slice(0, 1);
    if (limit !== null) rows = rows.slice(0, limit);
    if (req.query.includeBugs === 'false') {
      return res.json({
        rows: rows.map(({ suite, invocationId, timestamp, rhoaiVersion }) => ({
          suite, invocationId, timestamp, rhoaiVersion
        })) });
    }
    // Naming mismatch: RCA run_id joins to the test-run invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    const findings = await productBugFindings({}, {
      invocationIds: [...new Set(rows.map((row) => row.invocationId).filter(Boolean))]
    });
    res.json({
      rows: rows.map((row) => ({
        ...row,
        productBugs: findings.filter((finding) => finding.run_id === row.invocationId)
      }))
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/ci-status:
   *   post:
   *     summary: Read live GitLab job status for up to ten announced runs
   *     tags: [Workflow Validation]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [runs]
   *             properties:
   *               refresh: { type: boolean }
   *               runs:
   *                 type: array
   *                 minItems: 1
   *                 maxItems: 10
   *                 items:
   *                   type: object
   *                   required: [suite, invocationId]
   *                   properties:
   *                     suite: { type: string, maxLength: 256 }
   *                     invocationId: { type: string, maxLength: 256 }
   *     responses:
   *       200: { description: "A statuses array in request order. Each entry contains state and, when known, a GitLab job URL." }
   *       400: { description: Invalid run identifiers }
   */
  router.post('/ci-status', requireAuth, safe(async function (req, res) {
    const { runs, refresh = false } = req.body || {};
    const validKey = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
    if (!Array.isArray(runs) || !runs.length || runs.length > 10 || typeof refresh !== 'boolean'
        || runs.some(run => !validKey(run?.suite) || !validKey(run?.invocationId))) {
      return res.status(400).json({ error: 'Supply between one and ten suite and invocation pairs' });
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const { client } = await getRuntimeClient();
      const { signal } = controller;
      const jobs = await readCiJobReferences(runs, (index, body) => client.search(index, body), () => signal.aborted);
      if (signal.aborted) return;

      const requests = new Map();
      const statuses = await Promise.all(jobs.map(job => {
        if (!job) return { state: 'unknown' };
        const key = `${job.pipelineId}/${job.id}`;
        if (!requests.has(key)) requests.set(key, lookupCiStatus(job, { refresh, signal }));
        return requests.get(key);
      }));
      if (!signal.aborted) res.json({ statuses });
    } finally {
      res.off('close', abort);
    }
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/test-suites/{suite}/{invocationId}:
   *   get:
   *     summary: One test run with its tests and product or UX issues
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: path, name: suite, required: true, schema: { type: string } }
   *       - { in: path, name: invocationId, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: "Test run detail. Fields for suite coverage have the same meaning as in the paged run list. Announced runs without executions return hasExecutions false and an empty tests list." }
   *       404: { description: Test run not found }
   */
  router.get('/test-suites/:suite/:invocationId', requireAuth, safe(async function (req, res) {
    const { suite, invocationId } = req.params;
    const hits = await searchAll(RUNS_INDEX, {
      query: { bool: { filter: [
        { term: { telemetry_suite: suite } },
        { term: { invocation_id: invocationId } }
      ] } },
      sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
      _source: [
        'execution_id', 'invocation_id', 'workflow', 'workflow_label', 'timestamp', 'verdict',
        'passed_int', 'tasks_total', 'tasks_passed', 'tasks_failed', 'rhoai_version',
        'rhods_operator_digest', 'cluster_name', 'duration_s', 'telemetry_origin'
      ]
    });
    const tests = hits.map((hit) => ({ id: hit._id, ...hit._source }));
    const suiteRun = await suiteRunDetail(suite, invocationId, osSearch, tests.length > 0);
    if (!tests.length && suiteRun.suiteRun !== true) return res.status(404).json({ error: 'Test run not found' });
    // Naming mismatch: RCA run_id is the execution invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    const findings = await productBugFindings({}, { invocationIds: [invocationId] });
    const passed = tests.filter((test) => test.verdict === 'PASS').length;
    const failed = tests.filter((test) => test.verdict === 'FAIL').length;
    const errors = tests.filter((test) => test.verdict === 'ERROR').length;
    const latest = tests[0] || {};
    res.json({
      suite,
      invocationId,
      ...suiteRun,
      timestamp: latest.timestamp || null,
      rhoaiVersion: latest.rhoai_version || null,
      rhodsOperatorDigest: latest.rhods_operator_digest || null,
      clusterName: latest.cluster_name || null,
      summary: {
        tests: tests.length,
        passed,
        failed,
        errors,
        passRate: passed + failed + errors ? passed / (passed + failed + errors) : null
      },
      productBugs: findings,
      tests: tests.map((test) => ({ ...test, productBugs: productBugsForTest(findings, test) }))
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/overview:
   *   get:
   *     summary: Headline KPIs across runs and bugs (respects filters)
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: verdict, schema: { type: string, enum: [PASS, FAIL, ERROR, UNSUCCESSFUL] } }
   *       - { in: query, name: provider, schema: { type: string } }
   *       - { in: query, name: q, schema: { type: string }, description: Partial test or workflow name }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: invocationId, schema: { type: string } }
   *     responses:
   *       200: { description: KPI object }
   */
  router.get('/overview', requireAuth, safe(async function (req, res) {
    const runsBody = {
      size: 0,
      query: runFilters(req.query),
      aggs: {
        runs: { value_count: { field: 'execution_id' } },
        pass_rate: { avg: { field: 'passed_int' } },
        passed: { filter: { term: { passed: true } } },
        failed: { filter: { terms: { verdict: ['FAIL', 'ERROR'] } } },
        errors: { filter: { term: { verdict: 'ERROR' } } },
        tasks_total: { sum: { field: 'tasks_total' } },
        tasks_total_count: { value_count: { field: 'tasks_total' } },
        tasks_passed: { sum: { field: 'tasks_passed' } },
        tasks_passed_count: { value_count: { field: 'tasks_passed' } },
        tasks_failed: { sum: { field: 'tasks_failed' } },
        tasks_failed_count: { value_count: { field: 'tasks_failed' } },
        ai_cost: { sum: { field: 'cost_usd' } },
        ai_cost_count: { value_count: { field: 'cost_usd' } },
        avg_duration: { avg: { field: 'duration_s' } },
        suite_duration: { sum: { field: 'duration_s' } },
        suite_duration_count: { value_count: { field: 'duration_s' } },
        turns: { sum: { field: 'num_turns' } },
        turns_count: { value_count: { field: 'num_turns' } },
        workflows: { cardinality: { field: 'workflow' } },
        versions: { cardinality: { field: 'rhoai_version' } },
        latest_metadata: {
          top_hits: {
            size: 1,
            sort: [{ timestamp: 'desc' }],
            _source: ['rhoai_version', 'rhods_operator_digest']
          }
        }
      }
    };
    const bugsBody = {
      size: 0,
      query: visibleJiraIssues(await rootCauseQuery(req.query)),
      aggs: {
        total: { value_count: { field: 'root_cause_id' } },
        opened: { filter: { term: { opened: true } } },
        distinct_jira: { cardinality: { field: 'bug_key' } }
      }
    };
    const [runsR, bugsR, infraCost] = await Promise.all([
      osSearch(RUNS_INDEX, runsBody),
      osSearch(BUGS_INDEX, bugsBody),
      sumInfraCost(runsBody.query)
    ]);
    const ra = runsR.aggregations || {};
    const ba = bugsR.aggregations || {};
    const latestMetadata = ra.latest_metadata?.hits?.hits?.[0]?._source || {};
    const runCount = ra.runs?.value || 0;
    const completeSum = (sum, count) => count?.value === runCount ? valueOrNull(sum) : null;
    res.json({
      runs: {
        total: runCount,
        passRate: ra.pass_rate?.value ?? null,
        passed: ra.passed?.doc_count || 0,
        failed: ra.failed?.doc_count || 0,
        errors: ra.errors?.doc_count || 0,
        tasksTotal: completeSum(ra.tasks_total, ra.tasks_total_count),
        tasksPassed: completeSum(ra.tasks_passed, ra.tasks_passed_count),
        tasksFailed: completeSum(ra.tasks_failed, ra.tasks_failed_count),
        aiCost: completeSum(ra.ai_cost, ra.ai_cost_count),
        infraCost,
        avgDuration: valueOrNull(ra.avg_duration),
        suiteDuration: completeSum(ra.suite_duration, ra.suite_duration_count),
        turns: completeSum(ra.turns, ra.turns_count),
        workflows: ra.workflows?.value || 0,
        versions: ra.versions?.value || 0,
        version: latestMetadata.rhoai_version || null,
        rhodsOperatorDigest: latestMetadata.rhods_operator_digest || null
      },
      bugs: {
        total: ba.total?.value || 0,
        opened: ba.opened?.doc_count || 0,
        distinctJira: ba.distinct_jira?.value || 0
      }
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/charts:
   *   get:
   *     summary: Aggregations powering the dashboard charts (respects filters)
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: verdict, schema: { type: string } }
   *       - { in: query, name: provider, schema: { type: string } }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: invocationId, schema: { type: string } }
   *     responses:
   *       200: { description: Chart series and test results with catalog text for matched tests }
   *       400: { description: Missing test-suite or test-run scope }
   */
  router.get('/charts', requireAuth, safe(async function (req, res) {
    if (!req.query.testSuite || !req.query.invocationId) {
      return res.status(400).json({ error: 'A test suite and test run are required' });
    }
    const rootCauseFilter = await rootCauseQuery(req.query);
    const runsBody = {
      size: 0,
      query: runFilters(req.query),
      aggs: {
        over_time: {
          date_histogram: { field: 'timestamp', calendar_interval: 'day', min_doc_count: 1 },
          aggs: { verdict: { terms: { field: 'verdict' } } }
        },
        by_version: {
          terms: { field: 'rhoai_version', size: 50, order: { _key: 'asc' } },
          aggs: {
            pass_rate: { avg: { field: 'passed_int' } },
            runs: { value_count: { field: 'execution_id' } }
          }
        },
        by_workflow: {
          terms: { field: 'workflow', size: 100, order: { runs: 'desc' } },
          aggs: {
            runs: { value_count: { field: 'execution_id' } },
            pass_rate: { avg: { field: 'passed_int' } },
            ai_cost: { sum: { field: 'cost_usd' } },
            ai_cost_count: { value_count: { field: 'cost_usd' } },
            avg_dur: { avg: { field: 'duration_s' } },
            bugs: { sum: { field: 'bug_count' } },
            bugs_count: { value_count: { field: 'bug_count' } },
            label: { terms: { field: 'workflow_label', size: 1 } }
          }
        },
        by_provider: { terms: { field: 'inference_provider', size: 20 } }
      }
    };
    const bugsBody = {
      size: 0,
      query: visibleJiraIssues(rootCauseFilter),
      aggs: {
        by_category: { terms: { field: 'category', size: 20 } },
        by_action: { terms: { field: 'action', size: 20 } },
        by_component: { terms: { field: 'rhoaieng_component', size: 20 } }
      }
    };
    const dashboardTestsBody = {
      query: runFilters(req.query),
      sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
      _source: [
        'execution_id', 'invocation_id', 'workflow', 'workflow_id', 'workflow_label', 'rhoai_version',
        'timestamp', 'verdict', 'tasks_passed', 'tasks_failed', 'duration_s', 'cost_usd',
        'telemetry_origin'
      ]
    };
    const [runsR, bugsR, dashboardTestHits] = await Promise.all([
      osSearch(RUNS_INDEX, runsBody),
      osSearch(BUGS_INDEX, bugsBody),
      searchAll(RUNS_INDEX, dashboardTestsBody)
    ]);
    // Naming mismatch: RCA run_id joins to execution invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    const tests = dashboardTestHits.map((hit) => ({ id: hit._id, ...hit._source }));
    const dashboardInvocationIds = [...new Set(tests.map((test) => test.invocation_id).filter(Boolean))];
    const dashboardWorkflows = [...new Set(tests.map((test) => test.workflow).filter(Boolean))];
    const [productBugs, catalogFor] = await Promise.all([
      productBugFindings(req.query, {
        invocationIds: dashboardInvocationIds,
        // A workflow name alone spans many test runs and would attach
        // historical bugs to the selected run. Only use it to narrow an exact
        // invocation correlation; without invocation_id there is no safe link.
        workflows: dashboardInvocationIds.length ? dashboardWorkflows : []
      }),
      loadWorkflowCatalog(tests)
    ]);
    const a = runsR.aggregations || {};
    const b = bugsR.aggregations || {};
    res.json({
      overTime: bucketList(a.over_time).map((bkt) => ({
        date: bkt.key_as_string || bkt.key,
        total: bkt.doc_count,
        pass: (bucketList(bkt.verdict).find((v) => v.key === 'PASS') || {}).doc_count || 0,
        fail: (bucketList(bkt.verdict).find((v) => v.key === 'FAIL') || {}).doc_count || 0,
        error: (bucketList(bkt.verdict).find((v) => v.key === 'ERROR') || {}).doc_count || 0
      })),
      byVersion: bucketList(a.by_version).map((bkt) => ({
        version: bkt.key,
        runs: bkt.runs?.value || 0,
        passRate: bkt.pass_rate?.value ?? null
      })),
      byWorkflow: bucketList(a.by_workflow).map((bkt) => ({
        workflow: bkt.key,
        workflowLabel: bkt.label?.buckets?.[0]?.key || bkt.key,
        runs: bkt.runs?.value || 0,
        passRate: bkt.pass_rate?.value ?? null,
        aiCost: bkt.ai_cost_count?.value === bkt.doc_count ? valueOrNull(bkt.ai_cost) : null,
        avgDuration: valueOrNull(bkt.avg_dur),
        bugs: bkt.bugs_count?.value === bkt.doc_count ? valueOrNull(bkt.bugs) : null
      })),
      byProvider: bucketList(a.by_provider).map((bkt) => ({ provider: bkt.key, runs: bkt.doc_count })),
      bugsByCategory: bucketList(b.by_category).map((bkt) => ({ category: bkt.key, count: bkt.doc_count })),
      bugsByAction: bucketList(b.by_action).map((bkt) => ({ action: bkt.key, count: bkt.doc_count })),
      bugsByComponent: bucketList(b.by_component).map((bkt) => ({ component: bkt.key, count: bkt.doc_count })),
      tests: tests.map((test) => ({
        ...test, productBugs: productBugsForTest(productBugs, test), workflowCatalog: catalogFor(test)
      })),
      newProductBugs: productBugs.filter((bug) => bug.opened === true),
      knownProductBugs: productBugs.filter((bug) => bug.opened !== true)
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/runs:
   *   get:
   *     summary: Paginated list of test runs (newest first, respects filters)
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: verdict, schema: { type: string } }
   *       - { in: query, name: provider, schema: { type: string } }
   *       - { in: query, name: workflow, schema: { type: string } }
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: invocationId, schema: { type: string } }
   *       - { in: query, name: q, schema: { type: string }, description: Partial test or workflow name }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *       - { in: query, name: cursor, schema: { type: string }, description: Opaque search-after cursor }
   *       - { in: query, name: size, schema: { type: integer, default: 25 } }
   *       - { in: query, name: sortBy, schema: { type: string, enum: [timestamp, verdict, workflow, version, tasks, duration] } }
   *       - { in: query, name: sortDir, schema: { type: string, enum: [asc, desc], default: desc } }
   *     responses:
   *       200: { description: Runs page with catalog text for matched tests }
   */
  router.get('/runs', requireAuth, safe(async function (req, res) {
    const size = paginationSize(req.query.size, 25);
    const searchAfter = decodeCursor(req.query.cursor);
    const sortableFields = {
      timestamp: 'timestamp', verdict: 'verdict', workflow: 'workflow',
      version: 'rhoai_version', tasks: 'tasks_passed', duration: 'duration_s'
    };
    const sortBy = sortableFields[req.query.sortBy] || 'timestamp';
    const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
    const body = {
      size: size + 1,
      track_total_hits: true,
      query: runFilters(req.query),
      sort: [{ [sortBy]: { order: sortDir, missing: '_last' } }, { execution_id: 'asc' }],
      ...(searchAfter ? { search_after: searchAfter } : {}),
      _source: [
        'schema_version', 'identity_version', 'execution_id', 'invocation_id',
        'workflow', 'workflow_id', 'workflow_label', 'rhoai_version',
        'verdict', 'tasks_total', 'tasks_passed', 'tasks_failed',
        'cost_usd', 'infra_cost_usd', 'duration_s', 'num_turns', 'model',
        'inference_provider', 'bug_count', 'timestamp', 'telemetry_origin'
      ]
    };
    const r = await osSearch(RUNS_INDEX, body);
    const hits = r.hits?.hits || [];
    const pageHits = hits.slice(0, size);
    const runs = pageHits.map((h) => ({ id: h._id, ...h._source }));
    // Naming mismatch: RCA run_id stores execution invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    const [productBugs, catalogFor] = await Promise.all([
      productBugFindings(req.query, {
        invocationIds: [...new Set(runs.map((run) => run.invocation_id).filter(Boolean))],
        workflows: [...new Set(runs.map((run) => run.workflow).filter(Boolean))]
      }),
      loadWorkflowCatalog(runs)
    ]);
    res.json({
      total: r.hits?.total?.value || 0,
      size,
      nextCursor: hits.length > size ? encodeCursor(pageHits.at(-1)?.sort) : null,
      runs: runs.map((run) => ({
        ...run, productBugs: productBugsForTest(productBugs, run), workflowCatalog: catalogFor(run)
      }))
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/runs/{executionId}:
   *   get:
   *     summary: Single run with its task list and linked bugs
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: path, name: executionId, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: Run detail with catalog text for a matched test }
   *       404: { description: Run not found }
   */
  router.get('/runs/:executionId', requireAuth, safe(async function (req, res) {
    const executionId = req.params.executionId;
    const runR = await osSearch(RUNS_INDEX, {
      size: 1,
      query: { term: { execution_id: executionId } }
    });
    const hit = (runR.hits?.hits || [])[0];
    if (!hit) return res.status(404).json({ error: `Run not found: ${executionId}` });
    const run = { id: hit._id, ...hit._source };

    const [taskHits, catalogFor] = await Promise.all([
      searchAll(TASKS_INDEX, {
        query: { term: { execution_id: executionId } },
        sort: [{ ordinal: 'asc' }, { task_execution_id: 'asc' }]
      }),
      loadWorkflowCatalog([run])
    ]);
    const tasks = taskHits.map((taskHit) => ({ id: taskHit._id, ...taskHit._source }));

    let bugs = [];
    if (run.invocation_id) {
      const bugHits = await searchAll(BUGS_INDEX, {
        query: withoutHiddenIssues({ bool: { filter: [
          // Naming mismatch: RCA run_id matches execution invocation_id.
          // Execution run_id is obsolete legacy ETL data and is never this join key.
          { term: { run_id: run.invocation_id } },
          ...(run.workflow ? [{ bool: { should: [
            { term: { workflow: run.workflow } },
            { term: { impacted_workflows: run.workflow } }
          ], minimum_should_match: 1 } }] : [])
        ] } }),
        sort: [{ timestamp: 'desc' }, { root_cause_id: 'asc' }]
      });
      bugs = bugHits.map((h) => ({ id: h._id, ...h._source }));
    }
    res.json({ run: { ...run, workflowCatalog: catalogFor(run) }, tasks, bugs });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/bugs/jira-summary:
   *   get:
   *     summary: Jira issue totals, chart breakdowns and open priority bugs from the Workflow Validation reporter query
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string }, description: Match the selected RHOAI release against Jira Affects versions. }
   *       - { in: query, name: workflow, schema: { type: string }, description: Restrict the Jira query to keys from this test in the filtered run records. }
   *       - { in: query, name: testSuite, schema: { type: string }, description: Filter linked runs when a test is selected. }
   *       - { in: query, name: invocationId, schema: { type: string }, description: Filter linked runs when a test is selected. }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date }, description: Start of the run date range when a test is selected. }
   *       - { in: query, name: dateTo, schema: { type: string, format: date }, description: End of the run date range when a test is selected. }
   *       - { in: query, name: fbc, schema: { type: string }, description: Match a linked FBC fragment when a test is selected. }
   *       - { in: query, name: q, schema: { type: string }, description: Match the run findings search when a test is selected. }
   *       - { in: query, name: includeInternal, schema: { type: boolean, default: false }, description: Remove the Team and component exclusions }
   *       - { in: query, name: refresh, schema: { type: boolean, default: false }, description: Refresh the cached Jira result }
   *     responses:
   *       200: { description: "Jira counts and links scoped by version, internal-issue preference and the selected test" }
   *       502: { description: Jira search or test issue lookup unavailable or incomplete }
   */
  router.get('/bugs/jira-summary', requireAuth, async function (req, res) {
    try {
      const q = req.query;
      const version = typeof q.version === 'string' ? q.version.trim() : '';
      let testKeys;
      if (typeof q.workflow === 'string' && q.workflow) {
        const isClosed = () => Boolean(res.destroyed);
        const executionQuery = q.fbc ? await jiraExecutionQuery(q, isClosed) : undefined;
        const query = visibleJiraIssues(await jiraIssueQuery(q, executionQuery));
        const groups = await resolveJiraIssueGroups(query, q.includeInternal === 'false', isClosed);
        if (!groups) return;
        testKeys = new Set(groups.visibleKeys.map(key => groups.aliases.get(key) ?? key));
      }
      const summary = await readJiraSummary(q.includeInternal === 'true', q.refresh === 'true', version, testKeys);
      if (!res.destroyed) res.json(summary);
    } catch (error) {
      if (res.destroyed) return;
      console.warn('[workflow-validation] Jira summary unavailable', error instanceof Error ? error.name : 'UnknownError');
      res.status(502).json({ error: 'Jira summary unavailable' });
    }
  });

  /**
   * @openapi
   * /api/modules/workflow-validation/bugs/open-priority:
   *   get:
   *     summary: Open Blocker and Critical Jira bugs and optional status, assignment, and chart totals for the selected scope
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string }, description: Match the version on linked workflow executions. Both 3.6 and 3.6.0 match the same release. }
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: invocationId, schema: { type: string } }
   *       - { in: query, name: workflow, schema: { type: string } }
   *       - { in: query, name: q, schema: { type: string } }
   *       - { in: query, name: dateFrom, schema: { type: string } }
   *       - { in: query, name: dateTo, schema: { type: string } }
   *       - { in: query, name: fbc, schema: { type: string }, description: Match the exact FBC fragment reference. }
   *       - { in: query, name: includeInternal, schema: { type: boolean }, description: Include or exclude Jira-confirmed internal issues. }
   *       - { in: query, name: includeBreakdown, schema: { type: boolean } }
   *       - { in: query, name: refresh, schema: { type: boolean, default: false }, description: Bypass the Jira metadata cache }
   *     responses:
   *       200: { description: "Unique open priority bugs, linked Jira searches, and optional breakdowns. Incomplete counts reflect verified records and can be null." }
   *       502: { description: OpenSearch search failed or returned incomplete results }
   *       503: { description: OpenSearch unavailable }
   */
  router.get('/bugs/open-priority', requireAuth, safe(async function (req, res) {
    const q = req.query;
    const isClosed = () => Boolean(res.destroyed);
    const executionQuery = await jiraExecutionQuery(q, isClosed);
    const scopedFindings = q.includeBreakdown === 'true' || q.fbc
      ? visibleJiraIssues(await jiraIssueQuery(q, executionQuery)) : null;
    const groups = q.includeBreakdown === 'true' ? await readJiraIssueGroups(osSearch, scopedFindings, isClosed) : undefined;
    const summary = await readOpenPriorityBugs(osSearch, {
      findingQuery: q.fbc ? scopedFindings : visibleJiraIssues(jiraFindingFilters(q)),
      executionQuery, issueKeys: groups?.keys, occurrenceKeys: groups?.occurrences, jiraHost,
      lookup: enrichBugTickets.lookupPriorityIssues,
      refresh: q.refresh === 'true', isClosed,
      includeInternal: q.includeInternal === 'true' ? true : q.includeInternal === 'false' ? false : undefined
    });
    if (!isClosed()) res.json(summary);
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/bugs/fbc-fragments:
   *   get:
   *     summary: Exact FBC fragment references from recorded runs
   *     tags: [Workflow Validation]
   *     responses:
   *       200: { description: Recorded fragment filter options }
   */
  router.get('/bugs/fbc-fragments', requireAuth, safe(async function (_req, res) {
    const { client } = await getRuntimeClient();
    const { fbcExecutionField } = await imageMetadataFields(client);
    if (!fbcExecutionField) return res.json({ references: [] });
    const references = new Set();
    let after;
    do {
      if (res.destroyed) return;
      const result = await osSearch(IMAGES_INDEX, {
        size: 0,
        query: { exists: { field: FBC_RUN_KEY } },
        aggs: { fragments: {
          composite: {
            size: 250,
            sources: [{ run: { terms: { field: FBC_RUN_KEY } } }],
            ...(after ? { after } : {})
          },
          aggs: { latest: latestFbcObservation(fbcExecutionField) }
        } }
      });
      const page = result.aggregations?.fragments;
      if (result.timed_out || result._shards?.failed || !Array.isArray(page?.buckets)) {
        throw new Error('Incomplete FBC fragment options');
      }
      if (!page.buckets.length) break;
      for (const bucket of page.buckets) {
        const hit = bucket.latest?.hits?.hits?.[0];
        const { telemetry_suite: suite, invocation_id: invocationId } = hit?._source || {};
        if (!suite || !invocationId || fbcRunKey(suite, invocationId) !== bucket.key.run) continue;
        const fragment = readFbcFragment(hit, { suite, invocationId }, bucket.key.run);
        if (fragment.reference) references.add(fragment.reference);
      }
      if (page.after_key && page.after_key.run === after?.run) throw new Error('Repeated FBC fragment cursor');
      after = page.after_key;
    } while (after);
    res.json({ references: [...references].sort() });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/bugs:
   *   get:
   *     summary: Paginated Jira-linked issue list, excluding environment, credential, precondition, and automation findings
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string }, description: Match the version on linked workflow executions. Both 3.6 and 3.6.0 match the same release. }
   *       - { in: query, name: versions, schema: { type: array, maxItems: 50, items: { type: string } }, style: form, explode: true, description: In combined mode match any selected version using Runs version resolution. Cannot combine with version. }
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: invocationId, schema: { type: string } }
   *       - { in: query, name: category, schema: { type: string } }
   *       - { in: query, name: action, schema: { type: string } }
   *       - { in: query, name: opened, schema: { type: boolean } }
   *       - { in: query, name: q, schema: { type: string }, description: Failure summary text }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *       - { in: query, name: fbc, schema: { type: string }, description: Match the exact FBC fragment reference. }
   *       - { in: query, name: includeInternal, schema: { type: boolean }, description: Set to false to exclude Jira-confirmed internal issues before counting and paging. }
   *       - { in: query, name: includeFbc, schema: { type: boolean }, description: Include fragment metadata on linked occurrences. }
   *       - { in: query, name: includeLinks, schema: { type: boolean }, description: Include Jira links for all keys in the filtered OpenSearch issue and occurrence groups. }
   *       - { in: query, name: combined, schema: { type: boolean }, description: Combine the Jira reporter search and run-linked issues into unique tickets. }
   *       - { in: query, name: includeAdjacent, schema: { type: boolean }, description: In combined mode return three nearby pages in each direction and warm the other buckets. }
   *       - { in: query, name: refresh, schema: { type: boolean }, description: In combined mode refresh Jira metadata and invalidate the cached issue scope. }
   *       - { in: query, name: bucket, schema: { type: string, enum: [all, both, jiraOnly, runsOnly] }, description: Select a group in the combined issue list. }
   *       - { in: query, name: jiraScope, schema: { type: string, enum: [all, release, suite, date] }, description: The suite and date views require a matching run. }
   *       - { in: query, name: jiraComponent, schema: { type: string }, description: Select a Jira component using name:<label> or none. }
   *       - { in: query, name: jiraStatus, schema: { type: string }, description: Select a Jira status using name:<label>. }
   *       - { in: query, name: jiraPriority, schema: { type: string }, description: Select a Jira priority using name:<label> or none. }
   *       - { in: query, name: distinct, schema: { type: boolean, default: false }, description: Group by Jira key and return the latest matching occurrence per issue. Jira creation date sorting groups renamed issues under the current key. }
   *       - { in: query, name: sortBy, schema: { type: string, enum: [jiraCreated] }, description: Order by Jira creation date newest first and put unavailable dates last. }
   *       - { in: query, name: cursor, schema: { type: string }, description: Opaque pagination cursor for the selected mode }
   *       - { in: query, name: size, schema: { type: integer, default: 50 } }
   *     responses:
   *       200: { description: Jira issues or occurrences with filing and existing-match totals. Combined mode includes a status and assignment summary for the combined issues. }
   */
  router.get('/bugs', requireAuth, safe(async function (req, res) {
    if (req.query.combined === 'true') return serveCombinedJiraIssues(req.query, res);
    const size = paginationSize(req.query.size, 50);
    const distinct = req.query.distinct === 'true';
    const cursor = decodeCursor(req.query.cursor);
    const byCreated = req.query.sortBy === 'jiraCreated';
    const includeLinks = req.query.includeLinks === 'true';
    if (!byCreated && distinct && cursor && (cursor.length !== 1 || typeof cursor[0] !== 'string')) {
      const err = new Error('Invalid pagination cursor');
      err.code = 'BAD_REQUEST';
      throw err;
    }
    const q = req.query;
    const filterEntries = Object.keys(jiraFilterFields).filter(field => q[field] !== undefined && q[field] !== '');
    if (filterEntries.some(field => typeof q[field] !== 'string')) {
      throw Object.assign(new Error('Invalid Jira table filter'), { code: 'BAD_REQUEST' });
    }
    const hasTableFilters = filterEntries.length > 0;
    const isClosed = () => Boolean(res.destroyed);
    const executionQuery = q.fbc ? await jiraExecutionQuery(q, isClosed) : undefined;
    let query = visibleJiraIssues(await jiraIssueQuery(q, executionQuery));
    let createdOrder;
    let distinctCount;
    let links;
    let filterOptions;
    let aliases = new Map();
    let decisions;
    if (byCreated || q.includeInternal === 'false' || includeLinks || hasTableFilters) {
      const groups = await resolveJiraIssueGroups(query, q.includeInternal === 'false', isClosed);
      if (!groups) return;
      const { hidden, occurrences } = groups;
      let { visibleKeys } = groups;
      decisions = groups.decisions;
      aliases = groups.aliases;
      if (includeLinks || hasTableFilters) {
        const filtered = jiraTableFilters(visibleKeys, decisions, q);
        filterOptions = filtered.options;
        visibleKeys = filtered.keys;
      }
      if (hasTableFilters) {
        query = visibleKeys.length ? addFilter(query, { terms: { bug_key: visibleKeys } }) : { match_none: {} };
      } else if (hidden.size) {
        query = addFilter(query, { bool: { must_not: [{ terms: { bug_key: [...hidden] } }] } });
      }
      distinctCount = new Set(visibleKeys.map(key => aliases.get(key) ?? key)).size;
      if (includeLinks) {
        const allowed = new Set(visibleKeys);
        links = jiraGroupLinks(jiraHost, {
          ...Object.fromEntries(Object.entries(occurrences).map(([group, members]) => [
            group, members.filter(key => allowed.has(key)).map(key => aliases.get(key) ?? key)
          ])),
          tickets: visibleKeys.map(key => aliases.get(key) ?? key)
        });
      }
      if (byCreated) createdOrder = jiraCreatedOrder({ keys: visibleKeys, aliases, decisions, query, distinct, size, cursor });
    }
    const after = createdOrder ? cursor?.slice(1) : cursor;
    const sort = [{ timestamp: 'desc' }, { root_cause_id: 'asc' }];
    const jiraKeys = aliases.size ? {
      script: {
        lang: 'painless',
        source: "String key = doc['bug_key'].value; return params.aliases.getOrDefault(key, key);",
        params: { aliases: Object.fromEntries(aliases) }
      }
    } : { field: 'bug_key' };
    const sources = [{ jiraKey: { terms: jiraKeys } }];
    if (createdOrder) {
      sort.unshift({ _script: { type: 'number', script: createdOrder.script, order: 'desc' } });
      sources.unshift({ jiraCreated: { terms: { script: createdOrder.script, value_type: 'long', order: 'desc' } } });
    }
    const occurred = { value_count: { field: 'root_cause_id' } };
    const body = {
      size: distinct ? 0 : size + 1,
      track_total_hits: true,
      query,
      ...(!distinct ? {
        sort,
        ...(after ? { search_after: after } : {})
      } : {}),
      aggs: {
        total: occurred,
        opened: { filter: occurrenceFilters.opened, aggs: { count: occurred } },
        matched: { filter: occurrenceFilters.existing, aggs: { count: occurred } },
        ...(distinctCount === undefined ? { distinct_jira: { cardinality: { field: 'bug_key', precision_threshold: 40000 } } } : {}),
        by_category: { terms: { field: 'category', size: 20 } },
        by_action: { terms: { field: 'action', size: 20 } },
        ...(distinct ? { issues: {
          composite: {
            size: createdOrder ? size + 1 : size,
            sources,
            ...(after ? { after: createdOrder ? { jiraCreated: after[0], jiraKey: after[1] } : { jiraKey: after[0] } } : {})
          },
          aggs: { latest: { top_hits: {
            size: 1,
            sort: [{ timestamp: 'desc' }, { root_cause_id: 'asc' }]
          } } }
        } } : {})
      }
    };
    const r = await osSearch(BUGS_INDEX, body);
    if (createdOrder && (r.timed_out || r._shards?.failed)) throw new Error('Incomplete Jira results');
    const a = r.aggregations || {};
    const distinctJira = distinctCount ?? a.distinct_jira?.value ?? 0;
    const buckets = bucketList(a.issues);
    const pageBuckets = createdOrder ? buckets.slice(0, size) : buckets;
    const hits = distinct
      ? pageBuckets.map((bucket) => ({
        ...bucket.latest?.hits?.hits?.[0],
        occurrenceCount: bucket.doc_count
      })).filter((hit) => hit._id)
      : (r.hits?.hits || []);
    const pageHits = distinct ? hits : hits.slice(0, size);
    const nextKey = createdOrder ? (buckets.length > size ? pageBuckets.at(-1)?.key : null) : a.issues?.after_key;
    const nextSort = distinct
      ? (nextKey ? (createdOrder ? [nextKey.jiraCreated, nextKey.jiraKey] : [nextKey.jiraKey]) : null)
      : (hits.length > size ? pageHits.at(-1)?.sort : null);
    const occurrenceRunIds = [...new Set(pageHits.map((hit) => hit._source?.run_id).filter(Boolean))];
    // Naming mismatch: RCA run_id is looked up as execution invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    const linkedExecutions = occurrenceRunIds.length ? await searchAll(RUNS_INDEX, {
      query: executionQuery || q.version || q.testSuite
        ? addFilter(executionQuery || runFilters({ version: q.version, testSuite: q.testSuite }), { terms: { invocation_id: occurrenceRunIds } })
        : { terms: { invocation_id: occurrenceRunIds } },
      sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
      _source: ['execution_id', 'invocation_id', 'workflow', 'rhoai_version', 'telemetry_suite']
    }) : [];
    const fragments = q.fbc || q.includeFbc === 'true'
      ? await jiraPageFragments(linkedExecutions, isClosed).catch((error) => {
        if (q.fbc) throw error;
        return new Map();
      }) : new Map();
    const executionByOccurrence = new Map();
    for (const execution of linkedExecutions) {
      const source = execution._source || {};
      const key = `${source.invocation_id || ''}\u0000${source.workflow || ''}`;
      if (!executionByOccurrence.has(key)) executionByOccurrence.set(key, {
        execution_id: source.execution_id || execution._id,
        execution_rhoai_version: source.rhoai_version,
        fbcFragment: fragments.get(fbcRunKey(source.telemetry_suite, source.invocation_id))
      });
    }
    res.json({
      total: distinct ? distinctJira : (r.hits?.total?.value || 0),
      size,
      ...(links ? { links } : {}),
      ...(filterOptions ? { filterOptions } : {}),
      nextCursor: encodeCursor(nextSort && createdOrder ? [createdOrder.snapshot, ...nextSort] : nextSort),
      kpis: {
        total: a.total?.value || 0,
        opened: a.opened?.count?.value ?? a.opened?.doc_count ?? 0,
        existing: a.matched?.count?.value ?? a.matched?.doc_count ?? 0,
        distinctJira
      },
      byCategory: bucketList(a.by_category).map((b) => ({ category: b.key, count: b.doc_count })),
      byAction: bucketList(a.by_action).map((b) => ({ action: b.key, count: b.doc_count })),
      bugs: pageHits.map((h) => {
        const bug = h._source || {};
        const candidateWorkflows = [bug.workflow, ...(bug.impacted_workflows || [])].filter(Boolean);
        const execution = candidateWorkflows
          .map((workflow) => executionByOccurrence.get(`${bug.run_id || ''}\u0000${workflow}`))
          .find(Boolean);
        const jiraCreated = createdOrder?.dates[bug.bug_key];
        const currentKey = aliases.get(bug.bug_key);
        return { id: h._id, ...bug, ...(distinct ? { occurrenceCount: h.occurrenceCount } : {}),
          ...(currentKey ? { bug_key: currentKey, jira_url: issueUrl(jiraHost, currentKey) } : {}),
          ...(decisions ? { jiraDetails: jiraIssueMetadata(decisions.get(bug.bug_key)) } : {}),
          ...(createdOrder ? { jiraCreatedAt: Number.isFinite(jiraCreated) ? new Date(jiraCreated).toISOString() : null } : {}),
          ...(execution?.execution_id ? execution : {}) };
      })
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/bugs/details:
   *   get:
   *     summary: Jira issue details for visible Workflow Validation bug keys
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: keys, required: true, schema: { type: string, maxLength: 4096 }, description: Up to 100 comma-separated Jira issue keys }
   *     responses:
   *       200: { description: "Details keyed by recorded issue key. Null status means unavailable. A null assignee means unassigned. A missing assignee means Jira did not supply the assignment. Summary and creation time are returned when available." }
   *       400: { description: Invalid issue key selection }
   *       502: { description: OpenSearch search failed or returned incomplete results }
   *       503: { description: OpenSearch unavailable }
   */
  router.get('/bugs/details', requireAuth, safe(async function (req, res) {
    const input = req.query.keys;
    const requested = typeof input === 'string' && input.length <= 4096 ? input.split(',').map(key => key.trim().toUpperCase()) : [];
    if (!requested.length || requested.length > 100 || requested.some(key => !jiraKey(key))) {
      return res.status(400).json({ error: 'Provide up to 100 valid Jira issue keys.' });
    }
    const keys = [...new Set(requested)];
    // Limit lookups to Jira keys already visible through Workflow Validation.
    const result = await osSearch(BUGS_INDEX, {
      size: 0,
      query: visibleJiraIssues({ bool: { filter: [{ terms: { bug_key: keys } }] } }),
      aggs: { linked: { terms: { field: 'bug_key', size: keys.length } } }
    });
    const buckets = result.aggregations?.linked?.buckets;
    if (result.timed_out || result._shards?.failed || !Array.isArray(buckets)) throw new Error('Incomplete linked Jira issue results');
    if (res.destroyed) return;
    const linked = new Set(buckets.map(bucket => bucket.key));
    const decisions = await readJiraIssueDecisions(keys.filter(key => linked.has(key)), enrichBugTickets.lookupPriorityIssues);
    if (!res.destroyed) res.json({ issues: Object.fromEntries([...decisions].map(([key, decision]) => [key, {
      ...jiraIssueMetadata(decision), summary: decision?.details?.summary, created: decision?.details?.created
    }])) });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/workflows:
   *   get:
   *     summary: Per-workflow rollup — pass rate, latest result, cost, bugs (respects filters)
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: verdict, schema: { type: string } }
   *       - { in: query, name: q, schema: { type: string }, description: Partial workflow name }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *     responses:
   *       200: { description: Workflow rollup list }
   */
  router.get('/workflows', requireAuth, safe(async function (req, res) {
    const query = runFilters(req.query);
    const workflowBuckets = [];
    let after;
    do {
      const response = await osSearch(RUNS_INDEX, {
        size: 0,
        query,
        aggs: {
          by_workflow: {
            composite: {
              size: 200,
              sources: [{ workflow: { terms: { field: 'workflow' } } }],
              ...(after ? { after } : {})
            },
            aggs: {
              pass_rate: { avg: { field: 'passed_int' } },
              avg_dur: { avg: { field: 'duration_s' } },
              ai_cost: { sum: { field: 'cost_usd' } },
              ai_cost_count: { value_count: { field: 'cost_usd' } },
              bugs: { sum: { field: 'bug_count' } },
              bugs_count: { value_count: { field: 'bug_count' } },
              tags: { terms: { field: 'tags', size: 20 } },
              latest: { top_hits: {
                size: 1,
                sort: [{ timestamp: 'desc' }],
                _source: ['execution_id', 'workflow_label', 'verdict', 'timestamp', 'rhoai_version', 'tasks_passed', 'tasks_total']
              } }
            }
          }
        }
      });
      const aggregation = response.aggregations?.by_workflow;
      workflowBuckets.push(...bucketList(aggregation));
      after = aggregation?.after_key;
    } while (after);

    const tagCounts = new Map();
    for (const workflowBucket of workflowBuckets) {
      for (const tag of bucketList(workflowBucket.tags)) {
        tagCounts.set(tag.key, (tagCounts.get(tag.key) || 0) + tag.doc_count);
      }
    }
    const workflowRows = workflowBuckets.map((bkt) => {
      const latest = bkt.latest?.hits?.hits?.[0]?._source || {};
      return {
        workflow: bkt.key.workflow,
        workflowLabel: latest.workflow_label || bkt.key.workflow,
        tags: bucketList(bkt.tags).map((tag) => tag.key),
        runs: bkt.doc_count,
        passRate: bkt.pass_rate?.value ?? null,
        avgDuration: valueOrNull(bkt.avg_dur),
        aiCost: bkt.ai_cost_count?.value === bkt.doc_count ? valueOrNull(bkt.ai_cost) : null,
        bugs: bkt.bugs_count?.value === bkt.doc_count ? valueOrNull(bkt.bugs) : null,
        latestVerdict: latest.verdict || null,
        latestVersion: latest.rhoai_version || null,
        latestTimestamp: latest.timestamp || null,
        latestExecutionId: latest.execution_id || null
      };
    });
    const trendProductBugs = await productBugFindings(req.query, {
      workflows: workflowRows.map((row) => row.workflow).filter(Boolean)
    });
    res.json({
      tags: [...tagCounts].sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]) => ({ tag, count })),
      workflows: workflowRows.map((row) => ({
        ...row,
        productBugs: productBugsForTest(trendProductBugs, row)
      })).sort((a, b) => b.runs - a.runs || a.workflow.localeCompare(b.workflow))
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/workflow-history:
   *   get:
   *     summary: Full run history + linked bugs for a single workflow
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: workflow, required: true, schema: { type: string } }
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
   *       - { in: query, name: dateTo, schema: { type: string, format: date } }
   *     responses:
   *       200: { description: Workflow history with catalog text when the workflow can be identified }
   *       400: { description: Missing workflow param }
   */
  router.get('/workflow-history', requireAuth, safe(async function (req, res) {
    const workflow = req.query.workflow;
    if (!workflow) return res.status(400).json({ error: 'workflow query param is required' });

    const runHits = await searchAll(RUNS_INDEX, {
      query: runFilters({ ...req.query, workflow, q: '', verdict: '' }),
      sort: [{ timestamp: 'asc' }, { execution_id: 'asc' }],
      _source: [
        'execution_id', 'invocation_id', 'rhoai_version', 'verdict', 'timestamp',
        'duration_s', 'tasks_total', 'tasks_passed', 'tasks_failed',
        'cost_usd', 'model', 'cluster_name', 'classification', 'confidence', 'workflow', 'workflow_id', 'workflow_label',
        'telemetry_origin'
      ]
    });
    const runs = runHits.map((h) => ({ id: h._id, ...h._source }));
    const catalogFor = await loadWorkflowCatalog(runs.length ? runs : [{ workflow }]);
    const entry = catalogFor(runs[0] || { workflow });

    let bugs = [];
    // Naming mismatch: RCA run_id joins to execution invocation_id.
    // Execution run_id is obsolete legacy ETL data and is never this join key.
    const invocationIds = [...new Set(runs.map((r) => r.invocation_id).filter(Boolean))];
    if (invocationIds.length) {
      const bugHits = await searchAll(BUGS_INDEX, {
        query: withoutHiddenIssues({
          bool: {
            filter: [{ terms: { run_id: invocationIds } }],
            should: [
              { term: { workflow } },
              { term: { impacted_workflows: workflow } }
            ],
            minimum_should_match: 1
          }
        }),
        sort: [{ timestamp: 'desc' }, { root_cause_id: 'asc' }]
      });
      bugs = bugHits.map((h) => ({ id: h._id, ...h._source }));
    }

    const passed = runs.filter((r) => r.verdict === 'PASS').length;
    const failed = runs.filter((r) => r.verdict === 'FAIL').length;
    const errors = runs.filter((r) => r.verdict === 'ERROR').length;
    const decided = passed + failed;
    res.json({
      workflow,
      workflowLabel: runs.find((run) => run.workflow_label)?.workflow_label || workflow,
      // A history grouped by the recorded name can contain several workflow IDs.
      workflowCatalog: runs.every((run) => catalogFor(run) === entry) ? entry : undefined,
      summary: {
        runs: runs.length,
        passed,
        failed,
        errors,
        passRate: decided ? passed / decided : null,
        latestVerdict: runs.length ? runs[runs.length - 1].verdict : null
      },
      runs,
      bugs
    });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/compare-runs:
   *   get:
   *     summary: Available test-run invocations for comparison
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: testSuite, schema: { type: string } }
   *       - { in: query, name: version, schema: { type: string }, description: Match an execution version or a release family (family:3.7). }
   *     responses:
   *       200: { description: Test-run invocations with execution and test counts }
   */
  router.get('/compare-runs', requireAuth, safe(async function (req, res) {
    const buckets = [];
    let after;
    do {
      const response = await osSearch(RUNS_INDEX, {
        size: 0,
        query: runFilters({ testSuite: req.query.testSuite, version: req.query.version }),
        aggs: { runs: { composite: {
          size: 200,
          sources: [{ invocationId: { terms: { field: 'invocation_id' } } }],
          ...(after ? { after } : {})
        }, aggs: {
          tests: { cardinality: { field: 'workflow' } },
          latest: { max: { field: 'timestamp' } },
          version: { terms: { field: 'rhoai_version', size: 1 } }
        } } }
      });
      const aggregation = response.aggregations?.runs;
      buckets.push(...bucketList(aggregation));
      after = aggregation?.after_key;
    } while (after);
    res.json({ runs: buckets.map((bucket) => ({
      invocationId: bucket.key.invocationId,
      version: bucket.version?.buckets?.[0]?.key || null,
      executions: bucket.doc_count,
      tests: bucket.tests?.value || 0,
      latestTimestamp: bucket.latest?.value_as_string || null,
      latestTimestampMs: bucket.latest?.value || 0
    })).sort((a, b) => b.latestTimestampMs - a.latestTimestampMs) });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/run-compare:
   *   get:
   *     summary: Compare test results between two exact test-run invocations
   *     tags: [Workflow Validation]
   *     parameters:
   *       - { in: query, name: baselineInvocation, required: true, schema: { type: string } }
   *       - { in: query, name: targetInvocation, required: true, schema: { type: string } }
   *       - { in: query, name: version, schema: { type: string }, description: Match an execution version or a release family (family:3.7). }
   *       - { in: query, name: testSuite, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: Test-run comparison by test }
   *       400: { description: Missing test-run invocations }
   */
  router.get('/run-compare', requireAuth, safe(async function (req, res) {
    const { baselineInvocation, targetInvocation, testSuite, version } = req.query;
    if (!baselineInvocation || !targetInvocation || !testSuite) return res.status(400).json({ error: 'A test run and both invocation IDs are required' });

    const resultsByTest = async (invocationId) => {
      const cohortQuery = runFilters({ testSuite, invocationId, version });
      const rows = [];
      let after;
      do {
        const response = await osSearch(RUNS_INDEX, {
          size: 0,
          query: cohortQuery,
          aggs: {
            tests: {
              composite: {
                size: 200,
                sources: [{ workflow: { terms: { field: 'workflow' } } }],
                ...(after ? { after } : {})
              },
              aggs: {
                passed: { filter: { term: { passed: true } } },
                failed: { filter: { term: { verdict: 'FAIL' } } },
                errors: { filter: { term: { verdict: 'ERROR' } } },
                latest: {
                  top_hits: {
                    size: 1,
                    sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
                    _source: [
                      'execution_id', 'invocation_id', 'workflow', 'workflow_label', 'rhoai_version',
                      'verdict', 'timestamp', 'tasks_passed', 'tasks_failed', 'telemetry_origin'
                    ]
                  }
                }
              }
            }
          }
        });
        const aggregation = response.aggregations?.tests;
        for (const bucket of bucketList(aggregation)) {
          const hit = bucket.latest?.hits?.hits?.[0];
          if (hit) {
            const passed = bucket.passed?.doc_count || 0;
            const failed = bucket.failed?.doc_count || 0;
            const errors = bucket.errors?.doc_count || 0;
            const knownOutcomes = passed + failed + errors;
            rows.push({
            workflow: bucket.key.workflow,
            workflow_label: hit._source.workflow_label,
            executions: bucket.doc_count,
            passed,
            failed,
            errors,
            unknown: bucket.doc_count - knownOutcomes,
            passRate: knownOutcomes ? passed / knownOutcomes : null,
            latest: { id: hit._id, ...hit._source }
            });
          }
        }
        after = aggregation?.after_key;
      } while (after);
      return rows;
    };

    const [baselineRows, targetRows] = await Promise.all([resultsByTest(baselineInvocation), resultsByTest(targetInvocation)]);
    const mapA = new Map(baselineRows.map((row) => [row.workflow, row]));
    const mapB = new Map(targetRows.map((row) => [row.workflow, row]));
    const workflows = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();
    const [baselineProductBugs, targetProductBugs] = await Promise.all([
      productBugFindings({}, {
        // Naming mismatch: RCA run_id is the selected execution invocation_id.
        // Execution run_id is obsolete legacy ETL data and is never this join key.
        invocationIds: [baselineInvocation],
        workflows: [...mapA.keys()]
      }),
      productBugFindings({}, {
        // Naming mismatch: RCA run_id is the selected execution invocation_id.
        // Execution run_id is obsolete legacy ETL data and is never this join key.
        invocationIds: [targetInvocation],
        workflows: [...mapB.keys()]
      })
    ]);
    const classify = (a, b) => {
      if (a && !b) return 'not-in-target';
      if (!a && b) return 'not-in-baseline';
      if (a.passRate == null || b.passRate == null) return 'insufficient-data';
      if (b.passRate > a.passRate) return 'higher';
      if (b.passRate < a.passRate) return 'lower';
      return b.passRate === 1 ? 'same-passing' : 'same';
    };
    const rows = workflows.map((workflow) => {
      const a = mapA.get(workflow);
      const b = mapB.get(workflow);
      return {
        workflow,
        workflowLabel: b?.workflow_label || a?.workflow_label || workflow,
        baseline: a ? { ...a, productBugs: productBugsForTest(baselineProductBugs, a) } : null,
        target: b ? { ...b, productBugs: productBugsForTest(targetProductBugs, b) } : null,
        passRateChange: a?.passRate != null && b?.passRate != null ? b.passRate - a.passRate : null,
        change: classify(a, b)
      };
    });
    const tally = rows.reduce((counts, row) => {
      counts[row.change] = (counts[row.change] || 0) + 1;
      return counts;
    }, {});
    res.json({
      baseline: { invocationId: baselineInvocation, version: baselineRows[0]?.latest?.rhoai_version || null, tests: baselineRows.length },
      target: { invocationId: targetInvocation, version: targetRows[0]?.latest?.rhoai_version || null, tests: targetRows.length },
      testSuite,
      rows,
      tally
    });
  }));

};
