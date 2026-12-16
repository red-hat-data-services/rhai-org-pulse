const { CATALOG_SNAPSHOTS_INDEX, RUNS_INDEX, BUGS_INDEX, readAll } = require('./opensearch');

const RUN_SORT = [{ timestamp: 'desc' }, { execution_id: 'asc' }];
const FINDING_SORT = [{ timestamp: 'desc' }, { root_cause_id: 'asc' }];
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
  if (scope.version) clauses.push(term('rhoai_version', scope.version));
  if (scope.days) clauses.push({ range: { timestamp: { gte: `now-${scope.days}d/d` } } });
  return filters(...clauses);
}

function scopeFrom(query) {
  return {
    version: typeof query.version === 'string' ? query.version.slice(0, 100) : '',
    days: ['7', '30', '90', '365'].includes(query.days) ? query.days : ''
  };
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

  async function definitions(head, id, includeTasks = false) {
    const clauses = [
      term('kind', 'workflow'), term('branch', head.branch), term('branch_commit_sha', head.branch_commit_sha)
    ];
    if (id) clauses.push(term('workflow_id', id));
    const response = await search(CATALOG_SNAPSHOTS_INDEX, {
      size: id ? 1 : 1000, track_total_hits: true,
      query: filters(...clauses),
      sort: [{ workflow_id: 'asc' }],
      ...(includeTasks ? {} : { _source: { excludes: ['tasks', 'description'] } })
    });
    const entries = hits(response);
    if (!id && entries.length !== head.workflow_count) throw new Error('Incomplete workflow snapshot');
    return entries;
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

  async function withWorkflow(req, res, handler) {
    const head = await readHead(req.params.branch);
    const [entry] = head ? await definitions(head, req.params.workflowId, true) : [];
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
   *       - { in: query, name: cursor, schema: { type: string } }
   *     responses:
   *       200: { description: "Definitions, counts and cursor" }
   *       404: { description: Branch snapshot unavailable }
   */
  router.get('/catalog/workflows', requireAuth, safe(async (req, res) => {
    const head = await readHead(req.query.branch || 'main');
    if (!head) return res.status(404).json({ error: 'No catalog snapshot has been published for this branch' });
    const scope = scopeFrom(req.query);
    const entries = await definitions(head);
    const main = req.query.compare === 'true' && !head.is_default_branch ? await readHead('main') : null;
    const complete = () => res.destroyed;
    const [allVersions, mainEntries] = await Promise.all([
      branchRuns(head.branch, entries, { ...scope, version: '' }, complete).catch(() => null),
      main ? definitions(main) : []
    ]);
    const versions = [...new Set((allVersions || []).map(run => run.rhoai_version).filter(Boolean))]
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    const scoped = (allVersions || []).filter(run => !scope.version || scope.version === run.rhoai_version);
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
    const rows = entries.flatMap(entry => {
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
        : !counterpart ? 'Only on this branch' : entry.definition_hash === counterpart.definition_hash ? 'Unchanged' : 'Definition changed';
      return [{ ...entry, latest, definitionChanged, comparison, durationTrend: main ? durationSummary(runs) : null }];
    }).sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }) || a.workflow_id.localeCompare(b.workflow_id));
    const failed = row => ['FAIL', 'ERROR'].includes(row.latest?.verdict);
    const counts = {
      defined: rows.length,
      recorded: allVersions ? rows.filter(row => row.latest).length : null,
      failed: allVersions ? rows.filter(failed).length : null,
      noRun: allVersions ? rows.filter(row => !row.latest).length : null
    };
    const comparisons = main ? mainEntries.filter(entry => entry.id_kind === 'stable'
      && !entries.some(other => other.id_kind === 'stable' && other.workflow_id === entry.workflow_id))
      .map(({ workflow_id, title }) => ({ workflow_id, title })) : [];
    const states = { recorded: row => Boolean(row.latest), failed, noRun: row => !row.latest };
    const predicate = allVersions && Object.hasOwn(states, req.query.state) ? states[req.query.state] : null;
    const result = page(predicate ? rows.filter(predicate) : rows, req.query);
    const findings = await loadFindings(result.entries.map(row => row.latest).filter(Boolean), complete).catch(() => null);
    for (const row of result.entries) {
      const filed = findings && row.latest ? linkedFindings(findings, [row.latest]).filter(finding => finding.action === 'FILED') : [];
      row.filed = findings ? new Set(filed.map(finding => finding.bug_key)).size : null;
    }
    res.json({ ...result, counts, versions, resultsAvailable: allVersions !== null, comparisons, head });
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
