const { CATALOG_SNAPSHOTS_INDEX, RUNS_INDEX, BUGS_INDEX, readAll, selectedVersionFamily, versionFilter, exactVersionValues } = require('./opensearch');
const externalSuiteValues = require('../lib/external-suites.json');

const externalSuites = Object.keys(externalSuiteValues);
const versionRules = import('../lib/versions.js');

const RUN_SORT = [{ timestamp: 'desc' }, { execution_id: 'asc' }];
const FINDING_SORT = [{ timestamp: 'desc' }, { root_cause_id: 'asc' }];
const failedRun = run => ['FAIL', 'ERROR'].includes(run?.verdict);
const compareText = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const numberOrNull = value => Number.isFinite(value) ? value : null;
const sortValues = {
  workflow: row => row.title,
  area: row => row.primary_area || row.areas?.join(', ') || null,
  tasks: row => row.has_committed_plan ? numberOrNull(row.tasks_total) : null,
  latest: row => numberOrNull(Date.parse(row.latest?.timestamp)),
  duration: row => numberOrNull(row.latest?.duration_s),
  filed: row => row.latest ? row.filed : null,
  comparison: row => row.comparison
};
const RUN_FIELDS = [
  'execution_id', 'invocation_id', 'workflow_id', 'workflow', 'timestamp', 'verdict',
  'duration_s', 'rhoai_version', 'specs_branch', 'specs_commit_sha', 'ci_branch',
  'ci_commit_sha', 'ci_job_url', 'ci_platform', 'telemetry_suite'
];
const GITLAB_PROJECTS = [
  'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows/-/jobs/',
  'https://gitlab.com/redhat/rhel-ai/workflow-validation/rhoai-customer-workflows/-/jobs/'
];
const validBranch = /^(main|rhoai-\d+(?:\.\d+)?)$/;
// Older snapshots can only be compared by their display fields.
function sameDefinition(entry, counterpart) {
  return entry.definition_hash === counterpart.definition_hash
    && (entry.schema_version !== '2.1' || counterpart.schema_version !== '2.1'
      || entry.task_plan_hash === counterpart.task_plan_hash);
}
const term = (field, value) => ({ term: { [field]: value } });
const terms = (field, values) => ({ terms: { [field]: values } });
const filters = (...clauses) => ({ bool: { filter: clauses } });
const either = (...clauses) => ({ bool: { should: clauses, minimum_should_match: 1 } });
const hits = (response) => {
  if (response.timed_out || response._shards?.failed || !Array.isArray(response.hits?.hits)) {
    throw new Error('Incomplete catalog search');
  }
  return response.hits.hits.map(hit => hit._source);
};

function verifiedCiSpecs(run) {
  return String(run.ci_platform).toLowerCase() === 'gitlab' && GITLAB_PROJECTS.some(prefix =>
    String(run.ci_job_url).startsWith(prefix) && /^\d+$/.test(run.ci_job_url.slice(prefix.length)));
}

function attributableRun(run, branch) {
  if (run.specs_branch) {
    return run.specs_branch === branch ? { ...run, branchSource: 'recorded' } : null;
  }
  return run.ci_branch === branch && verifiedCiSpecs(run)
    ? { ...run, specs_commit_sha: run.ci_commit_sha, branchSource: 'verified CI' }
    : null;
}

function runQuery(branch, ids, names, scope) {
  const branchFilter = either(
    term('specs_branch', branch),
    { bool: {
      filter: [term('ci_branch', branch), term('ci_platform', 'gitlab')],
      must_not: [{ exists: { field: 'specs_branch' } }]
    } }
  );
  const identities = [];
  if (ids.length) identities.push(terms('workflow_id', ids));
  if (names.length) identities.push(terms('workflow', names));
  const clauses = [branchFilter, either(...identities)];
  if (scope.version) clauses.push(versionFilter(scope.version));
  if (scope.days) clauses.push({ range: { timestamp: { gte: `now-${scope.days}d/d` } } });
  const query = filters(...clauses);
  if (scope.suites?.length) {
    const telemetrySuites = scope.suites.flatMap(suite => Object.hasOwn(externalSuiteValues, suite) ? externalSuiteValues[suite] : [suite]);
    query.bool.filter.push(terms('telemetry_suite', telemetrySuites));
  } else {
    query.bool.must_not = [term('telemetry_suite', 'smoke')];
  }
  return query;
}

function catalogSuite(value) {
  if (typeof value !== 'string' || !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(value) || value === 'smoke') return '';
  return value === 'release-gate' ? 'release_gate' : value;
}

function workflowSuites(entry) {
  const suites = (entry.suites || []).map(catalogSuite).filter(Boolean);
  if (entry.tags?.includes('@aramco')) suites.push('aramco');
  if (entry.release_gate) suites.push('release_gate');
  return [...new Set(suites)].sort();
}

function scopeFrom(query) {
  const externalOnly = query.externalOnly === 'true';
  const requested = catalogSuite(query.suite);
  const suite = !externalOnly || externalSuites.includes(requested) ? requested : '';
  return {
    version: typeof query.version === 'string' ? query.version.slice(0, 100) : '',
    days: ['7', '30', '90', '365'].includes(query.days) ? query.days : '',
    externalOnly,
    suites: suite ? [suite] : externalOnly ? externalSuites : []
  };
}

function inSuiteScope(entry, scope) {
  return !scope.suites.length || entry.suites.some(suite => scope.suites.includes(suite));
}

function productAreas(entry) {
  return [entry.primary_area, ...(entry.areas || [])].filter(value => typeof value === 'string' && value);
}

function sortWorkflows(rows, field, direction) {
  const sortValue = sortValues[field];
  const sign = direction === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    const left = sortValue(a), right = sortValue(b);
    if (left == null && right != null) return 1;
    if (right == null && left != null) return -1;
    const order = left == null ? 0 : typeof left === 'number' ? left - right : compareText(left, right);
    return order * sign || compareText(a.title, b.title) || a.workflow_id.localeCompare(b.workflow_id);
  });
}

function page(rows, query) {
  const offset = Math.min(10000, Math.max(0, Number.parseInt(query.cursor, 10) || 0));
  const entries = rows.slice(offset, offset + 25);
  return { entries, total: rows.length, nextCursor: offset + entries.length < rows.length ? String(offset + entries.length) : null };
}

function belongsTo(run, definition) {
  if (definition.id_kind === 'derived') return run.workflow === definition.workflow;
  return run.workflow_id === definition.workflow_id || (!run.workflow_id && run.workflow === definition.workflow);
}

function linkedFindings(findings, runs) {
  const byInvocation = new Map();
  for (const run of runs) {
    if (!run.invocation_id) continue;
    const matching = byInvocation.get(run.invocation_id) || [];
    matching.push(run);
    byInvocation.set(run.invocation_id, matching);
  }
  return findings.flatMap(finding => {
    const matching = (byInvocation.get(finding.run_id) || []).filter(run =>
      run.workflow && (finding.impacted_workflows?.includes(run.workflow) || finding.workflow === run.workflow));
    return matching.length ? [{
      ...finding,
      execution_id: matching.length === 1 ? matching[0].execution_id : null,
      association: matching.length === 1 ? 'Workflow in invocation' : 'Shared workflow finding in invocation'
    }] : [];
  });
}

function durationSummary(runs) {
  const durations = runs.map(run => run.duration_s).filter(Number.isFinite).sort((a, b) => a - b);
  if (!durations.length) return null;
  const middle = Math.floor(durations.length / 2);
  return {
    samples: durations.length,
    median: durations.length % 2 ? durations[middle] : (durations[middle - 1] + durations[middle]) / 2,
    p90: durations[Math.ceil(durations.length * 0.9) - 1]
  };
}

function registerCatalog(router, { requireAuth, safe, search, visibleJiraIssues }) {
  async function readHead(branch) {
    if (!validBranch.test(branch)) return null;
    const response = await search(CATALOG_SNAPSHOTS_INDEX, { size: 1, query: filters(term('kind', 'branch-head'), term('branch', branch)) });
    return hits(response)[0] || null;
  }

  async function definitions(head, id, isClosed = () => false) {
    const clauses = [
      term('kind', 'workflow'), term('branch', head.branch), term('branch_commit_sha', head.branch_commit_sha)
    ];
    if (id) clauses.push(term('workflow_id', id));
    const body = {
      query: filters(...clauses),
      sort: [{ workflow_id: 'asc' }],
      ...(id ? {} : { _source: { excludes: ['tasks', 'description'] } })
    };
    const entries = id
      ? hits(await search(CATALOG_SNAPSHOTS_INDEX, { ...body, size: 1 }))
      : await readAll(search, CATALOG_SNAPSHOTS_INDEX, body, isClosed);
    if (!id && entries.length !== head.workflow_count) throw new Error('Incomplete workflow snapshot');
    return entries.map(entry => ({ ...entry, suites: workflowSuites(entry) }));
  }

  async function branchRuns(branch, entries, scope, isClosed = () => false) {
    if (!entries.length) return [];
    const ids = entries.filter(entry => entry.id_kind !== 'derived').map(entry => entry.workflow_id);
    const names = [...new Set(entries.map(entry => entry.workflow))];
    const runs = await readAll(search, RUNS_INDEX, {
      query: runQuery(branch, ids, names, scope), sort: RUN_SORT, _source: RUN_FIELDS
    }, isClosed);
    return runs.map(run => attributableRun(run, branch)).filter(Boolean);
  }

  async function loadFindings(runs, isClosed) {
    const invocations = [...new Set(runs.map(run => run.invocation_id).filter(Boolean))];
    if (!invocations.length) return [];
    const findings = await readAll(search, BUGS_INDEX, {
      query: visibleJiraIssues(filters(
        terms('run_id', invocations), terms('action', ['FILED', 'EXISTING', 'MATCH'])
      )),
      sort: FINDING_SORT
    }, isClosed);
    return findings;
  }

  async function addFiledCounts(rows, isClosed) {
    const findings = await loadFindings(rows.map(row => row.latest).filter(Boolean), isClosed).catch(() => null);
    const byInvocation = new Map();
    for (const finding of findings || []) {
      if (finding.action !== 'FILED') continue;
      if (!byInvocation.has(finding.run_id)) byInvocation.set(finding.run_id, []);
      byInvocation.get(finding.run_id).push(finding);
    }
    for (const row of rows) {
      const filed = row.latest ? linkedFindings(byInvocation.get(row.latest.invocation_id) || [], [row.latest]) : [];
      row.filed = findings ? new Set(filed.map(finding => finding.bug_key)).size : null;
    }
  }

  async function withWorkflow(req, res, handler) {
    const head = await readHead(req.params.branch);
    const [entry] = head ? await definitions(head, req.params.workflowId) : [];
    if (!entry) return res.status(404).json({ error: 'Workflow definition not found on this branch' });
    return handler(entry, head);
  }

  /**
   * @openapi
   * /api/modules/workflow-validation/catalog/branches:
   *   get:
   *     tags: [Workflow Validation]
   *     summary: Published specs branches and snapshot freshness
   *     responses:
   *       200: { description: Branch heads }
   */
  router.get('/catalog/branches', requireAuth, safe(async (req, res) => {
    const response = await search(CATALOG_SNAPSHOTS_INDEX, { size: 200, query: term('kind', 'branch-head') });
    const branches = hits(response).sort((a, b) => Number(b.is_default_branch) - Number(a.is_default_branch)
      || a.branch.localeCompare(b.branch, 'en', { numeric: true }));
    res.json({ branches });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/catalog/workflows:
   *   get:
   *     tags: [Workflow Validation]
   *     summary: Page of workflow definitions with branch-scoped latest results
   *     parameters:
   *       - { in: query, name: branch, schema: { type: string } }
   *       - { in: query, name: version, schema: { type: string } }
   *       - { in: query, name: days, schema: { type: string } }
   *       - { in: query, name: search, schema: { type: string } }
   *       - { in: query, name: suite, schema: { type: string }, description: Filter definitions and executions by a Catalog suite }
   *       - { in: query, name: area, schema: { type: string }, description: Match a workflow's primary or additional product area }
   *       - { in: query, name: externalOnly, schema: { type: boolean }, description: Limit the scope to Aramco and Release Gate }
   *       - { in: query, name: state, schema: { type: string, enum: [recorded, failed, historyFailed, noRun] }, description: Filter workflows by result in the selected scope }
   *       - { in: query, name: sort, schema: { type: string, enum: [workflow, area, tasks, latest, duration, filed, comparison] }, description: Column to sort before paging }
   *       - { in: query, name: direction, schema: { type: string, enum: [asc, desc] } }
   *       - { in: query, name: cursor, schema: { type: string } }
   *     responses:
   *       200: { description: "Definitions, counts, branch suite and product area options, and cursor" }
   *       404: { description: Branch snapshot unavailable }
   */
  router.get('/catalog/workflows', requireAuth, safe(async (req, res) => {
    const head = await readHead(req.query.branch || 'main');
    if (!head) return res.status(404).json({ error: 'No catalog snapshot has been published for this branch' });
    const scope = scopeFrom(req.query);
    const complete = () => res.destroyed;
    const entries = await definitions(head, undefined, complete);
    const suites = [...new Set(entries.flatMap(entry => entry.suites))].sort();
    const areas = [...new Set(entries.flatMap(productAreas))].sort(compareText);
    const area = typeof req.query.area === 'string' ? req.query.area.trim() : '';
    const inArea = entry => !area || productAreas(entry).includes(area);
    const scopedEntries = entries.filter(entry => inSuiteScope(entry, scope));
    const main = req.query.compare === 'true' && !head.is_default_branch ? await readHead('main') : null;
    const [allVersions, mainEntries] = await Promise.all([
      branchRuns(head.branch, scopedEntries, { ...scope, version: '' }, complete).catch(() => null),
      main ? definitions(main, undefined, complete) : []
    ]);
    const versions = [...new Set((allVersions || []).map(run => run.rhoai_version).filter(Boolean))]
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    const family = selectedVersionFamily(scope.version);
    const { releaseFamily } = await versionRules;
    const exactVersions = exactVersionValues(scope.version);
    const scoped = (allVersions || []).filter(run => !scope.version || (family
      ? releaseFamily(run.rhoai_version) === family : exactVersions.includes(run.rhoai_version)));
    const ids = new Map();
    const names = new Map();
    for (const run of scoped) {
      for (const [group, key] of [[ids, run.workflow_id], [names, run.workflow]]) {
        if (!key) continue;
        if (!group.has(key)) group.set(key, []);
        group.get(key).push(run);
      }
    }
    const mainById = new Map(mainEntries.filter(entry => entry.id_kind === 'stable').map(entry => [entry.workflow_id, entry]));
    const searchText = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase().slice(0, 150) : '';
    const rows = scopedEntries.flatMap(entry => {
      if (!inArea(entry)) return [];
      if (searchText && ![entry.title, entry.summary, entry.workflow_id, ...(entry.tags || [])]
        .some(value => value?.toLowerCase().includes(searchText))) return [];
      const matchingIds = ids.get(entry.workflow_id) || [];
      const matchingNames = names.get(entry.workflow) || [];
      const runs = entry.id_kind === 'derived' ? matchingNames : [...matchingIds, ...matchingNames.filter(run => !run.workflow_id)]
        .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)) || String(a.execution_id).localeCompare(String(b.execution_id)));
      const latest = runs[0] || null;
      const definitionChanged = Boolean(latest?.specs_commit_sha && latest.specs_commit_sha !== head.branch_commit_sha);
      if (req.query.gate === 'true' && !entry.release_gate) return [];
      if (req.query.gpu === 'true' && !entry.tags?.includes('@GPU') && !entry.requirements?.some(value => /\bgpu\b/i.test(value))) return [];
      if (req.query.changed === 'true' && !definitionChanged) return [];
      if (req.query.noPlan === 'true' && entry.has_committed_plan) return [];
      const counterpart = mainById.get(entry.workflow_id);
      const comparison = !main ? null : entry.id_kind !== 'stable' ? 'Branch-local definition'
        : !counterpart ? 'Only on this branch' : sameDefinition(entry, counterpart) ? 'Unchanged' : 'Definition changed';
      const suites = scope.externalOnly ? entry.suites.filter(suite => externalSuites.includes(suite)) : entry.suites;
      const lastFailure = runs.find(failedRun) || null;
      return [{ ...entry, suites, latest, lastFailure, definitionChanged, comparison, durationTrend: main ? durationSummary(runs) : null }];
    });
    const failed = row => failedRun(row.latest);
    const historyFailed = row => Boolean(row.lastFailure);
    const counts = {
      defined: rows.length,
      recorded: allVersions ? rows.filter(row => row.latest).length : null,
      failed: allVersions ? rows.filter(failed).length : null,
      historyFailed: allVersions ? rows.filter(historyFailed).length : null,
      noRun: allVersions ? rows.filter(row => !row.latest).length : null
    };
    const comparisons = main ? mainEntries.filter(entry => entry.id_kind === 'stable' && inSuiteScope(entry, scope) && inArea(entry)
      && !entries.some(other => other.id_kind === 'stable' && other.workflow_id === entry.workflow_id))
      .map(({ workflow_id, title }) => ({ workflow_id, title })) : [];
    const states = { recorded: row => Boolean(row.latest), failed, historyFailed, noRun: row => !row.latest };
    const predicate = allVersions && Object.hasOwn(states, req.query.state) ? states[req.query.state] : null;
    const matchingRows = predicate ? rows.filter(predicate) : rows;
    const requestedSort = req.query.sort;
    const validSort = typeof requestedSort === 'string' && Object.hasOwn(sortValues, requestedSort);
    const sort = validSort && (requestedSort !== 'comparison' || main) ? requestedSort : 'workflow';
    const direction = sort === requestedSort ? req.query.direction : 'asc';
    if (sort === 'filed') await addFiledCounts(matchingRows, complete);
    sortWorkflows(matchingRows, sort, direction);
    const result = page(matchingRows, req.query);
    if (sort !== 'filed') await addFiledCounts(result.entries, complete);
    res.json({ ...result, counts, versions, suites, areas, resultsAvailable: allVersions !== null, comparisons, head });
  }));

  /**
   * @openapi
   * /api/modules/workflow-validation/catalog/workflows/{branch}/{workflowId}:
   *   get:
   *     tags: [Workflow Validation]
   *     summary: Branch-local definition and its committed task plans
   *     parameters:
   *       - { in: path, name: branch, required: true, schema: { type: string } }
   *       - { in: path, name: workflowId, required: true, schema: { type: string } }
   *     responses:
   *       200: { description: Workflow definition }
   *       404: { description: Workflow definition unavailable }
   */
  router.get('/catalog/workflows/:branch/:workflowId', requireAuth, safe((req, res) =>
    withWorkflow(req, res, (entry, head) => res.json({ entry, head }))));

  /**
   * @openapi
   * /api/modules/workflow-validation/catalog/workflows/{branch}/{workflowId}/runs:
   *   get:
   *     tags: [Workflow Validation]
   *     summary: Branch-scoped workflow execution history
   *     parameters:
   *       - { in: path, name: branch, required: true, schema: { type: string } }
   *       - { in: path, name: workflowId, required: true, schema: { type: string } }
   *       - { in: query, name: suite, schema: { type: string }, description: Filter by execution suite }
   *       - { in: query, name: externalOnly, schema: { type: boolean }, description: Limit executions to Aramco and Release Gate }
   *     responses:
   *       200: { description: Executions and cursor }
   */
  router.get('/catalog/workflows/:branch/:workflowId/runs', requireAuth, safe((req, res) =>
    withWorkflow(req, res, async (entry, head) => {
      const runs = await branchRuns(head.branch, [entry], scopeFrom(req.query), () => res.destroyed);
      res.json(page(runs.filter(run => belongsTo(run, entry)), req.query));
    })));

  /**
   * @openapi
   * /api/modules/workflow-validation/catalog/workflows/{branch}/{workflowId}/findings:
   *   get:
   *     tags: [Workflow Validation]
   *     summary: Jira issues associated with branch-scoped workflow executions
   *     parameters:
   *       - { in: path, name: branch, required: true, schema: { type: string } }
   *       - { in: path, name: workflowId, required: true, schema: { type: string } }
   *       - { in: query, name: suite, schema: { type: string }, description: Filter by execution suite }
   *       - { in: query, name: externalOnly, schema: { type: boolean }, description: Limit executions to Aramco and Release Gate }
   *     responses:
   *       200: { description: "Filed, existing and candidate findings with cursor" }
   */
  router.get('/catalog/workflows/:branch/:workflowId/findings', requireAuth, safe((req, res) =>
    withWorkflow(req, res, async (entry, head) => {
      const isClosed = () => res.destroyed;
      const runs = (await branchRuns(head.branch, [entry], scopeFrom(req.query), isClosed))
        .filter(run => belongsTo(run, entry));
      res.json(page(linkedFindings(await loadFindings(runs, isClosed), runs), req.query));
    })));
}

module.exports = { registerCatalog, attributableRun, runQuery, linkedFindings };
